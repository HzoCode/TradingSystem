"""盘后筛选。使用标准库、Node.js 和 curl，按通达信原始日线计算。"""
import argparse
import tracking
import market
import ranking
import topfive
import csv
import datetime as dt
import json
import re
import struct
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BASE = 'https://data.tdx.com.cn/vipdoc/'
BAR = struct.Struct('<5If2I')
SYMBOL = re.compile(r'(sh60\d{4}|sz(?:00|30)\d{4})\.day$')
CST = dt.timezone(dt.timedelta(hours=8))


def matches(yellow, short, dif, o, h, low, c, bricks):
    before, yesterday, today = bricks
    red, green = today - yesterday, before - yesterday
    return (green > 0 and red > 0 and red >= green * 2 / 3
            and c >= yellow and short > yellow and dif >= 0
            and h > low and h - max(o, c) <= (h - low) / 2
            and min(o, c) - low <= (h - low) / 2)


def signal(bars):
    if len(bars) < 114:
        return
    _, o, h, low, c, _, vol, _ = bars[-1]
    if vol <= 0 or h <= low:
        return
    # Prices in cents. Seed recursive averages with the first valid observation.
    yellow = sum(sum(b[4] for b in bars[-n:]) / n for n in (14, 28, 57, 114)) / 4
    if c < yellow:
        return
    e10 = short = fast = slow = bars[0][4]
    for bar in bars[1:]:
        price = bar[4]
        e10 += (price - e10) * 2 / 11
        short += (e10 - short) * 2 / 11
        fast += (price - fast) * 2 / 13
        slow += (price - slow) * 2 / 27
    dif = fast - slow
    if short <= yellow or dif < 0:
        return
    a = b = d = None
    bricks = []
    for i, bar in enumerate(bars):
        window = bars[max(0, i - 3):i + 1]
        top = max(x[2] for x in window)
        bottom = min(x[3] for x in window)
        if top == bottom:
            # Undefined oscillator input: retain last SMA state.
            if bricks:
                bricks.append(bricks[-1])
            continue
        v1 = (top - bar[4]) / (top - bottom) * 100 - 90
        v3 = (bar[4] - bottom) / (top - bottom) * 100
        a = v1 if a is None else (v1 + 3 * a) / 4
        b = v3 if b is None else (v3 + 5 * b) / 6
        d = b if d is None else (b + 5 * d) / 6
        bricks.append(max(0, (d + 100) - (a + 100) - 4))
    if len(bricks) >= 3 and matches(yellow, short, dif, o, h, low, c, bricks[-3:]):
        return [c / 100, round(yellow / 100, 4), round(short / 100, 4),
                round(dif / 100, 6), round(bricks[-1] - bricks[-2], 4),
                round(bricks[-3] - bricks[-2], 4)]


def chart_bars(bars):
    """Last 30 traded sessions. Warm up both strategy lines before slicing."""
    chart = []
    ema = short = bars[0][4]
    for i, (day, o, h, low, close, _, volume, _) in enumerate(bars):
        ema += (close - ema) * 2 / 11
        short += (ema - short) * 2 / 11
        if i < len(bars) - 30:
            continue
        yellow = None
        if i >= 113:
            yellow = round(sum(sum(b[4] for b in bars[i+1-n:i+1]) / n
                               for n in (14, 28, 57, 114)) / 400, 4)
        chart.append([str(day), o / 100, h / 100, low / 100, close / 100,
                      volume, yellow, round(short / 100, 4), bars[i-1][4] / 100 if i else None])
    return chart


def scan(path, date):
    charts = {}
    results = []
    counts = {'60': 0, '00': 0, '30': 0}
    eligible = 0
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}
        for index in ('sh000001.day', 'sz399001.day'):
            if BAR.unpack(z.read(files[index])[-32:])[0] != date:
                raise ValueError('沪深指数日期与目标日期不符，未更新')
        for name, path in sorted(files.items()):
            m = SYMBOL.fullmatch(name)
            if not m:
                continue
            raw = z.read(path)
            if not raw:
                continue
            last = BAR.unpack(raw[-32:])
            if last[0] != date or not last[6]:
                continue
            symbol = m[1]
            counts[symbol[2:4]] += 1
            # 600 bars allow > 40 slow EMA time constants of warm-up.
            bars = [b for b in BAR.iter_unpack(raw[-600 * 32:]) if b[6]]
            if len(bars) < 114:
                continue
            eligible += 1
            values = signal(bars)
            if values:
                results.append([symbol, '', *values])
                charts[symbol] = chart_bars(bars)
    if min(counts.values()) < 500 or sum(counts.values()) < 4000:
        raise ValueError(f'行情覆盖异常 {counts}，未发布结果')
    return dict(date=str(date), counts=counts, eligible=eligible, rows=results, charts=charts)


def fetch(url, output=None):
    args = ['curl', '-fsSL', '--connect-timeout', '12', '--max-time',
            '360' if output else '20', '--retry', '2']
    if output:
        args.extend(['-o', str(output)])
    return subprocess.check_output(args + [url])


def add_names(rows):
    for start in range(0, len(rows), 60):
        batch = rows[start:start + 60]
        try:
            text = fetch('https://qt.gtimg.cn/q=' + ','.join(r[0] for r in batch))
        except subprocess.CalledProcessError:
            continue
        names = dict(re.findall(r'v_(\w+)="\d+~([^~]+)~', text.decode('gb18030', 'replace')))
        for r in batch:
            label = names.get(r[0], '')
            if not label.startswith(('=', '+', '-', '@', '\t', '\r', '\n')):
                r[1] = label


def publish(result, directory, report):
    directory.mkdir(exist_ok=True)
    date = result['date']
    dest = directory / (date + '.csv')
    with dest.with_suffix('.tmp').open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['代码', '名称', '收盘', '黄线', '短期线', 'DIF', '红柱高度', '绿柱高度'])
        writer.writerows(result['rows'])
    dest.with_suffix('.tmp').replace(dest)
    tracking.export(report, directory)
    if 'review' in result:
        ranking.export(result, directory)
    top = result.get('review', {}).get('order', [])[:5]
    print(date, result['name'], '命中', len(result['rows']), 'TOP 5', top)


def prepare(path, primary, directory):
    snapshot = json.loads(subprocess.check_output(['node', str(ROOT / 'daily-notes.cjs')]))
    if snapshot['date'] != primary['date']:
        raise ValueError('策略与日线快照日期不符')
    if str(snapshot['timing']['date']) != primary['date']:
        raise ValueError('择时与选股日期不一致')
    primary.update(id='base', name='知行砖型反转', timing=snapshot['timing'])
    groups = [primary]
    charts = primary['charts'].copy()
    names = {}
    with zipfile.ZipFile(path) as z:
        files = {n.replace(chr(92), '/').split('/')[-1]: n for n in z.namelist()}
        for group in snapshot['strategies']:
            group.update(date=primary['date'], counts=primary['counts'],
                         eligible=primary['eligible'], charts={})
            for row in group['rows']:
                code = row[0]
                if code not in charts:
                    raw = z.read(files[code + '.day'])
                    bars = [b for b in BAR.iter_unpack(raw[-600 * BAR.size:]) if b[6]]
                    charts[code] = chart_bars(bars)
                group['charts'][code] = charts[code]
            groups.append(group)
    for result in groups:
        folder = directory if result is primary else directory / result['id']
        folder.mkdir(exist_ok=True)
        dest = folder / (result['date'] + '.csv')
        if dest.exists():
            with dest.open(encoding='utf-8-sig', newline='') as f:
                saved = list(csv.reader(f))[1:]
            if [(r[0], float(r[2])) for r in saved] != [(r[0], r[2]) for r in result['rows']]:
                raise ValueError(f'{dest} 同日信号与归档不一致，请检查策略版本')
            names.update({r[0]: r[1] for r in saved if r[1]})
    missing = [[code, ''] for code in charts if code not in names]
    add_names(missing)
    names.update(missing)
    for result in groups:
        for row in result['rows']:
            row[1] = names[row[0]]
    return groups


def process(path, date, replay_days, recover=False):
    primary = scan(path, date)
    root = ROOT / 'results'
    extra = root / 'recovered'
    directory, other = (extra, root) if recover else (root, extra)
    if (other / f'{date}.csv').exists():
        raise ValueError('同一交易日不能重复计入两类记录')
    directory.mkdir(exist_ok=True, parents=True)
    market.snapshot(path, root, date, BAR, SYMBOL)
    groups = prepare(path, primary, directory)
    save_timing(primary['timing'], directory)
    timing_dir = directory / 'timing' / primary['timing']['policy']['id']
    if recover:
        ranking.download_industries(fetch, directory, str(date))
    ranking.attach_all(path, groups, directory, fetch, BAR)
    if recover and any('review' not in group for group in groups):
        raise ValueError('补算评分失败')
    bundles = {}
    for result in groups:
        folder = directory if result is primary else directory / result['id']
        report = tracking.build(path, folder, result, replay_days if result is primary else 0,
                                BAR, SYMBOL, signal)
        report['top5'] = topfive.build(path, folder, result, BAR, timing_dir)
        publish(result, folder, report)
        bundles[result['id']] = dict(scan=result, report=report)
    write_snapshot(directory, bundles)
    if recover:
        record = directory / f'scans-{date}.json'
        if not record.exists():
            record.write_text(json.dumps(dict(
                kind='recovered', generated=dt.datetime.now(CST).isoformat(timespec='seconds'),
                scans={g['id']:g for g in groups}), ensure_ascii=False), encoding='utf8')
        if (root/'latest.js').exists():
            from cloud_report import read_snapshot
            refresh(path, root, str(date), {k:v['scan'] for k,v in read_snapshot(root).items()})
    publish_recoveries(root, path, str(date))


def write_snapshot(directory, bundles):
    primary = bundles['base']['scan']
    topfive.export_leaders(directory, bundles)
    topfive.export_entries(directory, bundles)
    tmp = directory / 'latest.tmp'
    tmp.write_text('window.dailyScan=' + json.dumps(primary) + ';\nwindow.tracking='
                   + json.dumps(bundles['base']['report']) + ';\nwindow.noteScans='
                   + json.dumps({k:v for k,v in bundles.items() if k!='base'}) + ';', encoding='utf8')
    tmp.replace(directory / 'latest.js')


def refresh(path, directory, date, scans):
    """Mark an independent ledger to a new close without opening another cohort."""
    bundles = {}
    timing_dir = directory / 'timing' / scans['base']['timing']['policy']['id']
    for key, scan_data in scans.items():
        folder = directory if key == 'base' else directory/key
        close = dict(date=date, rows=scan_data['rows'] if scan_data['date']==date else [])
        report = tracking.build(path,folder,close,0,BAR,SYMBOL,signal)
        report['top5'] = topfive.build(path,folder,close,BAR,timing_dir)
        tracking.export(report,folder)
        bundles[key] = dict(scan=scan_data,report=report)
    write_snapshot(directory, bundles)
    return {k:g['report'] for k,g in bundles.items()}


def publish_recoveries(root, path, date):
    directory = root/'recovered'
    files = sorted(directory.glob('scans-????????.json'),reverse=True)
    records = [json.loads(f.read_text(encoding='utf8')) for f in files if f.stem[6:]<=date]
    data = None
    if records:
        reports = refresh(path, directory, date, records[0]['scans'])
        data = dict(records=records[:30], reports=reports)
    tmp = root/'recovered.tmp'
    tmp.write_text('window.recovered='+json.dumps(data)+';',encoding='utf8')
    tmp.replace(root/'recovered.js')


def save_timing(timing, directory):
    """Keep the close's simulated batch separate from the frozen daily score rankings."""
    folder = directory / 'timing' / timing['policy']['id']
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (str(timing['date']) + '.json')
    if target.exists():
        if json.loads(target.read_text(encoding='utf8'))['decision'] != timing:
            raise ValueError('同一规则的择时归档有差异，请核对行情或使用新规则标识')
        return
    record = dict(generated=dt.datetime.now(CST).isoformat(timespec='seconds'), decision=timing)
    tmp = target.with_suffix('.tmp')
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf8')
    tmp.replace(target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--zip', type=Path, help='本地 hsjday.zip')
    parser.add_argument('--date', type=int, help='指定本地包日期 YYYYMMDD')
    parser.add_argument('--recover', action='store_true', help='隔离保存漏跑批次，单独跟踪')
    parser.add_argument('--replay', type=int, default=0, help='重算此前 N 个交易日的历史信号')
    args = parser.parse_args()
    if not 0 <= args.replay <= 250:
        parser.error('回放长度须在 0 到 250 天内')
    now = dt.datetime.now(CST)
    date = int(now.strftime('%Y%m%d'))
    if args.recover and (not args.zip or not args.date or args.replay):
        parser.error('补算须指定日线和日期，禁止混入回放')
    if args.zip:
        process(args.zip, args.date or date, args.replay, args.recover)
    else:
        if args.date:
            parser.error('--date 需配合 --zip')
        if now.weekday() >= 5 or now.hour < 15:
            return print('非工作日或尚未收盘')
        info = fetch(BASE + '_hsjdayinfo.js?t=' + str(int(time.time()))).decode()
        stamp = re.search(r'HSJDAY_SOFT_TIME\s*=\s*"(\d{4}-\d\d-\d\d)', info)
        if not stamp:
            raise ValueError('无法识别官方更新时间')
        if stamp[1] != now.date().isoformat():
            return print('暂无当日日线，可能休市或发布延迟。官方包日期', stamp[1])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'hsjday.zip'
            fetch(BASE + 'hsjday.zip', path)
            process(path, date, args.replay)


if __name__ == '__main__':
    main()
