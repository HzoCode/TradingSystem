// The scanner and the browser use the very same formulas and OHLCV snapshot.
const lab = require("./lab.js");
const { liquidity, rank, plan } = require("./liquidity.cjs");
global.window = {};
require("./results/market.js");
const market = window.labMarket;
const end = market.dates.at(-1);
const rules = [...lab.seeds, ...lab.notes];
const strategies = rules.map(({ id, name }) => ({ id, name, rows: [] }));
lab.run(
  market,
  rules,
  end,
  end,
  (v, date, code, x) => {
    const rounded = (v, n = 4) => Number(v.toFixed(n));
    strategies[v].rows.push([
      code,
      "",
      x.C,
      rounded(x.ZXDKX),
      rounded(x.ZXDQ),
      rounded(x.DIF, 6),
      rounded(Math.max(0, x.红柱高度)),
      rounded(Math.max(0, x.绿柱高度)),
    ]);
  },
  true,
);
const { policy, regimes } = require("./regime.cjs");
const timing = { policy, ...regimes(market).at(-1) };
const metrics = new Map();
for (const [code, bars, volumes] of market.stocks) {
  const j = bars.length - 5;
  if (bars[j] === market.dates.length - 1)
    metrics.set(code, liquidity(bars, volumes, j));
}
timing.plans = Object.fromEntries(
  strategies.map(({ id, rows }) => [
    id,
    plan(
      rank(
        rows.map((r) => r[0]),
        (code) => metrics.get(code),
      ),
      timing,
    ),
  ]),
);
process.stdout.write(
  JSON.stringify({
    date: String(end),
    strategies: strategies.slice(1),
    timing,
  }),
);
