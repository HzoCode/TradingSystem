function overview() {
  const weights = [
    ...state.weights,
    Math.round((100 - state.weights[0] - state.weights[1]) * 10) / 10,
  ];
  const panels = window.annualReport?.panels;
  const daily = strategies.base.scan;
  const picks = Object.entries(strategies).filter(([, g]) => g.scan);
  const menu = (id, t) =>
    `<button data-do="tab" class="link" data-id="${id}">${t} ${icon("arrow", 14)}</button>`;
  const markets = [];
  function spark(prices) {
    if (!prices?.length) return "";
    const lo = Math.min(...prices),
      span = Math.max(...prices) - lo || 1;
    const d = prices
      .map((v, i) =>
        [(i * 96) / (prices.length - 1), 28 - (25 * (v - lo)) / span].join(","),
      )
      .join(" ");
    return `<svg aria-label="最近 30 日走势" width="98" height="32" viewBox="-1 0 98 32"><polyline points="${d}" fill="none" stroke="${prices.at(-1) < prices[0] ? "#0f8d78" : "#ba5644"}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  }
  const series =
    daily?.review?.market?.indexTail ||
    (String(window.annualReport?.date) === daily?.date
      ? panels?.cn.meta.indexTail
      : null);
  if (daily?.review)
    markets.push([
      "沪深 300",
      dayLabel(daily.date),
      series?.at(-1),
      daily.review.market.b1 / 100,
      3,
      series,
    ]);
  for (const [snapshot, code, name, tab] of [
    [window.usSnapshot, "^GSPC", "标普 500", 6],
    [window.cryptoSnapshot, "BTC", "BTC / USD", 7],
  ]) {
    const bars = snapshot?.assets[code]?.bars;
    if (!bars) continue;
    const b = bars.at(-1);
    markets.push([
      name,
      dayLabel(b[0]) + (snapshot.failed.includes(code) ? " · 旧数据" : ""),
      b[4],
      b[4] / bars.at(-2)[4] - 1,
      tab,
      bars.slice(-30).map((r) => r[4]),
    ]);
  }
  return `${ledgerBar()}${Timing.home()}<div class="overview">
    <section class="box">
      <div class="row"><h2>目标资产配置</h2><button class="link" data-do="weights">${icon("edit", 15)}调整配置</button></div>
      <div class="homeBar">${weights.map((v, i) => `<span style="width:${v}%;background:${colors[i]}"></span>`).join("")}</div>
      <div class="homeTargets">${weights.map((v, i) => `<div><small><b style="color:${colors[i]}">●</b> ${names[i]}</small><strong>${v}%</strong></div>`).join("")}</div>
      <div class="homeBudget"><small>规划进度</small><strong>${Math.round((100 - weights[2]) * 10) / 10}%</strong><button class="link" data-do="annual" data-market="allocation">配置回测 ${icon("arrow", 14)}</button></div>
      <div class="homeButtons">${menu(1, "策略管理")}${menu(2, "变更记录")}</div>
    </section>
    <section class="box">
      <div class="row"><h2>近一年回测</h2>${menu(5, "全部对比")}</div>
      ${
        panels
          ? `<div class="homeResults">${Object.entries({
              cn: "A 股预选",
              allocation: "配置实验",
              us: "美股",
              crypto: "加密市场",
            })
              .map(([key, title]) => {
                const p = panels[key];
                const r =
                  p.rows.find((x) => x.id === p.preselected) ||
                  [...p.rows].sort((a, b) => b.pnl - a.pnl)[0];
                return `<button data-do="annual" data-market="${key}"><small>${title}</small><strong>${signed(r.pnl)}</strong><span>${r.name}</span></button>`;
              })
              .join(
                "",
              )}</div><p class="scanLine">截至 ${dayLabel(String(window.annualReport.date))} · A 股按前三年预选，其他组展示期内最高净收益。</p>`
          : "<p>尚未生成。请运行 python3 research.py。</p>"
      }
    </section>
    <section class="box">
      <div class="row"><h2>盘后第一名</h2>${menu(3, "完整名单")}</div>
      <p class="scanLine">${daily ? dayLabel(daily.date) + " · 各策略入选数量、首位标的及评分" : "运行 python3 screen.py 生成首批名单。"}</p>
      <div class="homePicks">${picks
        .map(([k, { scan, report }]) => {
          const top = report?.top5?.find((b) => b.date === scan.date)?.picks[0];
          return `<button data-do="pickGroup" data-key="${esc(k)}"><span>${esc(scan.name)}</span><small>${scan.rows.length} 只</small><span>${esc(top?.name || top?.code || "—")}</span><b>${top?.score?.toFixed(1) ?? "—"}</b></button>`;
        })
        .join("")}</div>
    </section>
    <section class="box">
      <div class="row"><h2>市场快照</h2><small>较前收</small></div>
      <div class="homeMarkets">${markets.map(([title, d, value, move, tab, line]) => `<button data-do="tab" data-id="${tab}"><span>${title}<small>${d}</small></span>${spark(line)}${value == null ? "" : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${signed(move)}${icon("arrow", 14)}</button>`).join("") || "<p>更新行情后显示。</p>"}</div>
      <p>折线为近 30 根日线。美股按纽约交易日，加密市场按 UTC 换日。</p>
    </section>
  </div>`;
}

function renderPage() {
  switch (page) {
    case 0:
      return overview();
    case 1:
      return '<div class="section">' + cards() + "</div>";
    case 2:
      return (
        '<section class="box panel">' +
        (state.history
          .map(
            (h) =>
              `<details><summary>${esc(h.title)}　<small>${esc(h.time)}</small></summary><p>${esc(h.body)}</p></details>`,
          )
          .join("") ||
          "<p>暂无变更。保存配置或策略后，可在这里回顾调整前后的内容。</p>") +
        "</section>"
      );
    case 3:
      return strategySwitch() + daily();
    case 4:
      return strategySwitch() + trackingPage();
    case 5:
      return labPage();
    default:
      return marketPage(page);
  }
}
function headerAction() {
  if (page === 5) return labViews();
  if (page === 1)
    return `<button class="btn primary" data-do="new">${icon("plus")}新建策略</button>`;
  if (page >= 6)
    return `<button class="link" data-do="annual" data-market="${page === 6 ? "us" : "crypto"}">近一年回测 ${icon("arrow")}</button>`;
  if (page === 3)
    return `<button class="link" data-do="annual" data-market="cn">年度策略对比 ${icon("arrow")}</button>`;
  if (page === 4)
    return `<button class="link" data-do="tab" data-id="3">返回选股 ${icon("arrow")}</button>`;
  return `<span class="date">${icon("calendar")}${new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })}</span>`;
}
function pageHelp() {
  if (page === 5)
    return labView === "annual"
      ? "模拟结果不代表实际收益。双击「更新年度回测.command」更新，正式选股与回测分开保存。"
      : "自建公式随浏览器 JSON 备份保存，行情快照在本机 results 目录。";
  if (page >= 6)
    return "行情快照仅供观察 · 双击「更新市场行情.command」后刷新页面，或运行 python3 markets.py";
  if (page >= 3) return "盘后数据保存在本机 results 目录，更新后请刷新页面。";
  return warning || "个人配置保存在当前浏览器，可通过「数据管理」导出备份。";
}
