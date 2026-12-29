const { policy, regimes } = require("./regime.cjs");
const { plan } = require("./liquidity.cjs");

// Ex-post control ONLY. Find a constant fraction with similar realized mean
// equity exposure. The search never scores profits and never feeds a trade.
function matchExposure(target, test) {
  let lo = 0,
    hi = 1,
    best = null;
  for (let j = 0; j < 18; j++) {
    const fraction = j === 0 ? 0 : j === 1 ? 1 : (lo + hi) / 2;
    const gap = test(fraction) - target;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { fraction, gap };
    if (Math.abs(gap) < 1e-7) break;
    if (j >= 2) {
      if (gap > 0) hi = fraction;
      else lo = fraction;
    }
  }
  return best.fraction;
}

function study(market, panel, simulate, originalTrades, full) {
  const states = regimes(market);
  const entries = states.slice(panel.start - 1, -1);
  const only = states.map((s) => Number(s.gate));
  const after = states.map((s) => s.weight);
  const books = panel.books.filter((b) => !b.candidate);
  if (books.length !== 6) throw Error("择时对照须包含原六套策略");
  const ids = new Set(books.map((b) => b.id));
  const trades = originalTrades
    .filter((row) => ids.has(row[0]))
    .map((row) => [...row, "原版", 1]);
  const index = new Map(panel.dates.map((d, i) => [d, i]));
  const closeTrades = [];
  const rows = books.map((book) => {
    const run = (sizing, opts = {}) =>
      simulate(panel, book, { sizing, ...opts });
    function variant(sizing, label) {
      const { curve, weights, journal, ...metrics } = run(sizing, {
        trace: full,
        recordBatches: full && sizing !== null && label !== "等仓位对照",
      });
      if (!full) return metrics;
      for (const row of journal)
        trades.push([...row, label, sizing[index.get(row[2])]]);
      return { ...metrics, curve, weights };
    }
    const result = {
      id: book.id,
      name: book.name,
      only: variant(only, "仅择时"),
      after: variant(after, "择时加动态仓位"),
    };
    if (full) {
      result.next = plan(book.signals.at(-1), states.at(-1));
      // Counterfactual: same stocks, same previous close's decision and exit
      // date. Only the entry auction and therefore fills and cash paths differ.
      const { journal, ...late } = run(after, {
        entry: "close",
        trace: true,
        recordBatches: true,
      });
      result.late = late;
      closeTrades.push(...journal);
      Object.assign(result.after, {
        double: run(after, { cost: 0.002 }).pnl,
        delay: run(after, { delay: 2 }).pnl,
        gross: run(after, { cashDividend: true }).pnl,
      });
      const fraction = matchExposure(
        result.after.exposure,
        (f) => run(states.map(() => f)).exposure,
      );
      result.fixed = {
        ...variant(
          states.map(() => fraction),
          "等仓位对照",
        ),
        fraction,
      };
    }
    return result;
  });
  const timing = {
    policy,
    rows,
    allowed: entries.filter((s) => s.gate).length,
  };
  // Aligned with the NAV axis. Last close is for the NEXT session, never P&L.
  if (full) timing.states = states.slice(panel.start - 1);
  return { timing, trades, closeTrades };
}
module.exports = { study, matchExposure };
