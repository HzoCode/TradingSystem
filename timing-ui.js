// Shared by the interactive lab and the self-contained offline report.
const Timing = (() => {
  const fmt = (d) => dayLabel(String(d));
  const points = (x) => (x > 0 ? "+" : "") + (x * 100).toFixed(2);
  const diff = (v) => points(v) + " 个百分点";
  const whole = (v) => Math.round(v * 100) + "%";
  const caption = { after: "择时 + 动态仓位", only: "仅择时" };

  function panel(p) {
    const rows = p.timing.rows.map((r) => ({
      ...r,
      before: p.rows.find((row) => row.id === r.id),
    }));
    return { ...p, market: "timing", preselected: rows[0].id, rows };
  }

  function overview(p, target, path) {
    const count = (key) =>
      p.rows.filter((r) => r[target][key] > r.before[key]).length;
    const wins = p.rows.filter((r) => r[target].pnl > 0).length;
    return `<section class="box yearList timingList">
      <div class="row">
        <div><h2>六套策略 · 原版与${target === "only" ? "仅择时版" : "择时控仓版"}</h2>
        <p>沪深 300 ${signed(p.bm.at(-1) - 1)}　允许开仓 ${p.timing.allowed} / ${p.axis.length - 1} 日　${count("pnl")} 套收益提高，${count("drawdown")} 套回撤收窄，${wins} 套盈利</p></div>
        <div class="segments" aria-label="选择对照方案">${Object.entries(
          caption,
        )
          .map(
            ([k, v]) =>
              `<button data-case="${k}" aria-pressed="${target === k}">${v}</button>`,
          )
          .join("")}</div>
      </div>
      <div class="scroll">
        <table><thead><tr><th>策略</th><th>净收益</th><th>平仓胜率</th><th>最大回撤</th><th>超额<span>（百分点）</span></th><th>平均仓位</th></tr></thead><tbody id="yearRows"></tbody></table>
      </div>
      <p>每项从原版到${target === "after" ? "择时控仓版" : "仅择时版"}。超额按组合净收益减沪深 300 收益计算。选中策略查看曲线和交易笔数。</p>
    </section>
    <div class="yearLayout timingDetail"><section id="yearDetail" class="box"></section><aside class="box" id="timingEffect"></aside></div>
    <div id="yearChecks" class="box"></div>
    <div class="yearFiles">${[
      ["summary", "六套策略汇总"],
      ["nav", "净值与仓位"],
      ["market", "每日择时信号"],
      ["trades", "交易明细"],
    ]
      .map(
        ([file, title]) =>
          `<a class="link" href="${path}timing-${file}.csv" download>${title}</a>`,
      )
      .join("")}</div>`;
  }

  function rows(p, r, target) {
    return p.rows
      .map((item) => {
        const from = item.before,
          to = item[target];
        const cell = (k, format = percent) =>
          `<td><span class="fromVal">${format(from[k])}</span><span class="changeArrow" aria-hidden="true"> → </span><strong>${k === "pnl" ? signed(to[k]) : format(to[k])}</strong></td>`;
        return `<tr data-rule="${item.id}" class="${r === item ? "yearCurrent" : ""}">
      <td><button aria-pressed="${r === item}">${esc(item.name)}</button></td>
      ${cell("pnl")}${cell("win")}${cell("drawdown")}${cell("excess", points)}${cell("exposure")}</tr>`;
      })
      .join("");
  }

  function detail(r, mode, target, timing) {
    const a = r[target],
      b = r.before;
    return `<div class="row yearTitle"><h2>${esc(r.name)}</h2><small>流动性前五 · 轮换持有 5 日</small></div>
    <div class="row yearKey">
      <span><i></i>${target === "only" ? "仅择时" : "择时控仓"}　<i class="priorInk"></i>原版${mode === "weight" ? "" : "　<i></i>沪深 300"}</span>
      <div class="segments">${[
        ["return", "收益"],
        ["dd", "回撤"],
        ["weight", "仓位"],
      ]
        .map(
          ([k, t]) =>
            `<button data-curve="${k}" aria-pressed="${mode === k}">${t}</button>`,
        )
        .join("")}</div>
    </div>
    <div id="annualPlot" tabindex="0" role="group" aria-label="左右键查看每日收益、回撤或实际仓位"></div>
    <div id="annualPoint"></div>
    <div class="yearSamples">
      <span>信号日 <b>${b.signals} → ${a.signals}</b></span>
      <span>平仓笔数 <b>${b.closed} → ${a.closed}</b></span>
      <span>空仓日 <b>${b.weights.slice(1).filter((x) => x === 0).length} → ${a.weights.slice(1).filter((x) => x === 0).length}</b></span>
    </div>
    <p class="yearNote">${timing.lastEntry ? "区间内最后允许开仓日为 " + fmt(timing.lastEntry) + "。" : "区间内没有允许开仓的交易日。"}${a.flatTail ? "截至期末，已连续空仓 " + a.flatTail + " 个交易日。" : "期末仍有持仓。"}${target === "after" ? "波动率触发减仓 " + timing.volLimited + " 日。" : ""}</p>`;
  }

  function effect(r, table) {
    const { before, only, after, fixed } = r;
    const compare = after.drawdown - only.drawdown;
    const text =
      compare === 0
        ? "回撤持平"
        : `回撤${compare > 0 ? "收窄" : "加深"} ${(Math.abs(compare) * 100).toFixed(2)} 个百分点`;
    return `<h3>择时和仓位各起了什么作用？</h3>
    ${table(
      ["方案", "净收益", "最大回撤", "平均仓位"],
      [
        ["原版", before],
        ["仅择时", only],
        ["择时控仓", after],
        ["固定比例¹", fixed],
      ].map(([label, x]) => [
        label,
        signed(x.pnl),
        percent(x.drawdown),
        percent(x.exposure),
      ]),
    )}
    <p class="yearNote">仅择时比原版收益变化 ${diff(only.pnl - before.pnl)}。再加入动态仓位，收益变化 ${diff(after.pnl - only.pnl)}，${text}。</p>
    <p>¹ 固定比例不做择时。事后将每批投入调到 ${percent(fixed.fraction)}，使平均仓位接近择时控仓版。两者收益差为 ${diff(after.pnl - fixed.pnl)}。</p>`;
  }

  function decision(s, policy) {
    const blocked = [];
    if (s.close <= s.ma60) blocked.push("沪深 300 未站上 60 日线");
    if (s.breadth < policy.minimum)
      blocked.push(`市场广度低于 ${whole(policy.minimum)}`);
    return blocked.length
      ? blocked.join("，")
      : `基础比例 ${whole(s.budget)} × 波动系数 ${s.scale.toFixed(3)}`;
  }
  function today(s, policy, link = "", plan) {
    return `<div class="timingNow">
      <div class="row"><strong>${!s.gate ? "下一交易日暂停新开仓" : plan && !plan.shortlist.length ? "无入选股票，下一批不投入" : `下一批投入可用资金的 ${percent(s.weight)}`}</strong>${link}</div>
      <p>${fmt(s.date)} 收盘 · ${decision(s, policy)}。已有持仓按原计划退出。</p>
      <div class="timingStats">
        <span>沪深 300 <b>${s.close.toFixed(2)}</b></span><span>20 日线 <b>${s.ma20.toFixed(2)}</b></span><span>60 日线 <b>${s.ma60.toFixed(2)}</b></span>
        <span>广度 <b>${percent(s.breadth)}</b>（${s.above}/${s.sample}）</span>
        <span>年化波动 <b>${percent(s.vol)}</b></span>
      </div>
    </div>`;
  }
  function scan(data, id) {
    const s = window.dailyScan?.timing;
    if (!s || +data.date !== s.date) return "";
    const rule = id === "base" ? "V1" : id;
    const plan = s.plans?.[rule];
    const link = window.annualReport?.panels.cn.timing
      ? `<a class="link" href="#lab/timing/${rule}">年度择时对比 →</a>`
      : "";
    return (
      today(s, s.policy, link, plan) +
      (plan?.weight
        ? `<p class="timingInfo">模拟流动性前五 · ${plan.shortlist.map((code) => esc(data.rows.find((x) => x[0] === code)?.[1] || code)).join("、")}，每只占当批可用资金的 ${percent(plan.perName)}。次日按开盘和整手约束模拟。</p>`
        : "") +
      `<p class="timingInfo">仓位按年度回测的流动性排序模拟，不触发下单。下方评分 TOP5 继续独立跟踪。</p>`
    );
  }

  function checks(p, r, table) {
    const { policy, states } = p.timing;
    const { before, after, only, fixed } = r;
    return `
      ${today(states.at(-1), policy, "<small>择时控仓版 · 末日信号尚未计入回测</small>", r.next)}
      <details><summary>进出场、仓位与统计口径</summary>
        <p>每日收盘，沪深 300 高于 60 日线且市场广度至少 ${whole(policy.minimum)} 时，下一交易日允许开仓。广度为当日有成交且已有 20 根日线的 60、00、30 股票中，收盘高于各自 20 日线的比例。</p>
        <p>仅择时版用足当批可用资金。择时控仓版从 ${whole(policy.base)} 起，指数高于 20 日线、广度达到 ${whole(policy.strong)} 各增加 ${policy.step * 100} 个百分点。用最近 20 个日收益率的样本标准差乘 √${policy.annualDays} 计算年化波动。超过 ${whole(policy.volTarget)} 时，再乘以 ${whole(policy.volTarget)} 除以实际波动率。</p>
        <p>每套 100 万元分五份轮换，比例只影响次日新批次。选股公式不变，按信号日及此前 19 根日线收盘价乘成交量的均值选前五。历史行业数据不足，盘后评分 TOP5 另行跟踪。次日开盘等预算整百股买入，第五日收盘卖出。缺价或近涨停跳过不递补，缺价或近跌停延后卖出。主板与创业板阈值分别用 9.8% 和 19.8% 近似。单边成本 0.10%，计送转，现金无息，不计现金红利。</p>
        <p>每日仓位按收盘退出前的持仓市值占比估算，灰色区间表示连续至少 5 日空仓。净值包含期末未平仓估值，胜率按盈利平仓笔数占比计算，最大回撤以每日净值相对历史峰值计算。沪深 300 用期初前收至期末收盘，最大回撤 ${percent(p.dd)}。</p>
      </details>
      <details><summary>成交、费用和延迟测试</summary>
        ${table(
          [
            "方案",
            "平仓",
            "胜率",
            "盈亏比",
            "未平仓",
            "跳过开盘",
            "不足整手",
            "延迟退出笔日",
            "同日同额指数",
          ],
          [
            ["原版", before],
            ["仅择时", only],
            ["择时控仓", after],
            ["固定比例", fixed],
          ].map(([name, x]) => [
            name,
            x.closed,
            percent(x.win),
            x.ratio?.toFixed(2) ?? "—",
            x.entered - x.closed,
            x.skipOpen,
            x.skipLot,
            x.deferred,
            signed(x.matched),
          ]),
        )}
        <p>同日同额指数按相同进出时间和本金换成沪深 300 收益并扣相同费用。择时控仓版扣除此对照后相差 ${diff(after.pnl - after.matched)}。</p>
        ${table(
          ["方案", "主测试", "费用加倍", "延迟一天", "含税前现金分红"],
          [
            ["原版", before],
            ["择时控仓", after],
          ].map(([k, v]) => [
            k,
            signed(v.pnl),
            signed(v.double),
            signed(v.delay),
            signed(v.gross),
          ]),
        )}
      </details>
      <details><summary>此前三个年度与结果稳定性</summary>
        ${table(
          [
            "独立回测区间",
            "允许开仓",
            "原版收益",
            "仅择时收益",
            "择时控仓收益",
            "控仓后回撤",
            "沪深 300",
          ],
          r.prior.map((x, i) => [
            `${fmt(p.prior[i].start)} 至 ${fmt(p.prior[i].end)}`,
            x.allowed + " / " + x.days,
            signed(x.before.pnl),
            signed(x.only.pnl),
            signed(x.after.pnl),
            percent(x.after.drawdown),
            signed(p.prior[i].bm),
          ]),
        )}
        <p>各窗口从现金独立起算。对最近一年原版与择时控仓版按连续 20 日成对分块重采样 2,000 次，收益变化的中间 95% 在 ${r.gainRange.map(points).join(" 至 ")} 个百分点之间。仅用于检查历史敏感性。规则在看过原版表现后制定，仍需未来数据验证。</p>
      </details>`;
  }
  return { panel, overview, rows, detail, effect, checks, scan };
})();
