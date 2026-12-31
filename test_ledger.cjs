const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const formalStrategies = {base: {scan: {date: "20260105"}, report: {date: "20260106"}}};
const ctx = vm.createContext({
  formalStrategies, window: {}, strategyKey: "base", esc: String, dayLabel: String,
});
const run = (s) => vm.runInContext(s, ctx);
run(fs.readFileSync("ledger.js","utf8"));
run("selectLedger()");
assert.equal(ctx.strategies, formalStrategies);
assert.equal(run("ledgerBar()"), "");
ctx.window.recovered = {
  records: [{scans: {base: {date: "20260106"}}, generated: "2026-01-07T01:15:00+08:00"}],
  reports: {base: {date: "20260106"}},
};
run("selectLedger()");
assert.equal(run("ledgerHash('#tracking')"), "#tracking/recovered/20260106");
assert.equal(run("ledgerRoot()"), "results/recovered/");
assert.match(run("ledgerBar()"), /尚未到 T\+1/);
assert.equal(ctx.strategies.base.report, ctx.window.recovered.reports.base);
run("selectLedger('formal')");
assert.equal(ctx.strategies, formalStrategies);
assert.equal(run("ledgerRoot()"), "results/");
assert.match(run("ledgerBar()"), /补算名单与收益已排除/);
formalStrategies.base.scan.date = "20260107";
run("selectLedger()");
assert.equal(ctx.strategies, formalStrategies);
run("selectLedger('recovered', '20260106')");
assert.equal(ctx.leaderDate, "20260106");
console.log("Official and reconstructed views, routes and exports passed.");
