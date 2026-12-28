"""Build an offline, date-aligned market snapshot for the version lab."""
import json
import zipfile
from collections import Counter
from bisect import bisect_left


def snapshot(path, directory, date, bar, symbol, days=120):
    with zipfile.ZipFile(path) as z:
        files = {n.replace('\\', '/').split('/')[-1]: n for n in z.namelist()}

        def index(code):
            return [(x[0], x[4]) for x in bar.iter_unpack(z.read(files[code+'.day']))][-days:]

        benchmark = index('sh000300')
        dates = [d for d, p in benchmark]
        if (benchmark != index('sz399300') or len(dates) != days or dates[-1] != date
                or dates != sorted(set(dates)) or min(p for _, p in benchmark) <= 0
                or any([d for d, p in index(code)] != dates for code in ['sh000001', 'sz399001'])):
            raise ValueError('沪深交易日历或沪深300收盘不一致，保留上次回测快照')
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
                volumes = [b[6] for b in rows[max(0, first-600):]][-days-10:]
                out.write(json.dumps([m[1], data, volumes], separators=(',', ':')) + ',\n')
            if min(counts[i] for i in range(days)) < 4000:
                raise ValueError('存在覆盖不足的交易日，未更新回测')
            out.write('],dates:' + json.dumps(dates) + ',hs300:' +
                      json.dumps([p for _, p in benchmark]) + ',counts:' +
                      json.dumps([counts[i] for i in range(days)]) + '};')
        tmp.replace(directory / 'market.js')
        print('回测行情', dates[0], dates[-1], '交易日', days, '每日成交股数',
              min(counts.values()), max(counts.values()))
