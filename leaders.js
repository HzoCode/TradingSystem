// Read only frozen daily picks. Historical ranking experiments stay in the lab.
const livePeriods = [1, 3, 5, 10, 20, 30];
let leaderDate,
  leaderPeriod,
  trackingBasis = "open";
const priceLabels = { open: "次日开盘", close: "次日收盘", signal: "入选收盘" };
function hasEntries() {
  return Object.values(strategies).every(
    ({ report }) =>
      !report ||
      (report.execution && (report.top5 || []).every((b) => b.execution)),
  );
}
function selectedReport(raw) {
  if (!raw || trackingBasis === "signal" || !hasEntries()) return raw;
  return {
    ...raw,
    ...raw.execution[trackingBasis],
    top5: (raw.top5 || []).map((b) => {
      const entry = b.execution[trackingBasis];
      return {
        ...b,
        ...entry,
        picks: b.picks.map((p, i) => ({ ...p, ...entry.picks[i] })),
      };
    }),
  };
}
function entryLabel() {
  return priceLabels[trackingBasis];
}
function isObservation() {
  return trackingBasis === "signal";
}
function entryPrice(s) {
  const price = isObservation() ? s?.close : s?.entryPrice;
  return price?.toFixed(2) ?? "—";
}
function basisPanel() {
  if (!hasEntries()) return "";
  return `<section class="box basisPanel">
    <div class="row"><div class="segments" aria-label="收益起算价">${Object.entries(
      priceLabels,
    )
      .map(
        ([k, v]) =>
          `<button data-do="basis" data-key="${k}" aria-pressed="${k === trackingBasis}">${v}</button>`,
      )
      .join("")}</div>
    <small>${isObservation() ? "信号观察 · 含隔夜跳空" : "假设成交 · 不代表实际开仓"}</small></div>
    <p>${isObservation() ? "从入选日收盘算到观察日收盘，不扣交易成本，包含买入前涨跌。" : `盘后选股，按下一交易日${trackingBasis === "open" ? "开盘" : "收盘"}价模拟买入。T+1 只看浮盈亏，扣买入费。T+2 起按当日收盘假设卖出，买卖各计 0.10%。`}</p>
  </section>`;
}
function gateNote(b) {
  if (b?.gate === false) return "择时暂停 · 仅观察";
  if (b?.gate === true) return "择时允许 · 仅观察";
  return "仅观察";
}
function basisNote(i) {
  if (isObservation()) return "信号涨跌";
  if (i < 0) return "尚无买入价";
  return i === 0 ? "买入当日浮盈亏，不能当日卖出" : "假设卖出净收益";
}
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
 <div class="row"><h2>每日 TOP 1 · 收益对比</h2><a class="link" href="${ledgerRoot()}${isObservation() ? "top1-live" : "top1-entry"}.csv" download>导出${isObservation() ? "信号" : "两种买点"} CSV</a></div>
 <p>${ledgerLabel()}跟踪自 ${dayLabel(dates.at(-1))} 起 · 数据截至 ${dayLabel(selection().report.date)} · ${entryLabel()}起算</p>
 <div class="controls"><select id="leaderDate" aria-label="对比入选日">${dates.map((d) => `<option value="${d}">${dayLabel(d)} 入选</option>`).join("")}<option value="all">全部批次 · 同周期平均</option></select>
 <select id="leaderPeriod" aria-label="对比周期"></select></div>
 <div class="scroll"><table id="leaderGrid"></table></div><p id="leaderNote" style="margin-top:12px"></p>
 <details><summary>跟踪规则</summary><p>按该批次首次冻结的评分排名，TOP 1 取第一名，TOP 5 按实际入选数等权，最多五只。沪深 300 使用相同的起算时点和观察日，不扣费用。前五缺价时该组留空，全部入选仅纳入有效样本。未到期或缺价均不计为零。</p>
 <p>每批观察 30 个交易日。全部批次仅平均同一周期且四项齐全的样本，不复利、不叠加。假设买入时，入场价或期间收盘缺失则该路径失效。以不复权日线观察，未模拟停板排队、整手、分红送转及仓位。暂停日仅保留观察。结合择时的组合结果见<a class="link" href="#lab/timing">年度择时对比</a>。</p></details>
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
  const list = Object.entries(strategies).map(([id, g]) => [
    id,
    { ...g, report: selectedReport(g.report) },
  ]);
  if (!leaderDate) {
    const available = new Set(
      list.flatMap(([, g]) =>
        (g.report.top5 || []).filter((b) => b.dates.length).map((b) => b.date),
      ),
    );
    leaderDate = [...day.options].find((o) => available.has(o.value))?.value;
  }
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
      avg ? "观察期" : entryLabel(),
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
          return `<tr class="${strategyKey === key ? "currentRule" : ""}"><td><button data-do="strategy" data-key="${key}">${esc(scan.name)}</button></td><td>${avg ? n + " / " + batches.length : first ? esc(first.name) + " <small>" + esc(first.code.slice(2)) + "</small>" : "无归档"}</td><td>${avg ? "T+" + (i + 1) : entryPrice(first)}</td>${values.map((x, j) => `<td>${x != null ? signed(x) : !avg && b && i < 0 ? "未到期" : !avg && b ? "缺行情" : "—"}</td>`).join("")}<td>${extra}</td></tr>`;
        })
        .join("") +
      "</tbody>";
    const example = list
      .flatMap(([, g]) => g.report.top5 || [])
      .find((b) => b.date === day.value);
    $("#leaderNote").textContent =
      (avg ? "" : gateNote(example) + " · ") +
      basisNote(i) +
      "。" +
      (avg
        ? "有效批次按四项可比数据计算。— 表示没有可比样本。"
        : i < 0
          ? "本批次刚建档。首次收益将在下一交易日收盘后更新。"
          : "点击策略名称查看该批次明细。超额以百分点（pp）表示。");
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
           : `<g stroke="${colors[j]}" fill="${colors[j]}">${i && series[i - 1] != null ? `<line x1="${x(i - 1)}" y1="${y(series[i - 1])}" x2="${x(i)}" y2="${y(v)}" stroke-width="${j === 0 ? 3 : 1.8}"/>` : ""}<circle cx="${x(i)}" cy="${y(v)}" r="2"><title>${i ? "T+" + i : entryLabel()} · ${percent(v)}</title></circle></g>`,
       )
       .join(""),
   )
   .reverse()
   .join("")}
 <text x="68" y="179" font-size="12">${entryLabel()}</text><text x="718" text-anchor="end" y="179" font-size="12">T+${k + 1}</text></svg>
 <div>${["TOP 1", "TOP 5", "全部入选", "沪深 300"].map((name, i) => `<span style="color:${colors[i]}">● ${name}</span>`).join("")}</div></div>`;
}
