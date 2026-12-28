import unittest
from ranking import evaluate, ramp


class RankingTests(unittest.TestCase):
    def test_bounds(self):
        self.assertEqual(ramp(-2, -1, 1), 0)
        self.assertEqual(ramp(2, -1, 1), 1)

    def test_peer_strength_and_penalty(self):
        row = ['sh600028', '普通', 10, 9.8, 9.9, .1, 2, 1]
        bars = [['', 9, 10, 8, 10, 500]] * 30
        market = dict(points=10, b5=-1, returns={'sh600028': [1, 2]})
        strong = [(2, 3), (1, 2), (-1, -2)]
        item = evaluate(row, bars, strong, market)
        self.assertEqual(item['med5'], 2)
        self.assertEqual(item['breadth'], 2/3)
        self.assertEqual(item['volume'], 1)
        self.assertGreater(item['parts'][1],
                           evaluate(row, bars, [(-1, -3)]*3, market)['parts'][1])
        row[1] = '*ST测试'
        self.assertAlmostEqual(item['score']-evaluate(row, bars, strong, market)['score'], 20)
