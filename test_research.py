import datetime as dt
import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import allocation
import research
import research_data
import screen
import timing_report
from market import anniversary


class PortfolioChecks(unittest.TestCase):
    def test_close_decision_is_immutable_by_rule(self):
        record = dict(policy={'id': 'test-1'}, date=20260120, weight=0.5)
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            screen.save_timing(record, folder)
            filename = folder/'timing'/'test-1'/'20260120.json'
            original = filename.read_bytes()
            screen.save_timing(record, folder)
            self.assertEqual(filename.read_bytes(), original)
            with self.assertRaises(ValueError):
                screen.save_timing(dict(record, weight=1), folder)
            screen.save_timing(dict(record, policy={'id': 'test-2'}, weight=1), folder)
            self.assertEqual(filename.read_bytes(), original)
            self.assertTrue((folder/'timing'/'test-2'/'20260120.json').exists())

    def test_timing_does_not_count_last_close_as_fill(self):
        # Empty portfolios have zero return and undefined trade win rate.
        def inactive(i):
            return dict(id=str(i), name=str(i), candidate=False, curve=[1, 1, 1],
                        weights=[0, 0, 0], pnl=0, exposure=0, drawdown=0, excess=0,
                        closed=0, entered=0, signals=0, win=None)
        days = [20260119, 20260120, 20260121]
        states = [dict(date=d, close=100, gate=i == 2, weight=int(i == 2), scale=1)
                  for i, d in enumerate(days)]
        panel = dict(axis=days, bm=[1]*3, rows=[inactive(i) for i in range(6)],
                     timing=dict(states=states, allowed=0, policy={}, rows=[
                         dict(id=str(i), name=str(i), after=inactive(i), only=inactive(i),
                              fixed=dict(inactive(i), fraction=0)) for i in range(6)]))
        timing_report.enrich(panel, [], lambda *_: [0, 0])
        self.assertIsNone(panel['timing']['lastEntry'])
        self.assertEqual(panel['timing']['rows'][0]['after']['flatTail'], 2)
        with tempfile.TemporaryDirectory() as tmp:
            trades = Path(tmp)/'timing-trades.csv'
            trades.write_text('header\n')
            timing_report.verify(panel, trades)
            trades.write_text('header\n0,0,20260119,sh600000,20260120,100,100,10000,'
                              '20260121,100,100,已平仓,10000,0,择时加动态仓位,1\n')
            with self.assertRaisesRegex(ValueError, '信号不一致'):
                timing_report.verify(panel, trades)
        panel['timing']['allowed'] = 1
        with self.assertRaises(ValueError):
            timing_report.enrich(panel, [], lambda *_: [0, 0])

    def test_anniversary_and_geometric_months(self):
        self.assertEqual(anniversary(dt.date(2024, 2, 29)), dt.date(2023, 2, 28))
        m = research.monthly([20251230, 20251231, 20260105, 20260106], [1, 1.1, 1.1, .99])
        self.assertAlmostEqual(m["202512"], .1)
        self.assertAlmostEqual(m["202601"], -.1)
        self.assertAlmostEqual(math.prod(1+v for v in m.values()), .99)

    def test_paired_bootstrap_preserves_identical_curves(self):
        prices = [1, 1.1, 1.03, 1.08] * 13
        self.assertEqual(research.sample_spreads(prices, prices, count=50), [0, 0])

    def test_preselection_excludes_sparse_rules(self):
        past = [dict(rows=[
            dict(id='one', signals=60, pnl=.06, drawdown=-.05, candidate=True),
            dict(id='two', signals=61, pnl=.1, drawdown=-.2, candidate=True),
            dict(id='three', signals=59, pnl=.8, drawdown=-.05, candidate=True),
            dict(id='four', signals=75, pnl=.5, drawdown=-.05, candidate=False)])]*3
        self.assertEqual(research.choose(past, True), 'one')
        self.assertEqual(research.choose(past, False), 'four')

    def test_reject_duplicate_dividend_pages(self):
        item = dict(SECUCODE="600000.SH", EX_DIVIDEND_DATE="2026-03-02", ASSIGN_PROGRESS="实施分配")
        result = dict(count=2, pages=1, data=[item, item])
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(research_data, 'CACHE', Path(tmp)), \
                mock.patch.object(research_data, 'fetch', return_value=json.dumps(dict(result=result))):
            with self.assertRaises(ValueError):
                research_data.actions(dt.date(2026, 1, 1), dt.date(2026, 12, 31))
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_etf_dividend_date_and_units(self):
        html = ('权益登记日<tr><td>2026-04-13</td><td>2026-04-14</td><td>每10份派现金1.25元</td>'
                '<td>2026-04-16</td></tr>拆分详情 暂无拆分信息')
        self.assertEqual(allocation.dividend_events(html, 20260401, 20260430),
                         {20260414: [.125, 20260416]})
        with self.assertRaises(ValueError):
            allocation.dividend_events(html.replace('暂无拆分信息', '2026-04-15 份额分拆'),
                                       20260401, 20260430)
        with self.assertRaises(ValueError):
            allocation.dividend_events(html.replace('10份', '1份'), 20260401, 20260430)

    def test_budget_and_ex_date(self):
        axis = [20260330, 20260331, 20260401, 20260402]
        data = {k: [(10, 10, 1, 0, 0)]*4 for k in allocation.FUNDS}
        # Dividend belongs to yesterday's holdings and cannot be spent before payment.
        data["510300"][2:] = [(9, 9, 1, 1, 20260402), (9, 9, 1, 0, 0)]
        r, orders = allocation.simulate(axis, data, 1, 4, "fixed", cost=0)
        for x in r['curve']:
            self.assertAlmostEqual(x, 1)
        self.assertTrue(all(r[2] < r[3] and r[7] % 100 == 0 and r[-1] >= 0 for r in orders))
        base, _ = allocation.simulate(axis, data, 2, 4, 'fixed', cost=0)
        self.assertEqual(base['curve'], [1,1,1])

    def test_portfolio_no_future_signal(self):
        data = {c: [(100, 100, 100, 0, 0)]*70 for c in allocation.FUNDS}
        data["510880"][60]=(110, 110, 110, 0, 0)
        data["513100"][60]=(120, 120, 120, 0, 0)
        data["510500"][61]=(140, 140, 140, 0, 0)
        weights = allocation.targets(data, 'domestic', 60, 60)
        self.assertEqual(weights['510880'], .275)
        self.assertEqual(weights['510500'], 0)
        self.assertAlmostEqual(sum(weights.values()), .575)
        self.assertAlmostEqual(sum(allocation.targets(data, 'global', 60, 60).values()), .85)

    def test_calendar_failure(self):
        daily = [[d, 1, 1, 1, 1, 10] for d in ('20261221', '20261222')]
        with mock.patch.object(research_data.markets, "WATCH", {"us": {"SPY": 1, "AAPL": 1}}), \
                mock.patch.object(research_data, "prices",
                                  side_effect=lambda _, s, *args: daily[:1] if s == "SPY" else daily):
            with self.assertRaises(ValueError):
                research_data.external("us", dt.date(2026, 12, 22))
