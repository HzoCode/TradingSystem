const allRules = () => [
  ...Lab.seeds,
  ...Lab.notes,
  ...Lab.experiments,
  ...(state.versions || []),
];
let chosen = ["V1", "V2", ...Lab.notes.map((v) => v.id)],
  rangeStart,
  rangeEnd,
  marketLoad;
function forkRule(v) {
  modal(
    "从 " + v.name + " 创建新版本",
    `
 <label>版本名称<input required name="name" maxlength="32" placeholder="填写本次调整目的"></label>
 <label>选股条件 XG<textarea name="formula" maxlength="800" required rows="6">${esc(v.formula)}</textarea></label>
 <p>仅编辑最终条件。支持 AND、OR、括号、四则运算和比较符。示例：在末尾加 AND DIF &gt; 0.1。</p>
 <details><summary>可用指标与限制</summary><p>${Lab.fields.join("、")}。价格单位为元，比例用小数。指标周期固定，暂不支持自定义函数和变量赋值。</p></details>
 <label>调整说明<input name="memo" maxlength="160"></label>
 <p>保留原版本，仅用于对比，不改变每日选股。</p>`,
    (f) => {
      const name = f.get("name").trim(),
        formula = f.get("formula").trim(),
        memo = f.get("memo").trim();
      if (!name) throw Error("请填写名称");
      Lab.compile(formula);
      const next = structuredClone(state);
      next.versions ??= [];
      const id = "V" + (next.versions.length + 3);
      next.versions.push({
        id,
        name,
        formula,
        parent: v.id,
        time: new Date().toLocaleString("zh-CN"),
        engine: 1,
        memo,
      });
      chosen = [v.id, id];
      commit(
        next,
        "新增公式 " + id + " · " + name,
        "来自 " + v.name + "\n" + memo + "\n" + formula,
      );
    },
    "",
    "保存为新版本",
  );
}
let labView = "annual";
function labViews() {
  const views = {
    annual: "近一年",
    recent: "近期组合",
    formulas: "公式与版本",
    rank: "旧版排名",
  };
  return (
    '<div id="labViews">' +
    Object.entries(views)
      .map(
        ([k, t]) =>
          `<button data-mode="${k}" aria-pressed="${labView === k}">${t}</button>`,
      )
      .join("") +
    "</div>"
  );
}
function labPage() {
  if (labView === "annual") return Annual.page();
  if (labView === "recent") return rollingPanel();
  if (labView === "rank")
    return topOnePanel() || '<p class="box panel">尚未生成旧版排名报告。</p>';
  return `<section class="box panel" id="signalLab">
 <div class="row"><h2>同区间 · 单条信号回测</h2><button class="btn" id="fork">＋ 新建版本</button></div>
 <div class="options">${allRules()
   .map(
     (v) =>
       `<label><input type="checkbox" value="${v.id}" ${chosen.includes(v.id) ? "checked" : ""}>${esc(v.name)}</label>`,
   )
   .join("")}</div>
 <div class="controls"><label>入选起日<select id="fromDay"></select></label><label>入选止日<select id="toDay"></select></label><button class="btn primary" id="compare" disabled>运行对比</button></div>
 <p id="status" role="status">正在载入本机日线…</p><div id="comparison"></div>
 <details><summary>指标定义与数据检查</summary><p id="coverage"></p>
 <p>每天按信号日收盘价入选，按沪深交易日历观察。同一股票不同日分别计数。周期未满或路径缺少成交记录时剔除，列中分别显示未到期和缺口数。\n收益为每条信号等权平均，胜率按正收益计算。盈亏比为平均盈利除以平均亏损绝对值，任一组为空时显示 —。最大回撤是样本中最深的收盘峰谷回撤。\n每条信号对应同一入选日和退出日的沪深 300 收益。超额为两者收益率之差的均值，以百分点计。不同版本信号分布不同，基准均值也会变化。\n不复权，不含费用、滑点和分红，未模拟次日实际成交。默认留足 30 个交易日，可自行调整入选区间。</p></details>
 </section>
 <section class="box panel"><h2>公式版本库</h2><p>六套原策略每日独立选股。年度候选与自建版本仅用于回测。中均线和长均线分别为 20、60 日均线。指数向好指沪深 300 高于自身 60 日均线。</p>
 ${allRules()
   .map(
     (v) =>
       `<details><summary>${esc(v.name)}　<small>${v.parent ? "基于 " + esc(allRules().find((r) => r.id === v.parent)?.name || v.parent) + " · " : ""}${esc(v.time)}</small></summary><p>${esc(v.memo || "")}</p><p class="formula">${esc(v.formula)}</p><button class="btn" data-fork="${v.id}">基于 ${esc(v.name)} 修改</button></details>`,
   )
   .join("")}
 </section>`;
}
function loadMarket() {
  if (!marketLoad)
    marketLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.onload = () => resolve(window.labMarket);
      script.onerror = () =>
        reject(Error("缺少行情快照，请先执行 screen.py。"));
      script.src = "results/market.js";
      document.head.append(script);
    });
  return marketLoad;
}
async function setupLab() {
  $("#labViews").onclick = (e) => {
    if (e.target.dataset.mode) {
      labView = e.target.dataset.mode;
      history.replaceState(
        null,
        "",
        labView === "annual" ? "#lab" : "#lab/" + labView,
      );
      render();
    }
  };
  if (labView === "annual") return Annual.setup();
  if (labView === "rank") return setupTopOne();
  if (labView === "recent") {
    const box = $("#recent");
    try {
      const market = await loadMarket();
      if (!box.isConnected) return;
      if (String(market.dates.at(-1)) !== window.dailyScan?.date)
        throw Error("行情与盘后日期不一致，请先更新。");
      paintRolling(market);
    } catch (e) {
      if (box.isConnected) $("#recentRange").textContent = e.message;
    }
    return;
  }
  const root = $("#signalLab"),
    status = $("#status"),
    button = $("#compare"),
    out = $("#comparison");
  $("#fork").onclick = () => forkRule(allRules().at(-1));
  document
    .querySelectorAll("[data-fork]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          forkRule(allRules().find((v) => v.id === b.dataset.fork))),
    );
  try {
    const market = await loadMarket();
    if (!root.isConnected) return;
    const { dates, counts } = market;
    if (!market || String(dates.at(-1)) !== window.dailyScan?.date)
      throw Error("行情快照与盘后日期不一致，请重新生成。");
    $("#coverage").textContent =
      `已核对 ${dates.length} 个交易日的上证指数、深证成指日历及沪深 300 双代码收盘价。每日有成交 ${Math.min(...counts)}–${Math.max(...counts)} 只。`;
    const opts = dates
      .map((d) => `<option value="${d}">${dayLabel(String(d))}</option>`)
      .join("");
    const start = $("#fromDay"),
      end = $("#toDay");
    start.innerHTML = end.innerHTML = opts;
    start.value = dates.includes(rangeStart)
      ? rangeStart
      : dates[market.prior300 ? 1 : 0];
    end.value = dates.includes(rangeEnd) ? rangeEnd : dates.at(-31);
    function inputs() {
      chosen = Array.from(
        root.querySelectorAll("input:checked"),
        (el) => el.value,
      );
      rangeStart = +start.value;
      rangeEnd = +end.value;
      out.innerHTML = "";
      status.textContent = "条件已修改，请运行对比。";
    }
    root.onchange = inputs;
    function compare() {
      inputs();
      const versions = allRules().filter((v) => chosen.includes(v.id));
      if (!versions.length) {
        status.textContent = "请至少选择一个版本。";
        return;
      }
      if (rangeStart > rangeEnd) {
        status.textContent = "起日不能晚于止日。";
        return;
      }
      status.textContent = "正在按交易日逐股计算…";
      button.disabled = true;
      setTimeout(() => {
        try {
          if (!root.isConnected) return;
          const result = Lab.run(market, versions, rangeStart, rangeEnd);
          const numDays =
            dates.indexOf(rangeEnd) - dates.indexOf(rangeStart) + 1;
          status.textContent = `入选区间共 ${numDays} 个交易日 · 行情截至 ${dayLabel(String(dates.at(-1)))} · 不复权`;
          out.innerHTML = labReport(versions, result);
          $("#saveReport").onclick = () => {
            const content = [
              [
                "起日",
                "止日",
                "版本",
                "周期",
                "有效",
                "未到期",
                "缺口",
                "平均收益",
                "胜率",
                "盈亏比",
                "最大回撤",
                "沪深300",
                "超额百分点",
              ],
            ];
            Lab.periods.forEach((p, i) =>
              versions.forEach((v, j) => {
                const s = result[j][i];
                content.push([
                  rangeStart,
                  rangeEnd,
                  '"' +
                    v.name.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') +
                    '"',
                  "T+" + p,
                  s.n,
                  s.pending,
                  s.gap,
                  percent(s.avg),
                  percent(s.win),
                  s.ratio?.toFixed(4) ?? "",
                  percent(s.worst),
                  percent(s.benchmark),
                  s.n ? (100 * s.excess).toFixed(4) : "",
                ]);
              }),
            );
            const a = document.createElement("a");
            a.href = URL.createObjectURL(
              new Blob(
                ["\ufeff" + content.map((r) => r.join(",")).join("\r\n")],
                { type: "text/csv" },
              ),
            );
            a.download = "comparison-" + rangeStart + "-" + rangeEnd + ".csv";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          };
        } catch (e) {
          status.textContent = e.message;
        } finally {
          button.disabled = false;
        }
      }, 30);
    }
    button.onclick = compare;
    compare();
  } catch (e) {
    if (!root.isConnected) return;
    status.textContent = e.message;
  }
}
function labReport(versions, result) {
  const span = Math.max(
    0.0001,
    ...result.flat().map((s) => Math.abs(s.excess)),
  );
  return `<div class="row section"><h3>相对沪深 300 的超额收益</h3><button id="saveReport" class="link">导出 CSV</button></div>
 <div class="scroll"><table id="excess"><thead><tr><th>版本</th>${Lab.periods.map((n) => "<th>T+" + n + "</th>").join("")}</tr></thead><tbody>${versions.map((v, j) => `<tr><td>${esc(v.name)}</td>${result[j].map((s) => `<td>${s.n ? (s.excess > 0 ? "+" : "") + (s.excess * 100).toFixed(2) + " pp" : "—"}<div class="axis"><i style="width:${(50 * Math.abs(s.excess)) / span}%;${s.excess > 0 ? "left:50%;background:#be5b43" : "right:50%;background:#087968"}"></i></div></td>`).join("")}</tr>`).join("")}</tbody></table></div>
 <small>中线为零，单位为百分点（pp）。</small>
 <h3 class="section">各周期表现</h3>
 <div class="scroll"><table id="performance"><thead><tr>${["周期", "版本", "有效", "未到期", "缺口", "平均收益", "胜率", "盈亏比", "最大回撤", "沪深 300", "超额 (pp)"].map((k) => "<th>" + k + "</th>").join("")}</tr></thead><tbody>
 ${Lab.periods
   .map((p, i) =>
     versions
       .map((v, j) => {
         const s = result[j][i];
         return `<tr ${i % 2 ? 'style="background:#f6f9f8"' : ""}><td>T+${p}</td><td>${esc(v.name)}</td><td>${s.n}</td><td>${s.pending}</td><td>${s.gap}</td><td>${signed(s.avg)}</td><td>${percent(s.win)}</td><td>${s.ratio?.toFixed(2) ?? "—"}</td><td>${percent(s.worst)}</td><td>${percent(s.benchmark)}</td><td>${s.n ? (100 * s.excess).toFixed(2) : "—"}</td></tr>`;
       })
       .join(""),
   )
   .join("")}</tbody></table></div>`;
}
