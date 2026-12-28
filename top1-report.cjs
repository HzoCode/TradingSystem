const fs = require("node:fs");
const path = require("node:path");
const { simulate } = require("./returns.js");
global.window = {};
require("./results/market.js");
const market = window.labMarket;
const { dates, hs300, days, rules } = JSON.parse(fs.readFileSync(0, "utf8"));
const out = path.join(__dirname, "results");
const quotes = new Map(),
  limited = new Map();
for (const [code, a] of market.stocks) {
  const prices = [],
    test = [];
  for (let j = a.length - 5; j >= 0 && a[j] >= 0; j -= 5) {
    const [i, o, h, l, c] = a.slice(j, j + 5);
    prices[i] = [o, c];
    const closed = h === l && j > 0;
    test[i] = [closed && o > a[j - 1] ? 0 : o, c, !(closed && c < a[j - 1])];
  }
  quotes.set(code, prices);
  limited.set(code, test);
}
const windows = [1, 3, 5, 10, 20, 30],
  last = dates.length - 1;
const percent = (x) => (x == null ? "" : (100 * x).toFixed(4) + "%");
const write = (file, rows) =>
  fs.writeFileSync(
    path.join(out, file),
    "\ufeff" +
      rows
        .map((row) =>
          row
            .map((x) => '"' + String(x ?? "").replaceAll('"', '""') + '"')
            .join(","),
        )
        .join("\r\n"),
  );
const detail = [
  [
    "策略",
    "信号日",
    "来源",
    "行业快照",
    "入选数",
    "代码",
    "参考简称",
    "评分",
    "入选收盘",
    "次日开盘日",
    "开盘价",
    "计划卖出实际成交日",
    "卖出价",
    "交易净收益",
    "状态",
    ...windows.map((n) => "T+" + n + "收盘收益"),
  ],
];
const summary = [
  [
    "策略",
    "模拟起日",
    "截至",
    "交易日数",
    "TOP1净收益",
    "TOP5净收益",
    "全部净收益",
    "沪深300",
    "超额百分点",
    "组合最大回撤",
    "平仓胜率",
    "开仓笔数",
    "平仓笔数",
    "跳过开仓",
    "单一价格上涨不买下跌不卖情景",
  ],
];
const nav = [["日期", "沪深300", ...rules.map((v) => v.name)]];
const report = { date: dates[last], first: dates[0], rows: [] };
for (const [v, rule] of rules.entries()) {
  const signals = days.map((d) => d[v]);
  const top = signals.map((s) => s.top.map((r) => r[0]));
  const one = top.map((row) => row.slice(0, 1));
  const all = signals.map((s) => s.all);
  const entry = {
    name: rule.name,
    id: rule.id,
    signals: [],
    spans: {},
    forward: [],
  };
  const returns = windows.map(() => []);
  for (const [i, s] of signals.entries()) {
    const [code, score, name] = s.top[0] || [];
    const p = quotes.get(code) || [];
    const base = p[i]?.[1],
      open = p[i + 1]?.[0];
    let exit = i + 5;
    while (exit <= last && !p[exit]) exit++;
    const sell = p[exit]?.[1];
    const net = open && sell ? (sell * 0.999) / (open * 1.001) - 1 : null;
    const status = !code
      ? s.all.length
        ? "无有效评分"
        : "无信号"
      : i === last
        ? "待开盘"
        : !open
          ? "未买入"
          : net == null
            ? "持仓中"
            : "已平仓";
    const moves = windows.map((n, k) => {
      if (!base || i + n > last) return null;
      for (let u = i + 1; u <= i + n; u++) if (!p[u]) return null;
      const gain = p[i + n][1] / base - 1;
      returns[k].push(gain);
      return gain;
    });
    entry.signals.push({
      date: dates[i],
      code,
      name,
      score,
      status,
      net,
      origin: s.origin,
      sector: s.sectorDate,
    });
    detail.push([
      rule.name,
      dates[i],
      s.origin,
      s.sectorDate,
      s.all.length,
      code,
      name,
      score,
      base ? base / 100 : null,
      code ? dates[i + 1] : null,
      open ? open / 100 : null,
      net != null ? dates[exit] : null,
      net != null ? sell / 100 : null,
      percent(net),
      status,
      ...moves.map(percent),
    ]);
  }
  entry.forward = returns.map((a, i) => ({
    days: windows[i],
    count: a.length,
    avg: a.length ? a.reduce((s, r) => s + r, 0) / a.length : null,
    win: a.length ? a.filter((r) => r > 0).length / a.length : null,
  }));
  for (const n of [last, 30]) {
    const start = dates.length - n;
    const stats = simulate(market, one, quotes, start);
    const five = simulate(market, top, quotes, start).pnl;
    const pool = simulate(market, all, quotes, start).pnl;
    const restricted = simulate(market, one, limited, start).pnl;
    entry.spans[n] = { ...stats, five, pool, restricted };
    summary.push([
      rule.name,
      dates[start],
      dates[last],
      n,
      ...[stats.pnl, five, pool, stats.benchmark].map(percent),
      (stats.excess * 100).toFixed(4),
      percent(stats.drawdown),
      percent(stats.win),
      stats.entries,
      stats.closed,
      stats.skipped,
      percent(restricted),
    ]);
  }
  report.rows.push(entry);
}
dates.forEach((d, i) =>
  nav.push([
    d,
    (hs300[i] / hs300[0]).toFixed(7),
    ...report.rows.map((r) => r.spans[last].curve[i].toFixed(7)),
  ]),
);
for (const [f, rows] of Object.entries({
  "top1-summary": summary,
  "top1-detail": detail,
  "top1-nav": nav,
}))
  write(f + ".csv", rows);
fs.writeFileSync(
  path.join(out, "top1.js"),
  "window.topOne=" + JSON.stringify(report) + ";",
);
console.table(summary.slice(1));
