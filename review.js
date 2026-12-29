const pctMove = (n) => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
function verdict(r) {
  if (r.breadth >= 0.6 && r.med5 > 0 && r.d1 > 0) return "行业与个股同步走强";
  if (r.breadth >= 0.6 && r.med5 < 0 && r.d1 > 0) return "板块反弹，五日仍弱";
  if (r.d1 > 0 && r.breadth < 0.4) return "逆行业走强，跟涨不足";
  if (r.d5 > 0 && r.med5 < 0) return "五日强于偏弱的行业";
  if (r.edge < 0) return "尚未收复短期线";
  if (r.d1 < 0) return "反转信号待价格确认";
  if (r.volume >= 1.2 && r.strength >= 0.75) return "放量收在日内高位";
  return "观察反转能否延续";
}
function rankedRows(data) {
  const ratings = data.review?.ratings || {};
  return [...data.rows].sort(
    (a, b) =>
      (ratings[a[0]]?.rank ?? Infinity) - (ratings[b[0]]?.rank ?? Infinity),
  );
}
function reviewPanel(data) {
  if (!data.rows.length) return "";
  if (!data.review) return "<p>当日评分数据不可用，保留原始选股名单。</p>";
  const { market: m, order, ratings } = data.review;
  const names = new Map(data.rows.map(([code, name]) => [code, name]));
  return `<section class="review"><div class="row"><h3>今日重点观察${order.length < 5 ? "（仅 " + order.length + " 只可排名）" : ""}</h3><small>已评分 ${order.length} / ${data.rows.length} · 满分 100 · <a class="link" href="${dataPath()}scores-${data.date}.csv" download>导出评分</a></small></div>
 <p>沪深 300 今日 ${pctMove(m.b1)}，近五日 ${pctMove(m.b5)}。沪深 ${m.count} 只连续成交样本中，今日上涨占 ${(100 * m.breadth).toFixed(1)}%。${m.breadth < 0.4 ? "上涨面偏窄，关注同行能否跟进。" : m.breadth > 0.6 ? "多数股票上涨，关注个股能否持续跑赢行业。" : "市场分化，关注板块持续性。"}</p>
 <button class="link" data-do="tab" data-id="4" style="margin-bottom:10px">查看 TOP 1 与 TOP 5 收益对比 →</button><div class="leaders">${order
   .slice(0, 5)
   .map((code) => {
     const r = ratings[code];
     return `<button class="leader" data-pick="${esc(code)}"><span class="row"><b>${r.rank}. ${esc(names.get(code))}</b><strong>${r.score.toFixed(1)}</strong></span><small>${esc(code.slice(2))} · ${esc(r.board)}</small><span>${verdict(r)}</span><small>今日 ${pctMove(r.d1)} · 量比 ${r.volume.toFixed(2)}</small></button>`;
   })
   .join("")}</div>
 <details><summary>评分依据与限制</summary><p>市场 15 分：沪深 300 当日和近五日涨幅、沪深样本上涨比例。同日市场分相同。行业 25 分：同行当日涨幅中位数、五日中位数相对沪深 300 的表现和上涨比例。\n相对强度 20 分：当日对同行中位数、五日对沪深 300。量价 25 分：收盘位置、成交量相对此前五日均量、砖柱修复比和短期线偏离。风险控制 15 分：近 20 日收盘最大回撤、黄线偏离越小得分越高。简称含 ST 或退额外扣 20 分。\n东方财富最新已披露财报行业分类，通达信不复权日线。沪深主板、创业板和科创板取连续六个交易日有成交的样本，剔除个股自身后至少需三只同行。缺数据不评分。分数是规则评估，未经收益验证，不代表胜率或买入信号。</p></details></section>`;
}
function reviewDetail(code) {
  const panel = $("#stockReview"),
    review = selection().scan.review;
  const r = review?.ratings[code];
  document
    .querySelectorAll("[data-pick]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.pick === code)),
    );
  if (!r) {
    panel.innerHTML =
      code && review
        ? "<p>缺少分类、简称或足够的连续成交样本，暂不排名。</p>"
        : "";
    return;
  }
  const excess = r.d5 - review.market.b5;
  panel.innerHTML = `<details class="detailFold"><summary>第 ${r.rank} 名 · ${r.score.toFixed(1)} 分　${verdict(r)} <small>评分理由与风险</small></summary><div class="analysisBox"><p>${esc(r.board)} · ${r.peers} 只同行</p>
 <div class="breakdown">${["市场", "行业", "相对强度", "量价", "风险控制"].map((k, i) => `<span>${k} <b>${r.parts[i].toFixed(1)}</b> / ${[15, 25, 20, 25, 15][i]}</span>`).join("")}</div>
 <p>个股今日 ${pctMove(r.d1)}，同行中位数 ${pctMove(r.med1)}，${(r.breadth * 100).toFixed(0)}% 的同行上涨。近五日个股 ${pctMove(r.d5)}，同行中位数 ${pctMove(r.med5)}，个股${excess >= 0 ? "跑赢" : "跑输"}沪深 300 ${Math.abs(excess).toFixed(2)} 个百分点。</p>
 <p>成交量是此前五日均量的 ${r.volume.toFixed(2)} 倍，收盘位于日内区间的 ${(100 * r.strength).toFixed(0)}% 处，${r.recovery == null ? "未形成绿转红，砖柱修复项为 0 分。" : "红柱为昨日绿柱的 " + r.recovery.toFixed(2) + " 倍。"}近 20 日最大回撤 ${r.dd.toFixed(2)}%，收盘相对黄线 ${pctMove(r.stretch)}。</p>
 <p style="color:#905522">关注风险 · ${esc(r.risk)}</p></div></details>`;
}
function scoreCell(r) {
  return r
    ? `<td><b class="rating">${r.score.toFixed(1)}</b><br><small>${esc(r.board)}</small></td>`
    : "<td>—</td>";
}
