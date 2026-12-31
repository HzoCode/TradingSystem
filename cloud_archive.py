"""Private frozen signals only. Never collect a general-purpose results tree."""
import csv
import hashlib
import json
import re
import shutil

import topfive

RULES = ('base', 'V2', 'pullback', 'surge', 'follow', 'resonance')
DAY = re.compile(r'\d{8}')
MANIFEST = 'manifest.json'


def folder(root, key):
    return root if key == 'base' else root / key


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def csv_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        rows = csv.reader(f)
        if not next(rows, None):
            raise ValueError('归档缺少表头')
        return list(rows)


def checked(root, path):
    if not path.is_file() or path.resolve() != root.resolve() / path.relative_to(root):
        raise ValueError(f'缺少归档文件或出现意外链接 {path.name}')
    return path


def days(root):
    result = sorted(p.stem for p in root.glob('????????.csv')
                    if DAY.fullmatch(p.stem) and p.stem >= topfive.START)
    if not result or result[0] != topfive.START:
        raise ValueError('缺少正式跟踪首日，禁止空库重置')
    return result


def day_files(root, date):
    """Validate the correspondence between the pool, scores, and first frozen picks."""
    if not DAY.fullmatch(date):
        raise ValueError('归档日期错误')
    paths = [checked(root, root / f'industry-{date}.json')]
    if len(read_json(paths[0])) < 4200:
        raise ValueError('归档行业覆盖不足')
    timings = list((root / 'timing').glob(f'*/{date}.json'))
    if not timings:
        raise ValueError('缺少择时记录')
    for entry in timings:
        state = read_json(checked(root, entry))['decision']
        if (str(state['date']) != date or state['policy']['id'] != entry.parent.name
                or not 0 <= state['weight'] <= 1):
            raise ValueError('择时记录与日期不匹配')
        paths.append(entry)
    for key in RULES:
        dest = folder(root, key)
        ledger = checked(root, dest / (date + '.csv'))
        scores = checked(root, dest / f'scores-{date}.csv')
        paths.extend([ledger, scores])
        rows = csv_rows(ledger)
        if any(len(r) < 3 for r in rows):
            raise ValueError(f'{key} 入选记录缺列')
        names = {r[0]: r[1] for r in rows}
        prices = {r[0]: float(r[2]) for r in rows}
        if len(names) != len(rows) or not all(names.values()):
            raise ValueError(f'{key} 名称缺失或代码重复')
        ranks = csv_rows(scores)
        if (any(len(r) < 6 for r in ranks)
                or len({r[2] for r in ranks}) != len(ranks)
                or any(r[0] != date or int(r[1]) != i or r[2] not in names
                       or r[3] != names[r[2]] for i, r in enumerate(ranks, 1))):
            raise ValueError(f'{key} 评分与股票池不一致')
        freeze = dest / f'top5-{date}.json'
        if not ranks:
            if rows or freeze.exists():
                raise ValueError(f'{key} 评分缺失或冻结名单不一致')
            continue
        saved = read_json(checked(root, freeze))
        finalists = [dict(code=r[2], name=r[3], score=float(r[5]), close=prices[r[2]])
                     for r in ranks[:5]]
        if (saved['date'] != date or saved['pool'] != prices or saved['picks'] != finalists):
            raise ValueError(f'{date} {key} 首次冻结名单校验失败')
        paths.append(freeze)
    return paths


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inventory(root):
    expected = days(root)
    for key in RULES:
        if days(folder(root, key)) != expected:
            raise ValueError('六个策略日期不一致')
    files = {}
    for date in expected:
        for path in day_files(root, date):
            files[path.relative_to(root).as_posix()] = digest(path)
    data = {'schema': 1, 'dates': expected, 'files': files}
    extra = root / 'recovered'
    recovered = sorted(p.stem for p in extra.glob('????????.csv') if DAY.fullmatch(p.stem))
    if recovered:
        if set(expected).intersection(recovered):
            raise ValueError('同一天不能同时归入正式和补算')
        data['recovered'] = recovered
        for date in recovered:
            snapshot = checked(root, extra / f'scans-{date}.json')
            validate_recovery(extra, date, read_json(snapshot))
            for path in [snapshot, *day_files(extra, date)]:
                files[path.relative_to(root).as_posix()] = digest(checked(root, path))
    return data


def validate_recovery(folder_root, date, record):
    if record['kind'] != 'recovered' or not record['generated'] or set(record['scans']) != set(RULES):
        raise ValueError('补算来源或策略不完整')
    for key, scan in record['scans'].items():
        directory = folder(folder_root, key)
        rows = csv_rows(directory / f'{date}.csv')
        scores = csv_rows(directory / f'scores-{date}.csv')
        review = scan['review']
        if (scan['date'] != date or scan['id'] != key
                or [list(map(str, r)) for r in scan['rows']] != rows
                or review['order'] != [r[2] for r in scores]
                or any(review['ratings'][r[2]]['score'] != float(r[5]) for r in scores)
                or any(scan['charts'][r[0]][-1][0] != date for r in rows)):
            raise ValueError('补算快照、排名和日线不一致')


def sessions(data):
    return sorted(data['dates'] + data.get('recovered', []))


def verify(root):
    data = inventory(root)
    known = read_json(checked(root, root / MANIFEST))
    if known != data:
        raise ValueError('归档内容与清单不符，不继续运行')
    return data


def copy_files(source, destination, files):
    for name in files:
        src = checked(source, source / name)
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.resolve() != destination.resolve() / name:
            raise ValueError('目标路径不能包含符号链接')
        if target.exists():
            if src.read_bytes() != target.read_bytes():
                raise ValueError(f'拒绝改写冻结文件 {name}')
        else:
            shutil.copyfile(src, target)


def seed(source, target):
    """Export an allowlisted, validated snapshot to a new private directory."""
    if target.exists():
        raise ValueError('目标目录已存在，拒绝覆盖归档')
    manifest = inventory(source)
    target.mkdir(parents=True, mode=0o700)
    copy_files(source, target, manifest['files'])
    (target / MANIFEST).write_text(json.dumps(manifest, indent=2, sort_keys=True)+'\n')
    return verify(target)


def compare(old, new, date, recovered=()):
    formal = [] if date in recovered else [date]
    if (new['dates'] != sorted(set(old['dates'] + formal))
            or new.get('recovered', []) != sorted(set(old.get('recovered', [])).union(recovered))):
        raise ValueError('每日归档出现丢失或意外日期')
    if any(new['files'].get(name) != value for name, value in old['files'].items()):
        raise ValueError('发现历史归档被改写')
