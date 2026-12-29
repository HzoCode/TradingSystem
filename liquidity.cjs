// Same trailing liquidity proxy in the annual simulation and the next-day plan.
// Prices in cents, volumes in shares. Both arrays end on the stock's last bar.
function liquidity(bars, volumes, j) {
  if (j < 95) return 0;
  const end = volumes.length - bars.length / 5 + j / 5;
  if (end < 19) throw Error("流动性所需的成交量不足");
  let value = 0;
  for (let k = 0; k < 20; k++) value += bars[j - 5 * k + 4] * volumes[end - k];
  return value / 2000;
}

function rank(codes, metric) {
  return codes.sort(
    (a, b) => metric(b) - metric(a) || a.localeCompare(b, "en"),
  );
}

function plan(sorted, state) {
  const shortlist = sorted.slice(0, 5);
  const weight = shortlist.length ? state.weight : 0;
  return { shortlist, weight, perName: weight ? weight / shortlist.length : 0 };
}

module.exports = { liquidity, rank, plan };
