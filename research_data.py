"""Acquire public price and corporate action inputs. No orders, no live archive writes."""
import datetime as dt
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote
from market import anniversary

import markets
from screen import fetch, ROOT

CACHE = ROOT / "results" / "research-input"
BONUS_URL = ("https://datacenter-web.eastmoney.com/api/data/v1/get?"
             "reportName=RPT_SHAREBONUS_DET&columns=SECUCODE,BONUS_IT_RATIO,PRETAX_BONUS_RMB,"
             "EX_DIVIDEND_DATE,IMPL_PLAN_PROFILE,NOTICE_DATE,ASSIGN_PROGRESS"
             "&pageSize=500&sortColumns=EX_DIVIDEND_DATE,SECUCODE&sortTypes=-1,1")


def save(file, obj):
    file.parent.mkdir(exist_ok=True, parents=True)
    tmp = file.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, separators=(',', ':'), ensure_ascii=False), encoding="utf8")
    tmp.replace(file)


def ymd(day):
    return int(day.strftime('%Y%m%d'))


def actions(start, end):
    """Per ten shares, aggregated by ex-date. Check every page before using any."""
    dest = CACHE / f"actions-{start}-{end}.json"
    if dest.exists():
        return dest
    url = (BONUS_URL + f"&filter=(EX_DIVIDEND_DATE%3E%3D%27{start}%27)"
           f"(EX_DIVIDEND_DATE%3C%3D%27{end}%27)&pageNumber=")
    rows, page, total = [], 1, None
    while True:
        result = json.loads(fetch(url + str(page)))['result']
        if total is None:
            total = result['count']
        if result['count'] != total or not result['data'] or not 1 <= result['pages'] <= 100:
            raise ValueError("分红送转分页不一致")
        rows.extend(result['data'])
        if page >= result['pages']:
            break
        page += 1
        time.sleep(.2)
    if len(rows) != total or len({json.dumps(r,sort_keys=True) for r in rows}) != total:
        raise ValueError("分红送转数量或重复记录异常")
    events = {}
    for r in rows:
        sec = r['SECUCODE']
        if not re.fullmatch(r'(?:60\d{4}\.SH|(?:00|30)\d{4}\.SZ)', sec):
            continue
        day = int(r['EX_DIVIDEND_DATE'][:10].replace("-", ""))
        if not ymd(start) <= day <= ymd(end) or r['ASSIGN_PROGRESS'] != '实施分配':
            raise ValueError(str(r))
        code = sec[-2:].lower()+sec[:6]
        ex = events.setdefault(code, {}).setdefault(day, [0, 0])
        ex[0] += (r["BONUS_IT_RATIO"] or 0) / 10
        ex[1] += (r["PRETAX_BONUS_RMB"] or 0) / 10
    print('沪深分派事件', start, end, sum(map(len, events.values())), flush=True)
    save(dest, events)
    return dest


def prices(market, symbol, start, end):
    dest = CACHE / f"{market}-{symbol.strip('^')}-{end}.json"
    if dest.exists():
        return json.loads(dest.read_text())
    if market == "us":
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{quote(symbol)}?interval=1d&range=2y"
        payload = markets.download(url)
    else:
        payload = []
        cursor = start
        while cursor <= end:
            until = min(cursor + dt.timedelta(days=270), end + dt.timedelta(days=1))
            url = (f"https://api.exchange.coinbase.com/products/{symbol}-USD/candles?"
                   f"granularity=86400&start={cursor}&end={until}")
            payload.extend(markets.download(url))
            cursor = until
    bars = [b for b in markets.normalize(market, symbol, payload, limit=None)
            if ymd(start) <= int(b[0]) <= ymd(end)]
    if len(bars) < 310 or (end-dt.datetime.strptime(bars[-1][0], "%Y%m%d").date()).days > 5:
        raise ValueError(f"{symbol} 日线不足 {len(bars)}")
    save(dest, bars)
    return bars


def external(market, end):
    if market not in ("us", "crypto"):
        raise ValueError(market)
    keys = [s for s in markets.WATCH[market] if not s.startswith('^')]
    start = anniversary(end) - dt.timedelta(days=135)
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {s: pool.submit(prices, market, s, start, end) for s in keys}
    data = {s: job.result() for s, job in jobs.items()}
    axis = [r[0] for r in data["SPY" if market == "us" else "BTC"]]
    if market == "crypto" and len(axis) != (end - start).days+1:
        raise ValueError('加密市场日历有缺口')
    for s, bars in data.items():
        if [r[0] for r in bars] != axis:
            raise ValueError(f'{s} 与基准日历不一致')
    dest = CACHE / f"{market}-panel-{end}.json"
    save(dest, data)
    print(market, len(keys), axis[0], axis[-1], len(axis), flush=True)
    return dest
