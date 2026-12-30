import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from zipfile import ZipFile

from screen import BAR, SYMBOL, signal
from tracking import measure, summarize, build, entry_path


class TrackingTests(unittest.TestCase):
    def test_mean_is_stable_when_returns_offset_each_other(self):
        small = 2.0 ** -60
        returns = [0.25, small, -0.25]
        rows = [[None, None, None, None, [[x, 0]] * 5] for x in returns]
        for order in (rows, rows[::-1], sorted(rows, key=lambda r: r[-1][0][0])):
            self.assertEqual(summarize(order)[0]['mean'], small / 3)

    def test_next_entry_marks_and_costs(self):
        price, morning = entry_path('open', 1100, [1000, 1200, 950])
        self.assertEqual(price, 11)
        self.assertAlmostEqual(morning[0][0], 10 / (11 * 1.001) - 1)
        self.assertAlmostEqual(morning[1][0], 12 * .999 / (11 * 1.001) - 1)
        self.assertAlmostEqual(morning[2][1], 9.5 * .999 / 12 - 1)
        price, late = entry_path('close', 1100, [1000, 1200, 950])
        self.assertEqual(price, 10)
        self.assertAlmostEqual(late[0][0], 1 / 1.001 - 1)
        self.assertAlmostEqual(late[2][0], 9.5 * .999 / (10 * 1.001) - 1)
        self.assertEqual(entry_path('close', 5, [1000, 1200, 950])[1], late)
        self.assertEqual(entry_path('open', 1100, [1000])[1], morning[:1])
        with self.assertRaises(ValueError):
            entry_path('old', 1100, [1000])

    def test_no_backfilling(self):
        self.assertEqual(entry_path('open', None, []), (None, []))
        self.assertEqual(entry_path('open', None, [100, 110]), (None, ['gap', 'gap']))
        self.assertEqual(entry_path('close', 90, [None, 110]), (None, ['gap', 'gap']))
        self.assertEqual(entry_path('open', 90, [100, None, 110])[1][1:], ['gap', 'gap'])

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
            for variant in report['execution'].values():
                pending, filled = variant['groups']['live']
                self.assertIsNone(pending[3])
                self.assertEqual(pending[4], [None] * 5)
                self.assertAlmostEqual(filled[3], 1.2)
                self.assertAlmostEqual(filled[4][0][0], 1 / 1.001 - 1)
                self.assertAlmostEqual(filled[4][1][0], 1.1 * .999 / (1.2 * 1.001) - 1)
                self.assertIsNone(variant['stats']['live'][0]['win'])
                self.assertEqual(variant['stats']['live'][1]['win'], 0)
