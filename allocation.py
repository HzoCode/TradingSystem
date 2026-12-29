"""Independent ETF allocation experiment, preserving the user's two target weights."""
import csv
import json
import math
import re
import zipfile
from bisect import bisect_right
from statistics import mean

from market import anniversary
from research_data import CACHE, save, ymd
from screen import BAR, fetch

FUNDS = {"510300": "沪深 300", "510500": "中证 500", "510880": "上证红利",
         "513100": "纳指 100", "513500": "标普 500", "511010": "国债"}
BOND = "511010"
PRINCIPAL = 1_000_000
STRATEGIES = {
    'fixed': ('固定配置', '每月恢复沪深 300 ETF 55%、国债 ETF 30%，剩余为现金。'),
    'filter': ('均线减仓', '沪深 300 ETF 的含息收盘序列在 60 日均线上方才配 55% 权益，低于或等于均线时权益留现金。'),
    'domestic': ('境内双动量', '从沪深 300、中证 500、上证红利 ETF 中按 60 日含息涨幅选前两名，各占 27.5%。非正收益的名额留现金。'),
    'global': ('跨市场双动量', '在境内双动量的池中加入沪市交易的纳指 100、标普 500 ETF。按 60 日含息涨幅选前两名，各占 27.5%。非正收益的名额留现金。')
}


def dividend_events(html, start, end):
    content = html.split('权益登记日', 1)[1]
    before, after = content.split('拆分详情', 1)
    if '暂无拆分信息' not in after:
        for d in re.findall(r'(\d{4}-\d{2}-\d{2})\s+份额', re.sub(r'<[^>]+>', ' ', after.split('分红送配公告')[0])):
            if start <= int(d.replace('-', '')) <= end:
                raise ValueError("试验期间存在份额折算，请先核对基金数据")
    entries = {}
    for line in re.findall('<tr[^>]*>(.*?)</tr>', before, re.S):
        dates = re.findall(r'\d{4}-\d{2}-\d{2}', line)
        if not dates:
            continue
        cash = re.search(r'每10份派现金([\d.]+)元', line)
        if not cash or len(dates) != 3:
            raise ValueError("基金分红信息字段不完整")
        _, ex, pay = (int(x.replace('-', '')) for x in dates)
        if ex in entries or pay < ex:
            raise ValueError("基金分红记录重复或日期异常")
        entries[ex] = [float(cash[1])/10, pay]
    if not entries and '暂无分红信息' not in before:
        raise ValueError("基金分红数据不可用")
    return {d: v for d, v in entries.items() if start <= d <= end}


def panel(path, end):
    dest = CACHE / f'funds-{end}.json'
    dividends = json.loads(dest.read_text()) if dest.exists() else {}
    with zipfile.ZipFile(path) as z:
        files = {n.replace(chr(92), '/').split('/')[-1]: n for n in z.namelist()}
        def series(code):
            return [b for b in BAR.iter_unpack(z.read(files['sh'+code+'.day'])) if b[0] <= ymd(end)]
        axis = [b[0] for b in series('000300')]
        dates = axis[bisect_right(axis, ymd(anniversary(end,4)))-81:]
        data = {}
        for code in FUNDS:
            bars = series(code)[-len(dates):]
            if [b[0] for b in bars] != dates or not all(b[6] and b[1] and b[4] for b in bars):
                raise ValueError(f'{code} 行情不完整')
            if code not in dividends:
                html = fetch('https://fundf10.eastmoney.com/fhsp_'+code+'.html').decode()
                dividends[code] = dividend_events(html, dates[0], dates[-1])
            cash = {int(d): e for d,e in dividends[code].items()}
            q = []
            for bar in bars:
                price = bar[4]/1000
                distribution, payment = cash.get(bar[0], (0,0))
                total = q[-1][2] * (price+distribution)/q[-1][1] if q else 1.0
                q.append((bar[1]/1000, price, total, distribution, payment))
            data[code] = q
    save(dest, dividends)
    return dates, data


def targets(data, rule, i, n):
    weights = {code: 0.0 for code in data}
    weights[BOND] = .30
    if rule == 'fixed':
        weights['510300'] = .55
    elif rule == 'filter':
        p = data['510300']
        if p[i][2] > mean(b[2] for b in p[i-n+1:i+1]):
            weights['510300'] = .55
    else:
        pool = list(FUNDS)[:3 if rule == 'domestic' else 5]
        changes = {c: data[c][i][2]/data[c][i-n][2]-1 for c in pool}
        for c in sorted(pool, key=lambda c: -changes[c])[:2]:
            if changes[c] > 0:
                weights[c] = .275
    return weights


def simulate(dates, data, start, stop, rule, n=60, cost=.001, lag=0, matched=False):
    cash, peak, dd, fees = PRINCIPAL, 1.0, 0, 0
    units = dict.fromkeys(FUNDS, 0)
    receivable, curve, records, risk, bonds = [], [1.0], [], [], []
    adjust = {i+lag: i-1 for i in range(start, stop)
              if i == start or dates[i]//100 != dates[i-1]//100}
    for i in range(start,stop):
        day = dates[i]
        for c, held in units.items():
            _, _, _, distribution, pay = data[c][i]
            if held and distribution:
                receivable.append((pay, held*distribution))
        cash += sum(v for d,v in receivable if d <= day)
        receivable = [(d,v) for d,v in receivable if d > day]
        pending = sum(v for d,v in receivable)
        if i in adjust:
            signal = adjust[i]
            weights = targets(data, rule, signal, n)
            if matched:
                # Hold the same equity target weight entirely in 510300.
                equity_weight = sum(weights[c] for c in data if c != BOND)
                weights = {c: (equity_weight if c == '510300' else weights[BOND] if c == BOND else 0)
                           for c in data}
            opening = {c: data[c][i][0] for c in units}
            budget = cash+pending+sum(q*opening[c] for c,q in units.items())
            changes = {c: 100*math.floor(weights[c]*budget/(100*opening[c]))-q
                       for c,q in units.items()}
            for c in sorted(units,key=changes.get):
                delta = changes[c]
                if not delta:
                    continue
                value = delta*opening[c]
                fee = abs(value)*cost
                cash -= value+fee
                units[c] += delta
                fees += fee
                records.append([rule, STRATEGIES[rule][0],dates[signal],day,c,FUNDS[c],
                                weights[c],delta,opening[c],round(fee,6),units[c],round(cash,6)])
            if cash < -1e-6:
                raise ValueError("ETF组合出现透支")
        bond = units[BOND]*data[BOND][i][1]
        stocks = sum(q*data[c][i][1] for c,q in units.items() if c != BOND)
        equity = cash+stocks+bond+pending
        risk.append(stocks/equity)
        bonds.append(bond/equity)
        curve.append(equity/PRINCIPAL)
        peak = max(peak,curve[-1])
        dd = min(dd,curve[-1]/peak-1)
    return dict(curve=curve, weights=[0]+[round(x,6) for x in risk], pnl=curve[-1]-1, drawdown=dd, exposure=mean(risk),
                bonds=mean(bonds), orders=len(records), fees=fees/PRINCIPAL), records


def verify_ledger(dates, data, start, stop, rows, trades):
    """Independently mark every day from the emitted orders and distribution entitlements."""
    for r in rows:
        orders = [o for o in trades if o[0] == r['id']]
        cash = PRINCIPAL
        units = dict.fromkeys(FUNDS, 0)
        for t, i in enumerate(range(start, stop), 1):
            # Cash plus dividend receivables is the total non-security asset.
            cash += sum(units[c] * data[c][i][3] for c in units)
            for record in orders:
                if record[3] != dates[i]:
                    continue
                code = record[4]
                if record[2] >= dates[i] or record[8] != data[code][i][0] or record[7] % 100:
                    raise ValueError('ETF 成交时序、价格或数量异常')
                units[code] += record[7]
                cash -= record[7] * record[8]+record[9]
                if units[code] != record[10] or cash < -1e-4:
                    raise ValueError('ETF 持仓或现金异常')
            nav = (cash+sum(units[c]*data[c][i][1] for c in units))/PRINCIPAL
            if abs(nav-r['curve'][t])>1e-8:
                raise ValueError(f"{r['name']} 交易流水无法还原 {dates[i]} 净值")


def build(path, end, out):
    dates, data = panel(path, end)
    prior = []
    for year in [3,2,1,0]:
        start = bisect_right(dates,ymd(anniversary(end,year+1)))
        stop = bisect_right(dates,ymd(anniversary(end,year)))
        axis = dates[start-1:stop]
        rows, trades = [], []
        for rule, (name, memo) in STRATEGIES.items():
            stats, records = simulate(dates,data,start,stop,rule)
            row = dict(id=rule,name=name,memo=memo,candidate=rule!='fixed',**stats)
            if not year:
                trades.extend(records)
                row['equityControl']=simulate(dates,data,start,stop,rule,matched=True)[0]['pnl']
                for field,opt in [('double',dict(cost=.002)),('delay',dict(lag=1)),
                                  ('short',dict(n=40)),('long',dict(n=80))]:
                    row[field]=simulate(dates,data,start,stop,rule,**opt)[0]['pnl']
            row['excess'] = stats['pnl'] - (rows[0]['pnl'] if rows else stats['pnl'])
            rows.append(row)
        if year:
            prior.append(dict(axis=axis,rows=rows,bm=rows[0]['curve']))
    verify_ledger(dates, data, start, stop, rows, trades)
    for suffix, headers, lines in [
        ('trades',['策略ID','策略','信号日','交易日','代码','基金','目标权重','交易份额','开盘价','费用','交易后份额','交易后现金'],trades),
        ('nav',['日期']+[r['name'] for r in rows]+[r['name']+'权益仓位' for r in rows],
         zip(axis,*(r['curve'] for r in rows),*(r['weights'] for r in rows)))]:
        with (out/f'allocation-{suffix}.csv').open('w',encoding='utf-8-sig',newline='') as f:
            writer=csv.writer(f)
            writer.writerow(headers)
            writer.writerows(lines)
    report=dict(market='allocation',axis=axis,meta={'funds':FUNDS},rows=rows,benchmark='固定配置',
                bm=rows[0]['curve'],dd=rows[0]['drawdown'])
    return report, prior
