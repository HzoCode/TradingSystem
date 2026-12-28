// Rolling portfolios: five separately funded sleeves, no look-ahead at entry.
const Portfolio = (() => {
  function simulate(market, signals, quotes, start, cost = 0.001) {
    const { dates, hs300 } = market;
    const sleeves = Array.from({ length: 5 }, () => ({ cash: 0.2, lots: [] }));
    const curve = [1],
      trades = [];
    const daily = [];
    let drawdown = 0,
      peak = 1,
      skipped = 0,
      entries = 0,
      active = 0;
    for (let i = start; i < dates.length; i++) {
      const slot = sleeves[(i - start) % 5],
        batch = signals[i - 1] || [];
      if (batch.length && slot.cash > 0) {
        const budget = slot.cash / batch.length;
        for (const code of batch) {
          const prices = quotes.get(code),
            open = prices[i]?.[0];
          if (!open) {
            skipped++;
            continue;
          }
          slot.cash -= budget;
          slot.lots.push({
            code,
            entry: i,
            qty: budget / (open * (1 + cost)),
            budget,
            mark: open,
          });
          entries++;
        }
        if (slot.cash < 1e-12) slot.cash = 0;
      }
      let equity = 0;
      if (sleeves.some((s) => s.lots.length)) active++;
      for (const s of sleeves) {
        s.lots = s.lots.filter((lot) => {
          const close = quotes.get(lot.code)[i]?.[1];
          if (close) lot.mark = close;
          if (
            i >= lot.entry + 4 &&
            close &&
            quotes.get(lot.code)[i][2] !== false
          ) {
            const proceeds = lot.qty * close * (1 - cost);
            s.cash += proceeds;
            trades.push(proceeds / lot.budget - 1);
            return false;
          }
          equity += lot.qty * lot.mark;
          return true;
        });
        equity += s.cash;
      }
      daily.push({ entries, closed: trades.length, skipped, active });
      curve.push(equity);
      peak = Math.max(peak, equity);
      drawdown = Math.min(drawdown, equity / peak - 1);
    }
    const windows = {};
    if (curve.length === 31) {
      for (const n of [1, 3, 5, 10, 20]) {
        const first = 30 - n,
          prior = daily[first - 1];
        const values = curve.slice(first).map((v) => v / curve[first]);
        const recentTrades = trades.slice(prior.closed);
        const ret = values.at(-1) - 1;
        const bm = hs300.at(-1) / hs300.at(-1 - n) - 1;
        let running = 1,
          dd = 0;
        for (const val of values) {
          running = Math.max(running, val);
          dd = Math.min(dd, val / running - 1);
        }
        windows["d" + n] = {
          start: dates.at(-n),
          base: dates.at(-1 - n),
          end: dates.at(-1),
          days: n,
          pnl: ret,
          benchmark: bm,
          excess: ret - bm,
          drawdown: dd,
          entries: entries - prior.entries,
          closed: recentTrades.length,
          skipped: skipped - prior.skipped,
          active: active - prior.active,
          win: recentTrades.length
            ? recentTrades.filter((x) => x > 0).length / recentTrades.length
            : null,
          curve: values,
        };
      }
    }
    const pnl = curve.at(-1) - 1,
      benchmark = hs300.at(-1) / hs300[start - 1] - 1;
    return {
      start: dates[start],
      base: dates[start - 1],
      end: dates.at(-1),
      days: dates.length - start,
      pnl,
      benchmark,
      excess: pnl - benchmark,
      drawdown,
      entries,
      closed: trades.length,
      skipped,
      active,
      win: trades.length
        ? trades.filter((x) => x > 0).length / trades.length
        : null,
      curve,
      windows,
    };
  }
  function rolling(lab, market, rules) {
    const { dates, stocks } = market;
    if (dates.length < 32 || !stocks[0]?.[2])
      throw Error("请更新含成交量的盘后快照");
    const end = String(dates.at(-1)),
      cutoff = new Date(
        end.slice(0, 4) +
          "-" +
          end.slice(4, 6) +
          "-" +
          end.slice(6) +
          "T00:00:00Z",
      );
    cutoff.setUTCDate(cutoff.getUTCDate() - 30);
    const natural = dates.findIndex(
      (d) => d > Number(cutoff.toISOString().slice(0, 10).replaceAll("-", "")),
    );
    const start = dates.length - 30,
      book = rules.map(() => []),
      quotes = new Map();
    const positions = new Map(dates.map((d, i) => [d, i]));
    lab.run(
      market,
      rules,
      dates[Math.min(start, natural) - 1],
      dates.at(-1),
      (v, d, c) => {
        const i = positions.get(d);
        (book[v][i] ??= []).push(c);
        quotes.set(c, null);
      },
    );
    for (const [code, a] of stocks) {
      if (!quotes.has(code)) continue;
      const series = [];
      for (let j = a.length - 5; j >= 0 && a[j] >= 0; j -= 5)
        series[a[j]] = [a[j + 1], a[j + 4]];
      quotes.set(code, series);
    }
    return rules.map((v, i) => {
      const trading = simulate(market, book[i], quotes, start);
      return {
        name: v.name,
        id: v.id,
        today: book[i].at(dates.length - 1) || [],
        calendar: simulate(market, book[i], quotes, natural),
        trading,
        ...trading.windows,
      };
    });
  }
  return { simulate, rolling };
})();
if (typeof module !== "undefined") module.exports = Portfolio;
