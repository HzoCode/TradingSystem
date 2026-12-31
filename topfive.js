function topSection(report) {
  if (!report.top5?.length) return "";
  return `<section class="box panel" id="topReport">
 <div class="row"><h2>${esc(strategyName())} · 批次跟踪</h2><a class="link" href="${dataPath()}${isObservation() ? "top5" : "tracking-" + trackingBasis}.csv" download>导出${isObservation() ? "前五信号" : "逐笔观察"} CSV</a></div>
 <div class="controls"><select id="topDate" aria-label="TOP 5 入选批次">${report.top5.map((b, i) => `<option value="${i}">${dayLabel(b.date)} 入选 · ${b.picks.length} 只 · T+${b.dates.length}</option>`).join("")}</select><select id="topDay" aria-label="观察周期"></select></div>
 <div id="topStats"></div>
 <details><summary>各批次 TOP 5 等权表现</summary><div class="scroll"><table><thead><tr><th>入选日</th><th>进度</th><th>最新</th><th>T+1</th><th>T+3</th><th>T+5</th><th>T+10</th><th>T+20</th><th>T+30</th></tr></thead>
 <tbody>${report.top5.map((b) => `<tr><td>${dayLabel(b.date)}</td><td>${b.dates.length} / 30</td><td>${signed(b.mean.at(-1))}</td>${[1, 3, 5, 10, 20, 30].map((n) => `<td>${signed(b.mean[n - 1])}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>
 <details><summary>统计口径</summary><p>按${entryLabel()}等权观察，各批独立计算。单日浮盈亏和多日假设收益不等于组合平仓收益。入选前的涨跌仅用于回顾，按入选日前 30 个自然日（休市取前一交易日）及 30 个交易日的收盘价分别计算，不代表历史选股成绩。</p></details>
 </section>`;
}
function setupTop(report) {
  const picker = $("#topDate"),
    period = $("#topDay");
  if (!picker) return;
  function draw() {
    const b = report.top5[+picker.value],
      k = Number(period.value),
      started = k >= 0;
    const value = (x) => (!started ? "—" : x == null ? "缺行情" : signed(x));
    const diff = (a, c) =>
      a == null || c == null ? "—" : ((a - c) * 100).toFixed(2) + " 个百分点";
    const mean = b.mean[k],
      first = b.picks[0].returns[k];
    $("#topStats").innerHTML = `
 <p>${gateNote(b)} · ${entryLabel()} · ${basisNote(k)} · ${started ? "观察至 " + dayLabel(b.dates[k]) + " · T+" + (k + 1) + " · 全部入选有效 " + b.poolN[k] + "/" + b.poolSize : "尚未到 T+1，下一交易日收盘后更新首笔收益。"}</p>
 <div class="metrics">${[
   ["TOP 1 · " + esc(b.picks[0].name), first],
   ["TOP 5 等权", mean],
   ["全部入选", b.poolMean[k]],
   ["沪深 300", b.index[k]],
 ]
   .map(([t, v]) => `<div><small>${t}</small><h2>${value(v)}</h2></div>`)
   .join("")}</div>
 ${started ? `<p style="margin-top:10px">TOP 1 相对 TOP 5 ${diff(first, mean)} · 相对全部入选 ${diff(first, b.poolMean[k])} · 相对沪深 300 ${diff(first, b.index[k])}</p>` : ""}
 ${leaderLines(b, k)}<div class="scroll"><table><thead><tr><th>入选股票</th><th>评分</th><th>${entryLabel()}</th><th>${!isObservation() && k === 0 ? "浮盈亏" : "观察收益"}</th><th>入选前 30 自然日</th><th>入选前 30 交易日</th></tr></thead>
 <tbody>${b.picks.map((s, i) => `<tr><td>${i + 1}. ${esc(s.name)} <small>${esc(s.code)}</small></td><td>${s.score.toFixed(1)}</td><td>${entryPrice(s)}</td><td>${value(s.returns[k])}</td><td>${signed(s.past[0])}</td><td>${signed(s.past[1])}</td></tr>`).join("")}
 ${[
   ["TOP 5 等权", b.mean, b.past],
   ["沪深 300", b.index, b.pastIndex],
 ]
   .map(
     ([label, series, past]) =>
       `<tr style="background:#f4f8f6"><td colspan="3"><b>${label}</b></td><td>${value(series[k])}</td><td>${signed(past[0])}</td><td>${signed(past[1])}</td></tr>`,
   )
   .join("")}</tbody></table></div>
 <p style="margin:10px 0">入选前表现仅作参考。自然日基准 ${dayLabel(b.starts[0])}，交易日基准 ${dayLabel(b.starts[1])}。</p>`;
  }
  picker.onchange = () => {
    const b = report.top5[+picker.value];
    period.disabled = !b.dates.length;
    period.innerHTML =
      b.dates
        .map(
          (d, i) => `<option value="${i}">T+${i + 1} · ${dayLabel(d)}</option>`,
        )
        .reverse()
        .join("") || '<option value="-1">等待 T+1 收盘</option>';
    draw();
  };
  period.onchange = draw;
  picker.onchange();
}
