"""Produce offline reports with the CSVs required to audit each one."""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENTRY_FILES = {'timing-entry.csv', 'timing-batches.csv', 'timing-close-trades.csv'}


def build(encoded, directory):
    files = {'annual-summary.csv', 'timing-summary.csv', 'timing-market.csv'} | {
        f'{p}-{suffix}.csv' for p in ('cn', 'allocation', 'crypto', 'us', 'timing')
        for suffix in ('nav', 'trades')}
    page(encoded, directory, files | ENTRY_FILES, '年度回测', '近一年策略回测',
         '通达信、东方财富、天天基金、Yahoo Finance 和 Coinbase Exchange')


def build_timing(cn, directory):
    files = {f'timing-{kind}.csv' for kind in ('summary', 'trades', 'nav', 'market')}
    selected = {**cn, 'rows': [r for r in cn['rows'] if not r['candidate']]}
    report = dict(version=2, date=cn['axis'][-1], path='', single='timing', panels={'cn': selected})
    page(json.dumps(report, ensure_ascii=False, allow_nan=False, separators=(',', ':')),
         directory, files | ENTRY_FILES, '择时对比', '市场择时与动态仓位', '通达信和东方财富')


def page(encoded, directory, expected, filename, title, sources):
    def read(name):
        return (ROOT/name).read_text(encoding="utf8")

    files = {name: base64.b64encode((directory/name).read_bytes()).decode('ascii')
             for name in sorted(expected)}
    base = read('index.html').split('<style>', 1)[1].split('</style>', 1)[0]
    report = encoded.replace('<', r'\u003c')
    output = f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HZO · {title}</title>
<style>{base}
{read("dashboard.css")}
</style>
<main>
<div class="row pageHeading"><h1>{title}</h1><small>HZO 交易系统 · 离线报告</small></div>
<div id="report"></div>
<footer>历史模拟不代表实际收益。数据源包括{sources}。</footer>
</main>
<script>
{read("format.js")}
window.annualReport={report};
{read("timing-ui.js")}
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
    (directory/(filename+'.html')).write_text(output,encoding='utf8')
