function topOnePanel() {
  const data = window.topOne;
  if (!data) return "";
  const label = (d) => dayLabel(String(d));
  const spans = Object.keys(data.rows[0].spans).reverse();
  return `<section class="box panel" id="topOneReport">
 <div class="row"><h2>每日 TOP 1 · 历史回测</h2><a class="link" href="results/top1-summary.csv" download>导出对比</a></div>
 <p>截至 ${label(data.date)} · 旧版历史排名重建 · 缺少当时行业与简称时借用参考日数据，可能引入未来信息</p>
 <div class="controls"><select id="rankWindow" aria-label="排名回测区间">${spans.map((n) => `<option value="${n}">近 ${n} 个交易日</option>`).join("")}</select><p id="rankDates" style="flex:3;align-self:center"></p></div>
 <div class="scroll"><table><thead><tr>${["策略", "TOP 1 走势", "TOP 1", "限制成交后", "TOP 5", "全部入选", "最大回撤", "平仓胜率", "已平仓"].map((x) => "<th>" + x + "</th>").join("")}</tr></thead><tbody id="rankRows"></tbody></table></div>
 <p style="margin-top:12px">TOP 1、TOP 5 和全部入选均按次日开盘买入。限制成交列另算 TOP 1，全天单一价格上涨时跳过买入，单一价格下跌时延后卖出。</p>
 <p>缺少当时的行业与风险标记快照时，采用参考日分类和简称，可能影响历史排名。结果为模拟估计。</p>
 <details><summary>查看逐日第一名及交易结果</summary>
 <div class="controls"><select id="rankName" aria-label="选择策略">${data.rows.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join("")}</select><a href="results/top1-detail.csv" class="link" download>下载每日明细</a><a href="results/top1-nav.csv" class="link" download>下载净值</a></div>
 <div class="scroll" style="max-height:380px"><table><thead><tr><th>信号日</th><th>股票</th><th>评分</th><th>状态</th><th>单笔净收益</th><th>来源</th></tr></thead><tbody id="rankDetails"></tbody></table></div></details>
 <details><summary>回测口径及局限</summary><p>各区间从空仓开始，按交易日前一日收盘信号决定买入；同一股票连续入选允许分批持有。无信号的资金留现金。区间末日信号尚未买入。买卖各计 0.10% 成本，未复权、未处理分红或整手。最大回撤、胜率和平仓数均为基础 TOP 1 组合。限制成交仅作敏感性测试。\n同分按代码排序，有真实冻结名单优先使用，缺失时用历史日线和评分规则重建。行业分类参考日见逐日明细，简称以本次回测缓存为准。历史重建与当日正式跟踪分开。此报告为单次回测，独立于年度研究和正式跟踪。</p></details></section>`;
}
function setupTopOne() {
  const range = $("#rankWindow"),
    pick = $("#rankName");
  if (!range) return;
  const rows = window.topOne.rows;
  function detail() {
    const records = rows[+pick.value].signals
      .slice(-Number(range.value) - 1)
      .reverse();
    $("#rankDetails").innerHTML = records
      .map(
        (s) =>
          `<tr><td>${dayLabel(String(s.date))}</td><td>${esc(s.name || "—")} ${esc(s.code || "")}</td><td>${s.score ?? "—"}</td><td>${s.status}</td><td>${signed(s.net)}</td><td>${s.origin}</td></tr>`,
      )
      .join("");
  }
  function draw() {
    const list = rows.map((r) => r.spans[range.value]),
      s = list[0];
    $("#rankDates").textContent =
      dayLabel(String(s.start)) +
      " 至 " +
      dayLabel(String(s.end)) +
      " · 沪深 300 " +
      percent(s.benchmark);
    const scale = Math.max(
      0.01,
      ...list.flatMap((s) => s.curve.map((x) => Math.abs(x - 1))),
    );
    $("#rankRows").innerHTML = list
      .map(
        (r, i) =>
          `<tr><td><b>${esc(rows[i].name)}</b></td><td><svg width="92" height="38" role="img" aria-label="净值走势"><path stroke="#a2baba" stroke-dasharray="3 3" d="M1 19H91"/><polyline points="${r.curve.map((x, k) => [1 + (90 * k) / r.days, 19 - (17 * (x - 1)) / scale].join(",")).join(" ")}" fill="none" stroke="${r.pnl > 0 ? "#b44937" : "#087968"}" stroke-width="1.7"/></svg></td><td>${signed(r.pnl)}</td><td>${signed(r.restricted)}</td><td>${percent(r.five)}</td><td>${percent(r.pool)}</td><td>${percent(r.drawdown)}</td><td>${percent(r.win)}</td><td>${r.closed}</td></tr>`,
      )
      .join("");
    detail();
  }
  range.onchange = draw;
  pick.onchange = detail;
  draw();
}
