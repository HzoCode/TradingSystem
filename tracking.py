"""Measure each signal against exchange sessions, keeping replays separate."""
import csv
import json
import zipfile
from bisect import bisect_right
from collections import defaultdict
from pathlib import Path

PERIODS = (1, 3, 5, 10, 20)


def measure(base, closes):
    peak = base
    worst = 0
    out = []
    missing = False
    for i in range(1, 21):
        if i > len(closes):
            if i in PERIODS:
                out.append(None)
            continue
        price = closes[i - 1]
        if not price:
            missing = True
        if not missing:
            peak = max(peak, price)
            worst = min(worst, price / peak - 1)
        if i in PERIODS:
            out.append('gap' if missing else [price / base - 1, worst])
    return out


def summarize(rows):
    stats = []
    for j in range(len(PERIODS)):
        values = [r[4][j] for r in rows]
        valid = [v for v in values if isinstance(v, list)]
        n = len(valid)
        stats.append(dict(n=n, pending=values.count(None), gaps=values.count('gap'),
                          mean=sum(x for x, _ in valid) / n if n else None,
                          win=sum(x > 0 for x, _ in valid) / n if n else None,
                          worst=min((d for _, d in valid), default=None)))
    return stats


def build(path, directory, today, replay_days, bar, symbol, signal):
    date = int(today['date'])
    live = {}
    for f in directory.glob('[0-9]' * 8 + '.csv'):
        if int(f.stem) >= date:
            continue
        with f.open(encoding='utf-8-sig', newline='') as stream:
            live[int(f.stem)] = list(csv.reader(stream))[1:]
    live[date] = today['rows']
    archive = directory / 'replay.json'
    replay = json.loads(archive.read_text()) if archive.exists() else {}
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}
        calendars = [[b[0] for b in bar.iter_unpack(z.read(files[idx])) if b[0] <= date]
                     for idx in ('sh000001.day', 'sz399001.day')]
        calendar = calendars[0]
        if calendar[-1] != date or calendar[-max(30, replay_days + 1):] != calendars[1][-max(30, replay_days + 1):]:
            raise ValueError('沪深交易日历不一致')
        if replay_days:
            replay = {str(d): [] for d in calendar[-replay_days-1:-1] if d not in live}
            for name, entry in files.items():
                m = symbol.fullmatch(name)
                if not m:
                    continue
                bars = list(bar.iter_unpack(z.read(entry)[-bar.size * (600 + replay_days):]))
                dates = [b[0] for b in bars]
                for day, hits in replay.items():
                    stop = bisect_right(dates, int(day))
                    if not stop or dates[stop-1] != int(day) or not bars[stop-1][6]:
                        continue
                    values = signal([b for b in bars[max(0, stop-600):stop] if b[6]])
                    if values:
                        hits.append([m[1], '', values[0]])
            tmp = archive.with_suffix('.tmp')
            tmp.write_text(json.dumps(replay))
            tmp.replace(archive)
        groups = {'live': [], 'replay': []}
        tasks = defaultdict(list)
        for group, batches in [('live', live), ('replay', replay)]:
            for day, hits in batches.items():
                day = int(day)
                if day > date or (group == 'replay' and day in live):
                    continue
                start = bisect_right(calendar, day)
                if not start or calendar[start - 1] != day:
                    raise ValueError(f'信号日期不在交易日历中 {day}')
                seen = set()
                for code, label, close, *_ in hits:
                    if code in seen or not symbol.fullmatch(code + '.day') or float(close) <= 0:
                        raise ValueError(f'异常信号 {day} {code}')
                    seen.add(code)
                    tasks[code].append((group, day, label, float(close), calendar[start:start+20]))
        for code, items in tasks.items():
            entry = files.get(code + '.day')
            prices = {b[0]: b[4] for b in bar.iter_unpack(z.read(entry)) if b[6]} if entry else {}
            for group, day, label, base, sessions in items:
                metrics = measure(round(base * 100), [prices.get(d) for d in sessions])
                groups[group].append([str(day), code, label, base, metrics])
    for rows in groups.values():
        rows.sort(key=lambda r: (-int(r[0]), r[1]))
    return dict(periods=PERIODS, date=str(date), groups=groups,
                stats={k: summarize(v) for k, v in groups.items()})


def export(report, directory):
    tmp = directory / 'tracking.tmp'
    with tmp.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(['来源', '信号日', '代码', '简称', '入选收盘'] +
                        [f'T+{n}{key}' for n in PERIODS for key in ('收益率', '最大回撤')])
        for group, rows in report['groups'].items():
            for day, code, label, base, metrics in rows:
                fields = []
                for v in metrics:
                    fields.extend([f'{x:.6%}' for x in v] if isinstance(v, list)
                                  else ['缺行情' if v else '未到期'] * 2)
                writer.writerow(['历史回放' if group == 'replay' else '每日选股',
                                 day, code, label, base, *fields])
    tmp.replace(directory / 'tracking.csv')
    print('信号跟踪', report['date'], report['stats']['live'])
