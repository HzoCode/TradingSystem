import unittest
from screen import matches, signal, SYMBOL


class FilterTests(unittest.TestCase):
    def test_boundaries(self):
        # close equals yellow, zero DIF, 50% shadows and exactly 2/3 rebound
        self.assertTrue(matches(10, 11, 0, 10, 12, 8, 10, [5, 2, 4]))
        for change in ({'yellow': 10.1}, {'short': 10}, {'dif': -0.01},
                       {'h': 13}, {'low': 7}, {'bricks': [5, 2, 3.99]},
                       {'bricks': [2, 2, 4]}, {'bricks': [5, 2, 2]}):
            case = dict(yellow=10, short=11, dif=0, o=10, h=12, low=8, c=10,
                        bricks=[5, 2, 4])
            self.assertFalse(matches(**{**case, **change}))

    def test_codes(self):
        for s in ('sh600028', 'sz000550', 'sz301395'):
            self.assertTrue(SYMBOL.fullmatch(s + '.day'))
        for s in ('sh688001', 'bj920001', 'sh000001', 'sz399001'):
            self.assertFalse(SYMBOL.fullmatch(s + '.day'))

    def test_bars(self):
        def bar(c, vol=1):
            return (0, 100, 110, 90, c, 1, vol, 0)
        bars = [bar(100)] * 110 + [bar(v) for v in [108, 108, 99, 109]]
        self.assertIsNotNone(signal(bars))
        self.assertIsNone(signal(bars[1:]))
        self.assertIsNone(signal(bars[:-1] + [bar(109, 0)]))
        self.assertIsNone(signal(bars[:-1] + [(0, 109, 109, 109, 109, 1, 1, 0)]))

    def test_chart_history(self):
        from screen import chart_bars
        bars = [(i, 100, 110, 90, 105, 0, 23456, 0) for i in range(114)]
        chart = chart_bars(bars)
        self.assertEqual(len(chart), 30)
        self.assertEqual(chart[0][0], '84')
        self.assertIsNone(chart[-2][6])
        self.assertEqual(chart[-1], ['113', 1, 1.1, .9, 1.05, 23456, 1.05, 1.05, 1.05])
