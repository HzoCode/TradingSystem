const recentWindows = {
  d1: "近 1 交易日",
  d3: "近 3 交易日",
  d5: "近 5 交易日",
  d10: "近 10 交易日",
  d20: "近 20 交易日",
  trading: "近 30 交易日",
  calendar: "近 30 自然日",
};
function rollingPanel() {
  return `<section class="box panel" id="recent"><div class="row"><h2>多周期组合回测</h2><button id="saveRecent" class="link" disabled>导出收益 CSV</button></div>
<div id="intervals" class="scroll"></div>
<div class="controls"><select id="windowMode" aria-label="回测窗口">${Object.entries(
    recentWindows,
  )
    .map(
      ([id, name]) =>
        `<option value="${id}" ${id === "trading" ? "selected" : ""}>${name}</option>`,
    )
    .join(
      "",
    )}</select><p id="recentRange" style="align-self:center;flex:3">正在计算净值…</p></div>
<div id="recentRows"></div>
<details><summary>组合如何计算</summary><p>近 1、3、5、10、20 交易日从同一条 30 交易日净值曲线截取，保留期初持仓。区间胜率按期间平仓交易的完整盈亏计算。30 自然日单独模拟。\n两个 30 日窗口从空仓开始，将本金均分为五份，每天轮到一份。以前一交易日收盘信号为准，下一交易日开盘等额买入，第五个交易日收盘卖出。无信号留现金；买入日缺价跳过，卖出日缺价沿用最近收盘估值，复牌后收盘退出。期末未平仓按收盘计价。\n买卖各扣 0.10% 综合成本。胜率只统计已平仓笔数。最大回撤按每日组合净值计算。曲线统一刻度，虚线是初始净值。基准为同期沪深 300 收盘收益。使用不复权价格，未考虑分红、整手、涨跌停及流动性限制。\n下方同区间回测按单条收盘信号统计，两种结果口径不同。四种笔记策略各自生成盘后名单和 TOP 5。</p></details>
<details><summary>四种策略的笔记出处与量化取舍</summary><p>指标取日线 KDJ（9,3,3），初始 K、D 为 50。黄线、砖型图与原知行公式相同。用 J 低于 13 近似 B1，不判定题材、筹码或主观形态。量比为今日成交量除以前一有成交日的成交量。仅测试入选条件，统一退出。以下窗口、支撑容差与影线阈值为本系统实现假设。</p>
${Lab.notes.map((v) => `<p><b>${v.name}</b> · ${v.memo} <a href="https://zknowledge.site/concept/${encodeURIComponent(v.source)}" target="_blank" rel="noopener">查看笔记 ↗</a></p>`).join("")}</details></section>`;
}
function paintRolling(market) {
  const rules = [...Lab.notes, ...Lab.seeds],
    report = Portfolio.rolling(Lab, market, rules);
  const mode = $("#windowMode");
  const windows = Object.keys(recentWindows).slice(0, 6);
  $("#intervals").innerHTML =
    `<table id="multiReturns"><thead><tr><th>策略 · 近 N 个交易日</th>${windows.map((k) => "<th>" + report[0][k].days + " 日</th>").join("")}</tr></thead><tbody>${report.map((r) => `<tr><td><b>${esc(r.name)}</b></td>${windows.map((k) => "<td>" + signed(r[k].pnl) + "</td>").join("")}</tr>`).join("")}<tr style="background:#f3f6f5"><td>沪深 300</td>${windows.map((k) => "<td>" + signed(report[0][k].benchmark) + "</td>").join("")}</tr></tbody></table><p style="margin-top:10px">短周期取自同一条 30 交易日组合净值曲线，保留期初持仓。下方可切换周期查看详情。</p>`;

  function draw() {
    const group = mode.value,
      r = report[0][group];
    const max = Math.max(
      0.01,
      ...report.flatMap((o) => o[group].curve.map((x) => Math.abs(x - 1))),
    );
    const line = (curve) =>
      `<svg width="108" height="42" aria-label="组合净值"><path stroke="#a5b0b0" stroke-dasharray="3 3" d="M1 21H107"/><polyline points="${curve.map((p, i) => [1 + (106 * i) / (curve.length - 1), 21 - (19 * (p - 1)) / max].join(",")).join(" ")}" fill="none" stroke-width="2" stroke="${curve.at(-1) > 1 ? "#c04a39" : "#087968"}"/></svg>`;
    $("#recentRange").textContent =
      dayLabel(String(r.start)) +
      " 至 " +
      dayLabel(String(r.end)) +
      " · " +
      r.days +
      " 个交易日 · 沪深 300 " +
      percent(r.benchmark);
    $("#recentRows").innerHTML =
      `<div class="scroll"><table id="rollingTable"><thead><tr>${["策略", "净值走势", "区间收益", "超额 (pp)", "最大回撤", "已平仓胜率", "开仓 / 平仓", "今日信号"].map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>
${report
  .map((o) => {
    const s = o[group];
    return `<tr style="${o.id.startsWith("V") ? "background:#f3f6f5" : ""}"><td><b>${esc(o.name)}</b><br><small>${o.id === "V1" ? "生产基线" : o.id === "V2" ? "原有实验" : "笔记策略"}</small></td><td>${line(s.curve)}</td><td>${signed(s.pnl)}</td><td>${(100 * s.excess).toFixed(2)}</td><td>${percent(s.drawdown)}</td><td>${percent(s.win)}</td><td>${s.entries} / ${s.closed}</td><td>${o.today.length}</td></tr>`;
  })
  .join(
    "",
  )}</tbody></table></div><p style="margin:12px 0">次日开盘买入 · 持有 5 个交易日 · 单边成本 0.10% · 今日收盘信号尚未入场</p>
<details><summary>查看今日四种笔记策略的入选代码</summary>${report
        .slice(0, 4)
        .map(
          (o) =>
            `<p><b>${o.name}（${o.today.length}）</b><br>${o.today.join("、") || "未命中"}</p>`,
        )
        .join("")}</details>`;
  }
  mode.onchange = draw;
  draw();
  $("#saveRecent").disabled = false;
  $("#saveRecent").onclick = () => {
    const rows = [
      [
        "策略",
        "窗口",
        "起日",
        "止日",
        "区间收益",
        "沪深300",
        "超额百分点",
        "最大回撤",
        "已平仓胜率",
        "开仓",
        "平仓",
        "跳过",
      ],
    ];
    for (const o of report)
      for (const k of Object.keys(recentWindows)) {
        const s = o[k];
        rows.push([
          o.name,
          recentWindows[k],
          s.start,
          s.end,
          percent(s.pnl),
          percent(s.benchmark),
          (100 * s.excess).toFixed(4),
          percent(s.drawdown),
          percent(s.win),
          s.entries,
          s.closed,
          s.skipped,
        ]);
      }
    const a = document.createElement("a");
    a.download = "returns-" + market.dates.at(-1) + ".csv";
    a.href = URL.createObjectURL(
      new Blob(["\ufeff" + rows.map((r) => r.join(",")).join("\r\n")], {
        type: "text/csv",
      }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
