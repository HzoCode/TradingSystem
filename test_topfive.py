import csv
import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from topfive import freeze, cohort, export_leaders, entry_comparison, export_entries


class TopTests(unittest.TestCase):
    def test_price_comparison(self):
        b = dict(picks=[dict(code='a', name='A'), dict(code='b', name='B')],
                 date='20261228', dates=['20261229', '20261230'], gate=False, poolSize=2)
        prices = {'a': {20261229: 110, 20261230: 115}, 'b': {20261230: 100}}
        opens = {'a': {20261229: 105}, 'b': {20261230: 98}}
        def compare(record, mode):
            return entry_comparison(record, list(prices), mode, prices, opens,
                                    {20261229: 220, 20261230: 225}, {20261229: 210})
        morning = compare(b, 'open')
        late = compare(b, 'close')
        self.assertAlmostEqual(morning['index'][0], 220 / 210 - 1)
        self.assertEqual(late['index'][0], 0)
        self.assertEqual(morning['poolN'], [1, 1])
        self.assertEqual(morning['mean'], [None, None])
        self.assertEqual(late['picks'][0]['entryPrice'], 1.1)
        self.assertAlmostEqual(morning['poolMean'][0], 110 / (105 * 1.001) - 1)
        self.assertAlmostEqual(late['poolMean'][1], 115 * .999 / (110 * 1.001) - 1)
        b['execution'] = dict(open=morning, close=late)
        pending = dict(b, date='20261230', dates=[])
        pending['execution'] = dict(open=compare(pending, 'open'), close=compare(pending, 'close'))
        groups = dict(V2=dict(scan=dict(name='四日强势反转'), report=dict(top5=[pending, b])))
        with TemporaryDirectory() as d:
            export_entries(Path(d), groups)
            with (Path(d)/'top1-entry.csv').open(encoding='utf-8-sig') as f:
                rows = list(csv.reader(f))
            self.assertEqual(len(rows), 7)
            self.assertTrue(all(len(r) == len(rows[0]) for r in rows))
            self.assertEqual(rows[1][10], '未到期')
            self.assertEqual(rows[3][2], '暂停新开仓')
            self.assertEqual(rows[3][10], '仅浮盈亏')
            self.assertEqual(rows[4][10], '假设卖出净收益')

    def test_frozen(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            today = dict(date='20261228', rows=[['a', 'A', 10], ['b', 'B', 20]],
                         review=dict(order=['a','b'], ratings={'a':dict(score=80),'b':dict(score=70)}))
            freeze(root, today)
            today['review']['order'].reverse()
            freeze(root, today)
            record = json.loads((root/'top5-20261228.json').read_text())
            self.assertEqual(record['picks'][0]['code'], 'a')

    def test_returns(self):
        days = [int((dt.date(2026, 10, 1)+dt.timedelta(days=i)).strftime('%Y%m%d'))
                for i in range(100)]
        prices = {'a':dict.fromkeys(days, 100), 'b':dict.fromkeys(days, 100)}
        prices['a'][days[52]] = 110
        prices['a'][days[80]] = 140
        del prices['b'][days[51]]
        record = dict(date=str(days[50]),pool={'a':1,'b':1},
                      picks=[dict(code=c,close=1) for c in prices])
        r = cohort(record, days, dict.fromkeys(days, 200), prices)
        self.assertEqual(len(r['dates']),30)
        self.assertIsNone(r['mean'][0])
        self.assertAlmostEqual(r['mean'][1],.05)
        self.assertAlmostEqual(r['mean'][-1],.2)
        self.assertEqual(r['index'][-1],0)

    def test_live_comparison(self):
        pick = dict(code='a', name='A', score=80, close=10, returns=[.03])
        batch = dict(date='20261228', picks=[pick], poolSize=2, dates=['20261229'],
                     mean=[.03], poolMean=[.01], index=[None], poolN=[2])
        groups = dict(V2=dict(scan=dict(name='四日强势反转'), report=dict(
            top5=[dict(batch, date='20261229', dates=[]), batch])))
        with TemporaryDirectory() as d:
            export_leaders(Path(d), groups)
            with (Path(d)/'top1-live.csv').open(encoding='utf-8-sig') as f:
                header, today, mature = list(csv.reader(f))
            self.assertEqual(len(today), len(header))
            self.assertEqual(today[9:11], ['T+0', '未到期'])
            self.assertEqual(mature[9:11], ['T+1', '3.000000%'])
            self.assertEqual(mature[14:], ['0.0', '2.0', '缺行情', '2'])
