// Keep the two populations separate for all views and exports.
let activeRecovery;
const ledgerRoot = () => activeRecovery ? "results/recovered/" : "results/";
const ledgerLabel = () => activeRecovery ? "补算" : "正式";
const recoveredDays = () => window.recovered?.records || [];

function selectLedger(source, date) {
  const records = recoveredDays();
  const latest = records[0];
  const useLatest = latest && latest.scans.base.date > (formalStrategies.base.scan?.date || "");
  const record = source === "recovered"
    ? records.find((r) => r.scans.base.date === date) || latest
    : source === "formal" || !useLatest ? null : latest;
  activeRecovery = record || null;
  strategies = record ? Object.fromEntries(
    Object.entries(record.scans).map(([key, scan]) => [
      key, { scan, report: window.recovered.reports[key] },
    ]),
  ) : formalStrategies;
  if (!strategies[strategyKey]) strategyKey = "base";
  leaderDate = record?.scans.base.date;
  leaderPeriod = undefined;
}

function ledgerHash(route) {
  if (!recoveredDays().length || !["#home", "#scan", "#tracking"].includes(route)) return route;
  return route + (activeRecovery ? "/recovered/" + activeRecovery.scans.base.date : "/formal");
}

function ledgerBar() {
  const records = recoveredDays();
  const formal = formalStrategies.base.scan?.date;
  if (!records.length) return "";
  const current = activeRecovery?.scans.base.date || records[0].scans.base.date;
  const asOf = strategies.base.report.date;
  const picker = activeRecovery && records.length > 1
    ? `<select id="recoveryDay" aria-label="补算入选日">${records.map(({scans}) =>
        `<option value="${scans.base.date}" ${current === scans.base.date ? "selected" : ""}>${dayLabel(scans.base.date)}</option>`
      ).join("")}</select>` : "";
  const detail = activeRecovery
    ? `跨日补算 · ${esc(activeRecovery.generated.slice(0,16).replace("T", " "))} 生成。名单和收益单独统计，不计入正式绩效。${asOf === current ? "尚未到 T+1，收益未到期。" : ""}`
    : "只统计当日归档的信号，补算名单与收益已排除。";
  return `<section class="box ledgerBar ${activeRecovery ? "late" : ""}" aria-label="信号来源与日期">
    <div class="row"><div class="segments">
      ${formal ? `<button data-do="ledger" data-key="formal" aria-pressed="${!activeRecovery}">正式 · ${dayLabel(formal)}</button>` : ""}
      <button data-do="ledger" data-key="recovered" aria-pressed="${!!activeRecovery}">补算 · ${dayLabel(current)}</button>
    </div>${picker}<small>收益截至 ${dayLabel(asOf)}</small></div><p>${detail}</p></section>`;
}
