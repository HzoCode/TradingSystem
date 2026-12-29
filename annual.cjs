// Research engine. Time is an integer trading-session index. Prices are in currency units.
const lab = require("./lab.js");
const { liquidity, rank } = require("./liquidity.cjs");
const fs = require("node:fs");
const path = require("node:path");
const capital = 1_000_000;
const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
const byScore = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en");
const rules = [...lab.seeds, ...lab.notes, ...lab.experiments];

function drawdown(values) {
  let peak = values[0],
    dd = 0;
  for (const x of values) {
    peak = Math.max(peak, x);
    dd = Math.min(dd, x / peak - 1);
  }
  return dd;
}

function china(m, actions) {
  const { dates, hs300 } = m,
    start = 2;
  const index = new Map(dates.map((d, i) => [d, i]));
  const books = rules.map((rule) => ({
    ...rule,
    candidate: lab.experiments.includes(rule),
    signals: dates.map(() => []),
  }));
  // No reference names, future sector classifications or forward returns are used.
  lab.run(
    m,
    rules,
    dates[0],
    dates.at(-1),
    (v, d, c) => books[v].signals[index.get(d)].push(c),
    true,
  );
  const quotes = new Map(),
    events = new Map();
  let coverage = 0,
    ended = 0;
  for (const [code, a, volumes] of m.stocks) {
    const series = [];
    const splits = actions[code] || {};
    let pendingCash = 0,
      pendingBonus = 1;
    let j = 0;
    while (j < a.length && a[j] < 0) j += 5;
    for (let i = 0; i < dates.length; i++) {
      const event = splits[dates[i]];
      if (event) {
        if (!events.has(code)) events.set(code, []);
        events.get(code)[i] = event;
        pendingCash += event[1] * pendingBonus;
        pendingBonus *= 1 + event[0];
        if (i >= start) coverage++;
      }
      if (a[j] !== i) continue;
      const open = a[j + 1] / 100,
        close = a[j + 4] / 100;
      const prior = (a[j - 1] / 100 - pendingCash) / pendingBonus;
      const limit = code.startsWith("sz30") ? 0.198 : 0.098;
      series[i] = {
        open,
        close,
        liquid: liquidity(a, volumes, j),
        // Each fill checks only its own auction proxy, never a later quote.
        buy: !(prior > 0 && open / prior - 1 >= limit),
        buyClose: !(prior > 0 && close / prior - 1 >= limit),
        sell: !(prior > 0 && close / prior - 1 <= -limit),
      };
      pendingCash = 0;
      pendingBonus = 1;
      j += 5;
    }
    if (!series[dates.length - 1]) ended++;
    quotes.set(code, series);
  }
  for (const { signals } of books) {
    signals.forEach((codes, i) =>
      rank(codes, (code) => quotes.get(code)[i].liquid),
    );
  }
  return {
    market: "cn",
    dates,
    benchmark: "沪深 300",
    base: hs300,
    opens: m.open300,
    books,
    quotes,
    events,
    start,
    meta: {
      count: quotes.size,
      min: Math.min(...m.counts.slice(start)),
      max: Math.max(...m.counts.slice(start)),
      coverage,
      ended,
      indexTail: hs300.slice(-30).map((v) => v / 100),
    },
  };
}

function outside(data, market, cutoff) {
  const benchmark = market === "us" ? "SPY" : "BTC";
  const dates = data[benchmark].map((b) => Number(b[0])),
    base = data[benchmark].map((b) => b[4]);
  const start = dates.findIndex((d) => d > cutoff);
  if (start < 62) throw Error("观察期前行情不足");
  const quotes = new Map();
  for (const [code, bars] of Object.entries(data)) {
    if (
      bars.length !== dates.length ||
      bars.some((r, i) => Number(r[0]) !== dates[i])
    )
      throw Error("跨市场日历缺口");
    quotes.set(
      code,
      bars.map((b) => ({ open: b[1], close: b[4], buy: true, sell: true })),
    );
  }
  const books = [
    {
      id: "equal",
      name: "观察池等权",
      memo: "每日新投入的资金等分到所有观察标的。",
      candidate: false,
    },
    {
      id: "momentum",
      name: "强势轮动",
      memo: "按过去 60 日涨幅从高到低选前三，涨幅不为正的标的剔除。",
      candidate: true,
    },
    {
      id: "stable",
      name: "趋势低波",
      memo: "收盘位于自身 60 日均线上方，按近 20 日平均绝对涨跌幅选最小的三个。",
      candidate: true,
    },
    {
      id: "timed",
      name: "择时强势轮动",
      memo: "基准站上自身 60 日均线时执行强势轮动，否则当日新资金留在现金。",
      candidate: true,
    },
    {
      id: "bounce",
      name: "趋势回调",
      memo: "在自身 60 日均线上方，过去 5 日下跌，取跌幅最大的三个。",
      candidate: true,
    },
  ].map((rule) => ({ ...rule, signals: dates.map(() => []) }));
  for (let i = start - 2; i < dates.length; i++) {
    const trend = [],
      calm = [],
      dip = [];
    for (const [code, q] of quotes) {
      const c = q[i].close;
      const ret = c / q[i - 60].close - 1;
      if (ret > 0) trend.push([code, ret]);
      if (c > mean(q.slice(i - 59, i + 1).map((b) => b.close))) {
        let vol = 0;
        for (let t = i - 19; t <= i; t++)
          vol += Math.abs(q[t].close / q[t - 1].close - 1);
        calm.push([code, -vol]);
        if (c < q[i - 5].close) dip.push([code, 1 - c / q[i - 5].close]);
      }
    }
    const pick = (a) =>
      a
        .sort(byScore)
        .slice(0, 3)
        .map((x) => x[0]);
    books[0].signals[i] = [...quotes.keys()];
    books[1].signals[i] = pick(trend);
    books[2].signals[i] = pick(calm);
    books[3].signals[i] =
      base[i] > mean(base.slice(i - 59, i + 1)) ? books[1].signals[i] : [];
    books[4].signals[i] = pick(dip);
  }
  return {
    market,
    dates,
    benchmark,
    base,
    opens: data[benchmark].map((b) => b[1]),
    start,
    books,
    quotes,
    events: new Map(),
    meta: { count: quotes.size, universe: [...quotes.keys()] },
  };
}

function simulate(panel, book, options = {}) {
  const { dates, base, quotes, events, start, market } = panel;
  const cn = market === "cn";
  const {
    hold = cn ? 5 : 20,
    cost = 0.001,
    delay = 1,
    limit = cn ? 5 : Infinity,
    lot = cn ? 100 : 0,
    cashDividend = false,
    trace = false,
    sizing = null,
    entry = "open",
    recordBatches = false,
  } = options;
  if (
    delay < 1 ||
    start < delay ||
    hold < 2 ||
    !Number.isInteger(delay) ||
    !Number.isInteger(hold) ||
    !(entry === "open" || (cn && entry === "close"))
  )
    throw Error("回测设置不合法");
  const eligible = entry === "open" ? "buy" : "buyClose";
  const benchmarkEntry = entry === "open" ? panel.opens : base;
  if (
    sizing !== null &&
    (sizing.length !== dates.length ||
      Array.from(sizing).some((x) => !Number.isFinite(x) || x < 0 || x > 1))
  )
    throw Error("仓位序列异常");
  const sleeves = Array.from({ length: hold }, () => ({
    cash: capital / hold,
    lots: [],
  }));
  const weights = [0],
    curve = [1],
    closed = [],
    journal = [],
    batches = [];
  let matched = 0,
    entered = 0,
    skipOpen = 0,
    skipLot = 0,
    deferred = 0,
    exposure = 0,
    signals = 0,
    adjustments = 0,
    fees = 0;
  for (let i = start; i < dates.length; i++) {
    // Entitlement belongs to prior-close inventory, never to ex-date entries.
    for (const s of sleeves)
      for (const pos of s.lots) {
        const ex = events.get(pos.code)?.[i];
        if (ex) {
          const [bonus, cash] = ex;
          if (cashDividend) pos.income += pos.qty * cash;
          pos.qty *= 1 + bonus;
          pos.mark = Math.max(0, pos.mark - cash) / (1 + bonus);
          adjustments++;
        }
      }
    const slot = sleeves[(i - start) % hold];
    const batch = book.signals[i - delay].slice(0, limit);
    // Read only the signal day's decision. Existing positions keep their exit rules.
    const fraction = sizing === null ? 1 : sizing[i - delay];
    // The budget is known at the signal close. Today's sale proceeds cannot
    // be spent in the same auction. Measure new cash outlay against prior NAV.
    const free = slot.cash;
    const priorCapital = capital * curve.at(-1);
    const planned = batch.length ? free * fraction : 0;
    const bought = [];
    if (batch.length && fraction > 0) {
      signals++;
      const budget = planned / batch.length;
      for (const code of batch) {
        const price = quotes.get(code)[i];
        if (!price?.[eligible]) {
          skipOpen++;
          continue;
        }
        const fill = price[entry];
        const qty0 = budget / (fill * (1 + cost));
        const qty = lot ? Math.floor(qty0 / lot) * lot : qty0;
        if (!(qty > 0)) {
          skipLot++;
          continue;
        }
        const spent = qty * fill * (1 + cost);
        if (recordBatches) bought.push(code);
        fees += qty * fill * cost;
        slot.cash -= spent;
        slot.lots.push({
          code,
          entry: i,
          qty,
          qty0: qty,
          budget: spent,
          mark: fill,
          income: 0,
        });
        entered++;
      }
      if (slot.cash < -1e-5) throw Error("现金透支");
      if (slot.cash < 1e-8) slot.cash = 0;
    }
    if (recordBatches) {
      const spent = free - slot.cash;
      batches.push({
        signal: dates[i - delay],
        date: dates[i],
        sleeve: ((i - start) % hold) + 1,
        free,
        priorCapital,
        fraction,
        planned,
        spent,
        stake: spent / priorCapital,
        candidates: batch,
        bought,
      });
    }
    let cash = 0,
      equity = 0,
      exiting = 0;
    for (const s of sleeves) {
      s.lots = s.lots.filter((pos) => {
        const quote = quotes.get(pos.code)[i];
        if (quote) pos.mark = quote.close;
        const due = i >= pos.entry + hold - 1;
        const sell = due && quote?.sell;
        if (due && !sell) deferred++;
        const value = pos.qty * pos.mark * (sell ? 1 - cost : 1) + pos.income;
        const pnl = value / pos.budget - 1;
        if ((sell || i === dates.length - 1) && benchmarkEntry) {
          matched +=
            pos.budget *
            (((base[i] / benchmarkEntry[pos.entry]) * (sell ? 1 - cost : 1)) /
              (1 + cost) -
              1);
        }
        if (trace && (sell || i === dates.length - 1)) {
          journal.push([
            book.id,
            book.name,
            dates[pos.entry - delay],
            pos.code,
            dates[pos.entry],
            quotes.get(pos.code)[pos.entry][entry],
            pos.qty0,
            pos.budget,
            dates[i],
            pos.mark,
            pos.qty,
            sell ? "已平仓" : quote ? "期末持仓" : "停牌或缺价",
            value,
            pnl,
          ]);
        }
        if (sell) {
          fees += pos.qty * pos.mark * cost;
          exiting += value;
          s.cash += value;
          closed.push(pnl);
          return false;
        }
        equity += value;
        return true;
      });
      cash += s.cash;
    }
    const nav = (cash + equity) / capital;
    if (!(nav > 0 && Number.isFinite(nav))) throw Error("净值异常");
    curve.push(nav);
    exposure += (equity + exiting) / (cash + equity);
    if (trace) weights.push(+((equity + exiting) / (cash + equity)).toFixed(6));
  }
  const wins = closed.filter((x) => x > 0),
    losses = closed.filter((x) => x < 0);
  const pnl = curve.at(-1) - 1;
  const stale = sleeves
    .flatMap((s) => s.lots)
    .filter((p) => !quotes.get(p.code)[dates.length - 1]);
  return {
    pnl,
    excess: pnl - (base.at(-1) / base[start - 1] - 1),
    drawdown: drawdown(curve),
    closed: closed.length,
    win: closed.length ? wins.length / closed.length : null,
    ratio: wins.length && losses.length ? -mean(wins) / mean(losses) : null,
    entered,
    skipOpen,
    skipLot,
    deferred,
    signals,
    exposure: exposure / (dates.length - start),
    adjustments,
    matched: benchmarkEntry ? matched / capital : null,
    stale: stale.length,
    fees: fees / capital,
    curve,
    journal,
    weights,
    ...(recordBatches ? { batches } : {}),
  };
}
module.exports = { china, outside, simulate, drawdown };

function summary(panel, full, target, marketData) {
  const { market, dates, base, start, benchmark, books, meta } = panel;
  const cn = market === "cn";
  const axis = dates.slice(start - 1),
    bm = base.slice(start - 1).map((p) => p / base[start - 1]);
  const nav = axis.map((d, i) => [d, bm[i]]);
  const trades = [];
  const rows = books.map((book) => {
    const { journal, curve, weights, ...stats } = simulate(panel, book, {
      trace: full,
      recordBatches: full && cn && !book.candidate,
    });
    const result = {
      id: book.id,
      name: book.name,
      candidate: book.candidate,
      ...stats,
    };
    if (!full) return result;
    trades.push(...journal);
    curve.forEach((v, i) => nav[i].push(v));
    const run = (opts) => simulate(panel, book, opts).pnl;
    const compare = (opts) => {
      const { pnl, drawdown, win, ratio, closed, exposure, matched, stale } =
        simulate(panel, book, opts);
      return { pnl, drawdown, win, ratio, closed, exposure, matched, stale };
    };
    const first = cn ? compare({ limit: 1 }) : null,
      all = cn ? compare({ limit: Infinity, lot: 0 }) : null;
    return {
      ...result,
      curve,
      weights,
      memo: book.memo,
      formula: book.formula,
      double: run({ cost: 0.002 }),
      delay: run({ delay: 2 }),
      short: run({ hold: cn ? 3 : 10 }),
      long: run({ hold: cn ? 10 : 30 }),
      ...(cn
        ? {
            gross: run({ cashDividend: true }),
            one: first.pnl,
            pool: all.pnl,
            groups: [first, all],
          }
        : {}),
    };
  });
  const data = { market, benchmark, meta, bm, axis, rows, dd: drawdown(bm) };
  const comparison = cn
    ? require("./timing.cjs").study(marketData, panel, simulate, trades, full)
    : null;
  if (cn) data.timing = comparison.timing;
  fs.writeFileSync(target + ".json", JSON.stringify(data));
  if (full) {
    const write = (suffix, header, records, prefix = target) => {
      const pathName = prefix + "-" + suffix + ".csv";
      fs.writeFileSync(
        pathName,
        "\ufeff" +
          header.join(",") +
          "\r\n" +
          records
            .map((row) =>
              row
                .map((x) =>
                  typeof x === "number" && !Number.isInteger(x)
                    ? Number(x.toFixed(9))
                    : x,
                )
                .join(","),
            )
            .join("\r\n"),
      );
    };
    write(
      "nav",
      [
        "日期",
        benchmark,
        ...rows.map((r) => r.name),
        ...rows.map((r) => r.name + "仓位"),
      ],
      nav.map((line, i) => [...line, ...rows.map((r) => r.weights[i])]),
    );
    const tradeHeader = [
      "策略ID",
      "策略",
      "信号日",
      "代码",
      "买入日",
      "开盘价",
      "初始数量",
      "含费成本",
      "卖出或估值日",
      "收盘或标记价格",
      "最新数量",
      "状态",
      "净值金额",
      "收益率(小数)",
    ];
    write("trades", tradeHeader, trades);
    if (cn)
      write(
        "trades",
        [...tradeHeader, "方案", "当批资金比例(小数)"],
        comparison.trades,
        path.join(path.dirname(target), "timing"),
      );
    if (cn)
      write(
        "close-trades",
        tradeHeader.map((h) => (h === "开盘价" ? "买入收盘价" : h)),
        comparison.closeTrades,
        path.join(path.dirname(target), "timing"),
      );
  }
}
if (require.main === module) {
  const [market, input, aux, target, mode] = process.argv.slice(2);
  const load = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  let panel;
  if (market === "cn") {
    global.window = {};
    require(path.resolve(input));
    panel = china(window.labMarket, load(aux));
  } else {
    panel = outside(load(input), market, Number(aux));
  }
  summary(
    panel,
    mode === "full",
    target,
    market === "cn" ? window.labMarket : null,
  );
  console.log(
    market,
    panel.dates[panel.start],
    panel.dates.at(-1),
    panel.meta.count,
  );
}
