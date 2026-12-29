import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

import markets


class MarketTests(TestCase):
    times = [int(dt.datetime(2026, 4, 1, tzinfo=dt.timezone.utc).timestamp()) + 86400*i
             for i in range(80)]

    def test_coinbase_order_and_utc(self):
        rows = [[t, 1, 4, 2, 3, 5] for t in reversed(self.times)]
        bars = markets.normalize("crypto", "BTC", rows)
        self.assertEqual(bars[0], ["20260401", 2, 4, 1, 3, 5])
        with self.assertRaises(ValueError):
            markets.normalize("crypto", "BTC", rows[1:])

    def test_yahoo_local_date(self):
        quotes = {key: [n]*80 for key, n in zip(
            ("open", "high", "low", "close", "volume"), (2, 4, 1, 3, 5))}
        data = dict(meta=dict(symbol="SPY", currency="USD"), timestamp=self.times,
                    indicators=dict(quote=[quotes]))
        payload = dict(chart=dict(result=[data]))
        self.assertEqual(markets.normalize("us", "SPY", payload)[0], ["20260331", 2, 4, 1, 3, 5])
        with self.assertRaises(ValueError):
            markets.normalize("us", "QQQ", payload)

    def test_partial_failure_preserves_old_bars(self):
        with TemporaryDirectory() as tmp, mock.patch.object(markets, "ROOT", Path(tmp)), \
                mock.patch.object(markets, "WATCH", {"us": {"A": "A", "B": "B"}}), \
                mock.patch.object(markets, "fetch") as fetch:
            fetch.return_value = [["20260401"]]
            self.assertTrue(markets.update("us"))
            fetch.side_effect = lambda m, s: None if s == "A" else [["20260402"]]
            self.assertFalse(markets.update("us"))
            result = json.loads((Path(tmp)/"us.js").read_text().split("=", 1)[1])
            self.assertEqual(result["failed"], ["A"])
            self.assertEqual(result["assets"]["A"]["bars"], [["20260401"]])
