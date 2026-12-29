// The annual report is precomputed. Loading it never starts a browser backtest.
const Annual = (() => {
  const labels = {
    cn: "A 股选股",
    timing: "择时对比",
    allocation: "资产配置",
    us: "美股",
    crypto: "加密市场",
  };
  const iso = (d) => dayLabel(String(d));
  const pp = (n) => (n > 0 ? "+" : "") + (100 * n).toFixed(2) + " 个百分点";
  const state = {
    market: "cn",
    choice: {},
    mode: "return",
    sort: "pnl",
    target: "after",
  };
  const report = () => window.annualReport;
  const supportsTiming = () => Boolean(report()?.panels.cn.timing);
  const data = () =>
    state.market === "timing"
      ? Timing.panel(report().panels.cn)
      : report().panels[state.market];
  const sortRows = (p) =>
    [...p.rows].sort((a, b) => b[state.sort] - a[state.sort]);
  function current(p) {
    const pick = state.choice[p.market] || p.preselected;
    return (
      p.rows.find((r) => r.id === pick) ||
      [...p.rows].sort((a, b) => b.pnl - a.pnl)[0]
    );
  }
  function page() {
    if (!report())
      return '<div class="panel box"><h2>尚未生成年度回测</h2><p>双击「更新年度回测.command」，或在项目目录运行 python3 research.py，完成后刷新页面。</p></div>';
    const p = data(),
      fund = p.market === "allocation",
      code = p.market;
    const period =
      p.axis.length - 1 + (code === "crypto" ? " 天" : " 个交易日");
    const stale = window.dailyScan && +window.dailyScan.date > report().date;
    const header = `<section class="annual">
      <div class="yearTop row">
        ${
          report().single
            ? ""
            : `<div class="segments" aria-label="回测市场">${Object.entries(
                labels,
              )
                .filter(([key]) => key !== "timing" || supportsTiming())
                .map(
                  ([k, text]) =>
                    `<button data-panel="${k}" aria-pressed="${k === code}">${text}</button>`,
                )
                .join("")}</div>`
        }
        <small>${iso(p.axis[1])} 至 ${iso(p.axis.at(-1))} · ${period}</small>
      </div>
      ${stale ? '<p class="yearAlert">盘后数据已更新。此处保留上次年度回测，更新请运行 research.py。</p>' : ""}`;
    if (code === "timing")
      return (
        header + Timing.overview(p, state.target, report().path) + "</section>"
      );
    return `${header}
      <div class="yearLayout">
        <section id="yearDetail" class="box"></section>
        <div class="yearRight"><section class="box yearList">
          <div class="row"><h2>策略对比</h2><small>${p.rows.length} ${code === "cn" ? "套 · 含 5 套候选" : "组"}</small></div>
          <table><thead><tr><th>策略</th>${[
            ["pnl", "净收益"],
            ["drawdown", "最大回撤"],
            [fund ? "exposure" : "win", fund ? "权益仓位" : "胜率"],
          ]
            .map(
              ([k, t]) =>
                `<th><button data-sort="${k}">${t}${state.sort === k ? " ↓" : ""}</button></th>`,
            )
            .join("")}</tr></thead><tbody id="yearRows"></tbody></table>
          <p>${fund ? "仓位为每日收盘市值占比的均值。" : "胜率仅统计已平仓交易。"}${code === "cn" ? "「新」为研究候选。" : ""}</p>
        </section><aside id="yearRisk"></aside></div>
      </div>
      <div id="yearChecks" class="box"></div>
      <div class="yearFiles"><a class="link" href="${report().path}annual-summary.csv" download>全部回测汇总</a>
      <a class="link" href="${report().path}${code}-nav.csv" download>每日净值</a>
      <a class="link" href="${report().path}${code}-trades.csv" download>交易明细</a></div>
    </section>`;
  }
  function risk(p, r) {
    if (p.market === "cn") return "";
    const fund = p.market === "allocation";
    const comparison = fund ? r.equityControl : r.matched;
    const items = [
      ["基准回撤", percent(p.dd)],
      ["策略回撤", percent(r.drawdown)],
      ["成本加倍后收益", signed(r.double)],
      ["晚一天成交收益", signed(r.delay)],
    ];
    return `<div class="box riskBox"><h3>风险对照</h3>
    <div>${items.map(([label, value]) => `<div><small>${label}</small><strong>${value}</strong></div>`).join("")}</div>
    <p>${
      fund
        ? `保持调仓时的权益比例，仅持沪深 300 ETF 和国债 ETF，收益 ${percent(comparison)}。`
        : `按相同日期和金额持有 ${p.benchmark}，收益 ${percent(comparison)}。`
    }</p></div>`;
  }
  function note(p, r) {
    if (p.market === "allocation") {
      return (
        `月度调仓 · 平均权益仓位 ${percent(r.exposure)}，国债 ${percent(r.bonds)}。共 ${r.orders} 笔交易。` +
        (r.id === "fixed"
          ? ""
          : `此前三年有 ${r.prior.filter((s, i) => s.pnl > p.prior[i].bm).length} 年跑赢固定配置。`)
      );
    }
    if (p.market !== "cn") {
      const gap = Math.abs(r.drawdown) - Math.abs(p.dd);
      return `相对 ${p.benchmark}，最大回撤${gap > 0 ? "加深" : "收窄"} ${(100 * Math.abs(gap)).toFixed(2)} 个百分点。前半段收益 ${percent(r.halves[0])}，后半段 ${percent(r.halves[1])}。`;
    }
    const diff = r.pnl - r.matched;
    const conclusion =
      diff < 0 && r.excess > 0 ? "收益高于全程持有，但低于同日对照。" : "";
    return `${conclusion}按相同日期和金额持有 ${p.benchmark}，收益 ${percent(r.matched)}。标的选择贡献 ${pp(diff)}。`;
  }
  function detail(p, r) {
    const fund = p.market === "allocation",
      cn = p.market === "cn";
    const tag = cn
      ? r.id === p.preselected
        ? "前三年预选"
        : r.id === p.control
          ? "原策略对照"
          : r.candidate
            ? "研究候选"
            : "原策略"
      : fund
        ? "配置实验"
        : "观察池模拟";
    const bm = p.bm.at(-1) - 1;
    const flavor = cn
      ? "流动性前五 · 持有 5 日"
      : fund
        ? "权益目标 ≤ 55% · 国债目标 30%"
        : r.id === "equal"
          ? "全池等权 · 持有 20 日"
          : "最多 3 个标的 · 持有 20 日";
    return `<div class="row yearTitle"><h2>${esc(r.name)} <small>${tag}</small></h2><small>${flavor}</small></div>
      <div class="yearFacts">${[
        ["净收益", signed(r.pnl)],
        [p.benchmark, signed(bm)],
        [
          "超额（百分点）",
          (r.excess > 0 ? "+" : "") + (r.excess * 100).toFixed(2),
        ],
        ["最大回撤", percent(r.drawdown)],
      ]
        .map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`)
        .join("")}</div>
      <div class="row yearKey"><span><i></i>${esc(r.name)}　<i></i>${p.benchmark}</span><div class="segments"><button data-curve="return" aria-pressed="${state.mode === "return"}">收益</button><button data-curve="dd" aria-pressed="${state.mode === "dd"}">回撤</button></div></div>
      <div id="annualPlot" tabindex="0" role="group" aria-label="按左右键逐日查看策略与基准"></div>
      <div id="annualPoint"></div>
      <div class="yearSamples">${fund ? `正收益月 <b>${r.positive}/${Object.keys(r.months).length}</b>　调仓订单 <b>${r.orders}</b>` : `<span>平仓 <b>${r.closed} 笔</b></span><span>胜率 <b>${percent(r.win)}</b></span><span>盈亏比 <b>${r.ratio?.toFixed(2) ?? "—"}</b></span><span>平均仓位 <b>${percent(r.exposure)}</b></span>`}</div>
      <p class="yearNote">${note(p, r)}</p>`;
  }
  function table(headers, rows) {
    return `<div class="scroll"><table><thead><tr>${headers.map((t) => "<th>" + t + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((cell) => "<td>" + cell + "</td>").join("") + "</tr>").join("")}</tbody></table></div>`;
  }
  function checks(p, r) {
    const cn = p.market === "cn",
      fund = p.market === "allocation";
    const old = p.prior,
      controls = p.rows.find((row) => row.id === p.control);
    const [short, long] = fund
      ? ["40 日参数", "80 日参数"]
      : cn
        ? ["持有 3 日", "持有 10 日"]
        : ["持有 10 日", "持有 30 日"];
    const memo =
      r.memo ||
      "砖型由绿转红，红柱高度不低于昨日绿柱的三分之二，收盘达到黄线，短期线在黄线上方，DIF 非负且上下影线各不超过振幅一半。";
    const items = [
      ["主测试", r.pnl],
      ["成本加倍", r.double],
      ["延迟一日", r.delay],
      [short, r.short],
      [long, r.long],
    ];
    const points = r.spreadRange.map((v) => (v * 100).toFixed(1));
    const priorTable = old.length
      ? table(
          [
            "独立窗口",
            r.name,
            "最大回撤",
            ...(cn && controls && controls !== r ? [controls.name] : []),
            p.benchmark,
          ],
          old.map(({ start, end, bm }, j) => [
            iso(start) + " 至 " + iso(end),
            signed(r.prior[j].pnl),
            percent(r.prior[j].drawdown),
            ...(cn && controls && controls !== r
              ? [signed(controls.prior[j].pnl)]
              : []),
            signed(bm),
          ]),
        )
      : "";
    return `<div class="yearRule"><b>${esc(r.name)}</b> ${esc(memo)}</div>
      ${
        cn && r.groups
          ? `<details><summary>第一只、前五只与全部入选对比</summary>
        ${table(
          [
            "组合",
            "净收益",
            "同日基准",
            "最大回撤",
            "平均仓位",
            "胜率",
            "盈亏比",
            "平仓笔数",
          ],
          [r.groups[0], r, r.groups[1]].map((x, i) => [
            ["流动性第一", "流动性前五", "全部等权"][i],
            signed(x.pnl),
            signed(x.matched),
            percent(x.drawdown),
            percent(x.exposure),
            percent(x.win),
            x.ratio?.toFixed(2) ?? "—",
            x.closed,
          ]),
        )}
        <p>按入选日及此前 19 根日线的收盘价乘成交量后取均值，按此流动性指标降序排列。前两组买入整手，全部入选允许碎股。历史行业快照不足，此排序与每日评分名单分开。</p>
      </details>`
          : ""
      }
      <details><summary>稳健性检验${old.length ? "与前三年对照" : ""}</summary>
        ${table(
          items.map((x) => x[0]),
          [items.map((x) => signed(x[1]))],
        )}
        ${cn ? `<p>前五若计入税前现金红利，收益为 ${percent(r.gross)}。</p>` : ""}
        ${fund && r.equityControl != null ? `<p>保留每次调仓的权益目标比例，全部改配沪深 300 ETF 后，净收益 ${percent(r.equityControl)}，原方案与其相差 ${pp(r.pnl - r.equityControl)}。</p>` : ""}
        <p>前半段 ${signed(r.halves[0])}，后半段 ${signed(r.halves[1])}。将策略与基准按连续 20 日成对重采样 2,000 次，中间 95% 的超额落在 ${points[0]} 至 ${points[1]} 个百分点之间。${r.spreadRange[0] < 0 && r.spreadRange[1] > 0 ? "区间跨过零，超额方向不稳定。" : ""}这项检验仅描述历史波动。</p>
        ${priorTable}
        ${cn ? `<p>先用此前三个年度筛选，每年需至少 60 个信号日，按三年平均净收益减去平均最大回撤绝对值的一半评分。原策略与候选分开预选。最近一年用于复核，所有候选均未进入每日跟踪。</p>` : ""}
      </details>
      <details><summary>月度表现 · ${r.positive} 个正收益月</summary>
        ${table(
          ["月份", r.name, p.benchmark, "超额（百分点）"],
          Object.entries(r.months)
            .reverse()
            .map(([d, v]) => [
              d.slice(0, 4) + "-" + d.slice(4),
              signed(v),
              signed(p.months[d]),
              ((v - p.months[d]) * 100).toFixed(2),
            ]),
        )}<p>首尾按实际覆盖日期统计，可能不足整月。</p>
      </details>
      <details><summary>计算方法、数据与限制</summary>
      ${
        cn
          ? `<p>通达信 60、00、30 日线 · 每日成交 ${p.meta.min}–${p.meta.max} 只，含历史停止交易记录。原公式按未复权价格计算，入选后按近 20 根日线收盘价乘成交量的均值由高到低选前五，同值按代码。历史行业和简称快照不足，未使用盘后评分，结果不能替代真实 TOP 5 跟踪。</p>
      <p>100 万元等分五份轮换，次日开盘按整百股买入，第五日收盘卖出。缺成交或开盘涨幅达到 9.8%（创业板 19.8%）不买，到期缺价或收盘跌幅达到相同阈值延后卖出。跳过开仓 ${r.skipOpen} 笔，整手不足或资金受限 ${r.skipLot} 笔，延期退出 ${r.deferred} 笔日。期末持仓 ${r.entered - r.closed} 笔，其中 ${r.stale} 笔缺价沿用最近估值。</p>
      <p>核对东方财富分派事件 ${p.meta.coverage} 条，计送转，主表不计现金股息。未完整模拟特殊涨跌停、退市清算、配股和税费差异。年度策略与实时选股相互独立。</p>
      <p>公式 · ${esc(r.formula)}</p>`
          : fund
            ? `<p>按最初规划模拟 100 万元。固定配置为沪深 300 ETF 55%、国债 ETF 30%、无息现金 15%。各候选在月初调整权益，未用部分留现金，国债目标保持 30%。此实验不改变首页配置。按前一交易日收盘生成信号，期初及每月首个交易日按开盘估值以百份为单位调仓。含分红应收，派发日入账。海外 ETF 存在汇率、溢价与流动性影响。此组为事后探索。</p><p>${Object.entries(
                p.meta.funds,
              )
                .map(([k, v]) => v + " " + k)
                .join("　")}</p>`
            : `<p>${p.market === "us" ? "Yahoo Finance 纽约日线，不含现金分红" : "Coinbase 美元日线，UTC 零点换日，实际成交可能延迟"}。观察池固定为当前 ${p.meta.count} 个标的，存在幸存者偏差。20 份资金每日轮换，前一日收盘选取，次日开盘等额买入，允许碎股，第 20 日收盘卖出。结果仅代表该观察池。</p><p>${p.meta.universe.join(" · ")}</p>`
      }
      <p>净收益计单边 0.10% 综合成本，剩余现金不计利息，按收盘价估值。最大回撤按组合每日净值从此前峰值的最大跌幅计算。基准最大回撤 ${percent(p.dd)}。${fund ? "" : "平仓盈利笔数占比为胜率，平均盈利率除以平均亏损率绝对值为盈亏比。同日对照按每笔原金额和实际起止时间换成基准并同样扣费，汇总盈亏除以初始本金。"}${fund ? "" : "持有期变化时资金份数同步变化。"}多次试验和重叠持仓会影响结果的可靠性。</p></details>`;
  }
  function chart(p, r) {
    const el = $("#annualPlot");
    if (!el || el.clientWidth < 130) return;
    const width = el.clientWidth,
      narrow = width < 460;
    const left = 46,
      right = width - 9,
      top = 10,
      bottom = narrow ? 170 : 208;
    const n = p.axis.length - 1;
    const series = (values) => {
      let peak = 1;
      return values.map((v) => {
        peak = Math.max(peak, v);
        return state.mode === "dd" ? v / peak - 1 : v - 1;
      });
    };
    const timing = p.market === "timing",
      weights = timing && state.mode === "weight";
    const selected = timing ? r[state.target] : r;
    const previous = timing ? Timing.comparison(r, state.target) : null;
    const lines = [
      {
        values: weights ? selected.weights : series(selected.curve),
        color: "#05796a",
        label: timing ? Timing.labels(state.target)[1] : "策略",
      },
    ];
    if (timing)
      lines.push({
        values: weights ? previous.weights : series(previous.curve),
        color: "#617998",
        label: Timing.labels(state.target)[0],
      });
    if (!weights)
      lines.push({
        values: series(p.bm),
        color: "#aa792d",
        label: timing ? "沪深 300" : "基准",
      });
    const all = lines.flatMap((line) => line.values);
    const hi = weights ? 1 : Math.max(...all),
      lo = Math.min(...all);
    const unit =
      [
        0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 1,
        2, 5,
      ].find((v) => v >= (hi - lo) / 5) || 1;
    const max = Math.ceil(hi / unit) * unit,
      min = Math.floor(lo / unit) * unit;
    const x = (i) => left + (i / n) * (right - left),
      y = (v) => top + ((max - v) / (max - min || 1)) * (bottom - top);
    const label = (xx, yy, text, anchor = "end") =>
      `<text x="${xx}" y="${yy}" text-anchor="${anchor}" font-size="11" fill="#677c7a">${text}</text>`;
    const path = (v) =>
      v.map((z, i) => x(i).toFixed(2) + "," + y(z).toFixed(2)).join(" ");
    let grid = "";
    const flat = p.market === "allocation" ? "零权益" : "空仓";
    for (let i = 1; i <= n && selected.weights; i++) {
      if (selected.weights[i] > 0) continue;
      const start = i;
      while (i < n && selected.weights[i + 1] === 0) i++;
      const span = x(i) - x(start - 1);
      if (i - start + 1 < 5) continue;
      grid += `<rect x="${x(start - 1)}" width="${span}" y="${top}" height="${bottom - top}" fill="#eff2f4"/>`;
      if (span > 85)
        grid += label(
          (x(start - 1) + x(i)) / 2,
          top + 15,
          flat + " " + (i - start + 1) + " 日",
          "middle",
        );
    }
    for (let k = min; k <= max + 0.00001; k += unit)
      grid +=
        `<path d="M${left} ${y(k)}H${right}" stroke="${Math.abs(k) < 1e-6 ? "#c0ceca" : "#ebf0ed"}"/>` +
        label(left - 7, y(k) + 3, Number((k * 100).toFixed(1)) + "%");
    const ticks = narrow ? 3 : 6;
    for (let j = 0; j <= ticks; j++) {
      const i = Math.round((j * n) / ticks);
      grid += label(
        x(i),
        bottom + 20,
        iso(p.axis[i]).slice(5),
        j === 0 ? "start" : j === ticks ? "end" : "middle",
      );
    }
    el.innerHTML = `<svg width="100%" height="${bottom + 26}" aria-hidden="true"><defs><linearGradient id="returnFill" x2="0" y2="1"><stop stop-color="#178d78" stop-opacity=".13"/><stop offset="1" stop-color="#178d78" stop-opacity=".01"/></linearGradient></defs>
    ${grid}<polygon points="${left},${bottom} ${path(lines[0].values)} ${right},${bottom}" fill="url(#returnFill)"/>
    ${lines
      .map(
        ({ values, color }, j) =>
          `<polyline points="${path(values)}" stroke="${color}" stroke-width="${j ? 1.7 : 2.1}" fill="none" stroke-linejoin="round"/>`,
      )
      .reverse()
      .join("")}
    <g id="yearCursor"><path d="M0 ${top}V${bottom}" stroke="#73958f" stroke-dasharray="4 4"/>${lines.map(({ color }, j) => `<circle r="${j ? 3 : 4}" fill="${color}" stroke="white"/>`).join("")}</g></svg>`;
    const cursor = $("#yearCursor");
    let at = n;
    function show(i) {
      at = Math.min(n, Math.max(0, i));
      cursor.setAttribute("transform", "translate(" + x(at) + ",0)");
      lines.forEach(({ values }, j) =>
        cursor.children[j + 1].setAttribute("cy", y(values[at])),
      );
      $("#annualPoint").innerHTML =
        `<span>${iso(p.axis[at])}</span>${lines.map(({ color, label, values }) => `<b style="color:${color}">${label} ${percent(values[at])}</b>`).join("")}${!weights && selected.weights && at > 0 ? `<span>${p.market === "allocation" ? "权益" : "仓位"} ${Math.round(selected.weights[at] * 100)}%</span>` : ""}`;
    }
    el.onpointermove = el.onpointerdown = (e) =>
      show(
        Math.round(
          (n * (e.clientX - el.getBoundingClientRect().left - left)) /
            (right - left),
        ),
      );
    el.onpointerleave = (e) => {
      if (e.pointerType === "mouse") show(n);
    };
    el.onkeydown = (e) => {
      if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        show(at + (e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    show(n);
  }
  function setup() {
    const root = $(".annual");
    if (!root) return;
    const p = data();
    function draw() {
      const r = current(p);
      const choice = state.choice[p.market];
      const hash =
        "#lab" +
        (p.market !== "cn" || choice ? "/" + p.market : "") +
        (choice ? "/" + choice : "");
      if (location.hash !== hash) history.replaceState(null, "", hash);
      if (p.market === "timing") {
        $("#timingSignal").innerHTML = Timing.signal(p, r);
        $("#yearRows").innerHTML = Timing.rows(p, r, state.target);
        $("#yearDetail").innerHTML = Timing.detail(
          r,
          state.mode,
          state.target,
          p.timing,
        );
        $("#timingEffect").innerHTML = Timing.effect(r, table, state.target);
        Timing.entryDetail(r, state.target, table);
        $("#yearChecks").innerHTML = Timing.checks(p, r, table);
        chart(p, r);
        return;
      }
      $("#yearRows").innerHTML = sortRows(p)
        .map(
          (row) =>
            `<tr data-rule="${row.id}" class="${r === row ? "yearCurrent" : ""}"><td><button aria-pressed="${r === row}">${esc(row.name)}${p.market === "cn" && row.candidate ? "<em>新</em>" : ""}</button></td><td>${signed(row.pnl)}</td><td>${percent(row.drawdown)}</td><td>${percent(p.market === "allocation" ? row.exposure : row.win)}</td></tr>`,
        )
        .join("");
      $("#yearDetail").innerHTML = detail(p, r);
      $("#yearChecks").innerHTML = checks(p, r);
      $("#yearRisk").innerHTML = risk(p, r);
      chart(p, r);
    }
    draw();
    const observer = new ResizeObserver(() =>
      root.isConnected ? chart(p, current(p)) : observer.disconnect(),
    );
    observer.observe($("#yearDetail"));
    root.onclick = (e) => {
      const button = e.target.closest(
        "[data-rule],[data-panel],[data-curve],[data-sort],[data-case]",
      );
      if (!button) return;
      const { rule, panel, curve, sort } = button.dataset;
      if (button.dataset.case) {
        state.target = button.dataset.case;
        render();
      } else if (panel || sort) {
        if (panel) {
          state.market = panel;
          state.sort = "pnl";
          state.mode = "return";
          state.target = "after";
        }
        if (sort) state.sort = sort;
        render();
      } else if (curve) {
        state.mode = curve;
        if (p.market === "timing") {
          $("#yearDetail").innerHTML = Timing.detail(
            current(p),
            state.mode,
            state.target,
            p.timing,
          );
          chart(p, current(p));
          root
            .querySelector(`[data-curve="${curve}"]`)
            .focus({ preventScroll: true });
          return;
        }
        root
          .querySelectorAll("[data-curve]")
          .forEach((b) => b.setAttribute("aria-pressed", b === button));
        chart(p, current(p));
      } else if (rule) {
        state.choice[p.market] = rule;
        draw();
        if (innerWidth < 990)
          $("#yearDetail").scrollIntoView({ block: "start" });
      }
    };
  }
  function choose(key, rule) {
    state.market =
      report()?.single || (Object.hasOwn(labels, key) ? key : "cn");
    if (state.market === "timing" && !supportsTiming()) state.market = "cn";
    if (report() && data()?.rows.some((r) => r.id === rule))
      state.choice[state.market] = rule;
    else delete state.choice[state.market];
    state.mode = "return";
    state.sort = "pnl";
    state.target = "after";
  }
  return { page, setup, choose };
})();
