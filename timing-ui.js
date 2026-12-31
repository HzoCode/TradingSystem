// Shared by the interactive lab and the self-contained offline report.
const Timing = (() => {
  const fmt = (d) => dayLabel(String(d));
  const points = (x) => (x > 0 ? "+" : "") + (x * 100).toFixed(2);
  const diff = (v) => points(v) + " 个百分点";
  const whole = (v) => Math.round(v * 100) + "%";
  const caption = {
    after: "择时 + 动态仓位",
    only: "仅择时",
    late: "早盘与尾盘",
  };
  const comparison = (r, target) => (target === "late" ? r.after : r.before);
  const labels = (target) =>
    target === "late"
      ? ["次日开盘", "次日收盘"]
      : ["原版", target === "only" ? "仅择时" : "择时控仓"];
  const money = (amount) =>
    amount.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  function panel(p) {
    const rows = p.timing.rows.map((r) => ({
      ...r,
      before: p.rows.find((row) => row.id === r.id),
    }));
    return { ...p, market: "timing", preselected: rows[0].id, rows };
  }

  function overview(p, target, path) {
    const count = (key) =>
      p.rows.filter((r) => r[target][key] > comparison(r, target)[key]).length;
    const wins = p.rows.filter((r) => r[target].pnl > 0).length;
    const late = target === "late",
      hasEntry = Boolean(p.rows[0].late);
    const [a, b] = labels(target);
    return `<div id="timingSignal"></div>
    <section class="box yearList timingList">
      <div class="row">
        <div><h2>六套策略 · ${a} → ${b}</h2>
        <p>沪深 300 ${signed(p.bm.at(-1) - 1)}　允许开仓 ${p.timing.allowed} / ${p.axis.length - 1} 日　${late ? `开盘收益更高 ${p.rows.filter((r) => r.after.pnl > r.late.pnl).length} 套，收盘更高 ${count("pnl")} 套` : `${count("pnl")} 套收益提高，${count("drawdown")} 套回撤收窄，${wins} 套盈利`}</p></div>
        <div class="segments" aria-label="选择对照方案">${Object.entries(
          caption,
        )
          .filter(([key]) => key !== "late" || hasEntry)
          .map(
            ([k, v]) =>
              `<button data-case="${k}" aria-pressed="${target === k}">${v}</button>`,
          )
          .join("")}</div>
      </div>
      <div class="scroll">
        <table><thead><tr><th>策略</th><th>净收益</th><th>平仓胜率</th><th>最大回撤</th><th>超额<span>（百分点）</span></th><th>平均仓位</th></tr></thead><tbody id="yearRows"></tbody></table>
      </div>
      <p>${late ? "两侧均用择时控仓，左侧按次日开盘、右侧按次日收盘模拟买入。" : "盘后选股，次日开盘模拟买入。"} 均于信号后第 5 个交易日收盘尝试退出。超额为组合净收益减沪深 300 收益。${hasEntry ? '<button type="button" class="link" id="toBatches">查看每批仓位 ↓</button>' : ""}</p>
    </section>
    <div class="yearLayout timingDetail"><section id="yearDetail" class="box"></section><aside class="box" id="timingEffect"></aside></div>
    <section id="entryDetail"></section>
    <div id="yearChecks" class="box"></div>
    <div class="yearFiles">${[
      ["summary", "六套策略汇总"],
      ["nav", "净值与仓位"],
      ["market", "每日择时信号"],
      ["trades", "交易明细"],
      ...(hasEntry
        ? [
            ["entry", "买点对照"],
            ["batches", "每批仓位"],
            ["close-trades", "尾盘成交流水"],
          ]
        : []),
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
        const from = comparison(item, target),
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
      b = comparison(r, target);
    const [labelA, labelB] = labels(target);
    return `<div class="row yearTitle"><h2>${esc(r.name)}</h2><small>流动性前五 · T+5 收盘退出</small></div>
    <div class="row yearKey">
      <span><i></i>${labelB}　<i class="priorInk"></i>${labelA}${mode === "weight" ? "" : "　<i></i>沪深 300"}</span>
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
    <p class="yearNote">${timing.lastEntry ? "区间内最后允许开仓日为 " + fmt(timing.lastEntry) + "。" : "区间内没有允许开仓的交易日。"}${a.flatTail ? "截至期末，已连续空仓 " + a.flatTail + " 个交易日。" : "最后一个交易日退出前仍有持仓。"}${target === "after" ? "波动率触发减仓 " + timing.volLimited + " 日。" : ""}</p>`;
  }

  function effect(r, table, target) {
    const { before, only, after, fixed, late } = r;
    const compare = after.drawdown - only.drawdown;
    const text =
      compare === 0
        ? "回撤持平"
        : `回撤${compare > 0 ? "收窄" : "加深"} ${(Math.abs(compare) * 100).toFixed(2)} 个百分点`;
    const comparing = target === "late";
    return `<h3>${comparing ? "次日开盘还是尾盘？" : "择时和仓位各起了什么作用？"}</h3>
    ${table(
      ["方案", "净收益", "最大回撤", "平均仓位"],
      [
        ["原版", before],
        ["仅择时", only],
        ["择时控仓 · 开盘", after],
        ...(late ? [["择时控仓 · 尾盘", late]] : []),
        ["固定比例¹", fixed],
      ].map(([label, x]) => [
        label,
        signed(x.pnl),
        percent(x.drawdown),
        percent(x.exposure),
      ]),
    )}
    <p class="yearNote">${comparing ? `改为尾盘买入后，收益变化 ${diff(late.pnl - after.pnl)}，平仓笔数 ${after.closed} → ${late.closed}。两组计划退出日相同，尾盘版避开买入当日的盘中涨跌。` : `仅择时比原版收益变化 ${diff(only.pnl - before.pnl)}。再加入动态仓位，收益变化 ${diff(after.pnl - only.pnl)}，${text}。`}</p>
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
  function today(s, policy, link = "", plan, report = false) {
    const empty = plan && !plan.shortlist.length;
    const fraction = s.gate && !empty ? s.weight : 0;
    const status = !s.gate
      ? "pause"
      : empty
        ? "empty"
        : fraction < 1
          ? "partial"
          : "allow";
    const title = {
      pause: "暂停新开仓",
      empty: "无候选，暂不开仓",
      partial: "按比例开仓",
      allow: "使用当批全部现金",
    }[status];
    const reason = empty && s.gate ? "该策略没有入选股票" : decision(s, policy);
    const size = fraction === 0 ? "0%" : percent(fraction);
    const liveDate = window.dailyScan?.date;
    const dated = report && (!liveDate || +liveDate !== s.date);
    return `<aside class="timingNow ${status}" aria-label="择时操作建议">
      <div class="actionMain">
        <div class="actionTitle"><span class="actionBadge">${!fraction ? "Ⅱ" : "↗"}</span>
        <div><small>${fmt(s.date)} 收盘 · ${dated ? "报告末日模拟信号" : !report && typeof activeRecovery !== "undefined" && activeRecovery ? "补算择时 · 仅供复盘" : "下一交易日操作建议"}</small>
          <strong>${title}</strong></div></div>
        <div class="actionWhy"><b>${reason}</b>
        <span>${fraction ? "主方案按次日开盘价模拟，整手取整，不递补。" : "保留观察名单，已有持仓按原计划退出。"}</span></div>
        <div class="actionSize"><small>新开仓占当批现金</small><strong>${size}</strong></div>
      </div>
      <div class="timingStats">
        <span>沪深 300 <b>${s.close.toFixed(2)}</b></span><span>60 日线 <b>${s.ma60.toFixed(2)}</b></span>
        <span>站上 20 日线 <b>${percent(s.breadth)}</b>（${s.above}/${s.sample}）</span>
        <span>年化波动 <b>${percent(s.vol)}</b></span>${link}
      </div>${fraction ? `<p class="actionPlan">以初始 100 万元等分 5 批为例，首批预算 ${money(200000 * fraction)} 元，约占初始账户 ${percent(fraction / 5)}${plan ? `，${plan.shortlist.length} 只等分，每只约 ${money((200000 * fraction) / plan.shortlist.length)} 元` : ""}。后续按轮到的这批可用现金计算。</p>` : ""}
    </aside>`;
  }
  function home() {
    const s = (typeof strategies === "undefined" ? window.dailyScan : strategies.base.scan)?.timing;
    if (!s || s.date !== +(typeof strategies === "undefined" ? window.dailyScan : strategies.base.scan).date) return "";
    const active = Object.values(s.plans || {}).some((p) => p.shortlist.length);
    return today(
      s,
      s.policy,
      `<a class="link" href="${typeof ledgerHash === "function" ? ledgerHash("#scan") : "#scan"}">盘后选股 →</a>`,
      active || !s.plans ? null : { shortlist: [] },
    );
  }
  function signal(p, r) {
    const s = p.timing.states.at(-1);
    return today(
      s,
      p.timing.policy,
      "<small>择时控仓 · 末日信号不计本期收益</small>",
      r.next,
      true,
    );
  }
  function scan(data, id) {
    const s = (typeof strategies === "undefined" ? window.dailyScan : strategies.base.scan)?.timing;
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
      `<p class="timingInfo">仓位仅用于模拟，按流动性前五计算。下方评分 TOP5 继续独立跟踪。</p>`
    );
  }

  function checks(p, r, table) {
    const { policy } = p.timing;
    const { before, after, only, fixed } = r;
    return `
      <details><summary>进出场、仓位与统计口径</summary>
        <p>每日收盘，沪深 300 高于 60 日线且市场广度至少 ${whole(policy.minimum)} 时，下一交易日允许开仓。广度为当日有成交且已有 20 根日线的 60、00、30 股票中，收盘高于各自 20 日线的比例。</p>
        <p>仅择时版用足当批可用资金。择时控仓版从 ${whole(policy.base)} 起，指数高于 20 日线、广度达到 ${whole(policy.strong)} 各增加 ${policy.step * 100} 个百分点。用最近 20 个日收益率的样本标准差乘 √${policy.annualDays} 计算年化波动。超过 ${whole(policy.volTarget)} 时，再乘以 ${whole(policy.volTarget)} 除以实际波动率。</p>
        <p>每套 100 万元分五份轮换，比例只影响次日新批次。选股公式不变，按信号日及此前 19 根日线收盘价乘成交量的均值选前五。历史行业数据不足，盘后评分 TOP5 另行跟踪。次日开盘等预算整百股买入，第五日收盘卖出。缺价或近涨停跳过不递补，缺价或近跌停延后卖出。主板与创业板阈值分别用 9.8% 和 19.8% 近似。单边成本 0.10%，计送转，现金无息，不计现金红利。</p>
        <p>信号日为 T。主回测用 T+1 开盘价，尾盘对照用 T+1 收盘价，均于 T+5 收盘尝试卖出，遇到缺价或近跌停顺延。按买点检查近涨停，当日出售回款不用于该日新开仓。按日线开收盘价估算成交价及可买股数，实际竞价申报时尚不知道最终价格，无法保证足额成交。尾盘买入不计入当天盘中涨跌。</p>
        <p>新增投入占比为当批含买入费支出除以前一交易日账户净值。每日总仓位按收盘退出前的持仓市值占比估算，灰色区间表示连续至少 5 日空仓。净值包含期末未平仓估值，胜率按盈利平仓笔数占比计算，最大回撤以每日净值相对历史峰值计算。沪深 300 用期初前收至期末收盘，最大回撤 ${percent(p.dd)}。</p>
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
  const batchLabels = {
    before: "原版 · 次日开盘",
    only: "仅择时 · 次日开盘",
    after: "择时控仓 · 次日开盘",
    late: "择时控仓 · 次日收盘",
  };
  function entryDetail(r, target, table) {
    const el = $("#entryDetail");
    if (!r[target]?.batches || !r[target].stakeStats) {
      el.innerHTML = "";
      return;
    }
    const choices = Object.keys(batchLabels).filter((k) => r[k]?.stakeStats);
    el.innerHTML = `<div class="box batchPanel"><div class="row">
        <h3>每次出手 · ${esc(r.name)}</h3>
        <select id="batchMode" aria-label="仓位明细方案">${choices.map((k) => `<option value="${k}">${batchLabels[k]}</option>`).join("")}</select>
      </div><div id="batchBody"></div></div>`;
    const mode = $("#batchMode");
    $("#toBatches").onclick = () => {
      el.scrollIntoView({ block: "start" });
      mode.focus({ preventScroll: true });
    };
    mode.value = target;
    mode.onchange = () => {
      const prevDay = $("#batchDay")?.value;
      const x = r[mode.value],
        stats = x.stakeStats;
      const fills = x.batches.filter((b) => b.bought.length).reverse();
      $("#batchBody").innerHTML = `
        <div class="yearFacts">${[
          ["实际出手", stats.count + " 批"],
          ["平均单批投入", percent(stats.avg)],
          ["最低 / 最高", percent(stats.low) + " / " + percent(stats.high)],
          ["平均总仓位", percent(x.exposure)],
        ]
          .map(
            ([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`,
          )
          .join("")}</div>
        <p>初始 100 万元分 5 批轮换，每批起始 20 万元。单批投入按含费买入金额除以前一日账户净值，只统计有成交的批次。各批盈亏独立积累，实际占比可超过 20%。</p>
        ${
          fills.length
            ? `<div class="row batchChoose"><label>买入日 <select id="batchDay" aria-label="选择实际买入批次">${fills.map((b) => `<option value="${b.date}">${fmt(b.date)} · ${percent(b.stake)}</option>`).join("")}</select></label><small id="batchLine"></small></div>
        <div id="batchAmounts" aria-live="polite"></div>`
            : "<p>该方案在本区间没有成交。</p>"
        }`;
      if (!fills.length) return;
      const picker = $("#batchDay");
      if (fills.some((b) => String(b.date) === prevDay)) picker.value = prevDay;
      picker.onchange = () => {
        const b = fills.find((b) => b.date === +picker.value);
        $("#batchLine").textContent =
          `${fmt(b.signal)} 盘后选股 · 第 ${b.sleeve} 份资金 · 前收净值 ${money(b.priorCapital)} 元`;
        const per = b.planned / b.candidates.length;
        const details = b.candidates.map((code) => {
          const fill = b.fills[code];
          if (!fill) return [esc(code), "未成交", ...Array(7).fill("—")];
          const [price, qty, outlay, day, mark, status, value, net] = fill;
          return [
            esc(code),
            money(price),
            qty,
            money(outlay),
            percent(outlay / b.priorCapital),
            day ? fmt(day) : "—",
            mark ? money(mark) : "—",
            esc(status || "—"),
            signed(net),
          ];
        });
        const ledger = Object.values(b.fills);
        const resolved = ledger.every((x) => x[5] === "已平仓");
        const net = ledger.reduce((v, x) => v + x[6], 0) / b.spent - 1;
        const summary = Number.isFinite(net)
          ? ` · ${resolved ? "批次净收益" : "含期末估值"} ${signed(net)}`
          : "";
        $("#batchAmounts").innerHTML = `<div class="batchFlow">${[
          ["当批可用现金", money(b.free) + " 元"],
          ["资金比例", percent(b.fraction)],
          ["计划预算", money(b.planned) + " 元"],
          ["实际含费投入", money(b.spent) + " 元"],
          ["占账户净值", percent(b.stake)],
        ]
          .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`)
          .join("")}</div>
          <details><summary>查看 ${b.bought.length} / ${b.candidates.length} 只成交明细 · 每只预算 ${money(per)} 元${summary}</summary>
            ${table(["代码", mode.value === "late" ? "收盘买入价" : "开盘买入价", "成交股数", "含费投入（元）", "占前收净值", "卖出或估值日", "卖出或估值价", "状态", "净收益"], details)}
            <p>批次净收益按该批卖出回款和期末市值之和除以含费投入再减 1。单边成本 0.10%，未平仓不预扣卖出费。未成交和不足一手的余额留在原批次，可下载「每批仓位」查看逐日记录。</p>
          </details>`;
      };
      picker.onchange();
    };
    mode.onchange();
  }
  return {
    panel,
    overview,
    rows,
    detail,
    effect,
    checks,
    scan,
    home,
    signal,
    labels,
    comparison,
    entryDetail,
  };
})();
