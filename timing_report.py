"""Prepare matched A-share timing comparisons and reconcile their trade records."""
import csv
import math
from collections import defaultdict
from statistics import mean


CASES = {'before': '原版', 'only': '仅择时', 'after': '择时加动态仓位', 'fixed': '等仓位对照'}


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
        for variant in variants.values():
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


def verify(panel, path):
    """Validate every signal-to-open lag, decision, round lot and terminal valuation."""
    axis = panel['axis']
    states = {s['date']: s for s in panel['timing']['states']}
    following = dict(zip(axis, axis[1:]))
    groups = defaultdict(list)
    with path.open(encoding='utf-8-sig', newline='') as stream:
        rows = csv.reader(stream)
        next(rows)
        for trade in rows:
            groups[trade[0], trade[14]].append(trade)
    for r, variants in cases(panel):
        for key, stats in variants.items():
            trades = groups.pop((r['id'], CASES[key]), [])
            for tr in trades:
                day, entry, exit_day = int(tr[2]), int(tr[4]), int(tr[8])
                s = states[day]
                fraction = {'before': 1, 'only': int(s['gate']), 'after': s['weight'],
                            'fixed': r['fixed']['fraction']}[key]
                if (following.get(day) != entry or not entry <= exit_day <= axis[-1]
                        or not fraction or abs(float(tr[15]) - fraction) > 1e-8
                        or float(tr[6]) <= 0 or float(tr[6]) % 100
                        or abs(float(tr[13]) - (float(tr[12])/float(tr[7])-1)) > 1e-6):
                    raise ValueError("成交与择时信号不一致 " + str(tr))
            pnl = sum(float(x[12])-float(x[7]) for x in trades) / 1_000_000
            closed = [x for x in trades if x[11] == '已平仓']
            wins = sum(float(x[12]) > float(x[7])+1e-7 for x in closed)
            if (len(trades) != stats['entered'] or abs(pnl-stats['pnl']) > 1e-7
                    or len(closed) != stats['closed'] or (not closed and stats['win'] is not None)
                    or (closed and not math.isclose(wins / len(closed), stats['win']))):
                raise ValueError("择时流水核验失败 " + r['name'] + CASES[key])
    if groups:
        raise ValueError("择时流水中存在未知策略")


def pct(value):
    return '' if value is None else f'{value:.6%}'


def points(value):
    return round(value * 100, 6)


def export(panel, directory):
    timing, axis, bm = panel['timing'], panel['axis'], panel['bm']
    verify(panel, directory / 'timing-trades.csv')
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
