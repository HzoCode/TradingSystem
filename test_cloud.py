import csv
import datetime as dt
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import cloud_archive as archive
import cloud_run as job
import cloud_report as daily
from screen import BAR, CST

DAY = '20261228'


def json_file(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')


def rows_file(path, rows):
    with path.open('w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f).writerows([['headers'], *rows])


def fixture(root, day=DAY):
    root.mkdir(exist_ok=True)
    json_file(root/f'industry-{day}.json', {str(i): '行业' for i in range(4200)})
    timing = root/'timing'/'test'
    timing.mkdir(exist_ok=True, parents=True)
    json_file(timing/(day+'.json'), {'decision': dict(date=int(day), weight=0, policy={'id':'test'})})
    for key in archive.RULES:
        path = archive.folder(root, key)
        path.mkdir(exist_ok=True)
        rows_file(path/(day+'.csv'), [['sh600000','示例',10]])
        rows_file(path/f'scores-{day}.csv', [[day,1,'sh600000','示例','银行',75]])
        json_file(path/f'top5-{day}.json',dict(date=day,pool={'sh600000':10},
                  picks=[dict(code='sh600000',name='示例',close=10,score=75)]))


class CloudTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.src = self.work/'results'
        self.state = self.work/'archive'
        self.dest = self.work/'fresh'
        fixture(self.src)
        env = patch.dict(os.environ, {'GITHUB_ACTIONS':'', 'GITHUB_OUTPUT':''})
        env.start()
        self.addCleanup(env.stop)

    def run_today(self, stamp='2026-12-29 17:30'):
        clock = lambda: dt.datetime.fromisoformat(stamp).replace(tzinfo=CST)
        return job.run(self.state,self.dest,False,clock=clock,wait=0)

    def test_only_formal_records(self):
        for name in ['replay.json','notes.json','latest.js','hzo-config.json','market.js']:
            (self.src/name).write_text('must not migrate')
        before = archive.seed(self.src, self.state)
        self.assertEqual(len(before['files']),20)
        self.assertEqual(len([p for p in self.state.rglob('*') if p.is_file()]),21)
        self.assertEqual(archive.verify(self.state),before)
        with self.assertRaises(ValueError):
            archive.seed(self.src,self.state)

    def test_pool_mismatch(self):
        rows_file(self.src/'V2'/(DAY+'.csv'),[['sh600000','示例',15]])
        with self.assertRaisesRegex(ValueError,'冻结名单'):
            archive.seed(self.src, self.state)
        self.assertFalse(self.state.exists())

    def test_missing_score_and_symlinks(self):
        score = self.src/'surge'/f'scores-{DAY}.csv'
        score.unlink()
        with self.assertRaises(ValueError):
            archive.inventory(self.src)
        score.symlink_to(self.src/f'scores-{DAY}.csv')
        with self.assertRaises(ValueError):
            archive.inventory(self.src)

    def test_missing_day_or_corrupted_manifest(self):
        archive.seed(self.src,self.state)
        (self.state/'V2'/(DAY+'.csv')).unlink()
        with self.assertRaises(ValueError):
            self.run_today()
        self.assertFalse(self.dest.exists())

    def test_frozen_data_immutable(self):
        old = archive.seed(self.src,self.state)
        with (self.state/(DAY+'.csv')).open('ab') as stream:
            stream.write(b' ')
        with self.assertRaises(ValueError):
            archive.verify(self.state)
        changed = {'dates':old['dates'], 'files':{}}
        with self.assertRaises(ValueError):
            archive.compare(old,changed,DAY)

    def test_calendar_cst_even_on_utc_runner(self):
        def check(utc):
            return job.run(self.state,self.dest,False,clock=lambda: dt.datetime.fromisoformat(utc))
        self.assertEqual(check('2026-12-30T09:29:59+00:00')['status'],'early')
        self.assertEqual(check('2027-01-01T09:30:00+00:00')['status'],'closed')
        self.assertEqual(check('2027-02-08T09:30:00+00:00')['status'],'closed')
        self.assertEqual(check('2027-02-14T09:30:00+00:00')['status'],'closed')
        self.assertEqual(check('2027-10-01T09:30:00+00:00')['status'],'closed')
        self.assertFalse(self.dest.exists())

    def test_due_session_across_midnight_holidays_and_weekends(self):
        for stamp, day in [
            ('2026-12-31 01:13', '20261230'),
            ('2026-12-31 17:29', '20261230'),
            ('2026-12-31 17:30', '20261231'),
            ('2027-01-01 21:00', '20261231'),
            ('2027-01-04 07:35', '20261231'),
            ('2027-01-09 07:35', '20270108'),
        ]:
            local = dt.datetime.fromisoformat(stamp).replace(tzinfo=CST)
            self.assertEqual(job.last_due(local), day)

    def test_delayed_auto_and_running_past_midnight(self):
        original = archive.seed(self.src,self.state)
        def stage(history,old,work,path,date,verify,recovery=False):
            self.assertEqual(date, '20261229')
            folder = work/'published'
            folder.mkdir()
            return folder, dict(date=date,status='ready',kind='recovered' if recovery else 'official')
        early = dt.datetime.fromisoformat('2026-12-29T15:59:00+00:00')
        late = dt.datetime.fromisoformat('2026-12-29T17:13:38+00:00')
        with patch('cloud_run.source_day',return_value='20261229'), patch('screen.fetch'), \
                patch('cloud_run.stage_run',side_effect=stage) as calls:
            for name, clock in [('delayed',lambda:late), ('rollover',iter([early,early,late,late]).__next__)]:
                result = job.run(self.state,self.work/name,False,clock=clock,auto=True,wait=0)
                self.assertEqual(result['kind'],'recovered')
            self.assertEqual(calls.call_count,3)
        self.assertEqual(original,archive.verify(self.state))

    def test_recovery_is_independent_and_repeat_is_noop(self):
        extra = self.src/'recovered'
        date = '20261229'
        fixture(extra,date)
        scans = {k:dict(id=k,date=date,rows=[['sh600000','示例',10]],
                 charts={'sh600000':[[date]]},review=dict(order=['sh600000'],
                 ratings={'sh600000':{'score':75}})) for k in archive.RULES}
        json_file(extra/f'scans-{date}.json',dict(kind='recovered',
                  generated='2026-12-30T01:13:38+08:00',scans=scans))
        saved = archive.seed(self.src,self.state)
        self.assertEqual(saved['dates'],[DAY])
        self.assertEqual(saved['recovered'],[date])
        with patch('cloud_run.source_day') as network:
            result = job.run(self.state,self.dest,False,auto=True,
                clock=lambda: dt.datetime.fromisoformat('2026-12-30T07:35:00+08:00'))
            self.assertEqual(result['status'],'already-recorded')
            network.assert_not_called()
        fixture(self.src,date)
        with self.assertRaisesRegex(ValueError,'同时归入'):
            archive.inventory(self.src)

    def test_duplicate_is_noop(self):
        archive.seed(self.src,self.state)
        with patch('cloud_run.source_day') as network:
            self.assertEqual(self.run_today('2026-12-28 17:30')['status'],'already-recorded')
            network.assert_not_called()
            self.assertFalse(self.dest.exists())

    def test_stale_twice_fails_without_publishing(self):
        before = archive.seed(self.src,self.state)
        with patch('cloud_run.source_day',return_value=DAY) as fetch:
            with self.assertRaisesRegex(ValueError,'拒绝沿用'):
                self.run_today()
            self.assertEqual(fetch.call_count,2)
        self.assertEqual(before,archive.verify(self.state))
        self.assertFalse(self.dest.exists())

    def test_late_release_recovers_once(self):
        original = archive.seed(self.src,self.state)
        def fake(history,old,stage,path,date,verify):
            self.assertFalse(verify)
            dest = stage/'published'
            dest.mkdir()
            return dest,dict(date=date,status='ready')
        with patch('cloud_run.source_day',side_effect=[DAY,'20261229']), \
                patch('screen.fetch') as fetch,patch('cloud_run.stage_run',side_effect=fake):
            self.assertEqual(self.run_today()['status'],'ready')
            self.assertEqual(fetch.call_count,1)
        self.assertTrue((self.dest/'status.json').exists())
        self.assertEqual(original,archive.verify(self.state))

    def test_failed_attempt_is_isolated(self):
        before = archive.seed(self.src,self.state)
        def bad(history,old,stage,path,date,verify):
            (stage/'partial').write_text('incomplete')
            raise ValueError('partial')
        with patch('cloud_run.source_day',return_value='20261229'), \
                patch('screen.fetch'),patch('cloud_run.stage_run',side_effect=bad):
            with self.assertRaisesRegex(ValueError,'partial'):
                self.run_today()
        self.assertFalse(self.dest.exists())
        self.assertEqual([],list(self.work.rglob('partial')))
        self.assertEqual(before,archive.verify(self.state))

    def test_block_public_exposure_and_backfill(self):
        with patch.dict(os.environ,{'GITHUB_ACTIONS':'true','REPOSITORY_PRIVATE':'false'}):
            with self.assertRaisesRegex(ValueError,'公开仓库'):
                self.run_today()
        with self.assertRaises(ValueError):
            job.run(self.state,self.dest,False,self.work/'archive.zip')
        self.assertFalse(self.dest.exists())

    def test_hs300_date_validation(self):
        path = self.work/'hsjday.zip'
        with ZipFile(path,'w') as z:
            z.writestr('sh/lday/sh000300.day',BAR.pack(int(DAY),1,1,1,1,1,1,0))
        self.assertEqual(job.exchange_dates(path,DAY),[DAY])
        with self.assertRaises(ValueError):
            job.exchange_dates(path,'20261229')

    def test_verify_excludes_future_bars_and_later_listings(self):
        path = self.work/'newer.zip'
        before = BAR.pack(int(DAY),1,1,1,1,1,1,0)
        after = BAR.pack(20261229,9,9,9,9,9,10,0)
        with ZipFile(path, 'w') as z:
            z.writestr('sh/lday/sh000300.day', before + after)
            z.writestr('sz/lday/sz000001.day', before + after)
            z.writestr('sh/lday/sh600000.day', after)
        self.assertEqual(job.verification_zip(path,'20261229',self.work), path)
        with self.assertRaises(ValueError):
            job.verification_zip(path,'20261230',self.work)
        trimmed = job.verification_zip(path,DAY,self.work)
        with ZipFile(trimmed) as z:
            self.assertEqual(set(z.namelist()), {'sh000300.day','sz000001.day'})
            self.assertEqual(z.read('sz000001.day'),before)
        self.assertEqual(job.exchange_dates(trimmed,DAY), [DAY])
        self.assertEqual(job.exchange_dates(path,'20261229'), [DAY,'20261229'])

    def test_report_never_executes_bad_js(self):
        (self.src/'latest.js').write_text('alert("garbage");')
        with self.assertRaises(ValueError):
            daily.parse_snapshot(self.src,DAY)
