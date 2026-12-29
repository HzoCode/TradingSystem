"""Prepare matched A-share timing comparisons and reconcile their trade records."""
import csv
import math
from collections import defaultdict
from statistics import mean


CASES = {'before': '原版', 'only': '仅择时', 'after': '择时加动态仓位', 'fixed': '等仓位对照'}
ENTRY_CASES = {'before': '原版', 'only': '仅择时', 'after': '择时控仓', 'late': '择时控仓'}


def cases(panel):
    originals = {r['id']: r for r in panel['rows'] if not r['candidate']}
    rows = panel['timing']['rows']
    if len(originals) != 6 or [r['id'] for r in rows] != list(originals):
        raise ValueError("择时版本与原策略不匹配")
    for r in rows:
        yield r, {'before': originals[r['id']], **{k: r[k] for k in CASES if k != 'before'}}


def drawdown(curve):
    peak = curve[0]
    worst = 0
    for nav in curve:
        peak = max(peak, nav)
        worst = min(worst, nav / peak - 1)
    return worst


def enrich(panel, priors, sample_spreads):
    t, axis, bm = panel['timing'], panel['axis'], panel['bm']
    states = t['states']
    if ([s['date'] for s in states] != axis or t['allowed'] != sum(s['gate'] for s in states[:-1])
            or any(p['timing']['policy'] != t['policy'] for p in priors)):
        raise ValueError("择时历史不同步")
    t['lastEntry'] = max((day for day, s in zip(axis[1:], states) if s['gate']), default=None)
    t['volLimited'] = sum(s['gate'] and s['scale'] < 1 for s in states[:-1])
    for i, s in enumerate(states):
        if (not 0 <= s['weight'] <= 1 or s['gate'] != (s['weight'] > 0)
                or not math.isclose(s['close']/states[0]['close'], bm[i])):
            raise ValueError("仓位与指数异常")
    for r, variants in cases(panel):
        before, after = variants['before'], variants['after']
        if not (before['signals'] >= r['only']['signals'] == after['signals'] <= t['allowed']):
            raise ValueError('择时信号数量异常')
        r['prior'] = []
        for p in priors:
            alt = next(x for x in p['timing']['rows'] if x['id'] == r['id'])
            orig = next(x for x in p['rows'] if x['id'] == r['id'])
            r['prior'].append(dict(before=orig, only=alt['only'], after=alt['after'],
                                   allowed=p['timing']['allowed'], days=len(p['axis'])-1))
        r['gainRange'] = sample_spreads(after['curve'], before['curve'])
        scenarios = list(variants.values())
        if 'late' in r:
            scenarios.append(r['late'])
            if r['late']['signals'] != after['signals']:
                raise ValueError("早盘与尾盘必须使用同一批信号")
        for variant in scenarios:
            curve, weights = variant['curve'], variant['weights']
            variant['flatTail'] = len(weights)-1-next((i for i in range(len(weights)-1,0,-1)
                                                      if weights[i] > 0), 0)
            if (len(curve) != len(axis) or curve[0] != 1 or len(weights) != len(axis)
                    or any(not 0 <= w <= 1 for w in weights)
                    or abs(variant['exposure'] - mean(weights[1:])) > 1e-6
                    or abs(drawdown(curve) - variant['drawdown']) > 1e-9
                    or abs(curve[-1] - 1 - variant['pnl']) > 1e-9
                    or abs(curve[-1] - bm[-1] - variant['excess']) > 1e-9):
                raise ValueError("择时净值与统计不一致 " + r['name'])
            if 'batches' in variant:
                filled = [b['stake'] for b in variant['batches'] if b['bought']]
                variant['stakeStats'] = dict(count=len(filled), low=min(filled, default=None),
                                             high=max(filled, default=None), avg=mean(filled) if filled else None)


def reconcile_batches(panel, row, key, stats, trades):
    """Prove every cash outlay against its own fills and yesterday's NAV."""
    by_date = defaultdict(dict)
    for tr in trades:
        day, code = int(tr[4]), tr[3]
        if code in by_date[day] or abs(float(tr[5])*float(tr[6])*1.001 - float(tr[7])) > 1e-5:
            raise ValueError('重复买入或含费成本不匹配')
        by_date[day][code] = [float(tr[5]), int(tr[6]), float(tr[7]), int(tr[8]),
                              float(tr[9]), tr[11], float(tr[12]), float(tr[13])]
    batches = stats['batches']
    if len(batches) != len(panel['axis'])-1:
        raise ValueError('开仓批次与回测日历不一致')
    for i, b in enumerate(batches):
        day = panel['axis'][i+1]
        s = panel['timing']['states'][i]
        multiplier = {'before': 1, 'only': int(s['gate']), 'after': s['weight'], 'late': s['weight']}[key]
        cash = b['free']
        planned = cash * multiplier if b['candidates'] else 0
        fills = by_date.pop(day, {})
        spent = sum(v[2] for v in fills.values())
        previous = stats['curve'][i] * 1_000_000
        if (b['signal'] != s['date'] or b['date'] != day or b['sleeve'] != i%5+1
                or not 0 <= cash <= previous+1e-5 or abs(b['fraction']-multiplier) > 1e-9
                or abs(b['planned']-planned) > 1e-5 or abs(b['spent']-spent) > 1e-5
                or abs(b['priorCapital']-previous) > 1e-5 or abs(b['stake']-spent/previous) > 1e-9
                or len(b['candidates']) > 5 or b['candidates'] != row['after']['batches'][i]['candidates']
                or set(fills) != set(b['bought']) or not set(fills).issubset(b['candidates'])
                or any(v[2] > planned / len(b['candidates']) + 1e-5 for v in fills.values())):
            raise ValueError(f"当批预算与实际下单不一致 {row['name']} {day}")
        b['fills'] = fills
    if by_date:
        raise ValueError('存在未归属到开仓批次的交易')


def verify(panel, path):
    """Validate every signal-to-entry lag, decision, round lot and terminal valuation."""
    axis = panel['axis']
    states = {s['date']: s for s in panel['timing']['states']}
    following = dict(zip(axis, axis[1:]))
    groups = defaultdict(list)
    with path.open(encoding='utf-8-sig', newline='') as stream:
        rows = csv.reader(stream)
        next(rows)
        for trade in rows:
            groups[trade[0], trade[14]].append(trade)
    with_late = any('late' in r for r in panel['timing']['rows'])
    if with_late:
        with path.with_name('timing-close-trades.csv').open(encoding='utf-8-sig', newline='') as stream:
            rows = csv.reader(stream)
            next(rows)
            for trade in rows:
                groups[trade[0], '尾盘'].append(trade)
    for r, variants in cases(panel):
        if with_late:
            variants['late'] = r['late']
        for key, stats in variants.items():
            trades = groups.pop((r['id'], CASES.get(key, '尾盘')), [])
            for tr in trades:
                day, entry, exit_day = int(tr[2]), int(tr[4]), int(tr[8])
                s = states[day]
                fraction = {'before': 1, 'only': int(s['gate']), 'after': s['weight'], 'late': s['weight'],
                            'fixed': r['fixed']['fraction']}[key]
                if (following.get(day) != entry or not entry <= exit_day <= axis[-1]
                        or (tr[11] == '已平仓' and axis.index(exit_day) < axis.index(entry)+4)
                        or not fraction or (key != 'late' and abs(float(tr[15]) - fraction) > 1e-8)
                        or float(tr[6]) <= 0 or float(tr[6]) % 100
                        or abs(float(tr[13]) - (float(tr[12])/float(tr[7])-1)) > 1e-6):
                    raise ValueError("成交与择时信号不一致 " + str(tr))
            pnl = sum(float(x[12])-float(x[7]) for x in trades) / 1_000_000
            closed = [x for x in trades if x[11] == '已平仓']
            wins = sum(float(x[12]) > float(x[7])+1e-7 for x in closed)
            if (len(trades) != stats['entered'] or abs(pnl-stats['pnl']) > 1e-7
                    or len(closed) != stats['closed'] or (not closed and stats['win'] is not None)
                    or (closed and not math.isclose(wins / len(closed), stats['win']))):
                raise ValueError("择时流水核验失败 " + r['name'] + CASES.get(key, '尾盘'))
            if 'batches' in stats:
                reconcile_batches(panel, r, key, stats, trades)
    if groups:
        raise ValueError("择时流水中存在未知策略")


def pct(value):
    return '' if value is None else f'{value:.6%}'


def points(value):
    return round(value * 100, 6)


def export(panel, directory):
    timing, axis, bm = panel['timing'], panel['axis'], panel['bm']
    verify(panel, directory / 'timing-trades.csv')
    export_entries(panel, directory)
    with (directory / 'timing-summary.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        fields = ['净收益', '平仓胜率', '最大回撤', '超额(百分点)', '平均仓位', '平仓笔数',
                  '允许且有信号日数', '空仓日数', '同日同金额沪深300收益', '盈亏比', '费用/本金']
        writer.writerow(['策略', '首日', '最后日', '交易日数', '大盘允许开仓天数', '沪深300收益', '沪深300回撤',
                         *(case+label for case in CASES.values() for label in fields),
                         '收益变化(百分点)', '胜率变化(百分点)', '回撤改善(百分点)', '超额变化(百分点)',
                         '仅择时相对原版收益差(百分点)', '动态仓位相对仅择时收益差(百分点)',
                         '等仓位对照每批固定比例(事后)', '相对等仓位对照收益差(百分点)',
                         '原版双倍费用', '优化后双倍费用', '原版延后一天', '优化后延后一天',
                         '原版含税前现金分红', '优化后含税前现金分红',
                         '重采样收益变化低位(百分点)', '重采样收益变化高位(百分点)',
                         '最后允许开仓日', '波动降仓天数', '优化后期末连续空仓日数', '规则标识'])
        for r, variants in cases(panel):
            before, only, after, fixed = variants.values()
            writer.writerow([r['name'], axis[1], axis[-1], len(axis)-1, timing['allowed'], pct(bm[-1]-1), pct(panel['dd']),
                             *(v for x in variants.values() for v in
                               [pct(x['pnl']), pct(x['win']), pct(x['drawdown']), points(x['excess']),
                                pct(x['exposure']), x['closed'], x['signals'], x['weights'][1:].count(0),
                                pct(x['matched']), x['ratio'], pct(x['fees'])]),
                             *('' if before[k] is None or after[k] is None else points(after[k]-before[k])
                               for k in ('pnl', 'win', 'drawdown', 'excess')),
                             points(only['pnl']-before['pnl']), points(after['pnl']-only['pnl']),
                             pct(fixed['fraction']), points(after['pnl']-fixed['pnl']),
                             *(pct(x[k]) for k in ('double','delay','gross') for x in (before,after)),
                             *map(points, r['gainRange']), timing['lastEntry'], timing['volLimited'],
                             after['flatTail'], timing['policy']['id']])
    with (directory / 'timing-nav.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        lines = [(r['name']+CASES[k], x) for r, v in cases(panel) for k, x in v.items()]
        writer.writerow(['日期', '沪深300净值', *(name+col for name, _ in lines for col in ('净值','仓位(小数)'))])
        for i, day in enumerate(axis):
            writer.writerow([day, bm[i], *(v for _, x in lines for v in (x['curve'][i], x['weights'][i]))])
    with (directory / 'timing-market.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(['信号收盘日', '对应开仓日(末行待定)', '沪深300收盘', '20日均线', '60日均线',
                         '站上20日线家数', '有效股票', '广度', '20日年化波动率', '允许开仓', '基础比例',
                         '波动调整系数', '当批可用资金比例', '规则标识'])
        for i, s in enumerate(timing['states']):
            writer.writerow([s['date'], axis[i+1] if i+1 < len(axis) else '', s['close'], s['ma20'], s['ma60'],
                             s['above'], s['sample'], pct(s['breadth']), pct(s['vol']), int(s['gate']),
                             pct(s['budget']), s['scale'], pct(s['weight']), timing['policy']['id']])


def export_entries(panel, directory):
    with (directory/'timing-batches.csv').open('w', encoding='utf-8-sig', newline='') as f, \
            (directory/'timing-entry.csv').open('w', encoding='utf-8-sig', newline='') as summary:
        detail, totals = csv.writer(f), csv.writer(summary)
        detail.writerow(['策略','方案','次日买点','信号日','交易日','轮换资金序号','前收账户净值(元)',
                         '该批可用现金(元)','当批比例','计划预算(元)','单只预算(元)','候选代码','成交代码',
                         '含费投入(元)','新增投入占前收净值','当日退出前总仓位','收盘后净值(元)'])
        totals.writerow(['策略','方案','次日买点','区间开始','区间结束','净收益','平仓胜率','最大回撤',
                         '较沪深300超额(百分点)','平仓笔数','实际出手批次','平均单批投入占比','最小单批投入占比',
                         '最大单批投入占比','平均总仓位','同日同金额指数收益'])
        for r, variants in cases(panel):
            variants['late'] = r['late']
            for k, label in ENTRY_CASES.items():
                x = variants[k]
                stats = x['stakeStats']
                head = [r['name'], label, '收盘' if k == 'late' else '开盘']
                totals.writerow([*head,panel['axis'][1],panel['axis'][-1],pct(x['pnl']),pct(x['win']),
                                 pct(x['drawdown']),points(x['excess']),x['closed'],stats['count'],
                                 pct(stats['avg']),pct(stats['low']),pct(stats['high']),pct(x['exposure']),pct(x['matched'])])
                for i,b in enumerate(x['batches'], 1):
                    detail.writerow([*head,b['signal'],b['date'],b['sleeve'],round(b['priorCapital'],2),
                                     round(b['free'],2),pct(b['fraction']),round(b['planned'],2),
                                     round(b['planned']/max(1,len(b['candidates'])),2),
                                     ' '.join(b['candidates']),' '.join(b['bought']),round(b['spent'],2),
                                     pct(b['stake']),pct(x['weights'][i]),round(x['curve'][i]*1_000_000,2)])
