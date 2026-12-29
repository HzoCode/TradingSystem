// Daily snapshots are generated independently from the A-share strategy pipeline.
const marketState = { 6: {}, 7: {} };
function marketPage(id) {
  const crypto = id === 7;
  const snap = crypto ? window.cryptoSnapshot : window.usSnapshot;
  if (!snap || !Object.keys(snap.assets).length)
    return '<section class="box panel">暂无行情。请双击项目中的「更新市场行情.command」，或运行 python3 markets.py，完成后刷新页面。</section>';
  const source = crypto
    ? "Coinbase Exchange · UTC 自然日 · 相对前一日收盘"
    : "Yahoo Finance · 纽约交易日 · 相对前一交易日收盘";
  const stamp = new Date(snap.time).toLocaleString("zh-CN", {
    hour12: false,
    timeZone: "Asia/Shanghai",
  });
  const latest = Object.values(snap.assets)
    .map((a) => a.bars.at(-1)[0])
    .sort()
    .at(-1);
  return `<div class="markets">
    <div class="row marketMeta"><p>${source} · 最新日线 ${dayLabel(latest)}</p><small>快照更新于 ${stamp} 北京时间</small></div>
    ${snap.failed.length ? `<p class="marketWarning">更新失败 · ${esc(snap.failed.join("、"))}，已有快照标为旧数据</p>` : ""}
    <div class="marketCards"></div>
    <div class="marketBody">
      <section class="box marketChart">
        <div class="row"><select aria-label="切换行情标的" id="marketPicker"></select>
        <div id="marketRanges">${[15, 30, 60].map((n) => `<button data-range="${n}">${n} 日</button>`).join("")}</div></div>
        <div class="marketPrice"></div>
        <div class="quote" id="marketQuote"></div>
        <div id="marketPlot" tabindex="0" role="group" aria-label="日 K 线，可用左右方向键查看每日行情"></div>
        <div class="marketStats"></div>
      </section>
      <section class="box marketWatch">
        <div class="row"><h2>${crypto ? "美元交易对" : "指数与证券"}</h2><select id="marketSort" aria-label="列表排序"><option value="0">默认顺序</option><option value="1">涨幅优先</option><option value="-1">跌幅优先</option></select></div>
        <div class="marketList"></div>
      </section>
    </div>
    <p class="marketHint">${crypto ? "美元计价，日涨跌按 UTC 零点换日，不等于滚动 24 小时涨跌。成交量按基础币种统计。" : "指数以点计，股票和 ETF 以美元计。涨跌按价格计算，未计股息。"} 最新一根日线可能尚未结束。卡片折线展示近 30 根日线收盘价。</p>
  </div>`;
}

function setupMarket(id) {
  if (!$(".markets")) return;
  const crypto = id === 7;
  const { assets, failed } = crypto ? window.cryptoSnapshot : window.usSnapshot;
  const keys = Object.keys(assets);
  const prefs = marketState[id];
  const ranges = $("#marketRanges"),
    picker = $("#marketPicker"),
    plot = $("#marketPlot"),
    list = $(".marketList");
  const last = (k) => assets[k].bars.at(-1);
  const change = (k, n = 1) => last(k)[4] / assets[k].bars.at(-1 - n)[4] - 1;
  const digits = (k) =>
    !crypto ? 2 : last(k)[4] < 1 ? 6 : last(k)[4] < 100 ? 4 : 2;
  const format = (k, v) =>
    v.toLocaleString("en-US", {
      minimumFractionDigits: digits(k),
      maximumFractionDigits: digits(k),
    });
  const ticker = (k) => (crypto ? k + "/USD" : k.replace("^", ""));
  const name = (k) => esc(assets[k].name);
  const latestDay = keys
    .map((k) => last(k)[0])
    .sort()
    .at(-1);
  const tag = (k) =>
    failed.includes(k) || last(k)[0] < latestDay ? " · 旧数据" : "";
  const headline = crypto ? ["BTC", "ETH", "SOL"] : ["^GSPC", "^IXIC", "^DJI"];
  function spark(k) {
    const prices = assets[k].bars.slice(-30).map((r) => r[4]);
    const min = Math.min(...prices),
      spread = Math.max(...prices) - min;
    const pts = prices
      .map((v, i) => [i * 4, 41 - (38 * (v - min)) / (spread || 1)].join(","))
      .join(" ");
    const color = change(k) >= 0 ? "#c24e41" : "#087968";
    const fill = "spark" + keys.indexOf(k);
    return `<svg aria-hidden="true" viewBox="-1 0 118 48"><defs><linearGradient id="${fill}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".2"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><polygon points="0,48 ${pts} 116,48" fill="url(#${fill})"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  }
  $(".marketCards").innerHTML = headline
    .filter((k) => assets[k])
    .map(
      (k) =>
        `<button class="box" data-symbol="${k}"><span><small>${name(k)} · ${ticker(k)}${tag(k)}</small><strong>${format(k, last(k)[4])}</strong>${signed(change(k))}</span>${spark(k)}</button>`,
    )
    .join("");
  picker.innerHTML = keys
    .map(
      (k) => `<option value="${k}">${name(k)} · ${ticker(k)}${tag(k)}</option>`,
    )
    .join("");
  function buildList() {
    const dir = Number($("#marketSort").value);
    list.innerHTML = [...keys]
      .sort((a, b) => dir * (change(b) - change(a)))
      .map(
        (k) =>
          `<button data-symbol="${k}" aria-pressed="${prefs.key === k}"><span>${name(k)}<small>${ticker(k)}${tag(k)}</small></span><span>${format(k, last(k)[4])}</span>${signed(change(k))}</button>`,
      )
      .join("");
  }
  buildList();
  $("#marketSort").onchange = buildList;
  function plotBars() {
    const k = prefs.key,
      bars = assets[k].bars;
    const data = bars
      .map((r, i) => {
        const ma = (n) =>
          i < n - 1
            ? null
            : bars.slice(i - n + 1, i + 1).reduce((s, b) => s + b[4], 0) / n;
        return [...r, ma(5), ma(20), bars[i - 1]?.[4]];
      })
      .slice(-prefs.range);
    drawCandles(plot, data, {
      decimals: digits(k),
      quote([d, o, h, l, c, v, m5, m20], diff) {
        const volume = v.toLocaleString("zh-CN", {
          notation: "compact",
          maximumFractionDigits: 2,
        });
        $("#marketQuote").innerHTML =
          `<b>${dayLabel(d)}</b><span>开 ${format(k, o)}</span><span>高 ${format(k, h)}</span><span>低 ${format(k, l)}</span><span>收 ${format(k, c)}</span>${signed(diff)}<span>量 ${volume}${crypto ? " " + k : ""}</span><span style="color:#996100">● MA5 ${format(k, m5)}</span><span style="color:#4675c9">● MA20 ${format(k, m20)}</span>`;
      },
    });
  }
  function select(k, range) {
    prefs.key = k;
    prefs.range = range;
    picker.value = k;
    document
      .querySelectorAll("[data-symbol]")
      .forEach((b) => b.setAttribute("aria-pressed", b.dataset.symbol === k));
    ranges
      .querySelectorAll("button")
      .forEach((b) =>
        b.setAttribute("aria-pressed", Number(b.dataset.range) === range),
      );
    $(".marketPrice").innerHTML =
      `<strong>${format(k, last(k)[4])}</strong> ${signed(change(k))} <small>${k.startsWith("^") ? "点" : "USD"} · ${dayLabel(last(k)[0])}${tag(k)}</small>`;
    $(".marketStats").innerHTML = [1, 5, 20, 60]
      .map(
        (n) =>
          `<div><small>近 ${n} ${crypto ? "日" : "交易日"}</small>${signed(change(k, n))}</div>`,
      )
      .join("");
    plotBars();
  }
  $(".markets").onclick = (e) => {
    const b = e.target.closest("[data-symbol]");
    if (b) {
      select(b.dataset.symbol, prefs.range);
      if (innerWidth < 940)
        $(".marketChart").scrollIntoView({ block: "start" });
    }
  };
  picker.onchange = () => select(picker.value, prefs.range);
  ranges.onclick = (e) => {
    if (e.target.dataset.range)
      select(prefs.key, Number(e.target.dataset.range));
  };
  select(prefs.key || keys[0], prefs.range || 30);
  const observer = new ResizeObserver(() =>
    plot.isConnected ? plotBars() : observer.disconnect(),
  );
  observer.observe(plot);
}
