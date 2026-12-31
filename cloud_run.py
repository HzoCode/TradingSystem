"""Run a single isolated market close, with an explicit verification-only mode."""
import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import cloud_archive as archive
import cloud_report as report
import screen

ROOT = Path(__file__).resolve().parent
SOURCES = ('screen.py', 'market.py', 'ranking.py', 'tracking.py', 'topfive.py',
           'cloud_report.py','cloud_archive.py',
           'daily-notes.cjs', 'lab.js', 'regime.cjs', 'liquidity.cjs')
# SSE calendars. Weekends remain closed, including official make-up workdays.
# https://www.sse.com.cn/disclosure/announcement/general/c/c_20251222_10802507.shtml
# https://www.sse.com.cn/disclosure/announcement/general/c/c_20261223_10841920.shtml
CLOSURES = {
    2026: [(101,103),(215,223),(404,406),(501,505),(619,621),(925,927),(1001,1007)],
    2027: [(101,103),(205,213),(403,405),(501,505),(609,609),(915,915),(1001,1007)]
}


def session_status(local):
    stamp = local.month * 100 + local.day
    if local.weekday() >= 5 or any(a <= stamp <= b for a, b in CLOSURES.get(local.year, [])):
        return 'closed'
    if (local.hour, local.minute) < (17, 30):
        return 'early'
    return 'due'


def last_due(local):
    """Latest exchange session whose 17:30 Shanghai deadline has passed."""
    while session_status(local) != 'due':
        local = (local - dt.timedelta(days=1)).replace(hour=17, minute=30)
    return local.strftime('%Y%m%d')


def versions():
    if sys.version_info < (3, 9):
        raise RuntimeError('需要 Python 3.9 或更高版本')
    node = subprocess.check_output(['node', '--version'], text=True).strip()
    if int(node.split('.')[0].lstrip('v')) < 18 or not shutil.which('curl'):
        raise RuntimeError('请检查 Node.js 18+ 及 curl')
    print('Python', sys.version.split()[0], 'Node', node, 'curl OK')


def source_day():
    meta = screen.fetch(screen.BASE + '_hsjdayinfo.js?t=' + str(int(time.time()))).decode()
    match = re.search(r'HSJDAY_SOFT_TIME\s*=\s*"(\d{4}-\d\d-\d\d)', meta)
    if not match:
        raise ValueError('通达信更新时间不可用')
    return dt.date.fromisoformat(match[1]).strftime('%Y%m%d')


def network_check():
    day = source_day()
    response = screen.fetch('https://qt.gtimg.cn/q=sh600000').decode('gb18030','replace')
    if not re.search(r'v_sh600000="\d+~[^~]+~', response):
        raise ValueError('腾讯证券简称接口不可用')
    url = screen.ranking.SOURCE.replace('pageSize=500','pageSize=1') + '1'
    if not json.loads(screen.fetch(url))['result']['data'][0]['BOARD_NAME']:
        raise ValueError('东方财富行业接口不可用')
    print('三项行情接口可用，通达信日线日期', day)
    return day


def exchange_dates(path, target):
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.replace('\\','/').split('/')[-1] == 'sh000300.day')
        days = [str(b[0]) for b in screen.BAR.iter_unpack(z.read(name)) if b[6]]
    if not days or days[-1] != target or days != sorted(set(days)):
        raise ValueError('沪深 300 最新交易日与目标日不一致')
    return days


def verification_zip(path, target, temp):
    """For a past close, remove all later bars before the scanner sees the feed."""
    stop = int(target)
    index = 'sh000300.day'
    with zipfile.ZipFile(path) as src:
        entries = {n.replace(chr(92), '/').split('/')[-1]: n for n in src.namelist()}
        dates = [b[0] for b in screen.BAR.iter_unpack(src.read(entries[index])) if b[6]]
        if stop not in dates or dates != sorted(set(dates)):
            raise ValueError('行情包中找不到连续可核对的目标交易日')
        if dates[-1] == stop:
            return path
        dest = temp / 'as-of.zip'
        with zipfile.ZipFile(dest, 'x') as out:
            for name, entry in entries.items():
                if not re.fullmatch(r'(?:sh|sz)\d{6}\.day', name):
                    continue
                raw = src.read(entry)
                if len(raw) % screen.BAR.size:
                    raise ValueError('日线文件长度异常')
                end = len(raw)
                while end and screen.BAR.unpack_from(raw, end - screen.BAR.size)[0] > stop:
                    end -= screen.BAR.size
                if end:
                    out.writestr(name, raw[:end])
        return dest


def stage_run(history, old, job, path, date, verify_only, recovery=False):
    results = job / 'results'
    dates = exchange_dates(path, date)
    missed = [d for d in dates if old['dates'][0] <= d < date and d not in archive.sessions(old)]
    for name in SOURCES:
        shutil.copyfile(ROOT/name, job/name)
    archive.copy_files(history, results, old['files'])
    # No GitHub tokens or step output files in the data process.
    env = {k: os.environ[k] for k in ('PATH','LANG','LC_ALL','TZ','HOME','TMPDIR',
           'HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy')
           if k in os.environ}
    def calculate(day, recover=False):
        with tempfile.TemporaryDirectory(dir=job) as tmp:
            source = path if day == date else verification_zip(path,day,Path(tmp))
            subprocess.run([sys.executable, '-B', 'screen.py', '--zip', str(source.resolve()),
                            '--date', day] + (['--recover'] if recover else []),
                           cwd=job, env=env, check=True, timeout=1200,stdout=subprocess.DEVNULL)

    recovered = []
    if recovery:
        # Re-create the previous official screen exclusively from archived names,
        # industry mappings and prices through that session. Its returns advance below.
        calculate(old['dates'][-1])
        recovered.append(date)
    elif not verify_only and missed and dates[-2] == missed[-1]:
        # A whole scheduled day may have been missed before the next normal close.
        recovered.append(missed.pop())
        calculate(recovered[0],True)
    calculate(date,recovery)
    new = archive.inventory(results)
    archive.compare(old, new, date,recovered)
    groups = report.parse_snapshot(results, date,new['dates'][-1])
    extra = None
    if new.get('recovered'):
        extra = report.parse_snapshot(results/'recovered',date,new['recovered'][-1])
    dest = job / 'published'
    report.export_dashboard(results, dest/'dashboard', groups, verify_only,extra)
    if missed:
        page = dest/'dashboard/report.md'
        page.write_text('**以下交易日缺少原始归档，未补造信号** ' + '、'.join(missed) +
                        '\n\n' + page.read_text(encoding='utf8'), encoding='utf8')
    if not verify_only:
        archive.seed(results, dest/'history')
    return dest, dict(date=date, status='verified' if verify_only else 'ready',
                      archive_days=len(new['dates']), gaps=missed, recovered=recovered,
                      kind='recovered' if recovery else 'official',
                      strategies=len(groups), batches=sum(len(g['report']['top5']) for g in groups.values()))


def emit(status):
    print(json.dumps(status, ensure_ascii=False), flush=True)
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(f"status={status['status']}\ndate={status['date']}\n")
    return status


def run(history, out, verify_only, local_zip=None, wait=600, clock=None, auto=False):
    if os.environ.get('GITHUB_ACTIONS') and os.environ.get('REPOSITORY_PRIVATE') != 'true':
        raise ValueError('禁止在公开仓库处理个人归档')
    if local_zip is not None and not verify_only:
        raise ValueError('用户提供的日线仅供复核')
    clock = clock or (lambda: dt.datetime.now(screen.CST))
    now = clock().astimezone(screen.CST)
    today = now.strftime('%Y%m%d')
    if not verify_only and not auto:
        status = session_status(now)
        if status != 'due':
            return emit(dict(date=today, status=status))
    history = history.resolve(strict=True)
    old = archive.verify(history)
    latest = archive.sessions(old)[-1]
    target = latest if verify_only else last_due(now) if auto else today
    if not verify_only and target == latest:
        return emit(dict(date=target, status='already-recorded'))
    if target < latest:
        raise ValueError('归档日期超过本次信号日期')
    if out.exists() or out.is_symlink() or history in out.resolve().parents:
        raise ValueError('输出必须为全新的独立目录')
    out.parent.mkdir(parents=True, exist_ok=True)
    attempts = 1 if verify_only else 2
    for attempt in range(attempts):
        try:
            with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
                job = Path(tmp)
                if local_zip:
                    path = local_zip
                else:
                    published = source_day()
                    if published < target or (published != target and not (verify_only or auto)):
                        raise ValueError('通达信未发布目标日期的完整日线，拒绝沿用旧数据')
                    path = job/'day.zip'
                    screen.fetch(screen.BASE+'hsjday.zip', path)
                if verify_only or (auto and published > target):
                    path = verification_zip(path, target, job)
                def calculate():
                    if (verify_only and target in old.get('recovered', [])) or (
                            auto and target < clock().astimezone(screen.CST).strftime('%Y%m%d')):
                        return stage_run(history,old,job,path,target,verify_only,recovery=True)
                    return stage_run(history,old,job,path,target,verify_only)
                publish, result = calculate()
                if auto and result.get('kind') == 'official' and clock().astimezone(screen.CST).strftime('%Y%m%d') > target:
                    # A normal run that crossed midnight has not published anything.
                    # Rebuild in a clean workspace and never pass it off as on-time.
                    job = job/'late'
                    job.mkdir()
                    publish, result = calculate()
                if archive.verify(history) != old:
                    raise ValueError('输入归档在计算期间发生变化')
                if not (verify_only or auto) and clock().astimezone(screen.CST).strftime('%Y%m%d') != target:
                    raise ValueError('跨日运行，禁止发布')
                (publish/'status.json').write_text(json.dumps(result, indent=2)+'\n')
                publish.rename(out)
            return emit(result)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
            if attempt + 1 >= attempts:
                raise
            print(f'第一次未完成，{wait} 秒后重试一次（{type(exc).__name__}）', flush=True)
            time.sleep(wait)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(dest='action', required=True)
    cmd.add_parser('check', help='检查环境及三个公开行情接口，不访问历史记录')
    start = cmd.add_parser('seed', help='从本机正式信号创建独立私有副本')
    start.add_argument('--source', type=Path, default=ROOT/'results')
    start.add_argument('--history', type=Path, required=True)
    for action in ('verify','today','auto'):
        job = cmd.add_parser(action)
        job.add_argument('--history', type=Path, required=True)
        job.add_argument('--out', type=Path, required=True)
        if action == 'verify':
            job.add_argument('--zip', type=Path)
    args = parser.parse_args()
    versions()
    if args.action == 'check':
        network_check()
    elif args.action == 'seed':
        if os.environ.get('GITHUB_ACTIONS'):
            raise ValueError('从本机导出初始档案')
        manifest = archive.seed(args.source, args.history)
        print('已核对档案，日期数',len(manifest['dates']),'文件数',len(manifest['files']))
    else:
        run(args.history, args.out, args.action == 'verify', getattr(args,'zip',None),auto=args.action=='auto')


if __name__ == '__main__':
    main()
