"""Immutable daily picks, trailing references and subsequent close-to-close paths."""
import csv
import datetime as dt
import json
import statistics
import zipfile
from bisect import bisect_right
from tracking import ENTRY_LABELS, entry_path

START = '20261228'
WINDOW = 30


def freeze(directory, today):
    day = today['date']
    review = today.get('review')
    if day < START or not review or not review['order']:
        return
    dest = directory / f'top5-{day}.json'
    if dest.exists():
        return
    rows = {r[0]: r for r in today['rows']}
    picks = [dict(code=c, name=rows[c][1], close=rows[c][2],
                  score=review['ratings'][c]['score']) for c in review['order'][:5]]
    record = dict(date=day, picks=picks, pool={c: r[2] for c, r in rows.items()})
    with dest.open('x', encoding='utf8') as stream:
        json.dump(record, stream, ensure_ascii=False)


def gain(base, price):
    return price / base - 1 if price and base else None


def cohort(record, days, benchmark, prices):
    day = int(record['date'])
    i = bisect_right(days, day) - 1
    if i < WINDOW or days[i] != day:
        raise ValueError('TOP 5 交易日历不完整')
    cutoff = dt.datetime.strptime(str(day), '%Y%m%d') - dt.timedelta(days=30)
    starts = [days[bisect_right(days, int(cutoff.strftime('%Y%m%d'))) - 1], days[i-WINDOW]]
    future = days[i+1:i+1+WINDOW]
    paths = {}
    for code, close in record['pool'].items():
        series = prices.get(code, {})
        paths[code] = [gain(round(close*100), series.get(d)) for d in future]
    picks = record['picks']
    for stock in picks:
        c = stock['code']
        stock['past'] = [gain(prices.get(c, {}).get(d), round(stock['close']*100)) for d in starts]
        stock['returns'] = paths[c]
    def average(values):
        return statistics.mean(values) if all(x is not None for x in values) else None
    record.update(starts=list(map(str, starts)), dates=list(map(str, future)),
                  past=[average([s['past'][k] for s in picks]) for k in range(2)],
                  pastIndex=[gain(benchmark[d], benchmark[day]) for d in starts],
                  index=[gain(benchmark[day], benchmark[d]) for d in future],
                  mean=[average([s['returns'][k] for s in picks]) for k in range(len(future))],
                  poolMean=[], poolN=[])
    for k in range(len(future)):
        valid = [p[k] for p in paths.values() if p[k] is not None]
        record['poolN'].append(len(valid))
        record['poolMean'].append(average(valid) if valid else None)
    record['poolSize'] = len(record.pop('pool'))
    return record


def entry_comparison(record, pool, mode, prices, opens, benchmark, index_opens):
    """Hold the original ranks fixed. Compare starting prices, not portfolio fills."""
    future = list(map(int, record['dates']))
    first = future[0] if future else None
    index_price = (index_opens if mode == 'open' else benchmark).get(first)
    paths = {}
    for c in pool:
        series = prices.get(c, {})
        price, observations = entry_path(mode, opens.get(c, {}).get(first),
                                         [series.get(d) for d in future])
        paths[c] = dict(entryPrice=price, returns=[
            v[0] if isinstance(v, list) else None for v in observations])
    picks = [paths[p['code']] for p in record['picks']]
    top, all_mean, counts = [], [], []
    for i in range(len(future)):
        selected = [p['returns'][i] for p in picks]
        top.append(statistics.mean(selected) if None not in selected else None)
        values = [p['returns'][i] for p in paths.values() if p['returns'][i] is not None]
        counts.append(len(values))
        all_mean.append(statistics.mean(values) if values else None)
    return dict(picks=picks, mean=top, poolMean=all_mean, poolN=counts,
                index=[gain(index_price, benchmark[d]) for d in future])


def build(path, directory, today, bar, timing_dir=None):
    freeze(directory, today)
    entries = [json.loads(f.read_text(encoding='utf8')) for f in
               sorted(directory.glob('top5-????????.json'), reverse=True)
               if START <= f.stem[5:] <= today['date']]
    if not entries:
        return []
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}
        def read(code, since=0):
            entry = files.get(code+'.day')
            closes, opens = {}, {}
            if entry:
                for b in bar.iter_unpack(z.read(entry)):
                    if b[6] and since <= b[0] <= int(today['date']):
                        closes[b[0]], opens[b[0]] = b[4], b[1]
            return closes, opens
        benchmark, index_opens = read('sh000300')
        days = sorted(benchmark)
        if days[-1] != int(today['date']) or days[-61:] != sorted(read('sh000001')[0])[-61:]:
            raise ValueError('TOP 5 基准日期不一致')
        start = days[max(0, bisect_right(days, int(entries[-1]['date'])) - 1 - WINDOW)]
        prices, opens = {}, {}
        for c in {c for entry in entries for c in entry['pool']}:
            prices[c], opens[c] = read(c, start)
        for entry in entries:
            pool = entry['pool']
            cohort(entry, days, benchmark, prices)
            entry['execution'] = {mode: entry_comparison(
                entry, pool, mode, prices, opens, benchmark, index_opens) for mode in ENTRY_LABELS}
            if timing_dir:
                source = timing_dir / (entry['date'] + '.json')
                if source.exists():
                    state = json.loads(source.read_text(encoding='utf8'))['decision']
                    if str(state['date']) != entry['date']:
                        raise ValueError('择时记录日期与入选日不一致')
                    entry['gate'] = state['gate']
    export(directory, entries)
    print('TOP 5 批次', len(entries), '最近入选日', entries[0]['date'],
          '已观察交易日', len(entries[0]['dates']))
    return entries


def export(directory, entries):
    tmp = directory / 'top5.tmp'
    def fmt(x):
        return '缺行情' if x is None else f'{x:.5%}'
    with tmp.open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['入选日','名次','代码','名称','评分','入选价','入选前30自然日',
                         '入选前30交易日','已观察交易日','观察截至'] +
                        [f'T+{n}' for n in range(1, WINDOW+1)])
        for entry in entries:
            n = len(entry['dates'])
            def write(info, past, path):
                writer.writerow([entry['date'], *info, *map(fmt, past), n,
                                 entry['dates'][-1] if n else entry['date'],
                                 *map(fmt, path), *(['未到期']*(WINDOW-n))])
            for rank, s in enumerate(entry['picks'], 1):
                write([rank,s['code'],s['name'],s['score'],s['close']], s['past'], s['returns'])
            write(['','','TOP 5 等权','',''], entry['past'], entry['mean'])
            write(['','','沪深 300','',''], entry['pastIndex'], entry['index'])
            writer.writerow([entry['date'],'','','全部入选等权','','','','',n,
                             entry['dates'][-1] if n else entry['date'],
                             *map(fmt, entry['poolMean']), *(['未到期']*(WINDOW-n))])
    tmp.replace(directory / 'top5.csv')


def export_leaders(directory, bundles):
    """One line per frozen strategy/date/observation. No historical estimates."""
    dest = directory / 'top1-live.csv'
    tmp = dest.with_suffix('.tmp')
    def fmt(x):
        return '缺行情' if x is None else f'{x:.6%}'

    with tmp.open('w', encoding='utf-8-sig', newline='') as stream:
        w = csv.writer(stream)
        w.writerow(['策略','入选日','第一名代码','名称','评分','入选价','前五实际只数','入选总数',
                    '观察日','交易日进度','TOP 1','TOP 5等权','全部入选等权','沪深300',
                    '领先TOP 5(百分点)','领先全部(百分点)','领先沪深300(百分点)','全部有效数'])
        for group in bundles.values():
            for b in group['report']['top5']:
                leader = b['picks'][0]
                base = [group['scan']['name'], b['date'], leader['code'], leader['name'],
                        leader['score'], leader['close'], len(b['picks']), b['poolSize']]
                if not b['dates']:
                    w.writerow(base+[b['date'], 'T+0']+['未到期']*7+[''])
                for i, d in enumerate(b['dates']):
                    first = leader['returns'][i]
                    others = [b['mean'][i], b['poolMean'][i], b['index'][i]]
                    gaps = ['缺行情' if first is None or v is None else round(100*(first-v),6)
                            for v in others]
                    w.writerow(base+[d, f'T+{i+1}', fmt(first), *map(fmt,others), *gaps, b['poolN'][i]])
    tmp.replace(dest)


def export_entries(directory, bundles):
    """Keep the original close-to-close export intact for prior observations."""
    dest = directory / 'top1-entry.csv'
    tmp = dest.with_suffix('.tmp')
    with tmp.open('w', encoding='utf-8-sig', newline='') as stream:
        w = csv.writer(stream)
        w.writerow(['策略', '入选日', '择时', '假设买点', '买入日', '第一名代码', '名称',
                    '第一名买入价', '观察日', '进度', '口径', 'TOP 1', 'TOP 5等权',
                    '全部入选等权', '沪深300', '超额对沪深300(百分点)', '全部有效数', '入选总数'])
        for group in bundles.values():
            for b in group['report']['top5']:
                leader = b['picks'][0]
                gate = {True: '允许开仓', False: '暂停新开仓', None: '无记录'}[b.get('gate')]
                for mode, data in b['execution'].items():
                    first = data['picks'][0]
                    base = [group['scan']['name'], b['date'], gate, ENTRY_LABELS[mode],
                            b['dates'][0] if b['dates'] else '', leader['code'], leader['name'],
                            first['entryPrice']]
                    if not b['dates']:
                        w.writerow(base + ['', 'T+0'] + ['未到期'] * 6 + ['', b['poolSize']])
                    for i, day in enumerate(b['dates']):
                        values = [first['returns'][i], data['mean'][i], data['poolMean'][i],
                                  data['index'][i]]
                        extra = (round((values[0]-values[-1])*100, 6)
                                 if None not in (values[0], values[-1]) else '缺行情')
                        w.writerow(base + [day, f'T+{i+1}', '假设卖出净收益' if i else '仅浮盈亏'] +
                                   ['缺行情' if v is None else f'{v:.6%}' for v in values] +
                                   [extra, data['poolN'][i], b['poolSize']])
    tmp.replace(dest)
