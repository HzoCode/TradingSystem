const assert = require("node:assert/strict");
const fs = require("node:fs");
const { china, outside, simulate, drawdown } = require("./annual.cjs");
const lab = require("./lab.js");
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const block = (o, c = o, buy = true, sell = true) => ({
  open: o,
  close: c,
  buy,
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
