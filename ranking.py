"""End-of-day review. The score never changes the XG signal set."""
import csv
import datetime as dt
import json
import statistics
import subprocess
import time
import zipfile
from collections import defaultdict

SOURCE = ('https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LICO_FN_CPD'
          '&columns=SECUCODE,BOARD_NAME,REPORTDATE,NOTICE_DATE,SECURITY_NAME_ABBR'
          '&pageSize=500&sortColumns=SECUCODE,REPORTDATE&sortTypes=1,-1'
          '&filter=(ISNEW%3D%221%22)&pageNumber=')


def industries(fetch, directory, date):
    dest = directory / ('industry-' + date + '.json')
    if dest.exists():
        return json.loads(dest.read_text())
    if date != dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime('%Y%m%d'):
        raise ValueError('历史日期缺少当时的行业快照')
    return download_industries(fetch, directory, date)


def download_industries(fetch, directory, date):
    """Reconstruction uses today's lookup, but only announcements through the close."""
    dest = directory / ('industry-' + date + '.json')
    if dest.exists():
        return json.loads(dest.read_text())
    rows = {}
    page = 1
    while True:
        payload = json.loads(fetch(SOURCE + str(page)))
        result = payload.get('result')
        if not result or not 1 <= result['pages'] <= 60:
            raise ValueError('行业接口异常')
        for r in result['data']:
            code = r['SECUCODE']
            board = r['BOARD_NAME']
            notice = (r['NOTICE_DATE'] or '')[:10].replace('-', '')
            if (code.endswith(('.SH', '.SZ')) and board and board != '-'
                    and notice and notice <= date and code[:6] not in rows):
                rows[code[:6]] = board
        if page >= result['pages']:
            break
        page += 1
        time.sleep(.15)
    if len(rows) < 4200:
        raise ValueError('行业数据覆盖不足')
    tmp = dest.with_suffix('.tmp')
    tmp.write_text(json.dumps(rows, ensure_ascii=False))
    tmp.replace(dest)
    return rows


def ramp(value, floor, ceiling):
    return max(0, min(1, (value - floor) / (ceiling - floor)))


def evaluate(row, bars, peers, market):
    """Percentages are in percentage points. Peer medians exclude the stock."""
    code, name, close, yellow, short, _, red, green = row
    d1, d5 = market['returns'][code]
    med1, med5 = (statistics.median(col) for col in zip(*peers))
    breadth = sum(x > 0 for x, _ in peers) / len(peers)
    _, o, h, low, _, volume, *_ = bars[-1]
    vr = volume / statistics.mean(b[5] for b in bars[-6:-1])
    strength = (close - low) / (h - low)
    edge = (close / short - 1) * 100
    stretch = (close / yellow - 1) * 100
    peak, dd = 0, 0
    for bar in bars[-20:]:
        peak = max(peak, bar[4])
        dd = max(dd, (1 - bar[4] / peak) * 100)
    flag = 'ST' in name.upper() or '退' in name
    recovery = red / green if green > 0 and red > 0 else None
    parts = [
        market['points'],
        8*ramp(med1, -1, 1) + 10*ramp(med5-market['b5'], -3, 3) + 7*breadth,
        8*ramp(d1-med1, -2, 3) + 12*ramp(d5-market['b5'], -5, 6),
        7*strength + 6*ramp(vr, .6, 1.8) + 6*ramp(recovery or 0, 2/3, 2) + 6*ramp(edge, -2, 2),
        8*(1-ramp(dd, 4, 16)) + 7*(1-ramp(stretch, 5, 18)),
    ]
    parts = [round(x, 1) for x in parts]
    score = round(max(0, sum(parts) - 20*flag), 1)
    risk = []
    if flag:
        risk.append('简称含风险标记，扣 20 分')
    if edge < 0:
        risk.append(f'收盘低于短期线 {-edge:.1f}%')
    if stretch > 10:
        risk.append(f'高于黄线 {stretch:.1f}%，留意回落')
    if dd > 10:
        risk.append(f'近 20 日最大回撤 {dd:.1f}%')
    if vr < 1:
        risk.append(f'成交量仅为此前五日均量的 {vr:.2f} 倍')
    if med5 < -2:
        risk.append(f'同行五日中位数 {med5:.2f}%，板块尚弱')
    if breadth < .4:
        risk.append(f'同行仅 {breadth:.0%} 上涨')
    if d5 < market['b5']:
        risk.append(f'五日跑输沪深 300 {market["b5"]-d5:.2f} 个百分点')
    if not risk:
        risk.append(f'距短期线 {edge:.1f}%，关注回踩时能否守住')
    return dict(score=score, parts=parts, peers=len(peers), med1=med1, med5=med5,
                breadth=breadth, d1=d1, d5=d5, volume=vr, strength=strength,
                edge=edge, dd=dd, stretch=stretch, recovery=recovery,
                risk='；'.join(risk))


def review(path, result, sectors, bar):
    date = int(result['date'])
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}

        def recent(name):
            return list(bar.iter_unpack(z.read(files[name])[-6*bar.size:]))

        idx = recent('sh000300.day')
        index_tail = [b[4]/100 for b in bar.iter_unpack(z.read(files['sh000300.day'])[-30*bar.size:])]
        dates = [b[0] for b in idx]
        if dates[-1] != date or idx[-1][4] != recent('sz399300.day')[-1][4]:
            raise ValueError('基准日期或收盘价不一致')

        def changes(b):
            return [(b[-1][4]/b[j][4]-1)*100 for j in (-2, 0)]

        b1, b5 = changes(idx)
        returns = {}
        groups = defaultdict(dict)
        for name in files:
            if not (name.startswith(('sh60', 'sh688', 'sz00', 'sz30')) and name.endswith('.day')):
                continue
            bars = recent(name)
            if [b[0] for b in bars] != dates or not all(b[6] and b[4] for b in bars):
                continue
            code = name[:-4]
            returns[code] = changes(bars)
            board = sectors.get(code[2:])
            if board:
                groups[board][code] = returns[code]
    count = len(returns)
    if count < 4000:
        raise ValueError('市场样本不足')
    breadth = sum(r[0] > 0 for r in returns.values()) / count
    market = dict(b1=b1, b5=b5, indexTail=index_tail, count=count, breadth=breadth, returns=returns,
                  points=5*ramp(b1, -1, 1)+5*ramp(b5, -3, 3)+5*breadth)
    ratings = {}
    for row in result['rows']:
        code = row[0]
        board = sectors.get(code[2:])
        peers = [r for c, r in groups[board].items() if c != code]
        if code not in returns or not board or len(peers) < 3 or not row[1]:
            continue
        ratings[code] = dict(board=board, **evaluate(row, result['charts'][code], peers, market))
    order = sorted(ratings, key=lambda c: (-ratings[c]['score'], c))
    for i, code in enumerate(order, 1):
        ratings[code]['rank'] = i
    market.pop('returns')
    return dict(market=market, ratings=ratings, order=order)


def subset(review_data, rows):
    codes = {r[0] for r in rows}
    order = [c for c in review_data['order'] if c in codes]
    ratings = {c: dict(review_data['ratings'][c], rank=i)
               for i, c in enumerate(order, 1)}
    return dict(market=review_data['market'], ratings=ratings, order=order)


def attach_all(path, results, directory, fetch, bar):
    # Evaluate each unique symbol once, with exactly the same peers and weights.
    try:
        sectors = industries(fetch, directory, results[0]['date'])
        rows = {r[0]: r for group in reversed(results) for r in group['rows']}
        charts = {c: data for group in results for c, data in group['charts'].items()}
        combined = review(path, dict(date=results[0]['date'], rows=list(rows.values()),
                                     charts=charts), sectors, bar)
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        print('评分不可用，保留原始选股：', exc)
        return
    for result in results:
        result['review'] = subset(combined, result['rows'])


def export(result, directory):
    review = result['review']
    names = {row[0]: row[1] for row in result['rows']}
    dest = directory / ('scores-' + result['date'] + '.csv')
    tmp = dest.with_suffix('.tmp')
    with tmp.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(['日期', '名次', '代码', '名称', '行业', '评分', '市场', '行业分',
                         '相对强度', '量价', '风险控制', '今日涨幅%', '同行中位数%',
                         '同行上涨占比%', '五日涨幅%', '同行五日中位数%', '沪深300五日%',
                         '量比', '风险提示'])
        for code in review['order']:
            r = review['ratings'][code]
            board = r['board']
            if board.startswith(('=', '+', '-', '@', '\t', '\r', '\n')):
                board = "'" + board
            writer.writerow([result['date'], r['rank'], code, names[code], board, r['score'],
                             *r['parts'], *[round(v, 3) for v in (
                                 r['d1'], r['med1'], r['breadth']*100, r['d5'], r['med5'],
                                 review['market']['b5'], r['volume'])], r['risk']])
    tmp.replace(dest)
