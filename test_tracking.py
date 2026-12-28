import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from zipfile import ZipFile

from screen import BAR, SYMBOL, signal
from tracking import measure, summarize, build


class TrackingTests(unittest.TestCase):
    def test_drawdown_and_return(self):
        results = measure(100, [120, 90, 105, 80, 130] + [130] * 15)
        self.assertAlmostEqual(results[1][0], .05)
        self.assertAlmostEqual(results[1][1], -.25)
        self.assertAlmostEqual(results[4][1], -1 / 3)
        self.assertAlmostEqual(results[4][0], .3)

    def test_denominators(self):
        rows = [[None] * 4 + [measure(100, x)] for x in
                [[100], [110], [90], [None, 110, 130], []]]
        stats = summarize(rows)
        self.assertEqual(stats[0]['n'], 3)
        self.assertAlmostEqual(stats[0]['win'], 1 / 3)
        self.assertEqual(stats[1]['gaps'], 1)
        self.assertEqual(stats[1]['pending'], 4)
        self.assertIsNone(stats[1]['mean'])
        self.assertIsNone(stats[1]['win'])

    def test_sessions_and_repeat_signals(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'day.zip'
            with ZipFile(path, 'w') as z:
                for name in ('sh000001', 'sz399001', 'sh600028'):
                    z.writestr(name + '.day', b''.join(
                        BAR.pack(day, p, p, p, p, 1, 1, 0)
                        for day, p in [(20261225, 100), (20261228, 120),
                                       (20261229, 90), (20261230, 110)]))
            (root / '20261225.csv').write_text('code,name,close\nsh600028,,1\n')
            today = dict(date='20261230', rows=[['sh600028', '', 1.1]])
            report = build(path, root, today, 0, BAR, SYMBOL, signal)
            new, old = report['groups']['live']
            self.assertEqual(new[4], [None] * 5)
            self.assertAlmostEqual(old[4][0][0], .2)
            self.assertAlmostEqual(old[4][1][1], -.25)
