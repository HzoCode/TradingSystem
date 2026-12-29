"""Produce a single offline research page with its own downloadable evidence."""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def build(encoded, directory):
    def read(name):
        return (ROOT/name).read_text(encoding="utf8")

    files = {f.name: base64.b64encode(f.read_bytes()).decode('ascii')
             for f in directory.glob('*.csv')}
    if len(files) != 9:
        raise ValueError("年度回测文件数量不匹配")
    base = read('index.html').split('<style>', 1)[1].split('</style>', 1)[0]
    report = encoded.replace('<', r'\u003c')
    output = f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HZO · 近一年策略回测</title>
<style>{base}
{read("dashboard.css")}
</style>
<main>
<div class="row pageHeading"><h1>近一年策略回测</h1><small>HZO 交易系统 · 离线报告</small></div>
<div id="report"></div>
<footer>历史模拟不代表实际收益。数据源包括通达信、东方财富、天天基金、Yahoo Finance 和 Coinbase Exchange。</footer>
</main>
<script>
{read("format.js")}
window.annualReport={report};
{read("annual-ui.js")}
const files = {json.dumps(files)};
function render() {{
  $("#report").innerHTML=Annual.page();
  Annual.setup();
}}
document.addEventListener("click",e=>{{
  const link=e.target.closest("a[download]");
  if(!link)return;
  e.preventDefault();
  const name=link.getAttribute("href").split("/").at(-1);
  const csv=Uint8Array.from(atob(files[name]),char=>char.charCodeAt(0));
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{{type:"text/csv;charset=utf-8"}}));
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}});
function restore(){{
  const [,market,rule]=location.hash.split("/");
  Annual.choose(market,rule);
  render();
}}
window.addEventListener("hashchange",restore);
restore();
</script></html>"""
    (directory/'年度回测.html').write_text(output,encoding='utf8')
