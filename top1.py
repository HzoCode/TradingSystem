"""One-off historical rank reconstruction. Never changes saved production picks."""
import csv
import json
import subprocess
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

import ranking
from screen import BAR, ROOT, add_names

OUT = ROOT / 'results'
FOLDERS = {'V1': '', 'V2': 'V2'}


def load_market(path, dates, index):
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}
        def tail(name, size):
            raw = z.read(files[name])
            return list(BAR.iter_unpack(raw[-size * BAR.size:]))
        benchmark = tail('sh000300.day', len(dates)+5)
        if [b[0] for b in benchmark[5:]] != dates or [b[4] for b in benchmark[5:]] != index:
            raise ValueError('日线包与回测行情日期或基准不一致')
        all_days = [b[0] for b in benchmark]
        positions = {d:i for i,d in enumerate(dates)}
        by_day = [dict() for _ in dates]
        series = {}
        for name in files:
            if not (name.startswith(('sh60','sh688','sz00','sz30')) and name.endswith('.day')):
                continue
            bars = [b for b in tail(name, len(dates)+60) if b[6] and b[4]]
            if not bars or bars[-1][0] < dates[0]:
                continue
            code = name[:-4]
            series[code] = [[b[0],b[1]/100,b[2]/100,b[3]/100,b[4]/100,b[6]] for b in bars]
            for j, b in enumerate(bars):
                i = positions.get(b[0])
                if i is not None and j >= 5 and bars[j-5][0] == all_days[i]:
                    by_day[i][code] = (j, [(b[4]/bars[j-k][4]-1)*100 for k in (1,5)])
    return series, by_day, benchmark


def scores(data, path):
    dates = data['dates']
    series, by_day, benchmark = load_market(path, dates, data['hs300'])
    snapshots = sorted(OUT.glob('industry-????????.json'))
    maps = {int(f.stem[-8:]):json.loads(f.read_text()) for f in snapshots if int(f.stem[-8:])<=dates[-1]}
    if not maps:
        raise ValueError('没有可用的行业分类')
    for i, day in enumerate(dates):
        ref = max((d for d in maps if d <= day), default=min(maps))
        returns = {c:v[1] for c,v in by_day[i].items()}
        if len(returns) < 4000:
            raise ValueError('行情覆盖不足')
        industries = defaultdict(dict)
        for code, changes in returns.items():
            sector = maps[ref].get(code[2:])
            if sector:
                industries[sector][code] = changes
        b1,b5 = [(benchmark[i+5][4]/benchmark[i+5-n][4]-1)*100 for n in (1,5)]
        breadth = sum(r[0]>0 for r in returns.values())/len(returns)
        market = dict(returns=returns,b5=b5,points=5*ranking.ramp(b1,-1,1)+5*ranking.ramp(b5,-3,3)+5*breadth)
        rated = {}
        for rows in data['days'][i]:
            for row in rows:
                c = row[0]
                if c in rated or c not in returns:
                    continue
                peers = [r for k,r in industries[maps[ref].get(c[2:])].items() if k != c]
                if len(peers) < 3:
                    continue
                end = by_day[i][c][0]+1
                bars = series[c][end-20:end]
                rated[c] = ranking.evaluate(row,bars,peers,market)['score']
        yield ref, rated


def rank_days(data, ratings, names):
    records, needed = [], set()
    for day, candidates, (ref,rated) in zip(data['dates'],data['days'],ratings):
        per_rule = []
        for rule, rows in zip(data['rules'], candidates):
            folder = FOLDERS.get(rule['id'], rule['id'])
            archive = OUT / (folder or '') / f'top5-{day}.json'
            if folder is not None and archive.exists():
                picks = json.loads(archive.read_text())['picks']
                top = [[p['code'],p['score'],p['name']] for p in picks]
                origin = '当日归档'
            else:
                ranked = []
                for c,*_ in rows:
                    if c not in rated:
                        continue
                    name = names.get(c,'')
                    flag = 'ST' in name.upper() or '退' in name
                    ranked.append([c,round(max(0,rated[c]-20*flag),1),name])
                top = sorted(ranked,key=lambda r:(-r[1],r[0]))[:5]
                needed.update(c for c,_,name in top if not name)
                origin = '历史重建'
            per_rule.append(dict(origin=origin,sectorDate=ref,top=top,all=[r[0] for r in rows]))
        records.append(per_rule)
    return records, needed


def main(path):
    data = json.loads(subprocess.check_output(['node',str(ROOT/'top1-signals.cjs')]))
    ratings = list(scores(data,path))
    cache = OUT / ('names-'+str(data['dates'][-1])+'.json')
    names = json.loads(cache.read_text()) if cache.exists() else {}
    for f in OUT.glob('**/'+str(data['dates'][-1])+'.csv'):
        with f.open(encoding='utf-8-sig') as stream:
            names.update({r[0]:r[1] for r in list(csv.reader(stream))[1:] if r[1]})
    # A risk penalty can only lower a score. Resolve all potential leaders until stable.
    for _ in range(12):
        records, needed = rank_days(data,ratings,names)
        if not needed:
            break
        batch = [[c,''] for c in sorted(needed)]
        print('查询候选简称',len(batch),flush=True)
        add_names(batch)
        before = len(names)
        names.update({c:n for c,n in batch if n})
        cache.write_text(json.dumps(names,ensure_ascii=False))
        if len(names) == before:
            raise ValueError('部分候选简称无法核实，请重试')
    if needed:
        raise ValueError('候选风险标记尚未核实')
    data['days']=records
    subprocess.run(['node',str(ROOT/'top1-report.cjs')],input=json.dumps(data).encode(),check=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
