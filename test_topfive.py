import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from topfive import freeze, cohort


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
