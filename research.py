"""Build an auditable, offline one-year research dashboard without changing live picks."""
import argparse
import csv
import datetime as dt
import json
import math
import random
import subprocess
import tempfile
import zipfile
from pathlib import Path
from statistics import mean
from zoneinfo import ZoneInfo

import allocation
import portable
import market
import timing_report
from market import anniversary
from research_data import actions, external, ymd
from screen import BAR, SYMBOL, ROOT, BASE, fetch

OUT = ROOT / "results"


def date_of(number):
    return dt.datetime.strptime(str(number), "%Y%m%d").date()


def sample_spreads(curve, bm, block=20, count=2000):
    """Paired circular block resampling; not a predictive confidence interval."""
    rng = random.Random(271828)
    days = len(curve)-1
    def factors(x):
        return [b/a for a,b in zip(x,x[1:])]*2
    a, b = factors(curve), factors(bm)
    def chunks(n):
        return [(math.prod(a[i:i+n]),math.prod(b[i:i+n])) for i in range(days)]
    full, partial = chunks(block), chunks(days % block)
    outcomes = []
    for _ in range(count):
        p, q = rng.choice(partial)
        for _ in range(days//block):
            x, y = rng.choice(full)
            p *= x
            q *= y
        outcomes.append(p-q)
    outcomes.sort()
    return [outcomes[int(count*.025)], outcomes[int(count*.975)-1]]


def monthly(axis, values):
    prior = 0
    rows = {}
    for i in range(1,len(axis)):
        if i+1 == len(axis) or axis[i]//100 != axis[i+1]//100:
            rows[str(axis[i])[:6]]=values[i]/values[prior]-1
            prior=i
    return rows


def choose(priors, candidate):
    scores={}
    for items in zip(*(p['rows'] for p in priors)):
        if items[0]['candidate'] == candidate and min(r['signals'] for r in items) >= 60:
            scores[items[0]['id']]=mean(r['pnl']+.5*r['drawdown'] for r in items)
    return max(scores, key=scores.get) if scores else None


def enrich(data, priors):
    axis, bm = data['axis'],data['bm']
    if len(axis) != len(bm) or axis!=sorted(set(axis)) or not 220<=len(axis)-1<=366:
        raise ValueError("回测区间有误")
    data['months']=monthly(axis,bm)
    data['prior']=[dict(start=p['axis'][1],end=p['axis'][-1],bm=p['bm'][-1]-1) for p in priors]
    for r in data['rows']:
        if len(r['curve']) != len(axis) or r['curve'][0] != 1 or abs(r['pnl']-r['curve'][-1]+1)>1e-9:
            raise ValueError('净值与报告不一致')
        r['prior']=[]
        for p in priors:
            stats=next(i for i in p['rows'] if i['id']==r['id'])
            r['prior'].append({k:stats[k] for k in ['pnl','drawdown','signals'] if k in stats})
        r['months']=monthly(axis,r['curve'])
        r['positive']=sum(v>0 for v in r['months'].values())
        r['spreadRange']=sample_spreads(r['curve'],bm)
        half=(len(axis)-1)//2
        r['halves']=[r['curve'][half]-1,r['curve'][-1]/r['curve'][half]-1]
    return data


def node(mkt, price, aux, target, full):
    subprocess.run(['node', str(ROOT/'annual.cjs'), mkt, str(price), str(aux), str(target),
                    'full' if full else 'prior'],check=True)
    return json.loads(target.with_suffix('.json').read_text())


def export_summary(panels, out):
    names={'cn':'A 股','us':'美股','crypto':'加密市场','allocation':'资产配置'}
    with (out/'annual-summary.csv').open('w',encoding='utf-8-sig',newline='') as stream:
        writer=csv.writer(stream)
        writer.writerow(['市场','策略','首日','最后日','天数','净收益','基准','基准收益','超额(百分点)',
                         '最大回撤','平仓胜率','盈亏比','平仓笔数','订单数(配置)','平均持仓(配置为权益)',
                         '加倍费用','晚一日','短参数','长参数','同日同金额基准','重采样超额低位(百分点)',
                         '重采样超额高位(百分点)','A股流动性第一','A股全选等权碎股','A股含税前现金红利',
                         '前3年收益','前2年收益','前1年收益','前半段收益','后半段收益','未平仓数','期末缺价笔数',
                         '未成交开仓数','整手不足数','延期卖出笔日','累计费用/初始本金','同目标权益仓位沪深300对照','正收益月数','总月数','零仓位日数',
                         *(group+field for group in ('A股流动性第一','A股全部等权')
                           for field in ('回撤','胜率','盈亏比','平仓笔数','平均仓位','同日对照'))])
        def pct(x):
            return '' if x is None else f'{x:.6%}'
        for key,p in panels.items():
            for r in p['rows']:
                sequence=[pct(i['pnl']) for i in r['prior']]
                writer.writerow([names[key],r['name'],p['axis'][1],p['axis'][-1],len(p['axis'])-1,
                                 pct(r['pnl']),p['benchmark'],pct(p['bm'][-1]-1),round(r['excess']*100,6),
                                 pct(r['drawdown']),pct(r.get('win')), r.get('ratio'),r.get('closed'),
                                 r.get('orders'),pct(r['exposure']),
                                 *(pct(r.get(k)) for k in ['double','delay','short','long','matched']),
                                 *(round(v*100,6) for v in r['spreadRange']),
                                 *(pct(r.get(k)) for k in ['one','pool','gross']),
                                 *(sequence or ['']*3),*map(pct,r['halves']),
                                 r['entered']-r['closed'] if 'entered' in r else '',r.get('stale'),
                                 r.get('skipOpen'),r.get('skipLot'),r.get('deferred'),pct(r['fees']),pct(r.get('equityControl')),
                                 r['positive'],len(r['months']),r['weights'][1:].count(0),
                                 *(value for alt in r.get('groups',[{},{}]) for value in
                                   [pct(alt.get('drawdown')),pct(alt.get('win')),alt.get('ratio'),
                                    alt.get('closed'),pct(alt.get('exposure')),pct(alt.get('matched'))])])


def verify_ledgers(panels, out):
    for key,p in panels.items():
        if key=='allocation':
            continue
        with (out/f'{key}-trades.csv').open(encoding='utf-8-sig',newline='') as stream:
            reader=csv.reader(stream)
            next(reader)
            trades=list(reader)
        for s in p['rows']:
            rows=[r for r in trades if r[0]==s['id']]
            if any(int(r[2])>=int(r[4]) or int(r[4])>int(r[8]) for r in rows):
                raise ValueError('成交时序有误')
            ledger=sum(float(r[12])-float(r[7]) for r in rows)/1_000_000
            closed=[row for row in rows if row[11]=='已平仓']
            wins=sum(float(t[12])>float(t[7])+1e-7 for t in closed)
            if (abs(ledger-s['pnl'])>1e-7 or len(closed)!=s['closed'] or len(rows)!=s['entered']
                    or (closed and abs(wins/len(closed)-s['win'])>1e-6)):
                raise ValueError('交易流水与净值不匹配 '+s['name'])
            if any(float(t[6])%100 for t in rows if key=='cn'):
                raise ValueError('A 股整手校验失败')
            if any(abs(float(t[13])-(float(t[12])/float(t[7])-1))>1e-6 for t in rows):
                raise ValueError('交易盈亏不匹配 '+s['name'])
            if not math.isclose(math.prod(1+v for v in s['months'].values()),1+s['pnl']):
                raise ValueError('月度复合收益不一致')


def run(path, timing_only=False):
    with zipfile.ZipFile(path) as z:
        index=next(n for n in z.namelist() if n.endswith('sh000300.day'))
        end=date_of(BAR.unpack(z.read(index)[-BAR.size:])[0])
    print('日线截至',end,flush=True)
    OUT.mkdir(exist_ok=True)
    distributions=actions(anniversary(end,4)+dt.timedelta(days=1),end)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        staging=Path(tmp)
        priors=[]
        for offset in (3,2,1):
            day=ymd(anniversary(end,offset))
            market.snapshot(path,staging,day,BAR,SYMBOL,history=True)
            priors.append(node('cn',staging/'market.js',distributions,staging/'prior',False))
        candidate,original=choose(priors,True),choose(priors,False)
        print('前三年预选',candidate,original,flush=True)
        market.snapshot(path,staging,ymd(end),BAR,SYMBOL)
        cn=node('cn',staging/'market.js',distributions,staging/'cn',True)
        cn.update(preselected=candidate,control=original)
        panels={'cn':enrich(cn,priors)}
        timing_report.enrich(cn, priors, sample_spreads)
        timing_report.export(cn, staging)
        portable.build_timing(cn, staging)
        folder='research/'+str(ymd(end))
        if timing_only:
            verify_ledgers(panels, staging)
            (OUT/folder).mkdir(exist_ok=True, parents=True)
            for f in [*staging.glob('timing-*.csv'), staging/'择时对比.html']:
                f.replace(OUT/folder/f.name)
            print('择时回测已核验', OUT/folder/'择时对比.html', flush=True)
            return
        fund,history=allocation.build(path,end,staging)
        panels['allocation']=enrich(fund,history)
        for key in ['us','crypto']:
            now=dt.datetime.now(ZoneInfo('America/New_York' if key=='us' else 'UTC'))
            closed=now.date()-dt.timedelta(days=int(key=='crypto' or now.hour<17))
            panel=external(key,min(end,closed))
            prices=json.loads(panel.read_text())
            last=next(iter(prices.values()))[-1][0]
            cutoff=ymd(anniversary(date_of(last)))
            panels[key]=enrich(node(key,panel,cutoff,staging/key,True),[])
        verify_ledgers(panels,staging)
        export_summary(panels,staging)
        report=dict(version=2,date=ymd(end),path='results/'+folder+'/',panels=panels)
        encoded=json.dumps(report,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        portable.build(encoded, staging)
        (OUT/folder).mkdir(exist_ok=True,parents=True)
        for f in staging.glob('*.csv'):
            f.replace(OUT/folder/f.name)
        (staging/'年度回测.html').replace(OUT/folder/'年度回测.html')
        (staging/'择时对比.html').replace(OUT/folder/'择时对比.html')
        dest=OUT/'annual.js'
        dest.with_suffix('.tmp').write_text('window.annualReport='+encoded+';',encoding='utf8')
        dest.with_suffix('.tmp').replace(dest)
        # Only refresh the interactive lab when its daily scan uses precisely this date.
        current=OUT/'latest.js'
        if current.exists():
            with current.open(encoding='utf8') as f:
                if f.read(150).startswith('window.dailyScan={"date": "'+str(ymd(end))+'"'):
                    (staging/'market.js').replace(OUT/'market.js')
        print('年度回测已核验',OUT/folder,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--zip',type=Path,help='通达信 hsjday.zip，默认下载最新包')
    parser.add_argument('--timing-only', action='store_true', help='仅生成六套策略择时离线报告和四份明细，不更新全市场看板')
    args=parser.parse_args()
    if args.zip:
        run(args.zip, args.timing_only)
    else:
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'hsjday.zip'
            fetch(BASE+'hsjday.zip',source)
            run(source, args.timing_only)
