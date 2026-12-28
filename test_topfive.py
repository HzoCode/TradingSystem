import csv
import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from topfive import freeze, cohort, export_leaders


class TopTests(unittest.TestCase):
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
