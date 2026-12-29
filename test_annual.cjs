const assert = require("node:assert/strict");
const fs = require("node:fs");
const { china, outside, simulate, drawdown } = require("./annual.cjs");
const { decision, regimes, policy } = require("./regime.cjs");
const { matchExposure } = require("./timing.cjs");
const { plan, rank, liquidity } = require("./liquidity.cjs");
const lab = require("./lab.js");
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const block = (o, c = o, buy = true, sell = true) => ({
  open: o,
  close: c,
  buy,
  buyClose: buy,
  sell,
});
function panel(quotes, events = [], base = quotes.map(() => 100)) {
  return {
    dates: quotes.map((_, i) => i),
    base,
    opens: base.map(() => 100),
    quotes: new Map([["A", quotes]]),
    events: new Map([["A", events]]),
    market: "cn",
    start: 2,
  };
}
function study(p, opt = {}, ids = [1]) {
  const signals = p.dates.map((_, i) => (ids.includes(i) ? ["A"] : []));
  return simulate(p, { signals }, { cost: 0, hold: 2, trace: true, ...opt });
}
// Same-day jumps and tomorrow's return must not affect today's signal or price paid.
const p = panel(
  [null, block(5), block(10, 11), block(11, 12), block(12, 13)],
  [],
  [100, 100, 110, 115, 130],
);
const r = study(p);
near(r.pnl, 0.1);
near(r.curve[1], 1.05);
near(r.matched, 0.075);
near(r.excess, -0.2);
assert.deepEqual(
  r.weights.slice(1).map((x) => x > 0),
  [true, true, false],
);
assert.deepEqual(r.journal[0].slice(2, 6), [1, "A", 2, 10]);
assert.equal(r.closed, 1);
assert.equal(r.win, 1);
assert.equal(r.ratio, null);
near(study(p, { cost: 0.001, lot: 0 }).pnl, ((1.2 * 0.999) / 1.001 - 1) / 2);
near(study(p, { delay: 2 }).journal[0][5], 11);
assert.throws(() => study(p, { delay: 0 }));
assert.equal(study(p, {}, [4]).entered, 0);
// Both auctions act on yesterday's signal. Close entry skips the first day's
// intraday move, including for the matched index. Sell dates stay fixed.
const end = study(p, { entry: "close", lot: 0, recordBatches: true });
near(end.curve[1], 1);
near(end.pnl, (12 / 11 - 1) / 2);
near(end.matched, (115 / 110 - 1) / 2);
assert.deepEqual(end.journal[0].slice(2, 6), [1, "A", 2, 11]);
assert.equal(end.journal[0][8], 3);
assert.equal(end.batches[0].date, 2);
near(end.batches[0].stake, 0.5);
near(end.batches[0].free, 500000);
near(end.batches[1].priorCapital, 1000000);
assert.deepEqual(end.batches[0].bought, ["A"]);
assert.equal(end.batches[1].planned, 0);
assert.throws(() => study(p, { entry: "signal" }));
assert.throws(() => study(p, { entry: "close", hold: 1 }));
assert.throws(() => study(p, { entry: "close", delay: 0 }));
const terminal = study(p, { entry: "close", cost: 0.001, lot: 0 }, [3]);
assert.equal(terminal.win, null);
assert.equal(terminal.closed, 0);
near(terminal.pnl, (1 / 1.001 - 1) / 2);
const gated = study(
  p,
  { recordBatches: true, cost: 0.001, sizing: [0, 0.75, 0, 0, 0] },
  [1, 2],
);
near(gated.batches[0].planned, 375000);
near(gated.batches[0].spent, 37400 * 10 * 1.001);
near(gated.batches[0].stake, gated.batches[0].spent / 1e6);
near(gated.batches[1].priorCapital, 1e6 * gated.curve[1]);
assert.equal(gated.batches[1].spent, 0);
assert.deepEqual(gated.batches[1].candidates, ["A"]);
assert.deepEqual(gated.batches[1].bought, []);
for (const buy of [true, false]) {
  const split = panel([
    null,
    block(10),
    { ...block(10, 11, buy), buyClose: !buy },
    block(11, 12),
  ]);
  assert.equal(study(split).entered, Number(buy));
  assert.equal(study(split, { entry: "close" }).entered, Number(!buy));
}
// The same lag determines both stock and size. The next close may shut the
// gate without liquidating an existing lot or changing its exit.
const half = study(p, { sizing: [0, 0.5, 0, 0, 1] }, [1, 2, 3]);
near(half.pnl, 0.05);
assert.equal(half.entered, 1);
assert.equal(half.signals, 1);
assert.equal(half.journal[0][6], 25000);
assert.equal(half.journal[0][8], 3);
assert.deepEqual(study(p, { sizing: Array(5).fill(1) }), r);
const skipped = study(p, { sizing: [0, 0, 0, 0, 1] }, [1, 2, 3, 4]);
assert.equal(skipped.win, null);
assert.equal(skipped.pnl, 0);
assert.equal(skipped.exposure, 0);
assert.equal(study(p, { sizing: [0, 0.001, 0, 0, 0] }).skipLot, 1);
assert.equal(study(p, { sizing: [0, 1, 0, 0, 0], delay: 2 }).entered, 1);
for (const invalid of [
  [0, 0],
  [0, -1, 0, 0, 0],
  [0, 2, 0, 0, 0],
  [0, NaN, 1, 1, 1],
]) {
  assert.throws(() => study(p, { sizing: invalid }), /仓位序列/);
}
const state = { close: 110, ma20: 105, ma60: 101, breadth: 0.55, vol: 0 };
const decide = (opts) => decision({ ...state, ...opts }).weight;
near(decide({}), 1);
near(decide({ vol: 0.3 }), 0.5);
near(decide({ vol: 0.15, breadth: 0.4 }), 0.75);
near(decide({ ma20: 110, breadth: 0.4 }), 0.5);
near(decide({ ma20: 111, breadth: 0.55 }), 0.75);
near(decide({ ma60: 110 }), 0);
near(decide({ breadth: 0.39999 }), 0);
assert.throws(() => decide({ vol: Infinity }));
assert.throws(() => decide({ breadth: -1 }));
const stock = (code, prices, warmup = 19) => [
  code,
  Array(warmup)
    .fill(100)
    .concat(prices)
    .flatMap((c, i) =>
      c == null ? [] : [Math.max(-1, i - warmup), c, c, c, c],
    ),
];
function snapshot(tail) {
  return {
    dates: [1, 2, 3],
    hs300: [100, 102, tail],
    prior300: Array(60).fill(100),
    counts: [3, 2, 4],
    stocks: [
      stock("A", [120, 130, tail]),
      stock("B", [100, null, tail]),
      stock("C", [100, 120, tail], 17),
      stock("D", [null, null, tail]),
    ],
  };
}
const days = regimes(snapshot(110), 1);
assert.deepEqual(days.slice(0, 2), regimes(snapshot(80), 1).slice(0, 2));
assert.equal(days[0].sample, 2); // Exclude the new IPO and the suspended stock.
assert.equal(days[0].above, 1);
assert.equal(days[1].sample, 1);
assert.equal(days[2].sample, 4);
near(days[0].ma60, 1);
near(days[1].ma20, 1.001);
near(days[1].vol, 0.02 * Math.sqrt(252 / 20));
assert.throws(() => regimes(snapshot(110)), /样本异常/);
assert.throws(
  () => regimes({ ...snapshot(110), prior300: [100] }, 1),
  /指数历史/,
);
assert.deepEqual(plan([], { weight: 1 }), {
  shortlist: [],
  weight: 0,
  perName: 0,
});
assert.deepEqual(plan(["A", "B"], { weight: 0 }), {
  shortlist: ["A", "B"],
  weight: 0,
  perName: 0,
});
near(plan(["A", "B", "C", "D", "E", "F"], { weight: 0.75 }).perName, 0.15);
assert.deepEqual(
  rank(["D", "B", "A"], (code) => Number(code === "D")),
  ["D", "A", "B"],
);
near(liquidity(stock("A", [110])[1], Array(20).fill(10), 95), 10.05);
near(
  matchExposure(0, (x) => x * 0.75),
  0,
);
near(
  matchExposure(0.75, (x) => x * 0.75),
  1,
);
near(
  matchExposure(0.25, (x) => x * 0.5),
  0.5,
);
near(drawdown([1, 1.1, 1.0, 0.88, 1]), -0.2);
const halt = panel([
  null,
  null,
  block(10),
  null,
  block(10, 9, true, false),
  block(9, 8),
]);
const delayed = study(halt);
assert.equal(delayed.deferred, 2);
near(delayed.pnl, -0.1);
near(delayed.curve[2], 1);
assert.equal(delayed.journal[0][8], 5);
assert.equal(study(panel([null, null, block(10), null])).stale, 1);
assert.equal(
  study(panel([null, null, block(10, 10, false), block(20)])).skipOpen,
  1,
);
assert.equal(study(panel([null, null, block(5100), block(5000)])).skipLot, 1);
assert.equal(study(panel([null, null, block(10, 11)])).closed, 0);
// 10-for-10 bonus and a cash dividend on the original shares.
const distributions = panel(
  [null, null, block(10), block(4.5), block(4.5)],
  [null, null, null, [1, 1]],
);
near(study(distributions).pnl, -0.05);
near(study(distributions, { cashDividend: true }).pnl, 0);
near(study(distributions, { cashDividend: true }, [2]).pnl, 0);
for (const rule of lab.experiments) {
  assert.equal(
    lab.valid(
      {
        engine: 1,
        id: "V3",
        name: "测试",
        time: "t",
        parent: rule.id,
        formula: rule.formula,
      },
      0,
    ),
    true,
  );
}
// Simulated higher future volume/price cannot affect historical liquidity or ranking.
function cn(tail) {
  const days = [1, 2, 3, 4];
  const stocks = ["sh600001", "sh600002", "sz300001"].map((code, j) => {
    const a = [],
      v = [];
    for (let i = -120; i <= 3; i++) {
      const c = i < -28 ? 980 : i < 2 ? 1000 : tail;
      a.push(Math.max(-1, i), c, c + 5, c - 5, c);
      v.push(i < 2 ? (j === 0 ? 5 : 10) : tail);
    }
    return [code, a, v];
  });
  return china(
    {
      dates: days,
      hs300: [110, 110, 110, 110],
      open300: [109, 109, 109, 109],
      prior300: Array(60).fill(100),
      counts: days,
      stocks,
    },
    {},
  );
}
const old = cn(1000),
  up = cn(1100);
const calm = (b) => b.books.find((x) => x.id === "calm");
near(old.quotes.get("sh600001")[1].liquid, 50);
assert.deepEqual(calm(old).signals[1], ["sh600002", "sz300001", "sh600001"]);
assert.deepEqual(calm(old).signals[1], calm(up).signals[1]);
assert(!up.quotes.get("sh600001")[2].buy);
assert(up.quotes.get("sz300001")[2].buy);
assert(!up.quotes.get("sh600001")[2].buyClose);
assert(up.quotes.get("sz300001")[2].buyClose);
const chart = (delta) =>
  Array.from({ length: 80 }, (_, i) => [
    i,
    10,
    12,
    9,
    i < 70 ? 10 + i / 100 : 10 + delta,
    30,
  ]);
const cross = (x) => outside({ SPY: chart(0), AAA: chart(x) }, "us", 67);
assert.deepEqual(
  cross(1).books.map((x) => x.signals[69]),
  cross(-1).books.map((x) => x.signals[69]),
);
if (fs.existsSync(__dirname + "/results/annual.js")) {
  global.window = {};
  require("./results/annual.js");
  const { panels } = window.annualReport;
  const cn = panels.cn;
  if (cn.timing) {
    const { timing: t, axis } = cn;
    assert.deepEqual(t.policy, policy);
    assert.deepEqual(
      t.states.map((s) => s.date),
      axis,
    );
    assert.equal(t.allowed, t.states.slice(0, -1).filter((s) => s.gate).length);
    assert.deepEqual(
      t.rows.map((r) => r.id),
      cn.rows.filter((r) => !r.candidate).map((r) => r.id),
    );
    for (const r of t.rows) {
      assert.equal(r.prior.length, cn.prior.length);
      assert.equal(r.only.signals, r.after.signals);
      assert(r.after.signals <= t.allowed);
      const base = cn.rows.find((a) => a.id === r.id);
      for (const x of [base, r.only, r.after, r.fixed, r.late].filter(
        Boolean,
      )) {
        near(x.curve.at(-1) - 1, x.pnl);
        near(x.excess, x.pnl - cn.bm.at(-1) + 1);
        near(drawdown(x.curve), x.drawdown);
        assert.equal(x.weights.length, axis.length);
        assert(x.weights.every((y) => y >= 0 && y <= 1));
        if (x.batches) {
          assert.equal(x.batches.length, axis.length - 1);
          const stakes = [];
          for (const [i, b] of x.batches.entries()) {
            assert.equal(b.signal, axis[i]);
            assert.equal(b.date, axis[i + 1]);
            assert.equal(b.sleeve, (i % 5) + 1);
            assert.deepEqual(b.candidates, r.after.batches[i].candidates);
            near(b.priorCapital, x.curve[i] * 1e6);
            near(b.stake, b.spent / b.priorCapital);
            if (x === r.late || x === r.after)
              near(b.fraction, t.states[i].weight);
            if (b.bought.length) stakes.push(b.stake);
            const costs = Object.values(b.fills).map(([price, qty, cost]) => {
              near(cost, price * qty * 1.001);
              assert.equal(qty % 100, 0);
              return cost;
            });
            near(
              costs.reduce((a, v) => a + v, 0),
              b.spent,
            );
          }
          assert.equal(x.stakeStats.count, stakes.length);
          if (stakes.length) {
            near(
              x.stakeStats.avg,
              stakes.reduce((a, v) => a + v, 0) / stakes.length,
            );
            near(x.stakeStats.low, Math.min(...stakes));
            near(x.stakeStats.high, Math.max(...stakes));
          }
        }
        assert.equal(
          x.flatTail,
          x.weights.length -
            1 -
            Math.max(
              0,
              x.weights.findLastIndex((w) => w > 0),
            ),
        );
      }
    }
    if (fs.existsSync(__dirname + "/results/latest.js")) {
      require("./results/latest.js");
      const { timing } = window.dailyScan;
      if (timing && timing.date === axis.at(-1)) {
        const { policy: todayPolicy, plans, ...last } = timing;
        assert.deepEqual(todayPolicy, t.policy);
        assert.deepEqual(last, t.states.at(-1));
        for (const r of t.rows) assert.deepEqual(r.next, plans[r.id]);
      }
    }
  }
  for (const p of Object.values(panels)) {
    assert.equal(p.axis.length, p.bm.length);
    assert(p.axis.every((d, i) => !i || d > p.axis[i - 1]));
    for (const row of p.rows) {
      near(row.curve.at(-1) - 1, row.pnl);
      near(row.excess, row.pnl - p.bm.at(-1) + 1);
      near(row.drawdown, drawdown(row.curve));
      near(
        Object.values(row.months).reduce((x, y) => x * (1 + y), 1) - 1,
        row.pnl,
      );
      assert.equal(row.weights.length, p.axis.length);
      assert(row.weights.every((x) => x >= 0 && x <= 1));
      assert(
        Math.abs(
          row.weights.reduce((a, b) => a + b, 0) / (p.axis.length - 1) -
            row.exposure,
        ) < 1e-6,
      );
    }
  }
}
console.log("Annual strategy, chronology, execution and report tests passed");
