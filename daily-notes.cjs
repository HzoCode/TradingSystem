// The scanner and the browser use the very same formulas and OHLCV snapshot.
const lab = require("./lab.js");
global.window = {};
require("./results/market.js");
const market = window.labMarket;
const end = market.dates.at(-1);
const rules = [lab.seeds[1], ...lab.notes];
const strategies = rules.map(({ id, name }) => ({ id, name, rows: [] }));
lab.run(market, rules, end, end, (v, date, code, x) => {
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
});
process.stdout.write(JSON.stringify({ date: String(end), strategies }));
