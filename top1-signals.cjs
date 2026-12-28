// Emit only values known at each close, using the dashboard's formula engine.
global.window = {};
require("./results/market.js");
const lab = require("./lab.js"),
  market = window.labMarket;
const rules = [...lab.seeds, ...lab.notes];
const days = market.dates.map(() => rules.map(() => []));
const index = new Map(market.dates.map((d, i) => [d, i]));
lab.run(
  market,
  rules,
  market.dates[0],
  market.dates.at(-1),
  (v, date, code, x) => {
    const round = (n) => Number(n.toFixed(4));
    days[index.get(date)][v].push([
      code,
      "",
      x.C,
      round(x.ZXDKX),
      round(x.ZXDQ),
      x.DIF,
      round(Math.max(0, x.红柱高度)),
      round(Math.max(0, x.绿柱高度)),
    ]);
  },
);
process.stdout.write(
  JSON.stringify({
    dates: market.dates,
    hs300: market.hs300,
    rules: rules.map(({ id, name }) => ({ id, name })),
    days,
  }),
);
