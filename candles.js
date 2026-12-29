function setupCandles() {
  const box = $("#candles");
  if (!box) return;
  const { charts } = selection().scan,
    rows = rankedRows(selection().scan);
  const table = $("#picks"),
    picker = $("#ticker");
  let visible = rows,
    current = rows[0]?.[0],
    observer;
  const controls = $("#tickerTools");
  function select(code) {
    current = code;
    reviewDetail(code);
    picker.value = code;
    table
      .querySelectorAll("tr")
      .forEach((row) =>
        row.classList.toggle("selected", row.dataset.code === code),
      );
    observer?.disconnect();
    const data = charts?.[code];
    if (!data?.length) {
      box.textContent = code ? "暂无 K 线，请更新盘后行情。" : "";
      return;
    }
    box.innerHTML =
      '<div class="quote" id="quote"></div><div id="plot" tabindex="0" role="group" aria-label="30 日 K 线，使用左右方向键查看各日数据"></div>';
    const plot = $("#plot");
    const draw = () => drawCandles(plot, data);
    observer = new ResizeObserver(() => {
      if (plot.isConnected) draw();
      else observer.disconnect();
    });
    observer.observe(plot);
    draw();
  }
  function filter() {
    const key = $("#filter").value.toLowerCase().replace(/\s/g, "");
    visible = rows.filter(([code, name]) =>
      (code + name).toLowerCase().replace(/\s/g, "").includes(key),
    );
    table
      .querySelectorAll("tr")
      .forEach(
        (r) => (r.hidden = !visible.some((v) => v[0] === r.dataset.code)),
      );
    $("#empty").hidden = !!visible.length;
    controls.hidden = !visible.length;
    picker.innerHTML = visible
      .map(
        ([code, name]) =>
          `<option value="${esc(code)}">${esc(name)} · ${esc(code)}</option>`,
      )
      .join("");
    select(visible.some((v) => v[0] === current) ? current : visible[0]?.[0]);
  }
  document.querySelectorAll("[data-pick]").forEach(
    (b) =>
      (b.onclick = () => {
        $("#filter").value = "";
        current = b.dataset.pick;
        filter();
        controls.scrollIntoView({ block: "start" });
      }),
  );
  picker.onchange = () => select(picker.value);
  function move(dir) {
    select(
      visible[
        (picker.selectedIndex + dir + visible.length) % visible.length
      ][0],
    );
  }
  $("#prevStock").onclick = () => move(-1);
  $("#nextStock").onclick = () => move(1);
  table.onclick = (e) => {
    const r = e.target.closest("tr");
    if (!r) return;
    select(r.dataset.code);
    controls.scrollIntoView({ block: "start" });
  };
  $("#filter").oninput = filter;
  filter();
}

function drawCandles(plot, data, options = {}) {
  const decimals = options.decimals ?? 2;
  const w = plot.clientWidth;
  if (!w) return;
  const narrow = w < 560,
    left = options.quote ? (narrow ? 56 : 74) : narrow ? 43 : 58,
    right = w - 6,
    step = (right - left) / data.length;
  const top = 14,
    bottom = narrow ? 185 : 214,
    volTop = bottom + 28,
    base = volTop + 52,
    height = base + 26;
  const prices = data
    .flatMap((r) => [r[2], r[3], r[6], r[7]])
    .filter((v) => v != null);
  const min = Math.min(...prices),
    max = Math.max(...prices),
    pad = Math.max((max - min) * 0.07, 10 ** -decimals);
  const high = max + pad,
    low = min - pad;
  const x = (i) => left + step * (i + 0.5),
    y = (v) => top + ((high - v) / (high - low)) * (bottom - top);
  const maxVolume = Math.max(...data.map((r) => r[5]));
  const red = "#d3433d",
    green = "#098474",
    gold = "#d69722",
    blue = "#4675c9";
  const color = (o, c) => (c > o ? red : c < o ? green : "#657677");
  const line = (x1, y1, x2, y2, stroke = "#e7eceb") =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}"/>`;
  const label = (a, b, t, anchor = "end") =>
    `<text x="${a}" y="${b}" text-anchor="${anchor}" fill="#647675" font-size="${narrow ? 10 : 12}">${t}</text>`;
  let parts = "";
  for (let i = 0; i <= 4; i++) {
    const p = high - ((high - low) * i) / 4;
    parts +=
      line(left, y(p), right, y(p)) +
      label(left - 6, y(p) + 4, p.toFixed(decimals));
  }
  parts +=
    line(left, base, right, base) +
    line(left, volTop, right, volTop) +
    label(left - 6, volTop + 11, "成交量");
  data.forEach(([date, o, h, l, c, v], i) => {
    const ink = color(o, c),
      width = Math.max(2, step * 0.59),
      barX = x(i) - width / 2;
    const vh = maxVolume ? (v / maxVolume) * 48 : 0;
    parts += `<g class="candle">${line(x(i), y(h), x(i), y(l), ink)}<rect x="${barX}" y="${y(Math.max(o, c))}" width="${width}" height="${Math.max(1, Math.abs(y(o) - y(c)))}" fill="${ink}"/><rect x="${barX}" y="${base - vh}" width="${width}" height="${vh}" fill="${ink}" opacity=".68"/></g>`;
    if (
      i === 0 ||
      i === data.length - 1 ||
      (i % Math.ceil(data.length / (narrow ? 3 : 6)) === 0 &&
        i < data.length - 3)
    )
      parts += label(
        i === 0 ? left : i === data.length - 1 ? right : x(i),
        base + 19,
        dayLabel(date).slice(5),
        i === 0 ? "start" : i === data.length - 1 ? "end" : "middle",
      );
  });
  for (const [k, stroke] of [
    [6, gold],
    [7, blue],
  ]) {
    const pts = data
      .map((r, i) => (r[k] == null ? "" : x(i) + "," + y(r[k])))
      .join(" ");
    parts += `<polyline fill="none" points="${pts}" stroke="${stroke}" stroke-width="1.9" stroke-linejoin="round"/>`;
  }
  plot.innerHTML = `<svg width="100%" height="${height}" style="display:block;touch-action:pan-y">${parts}<line id="cursor" y1="${top}" y2="${base}" stroke="#718584" stroke-dasharray="3 4"/></svg>`;
  const cursor = plot.querySelector("#cursor");
  let idx = data.length - 1;
  function show(i) {
    idx = Math.max(0, Math.min(data.length - 1, i));
    cursor.setAttribute("x1", x(idx));
    cursor.setAttribute("x2", x(idx));
    const [d, o, h, l, c, v, yellow, short, prev] = data[idx];
    const diff = prev ? c / prev - 1 : null;
    if (options.quote) return options.quote(data[idx], diff);
    $("#quote").innerHTML =
      `<b>${dayLabel(d)}</b><span>开 ${o.toFixed(2)}</span><span>高 ${h.toFixed(2)}</span><span>低 ${l.toFixed(2)}</span><span>收 ${c.toFixed(2)}</span>${signed(diff)}<span>量 ${(v / 1000000).toFixed(2)} 万手</span><span style="color:#996100">● 黄线 ${yellow?.toFixed(2) ?? "—"}</span><span style="color:${blue}">● 短期线 ${short.toFixed(2)}</span>`;
  }
  plot.onpointermove = plot.onpointerdown = (e) =>
    show(
      Math.floor((e.clientX - plot.getBoundingClientRect().left - left) / step),
    );
  plot.onpointerleave = (e) => {
    if (e.pointerType === "mouse") show(data.length - 1);
  };
  plot.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      show(idx + (e.key === "ArrowLeft" ? -1 : 1));
    }
  };
  show(idx);
}
