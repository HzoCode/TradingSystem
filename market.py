"""Build an offline, date-aligned market snapshot for the version lab."""
import json
import zipfile
from collections import Counter
from bisect import bisect_left, bisect_right
import datetime as dt


def anniversary(date, years=1):
    try:
        return date.replace(year=date.year-years)
    except ValueError:
        return dt.date(date.year-years, 2, 28)


def snapshot(path, directory, date, bar, symbol, days=None, history=False):
    """One calendar year plus two prior sessions for a lagged signal and its prior."""
    with zipfile.ZipFile(path) as z:
        files = {n.replace(chr(92), '/').split('/')[-1]: n for n in z.namelist()}

        def index(code):
            return [(x[0], x[4]) for x in bar.iter_unpack(z.read(files[code+'.day'])) if x[0] <= date]

        ref = index('sh000300')
        if not history and ref[-1][0] != date:
            raise ValueError('沪深300末日与目标日期不一致')
        if days is None:
            cutoff = int(anniversary(dt.datetime.strptime(str(date), '%Y%m%d')).strftime('%Y%m%d'))
            days = len(ref) - bisect_right([x[0] for x in ref], cutoff) + 2
            if not 220 <= days <= 260:
                raise ValueError('年度交易日历不完整')
        benchmark = ref[-days:]
        dates = [d for d, p in benchmark]
        if (ref[-days-60:] != index('sz399300')[-days-60:] or len(ref) < days + 60
                or dates != sorted(set(dates)) or min(p for _, p in ref[-days-60:]) <= 0
                or any([d for d, p in index(code)[-days:]] != dates for code in ['sh000001', 'sz399001'])):
            raise ValueError('沪深交易日历或沪深300收盘不一致，保留上次回测快照')
        opening = [x[1] for x in bar.iter_unpack(z.read(files['sh000300.day'])) if x[0] <= date][-days:]
        if min(opening) <= 0:
            raise ValueError('基准开盘价异常')
        positions = {d: i for i, d in enumerate(dates)}
        counts = Counter()
        tmp = directory / 'market.tmp'
        with tmp.open('w') as out:
            out.write('window.labMarket={stocks:[\n')
            for name, entry in sorted(files.items()):
                m = symbol.fullmatch(name)
                if not m:
                    continue
                raw = z.read(entry)
                if not raw or bar.unpack(raw[-bar.size:])[0] < dates[0]:
                    continue
                if history:
                    # Locate the last available record without loading future OHLCV.
                    lo, hi = 0, len(raw)//bar.size
                    while lo < hi:
                        mid = (lo+hi)//2
                        if bar.unpack_from(raw, mid*bar.size)[0] <= date:
                            lo = mid+1
                        else:
                            hi = mid
                    raw = raw[:lo*bar.size]
                rows = [b for b in bar.iter_unpack(raw[-(600+days)*bar.size:]) if b[6]]
                first = bisect_left([x[0] for x in rows], dates[0])
                if len(rows) == first:
                    continue
                data = []
                prev = -1
                for d, o, h, low, close, *_ in rows[max(0, first-600):]:
                    i = positions[d] if d >= dates[0] else -1
                    if i >= 0:
                        if i <= prev or not (0 < low <= min(o, close) <= max(o, close) <= h):
                            raise ValueError(f'日线异常 {m[1]} {d}')
                        counts[i] += 1
                        prev = i
                    data.extend([i, o, h, low, close])
                volumes = [b[6] for b in rows[max(0, first-600):]][-days-22:]
                out.write(json.dumps([m[1], data, volumes], separators=(',', ':')) + ',\n')
            if min(counts[i] for i in range(days)) < 4000:
                raise ValueError('存在覆盖不足的交易日，未更新回测')
            out.write('],open300:' + json.dumps(opening) + ',prior300:' + json.dumps([p for _, p in ref[-days-60:-days]]) + ',dates:' + json.dumps(dates) + ',hs300:' +
                      json.dumps([p for _, p in benchmark]) + ',counts:' +
                      json.dumps([counts[i] for i in range(days)]) + '};')
        tmp.replace(directory / 'market.js')
        print('回测行情', dates[0], dates[-1], '交易日', days, '每日成交股数',
              min(counts.values()), max(counts.values()))
