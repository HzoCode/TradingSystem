const assert = require("node:assert/strict");
const lab = require("./lab.js");
assert.throws(() => lab.compile("alert(1)"));
assert.throws(() => lab.compile("C >"));
assert.equal(
  lab.compile("XG: (C > O OR DIF >= 0) AND 强势短期;")({
    C: 3,
    O: 4,
    DIF: 1,
    强势短期: true,
  }),
  true,
);
assert.equal(
  lab.valid(
    {
      engine: 1,
      id: "V3",
      parent: "V1",
      name: "test",
      time: "test",
      formula: "C > 0",
    },
    0,
  ),
  true,
);
const bars = (prices) => {
  const a = [];
  for (let i = -113; i < prices.length; i++) {
    const c = i < 0 ? 100 : prices[i];
    if (c) a.push([Math.max(-1, i), c, c + 1, c - 1, c]);
  }
  return a.flat();
};
const market = {
  dates: [1, 2, 3, 4],
  hs300: [100, 102, 101, 104],
  stocks: [
    ["sh600000", bars([100, 120, 90, 110])],
    ["sz000001", bars([100, 95, 100, 95])],
    ["sz300001", bars([100, null, 100, 90])],
  ],
};
const rules = [{ formula: "C > 0" }, { formula: "沪市" }];
const [all, sh] = lab.run(market, rules, 1, 1);
const near = (v, e) => assert.ok(Math.abs(v - e) < 1e-10);
near(all[1].avg, 0.025);
near(all[1].ratio, 2);
near(all[1].win, 0.5);
near(all[1].benchmark, 0.04);
near(all[1].excess, -0.015);
near(all[1].worst, -0.25);
assert.equal(all[1].gap, 1);
assert.equal(all[2].pending, 3);
assert.equal(all[2].avg, null);
assert.equal(sh[1].ratio, null);
assert.equal(sh[1].n, 1);
assert.throws(() => lab.run(market, rules, 2, 1));
if (require("node:fs").existsSync(__dirname + "/results/market.js")) {
  global.window = {};
  require("./results/market.js");
  require("./results/latest.js");
  const m = window.labMarket,
    expected = new Set(window.dailyScan.rows.map((r) => r[0]));
  lab.run(m, [lab.seeds[0]], m.dates.at(-1), m.dates.at(-1), (_, day, code) =>
    assert.ok(expected.delete(code), code),
  );
  assert.equal(expected.size, 0);
}
console.log("Version lab tests passed");

const portfolio = require("./returns.js");
const portfolioMarket = {
  dates: [1, 2, 3, 4, 5, 6, 7],
  hs300: [100, 101, 102, 103, 104, 105, 106],
};
const prices = new Map([
  [
    "a",
    [
      null,
      [100, 101],
      [105, 106],
      [107, 108],
      [109, 110],
      [110, 120],
      [100, 50],
    ],
  ],
]);
const batch = [["a"]];
const simulation = portfolio.simulate(portfolioMarket, batch, prices, 1, 0);
near(simulation.pnl, 0.04);
near(simulation.benchmark, 0.06);
near(simulation.win, 1);
assert.equal(simulation.closed, 1);
near(
  portfolio.simulate(portfolioMarket, batch, prices, 1).pnl,
  0.2 * ((1.2 * 0.999) / 1.001 - 1),
);
prices.get("a")[5] = null;
const halt = portfolio.simulate(portfolioMarket, batch, prices, 1, 0);
near(halt.pnl, -0.1);
near(halt.curve[5], 1.02);
prices.get("a")[1] = null;
assert.equal(portfolio.simulate(portfolioMarket, batch, prices, 1).skipped, 1);
for (const rule of lab.notes) {
  assert(lab.compile(rule.formula));
  assert(
    lab.valid(
      {
        engine: 1,
        id: "V3",
        parent: rule.id,
        name: "复核",
        time: "now",
        formula: rule.formula,
      },
      0,
    ),
  );
}
console.log("Portfolio tests passed");

if (global.window?.noteScans) {
  const m = window.labMarket;
  const reports = portfolio.rolling(lab, m, [lab.seeds[1], ...lab.notes]);
  for (const r of reports) {
    const { scan, report } = window.noteScans[r.id];
    assert.deepEqual(
      r.today,
      scan.rows.map((x) => x[0]),
    );
    assert.deepEqual(
      report.groups.live.filter((x) => x[0] === scan.date).map((x) => x[1]),
      r.today,
    );
    if (scan.review?.order.length) {
      assert.equal(report.top5[0].date, scan.date);
      assert.deepEqual(
        report.top5[0].picks.map((x) => x.code),
        scan.review.order.slice(0, 5),
      );
    }
    for (const n of [1, 3, 5, 10, 20]) {
      const stats = r["d" + n];
      near(stats.pnl, r.trading.curve.at(-1) / r.trading.curve.at(-1 - n) - 1);
      near(stats.benchmark, m.hs300.at(-1) / m.hs300.at(-1 - n) - 1);
      assert.equal(stats.curve.length, n + 1);
    }
  }
  console.log("Strategy reports and trailing returns passed");
}
