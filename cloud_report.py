"""Create an offline dashboard and a private summary from a validated scan."""
import html
import json
import re
import shutil
from pathlib import Path

from cloud_archive import RULES, folder, csv_rows, read_json

ROOT = Path(__file__).resolve().parent
PERIODS = (1, 3, 5, 10, 20, 30)


def read_snapshot(root):
    # Read JSON, never execute the generated JS in the job that publishes results.
    raw = (root / 'latest.js').read_text(encoding='utf-8')
    values = {}
    for name in ('dailyScan', 'tracking', 'noteScans'):
        start = 'window.' + name + '='
        if not raw.startswith(start):
            raise ValueError('无法解析当日快照')
        values[name], pos = json.JSONDecoder().raw_decode(raw, len(start))
        if raw[pos:pos+1] != ';':
            raise ValueError('快照格式错误')
        raw = raw[pos+1:].lstrip()
    groups = {'base': {'scan': values['dailyScan'], 'report': values['tracking']},
              **values['noteScans']}
    if raw or set(groups) != set(RULES):
        raise ValueError('未生成完整的六策略快照')
    return groups


def parse_snapshot(root, date, scan_date=None):
    groups = read_snapshot(root)
    scan_date = scan_date or date
    for key, group in groups.items():
        scan, report = group['scan'], group['report']
        if scan['id'] != key or scan['date'] != scan_date or report['date'] != date:
            raise ValueError('日线、选股、跟踪日期不一致')
        if 'review' not in scan or report['groups']['replay']:
            raise ValueError('缺少正式评分或混入了历史重建')
        base = folder(root, key)
        if len(scan['rows']) != len(csv_rows(base / (scan_date+'.csv'))):
            raise ValueError('信号数量与归档不符')
        observed = sorted(x['date'] for x in report['top5'])
        if observed != sorted(p.stem[5:] for p in base.glob('top5-????????.json')):
            raise ValueError('历史冻结批次不完整')
        for batch in report['top5']:
            freeze = read_json(base / ('top5-' + batch['date'] + '.json'))
            picks = [{k: el[k] for k in ('code','name','close','score')} for el in batch['picks']]
            if picks != freeze['picks'] or batch['poolSize'] != len(freeze['pool']):
                raise ValueError('跟踪名单与原始冻结记录不一致')
        for name in ('tracking', 'tracking-open', 'tracking-close'):
            if len(csv_rows(base / (name+'.csv'))) != len(report['groups']['live']):
                raise ValueError('逐笔跟踪缺失')
    expected = sum(max(1,len(b['dates'])) for g in groups.values() for b in g['report']['top5'])
    if len(csv_rows(root/'top1-live.csv')) != expected or len(csv_rows(root/'top1-entry.csv')) != expected*2:
        raise ValueError('TOP 1 收益跟踪不完整')
    return groups


def clean(value):
    return html.escape(str(value)).replace('|', r'\|').replace('\n', ' ').replace('\r', ' ')


def pct(value):
    return '缺行情' if value is None else f'{value:+.2%}'


def gap(x, y):
    return '—' if x is None or y is None else f'{(x-y)*100:+.2f}'


def summary(groups, verify_only, recovered=False):
    s = groups['base']['scan']
    market, t = s['review']['market'], s['timing']
    status = '补算观察 · 与正式收益分开' if recovered else '盘后正式观察'
    if verify_only:
        status += ' · 只读核验'
    action = '允许按比例开仓' if t['gate'] else '暂停新开仓'
    lines = [f"# {s['date']} · A 股六策略 · {status}", '',
             f"**{action} · 新开仓占轮换批次现金 {t['weight']:.2%}**", '',
             f"沪深 300 收于 {t['close']:.2f}，当日 {market['b1']:+.2f}%，60 日均线 {t['ma60']:.2f}。"
             f"站上 20 日线的股票占 {t['breadth']:.2%}（{t['above']}/{t['sample']}），"
             f"年化波动 {t['vol']:.2%}。已有持仓按原规则处理。", '',
             "评分榜独立跟踪，择时只约束流动性前五的模拟新开仓。本报告不执行交易。"]
    for group in groups.values():
        scan, report = group['scan'], group['report']
        rows = {r[0]:r for r in scan['rows']}
        scored = scan['review']['order']
        lines.extend(['', f"## {scan['name']} · 入选 {len(rows)} 只，已评分 {len(scored)} 只", '',
                      '|排名|股票|行业|收盘|评分|当日涨跌 / 同业中位数|量比|风险提示|',
                      '|---|---|---|---:|---:|---:|---:|---|'])
        for rank, code in enumerate(scored[:5], 1):
            r = scan['review']['ratings'][code]
            lines.append(f"|TOP {rank}|{code} {clean(rows[code][1])}|{clean(r['board'])}|"
                         f"{rows[code][2]:.2f}|{r['score']:.1f}|{r['d1']:+.2f}% / {r['med1']:+.2f}%|"
                         f"{r['volume']:.2f}|{clean(r['risk'])}|")
        if not scored:
            lines.append('|—|今日无入选|—|—|—|—|—|—|')
        lines.extend(['', '今天达到各观察期的 TOP 1 收益，按入选日收盘价起算。领先幅度单位为百分点。', '',
                      '|周期|信号日|第一名|TOP 1|TOP 5|全部|沪深 300|领先前五 / 全部 / 指数|',
                      '|---|---|---|---:|---:|---:|---:|---:|'])
        for n in PERIODS:
            found = next((b for b in report['top5'] if len(b['dates']) == n and b['dates'][-1] == s['date']), None)
            if not found:
                lines.append(f'|T+{n}|未到期或无对应批次|—|—|—|—|—|—|')
                continue
            leader = found['picks'][0]
            x = leader['returns'][-1]
            other = [found[k][-1] for k in ('mean','poolMean','index')]
            data = '|'.join(map(pct,[x]+other))
            gaps = ' / '.join(gap(x, y) for y in other)
            lines.append(f"|T+{n}|{found['date']}|{clean(leader['name'])}|{data}|{gaps}|")
        lines.extend(['', '全部入选逐笔统计，按次日开盘假设买入。T+1 为浮盈亏，暂不统计胜率。', '',
                      '|周期|有效|未到期|缺行情|均值|胜率|最深回撤|',
                      '|---|---:|---:|---:|---:|---:|---:|'])
        for n, st in zip(report['periods'],report['execution']['open']['stats']['live']):
            show = lambda k: '—' if st[k] is None else f'{st[k]:.2%}'
            lines.append(f"|T+{n}|{st['n']}|{st['pending']}|{st['gaps']}|{show('mean')}|{show('win')}|{show('worst')}|")
    return '\n'.join(lines)+'\n'


def export_dashboard(root, dest, groups, verify_only, extra=None):
    dest.mkdir(parents=True, exist_ok=True)
    date = groups['base']['scan']['date']
    current = groups['base']['report']['date']
    recovered = current != date
    if recovered:
        # Display the reconstructed screen and the already frozen cohorts' returns.
        headline = {k:dict(scan=g['scan'],report=groups[k]['report']) for k,g in extra.items()}
        content = summary(headline, verify_only, True)
        content = content.replace('评分榜独立跟踪，','本页当日排名为补算。收益表只统计此前正式入选的批次，补算收益请在界面单独查看。')
    else:
        content = summary(groups, verify_only)
    if extra:
        content += f"\n\n补算批次独立跟踪，最新补算日 {extra['base']['scan']['date']}。数据截至 {current}。\n"
    (dest / 'report.md').write_text(content, encoding='utf-8')
    page = (ROOT/'index.html').read_text(encoding='utf-8')
    # Package daily data only. The full local research history is outside this export.
    page = re.sub(r'  <script src="results/(?!(?:latest|recovered)\.js)[\w-]+\.js"></script>\n','',page)
    page = page.replace('<main></main>', '<main></main>\n  <script>if(!location.hash) location.hash="scan";</script>')
    (dest/'index.html').write_text(page,encoding='utf-8')
    for name in re.findall(r'(?:src|href)="([\w.-]+\.(?:css|js))"',page):
        shutil.copyfile(ROOT/name, dest/name)
    out = dest/'results'
    export_tables(root,out,date)
    if (root/'recovered.js').exists():
        shutil.copyfile(root/'recovered.js',out/'recovered.js')
    else:
        (out/'recovered.js').write_text('window.recovered=null;')
    if extra:
        export_tables(root/'recovered',out/'recovered',extra['base']['scan']['date'])
        for k in RULES:
            for file in folder(root/'recovered',k).glob('????????.csv'):
                if file.stem.isdecimal():
                    shutil.copyfile(file,folder(out/'recovered',k)/file.name)


def export_tables(root,out,date):
    out.mkdir()
    for name in ('latest.js','top1-live.csv','top1-entry.csv'):
        shutil.copyfile(root/name,out/name)
    for key in RULES:
        folder(out,key).mkdir(exist_ok=True)
        for name in ('tracking.csv','tracking-open.csv','tracking-close.csv','top5.csv',
                     f'scores-{date}.csv',date+'.csv'):
            path = folder(root,key)/name
            if name == 'top5.csv' and not path.exists():
                continue
            shutil.copyfile(path,folder(out,key)/name)
