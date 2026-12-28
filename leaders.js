// Read only frozen daily picks. Historical ranking experiments stay in the lab.
const livePeriods = [1, 3, 5, 10, 20, 30];
let leaderDate, leaderPeriod;
function leaderSection() {
  const dates = [
    ...new Set(
      Object.values(strategies).flatMap(
        (g) => g.report?.top5?.map((b) => b.date) || [],
      ),
    ),
  ]
    .sort()
    .reverse();
  if (!dates.length) return "";
  return `<section class="box panel" id="liveLeaders">
 <div class="row"><h2>每日 TOP 1 · 收益对比</h2><a class="link" href="results/top1-live.csv" download>导出六策略 CSV</a></div>
 <p>正式跟踪自 ${dayLabel(dates.at(-1))} 起 · 数据截至 ${dayLabel(selection().report.date)} · 入选收盘价为基准</p>
 <div class="controls"><select id="leaderDate" aria-label="对比入选日">${dates.map((d) => `<option value="${d}">${dayLabel(d)} 入选</option>`).join("")}<option value="all">全部批次 · 同周期平均</option></select>
 <select id="leaderPeriod" aria-label="对比周期"></select></div>
 <div class="scroll"><table id="leaderGrid"></table></div><p id="leaderNote" style="margin-top:12px"></p>
 <details><summary>跟踪规则</summary><p>每个策略的 TOP 1 取当天首次冻结名单的第一名。TOP 5 按实际入选数等权，最多五只；全部入选只统计该策略观察日有收盘价的股票。沪深 300 与股票使用同一入选日和观察日。\n单日记录追踪 30 个交易日。全部批次按相同持有期等权平均，只用四项均有数据的批次，不复利、不叠加。缺价与未到期不当作零。不复权，未扣交易费用，不混入历史重建。</p></details>
 </section>`;
}
function comparisonValues(b, i) {
  return [b.picks[0].returns[i], b.mean[i], b.poolMean[i], b.index[i]];
}
function comparisonMean(batches, i) {
  const sample = batches
    .map((b) => comparisonValues(b, i))
    .filter((values) => values.every(Number.isFinite));
  return {
    n: sample.length,
    values: [0, 1, 2, 3].map((j) =>
      sample.length
        ? sample.reduce((sum, a) => sum + a[j], 0) / sample.length
        : null,
    ),
  };
}
function setupLeaders() {
  const day = $("#leaderDate"),
    period = $("#leaderPeriod");
  if (!day) return;
  const list = Object.entries(strategies);
  if (leaderDate && [...day.options].some((o) => o.value === leaderDate))
    day.value = leaderDate;
  function draw() {
    const avg = day.value === "all",
      i = Number(period.value) - 1;
    leaderDate = day.value;
    leaderPeriod = i + 1;
    const titles = [
      "策略",
      avg ? "有效 / 总批次" : "第一名",
      avg ? "持有期" : "入选价",
      "TOP 1",
      "TOP 5",
      "全部入选",
      "沪深 300",
      "超额 vs 沪深 300",
    ];
    $("#leaderGrid").innerHTML =
      "<thead><tr>" +
      titles.map((t) => "<th>" + t + "</th>").join("") +
      "</tr></thead><tbody>" +
      list
        .map(([key, { scan, report }]) => {
          const batches = report.top5 || [],
            b = batches.find((x) => x.date === day.value);
          const first = b?.picks[0];
          const { n, values } = avg
            ? comparisonMean(batches, i)
            : { values: b ? comparisonValues(b, i) : [null, null, null, null] };
          const extra =
            values[0] == null || values[3] == null
              ? "—"
              : ((values[0] - values[3]) * 100).toFixed(2) + " pp";
          return `<tr class="${strategyKey === key ? "currentRule" : ""}"><td><button data-do="strategy" data-key="${key}">${esc(scan.name)}</button></td><td>${avg ? n + " / " + batches.length : first ? esc(first.name) + " <small>" + esc(first.code.slice(2)) + "</small>" : "无归档"}</td><td>${avg ? "T+" + (i + 1) : (first?.close.toFixed(2) ?? "—")}</td>${values.map((x, j) => `<td>${x != null ? signed(x) : !avg && b && i < 0 ? "未到期" : !avg && b ? "缺行情" : "—"}</td>`).join("")}<td>${extra}</td></tr>`;
        })
        .join("") +
      "</tbody>";
    $("#leaderNote").textContent = avg
      ? "有效批次按四项可比数据计算。— 表示没有可比样本。"
      : i < 0
        ? "本批次刚建档。首次收益将在下一交易日收盘后更新。"
        : "点击策略名称查看该批次明细。超额以百分点（pp）表示。";
  }
  function choose(reset) {
    const b = list
      .flatMap(([, g]) => g.report.top5 || [])
      .find((v) => v.date === day.value);
    const choices = b
      ? b.dates
          .map((d, i) => [i + 1, "T+" + (i + 1) + " · " + dayLabel(d)])
          .reverse()
      : livePeriods.map((n) => [n, "T+" + n + " · 同周期平均"]);
    period.innerHTML =
      choices.map(([v, t]) => `<option value="${v}">${t}</option>`).join("") ||
      '<option value="0">等待首个收盘</option>';
    period.disabled = !choices.length;
    if (!reset && choices.some(([v]) => v === leaderPeriod))
      period.value = leaderPeriod;
    draw();
  }
  function sync() {
    const local = $("#topDate");
    if (!local) return;
    const idx = selection().report.top5.findIndex((b) => b.date === leaderDate);
    if (idx < 0) return;
    local.value = idx;
    local.onchange();
    const step = $("#topDay");
    step.value = leaderPeriod - 1;
    step.onchange();
  }
  day.onchange = () => {
    choose(true);
    sync();
  };
  period.onchange = () => {
    draw();
    sync();
  };
  choose(false);
  sync();
}
function leaderLines(b, k) {
  if (k < 0) return "";
  const values = [b.picks[0].returns, b.mean, b.poolMean, b.index].map(
    (series) => [0, ...series.slice(0, k + 1)],
  );
  const colors = ["#087968", "#d18a20", "#4675c9", "#7f8793"];
  const scale = Math.max(
    0.005,
    ...values.flat().filter(Number.isFinite).map(Math.abs),
  );
  const y = (v) => 86 - (66 * v) / scale,
    x = (i) => 68 + (i * 650) / (k + 1);
  return `<div class="leaderChart"><svg viewBox="0 0 760 190" aria-label="本批次四组累计收益曲线" role="img">
 ${[scale, 0, -scale].map((v) => `<text x="60" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="#657677">${percent(v)}</text><path d="M68 ${y(v)} H718" stroke="#dde5e2"/>`).join("")}
 ${values
   .map((series, j) =>
     series
       .map((v, i) =>
         v == null
           ? ""
           : `<g stroke="${colors[j]}" fill="${colors[j]}">${i && series[i - 1] != null ? `<line x1="${x(i - 1)}" y1="${y(series[i - 1])}" x2="${x(i)}" y2="${y(v)}" stroke-width="${j === 0 ? 3 : 1.8}"/>` : ""}<circle cx="${x(i)}" cy="${y(v)}" r="2"><title>T+${i} · ${percent(v)}</title></circle></g>`,
       )
       .join(""),
   )
   .reverse()
   .join("")}
 <text x="68" y="179" font-size="12">入选</text><text x="718" text-anchor="end" y="179" font-size="12">T+${k + 1}</text></svg>
 <div>${["TOP 1", "TOP 5", "全部入选", "沪深 300"].map((name, i) => `<span style="color:${colors[i]}">● ${name}</span>`).join("")}</div></div>`;
}
