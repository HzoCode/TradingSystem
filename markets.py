"""Fetch independent daily snapshots for the US and crypto tabs."""
import datetime as dt
import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
from urllib.parse import quote
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent / "results"
WATCH = {
    "us": {
        "^GSPC": "标普 500", "^IXIC": "纳斯达克综合", "^DJI": "道琼斯工业",
        "NVDA": "英伟达", "AAPL": "苹果", "MSFT": "微软", "GOOGL": "谷歌",
        "AMZN": "亚马逊", "META": "Meta", "TSLA": "特斯拉", "AVGO": "博通",
        "AMD": "超微半导体", "TSM": "台积电 ADR", "BABA": "阿里巴巴 ADR",
        "SPY": "标普 500 ETF", "QQQ": "纳指 100 ETF", "IWM": "罗素 2000 ETF",
    },
    "crypto": {
        "BTC": "比特币", "ETH": "以太坊", "SOL": "Solana", "XRP": "瑞波币",
        "DOGE": "狗狗币", "ADA": "Cardano", "LINK": "Chainlink", "AVAX": "Avalanche",
        "LTC": "莱特币", "BCH": "比特币现金", "DOT": "Polkadot", "UNI": "Uniswap",
    },
}


def download(url):
    return json.loads(subprocess.check_output([
        "curl", "-fsSL", "--retry", "2", "--max-time", "18",
        "-A", "Mozilla/5.0", url
    ]))


def normalize(market, symbol, payload, limit=80):
    if market == "us":
        data = payload["chart"]["result"][0]
        if data["meta"]["symbol"] != symbol or data["meta"]["currency"] != "USD":
            raise ValueError("unexpected ticker or currency")
        q = data["indicators"]["quote"][0]
        rows = zip(data["timestamp"], *(q[k] for k in ("open", "high", "low", "close", "volume")))
        zone = ZoneInfo("America/New_York")
    else:
        rows = ((t, o, h, l, c, v) for t, l, h, o, c, v in payload)
        zone = dt.timezone.utc
    bars = {}
    for t, o, h, l, c, v in rows:
        if not all(isinstance(n, (int, float)) and math.isfinite(n) for n in (o, h, l, c, v)):
            continue
        if not (0 < l <= min(o, c) <= max(o, c) <= h and v >= 0):
            continue
        day = dt.datetime.fromtimestamp(t, zone).strftime("%Y%m%d")
        bars[day] = [day, o, h, l, c, v]
    if len(bars) < 80:
        raise ValueError("insufficient daily bars")
    return [bars[d] for d in sorted(bars)[-limit if limit else 0:]]


def fetch(market, symbol):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{quote(symbol)}?interval=1d&range=6mo"
           if market == "us" else
           f"https://api.exchange.coinbase.com/products/{symbol}-USD/candles?granularity=86400")
    try:
        return normalize(market, symbol, download(url))
    except (ValueError, KeyError, IndexError, TypeError, subprocess.CalledProcessError) as error:
        print(symbol, error, file=sys.stderr)
        return None


def update(market):
    dest = ROOT / (market + ".js")
    prefix = f"window.{market}Snapshot="
    old = json.loads(dest.read_text(encoding="utf8")[len(prefix):]) if dest.exists() else {}
    assets = old.get("assets", {})
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {s: pool.submit(fetch, market, s) for s in WATCH[market]}
    failed = []
    for symbol, job in jobs.items():
        bars = job.result()
        if not bars or (symbol in assets and bars[-1][0] < assets[symbol]["bars"][-1][0]):
            failed.append(symbol)
            continue
        assets[symbol] = dict(name=WATCH[market][symbol], bars=bars)
    if len(failed) == len(jobs):
        print(market, "更新失败，原文件保留", file=sys.stderr)
        return False
    snapshot = dict(time=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                    assets={s: assets[s] for s in jobs if s in assets}, failed=failed)
    tmp = dest.with_suffix(".tmp")
    tmp.write_text(prefix + json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    tmp.replace(dest)
    print(market, "已更新", len(jobs)-len(failed), "未更新", failed)
    return not failed


if __name__ == "__main__":
    ROOT.mkdir(exist_ok=True)
    sys.exit(0 if all([update(m) for m in WATCH]) else 1)
