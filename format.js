const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const dayLabel = (d) => d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6);
const percent = (v) => (v == null ? "—" : (100 * v).toFixed(2) + "%");
const signed = (v) =>
  v == null
    ? "—"
    : `<b style="color:${v > 0 ? "#b44937" : v < 0 ? "#087968" : "inherit"}">${v > 0 ? "+" : ""}${percent(v)}</b>`;
