// One policy for the close-of-day scanner and every historical A-share signal.
// A fraction always applies to the next rotating sleeve's free cash.
const policy = Object.freeze({
  id: "trend-breadth-vol-1",
  name: "趋势广度控仓",
  fast: 20,
  slow: 60,
  minimum: 0.4,
  strong: 0.55,
  volTarget: 0.15,
  annualDays: 252,
  base: 0.5,
  step: 0.25,
});

function decision({ close, ma20, ma60, breadth, vol }) {
  const p = policy;
  if (
    ![close, ma20, ma60, breadth, vol].every(Number.isFinite) ||
    Math.min(close, ma20, ma60) <= 0 ||
    breadth < 0 ||
    breadth > 1 ||
    vol < 0
  )
    throw Error("择时行情异常");
  const gate = close > ma60 && breadth >= p.minimum;
  const scale = vol > p.volTarget ? p.volTarget / vol : 1;
  const budget = gate
    ? p.base + p.step * (Number(close > ma20) + Number(breadth >= p.strong))
    : 0;
  return { gate, budget, scale, weight: budget * scale };
}

function regimes(m, minimumSample = 4000) {
  const { dates, prior300, hs300, stocks } = m;
  const { fast, slow, annualDays } = policy;
  if (
    prior300?.length < slow ||
    !prior300 ||
    hs300.length !== dates.length ||
    !dates.length ||
    dates.some((d, i) => i && d <= dates[i - 1])
  ) {
    throw Error("择时所需的指数历史或日期不完整");
  }
  const prices = prior300.concat(hs300);
  if (prices.some((v) => !(Number.isFinite(v) && v > 0)))
    throw Error("指数收盘异常");
  const above = dates.map(() => 0),
    sample = dates.map(() => 0);
  // Only stocks trading at this close and having 20 actual bars vote.
  // Rolling sums in cents avoid rounding at a flat MA boundary.
  for (const [, bars] of stocks) {
    let sum = 0;
    for (let j = 0; j < bars.length; j += 5) {
      const i = bars[j],
        close = bars[j + 4];
      sum += close;
      if (j >= fast * 5) sum -= bars[j + 4 - fast * 5];
      if (i < 0 || j < (fast - 1) * 5) continue;
      sample[i]++;
      if (close * fast > sum) above[i]++;
    }
  }
  return dates.map((date, i) => {
    if (sample[i] < minimumSample || sample[i] > (m.counts?.[i] ?? Infinity))
      throw Error("市场广度样本异常 " + date);
    const t = prior300.length + i;
    const ma = (n) =>
      prices.slice(t - n + 1, t + 1).reduce((s, x) => s + x, 0) / (100 * n);
    const returns = prices
      .slice(t - fast + 1, t + 1)
      .map((v, j) => v / prices[t - fast + j] - 1);
    const mean = returns.reduce((s, x) => s + x, 0) / fast;
    const vol = Math.sqrt(
      (annualDays * returns.reduce((s, x) => s + (x - mean) ** 2, 0)) /
        (fast - 1),
    );
    const factors = {
      date,
      close: prices[t] / 100,
      ma20: ma(fast),
      ma60: ma(slow),
      above: above[i],
      sample: sample[i],
      breadth: above[i] / sample[i],
      vol,
    };
    return { ...factors, ...decision(factors) };
  });
}

module.exports = { policy, regimes, decision };
