/*
 * node analysis/export.cjs
 * Write the same quantities reported by the web app.
 */

const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const web = fs.existsSync(path.join(root, "dist")) ? path.join(root, "dist") : root;

require(path.join(web, "data", "observations.js"));

const M = require(path.join(web, "metrics.js"));
const ds = globalThis.MORNING_DATA;
const groups = M.prepare(ds);
const target = path.join(web, "downloads");

fs.mkdirSync(target, { recursive: true });

function saveCsv(name, header, records) {
  const quote = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const lines = [header, ...records].map((row) => row.map(quote).join(","));
  fs.writeFileSync(path.join(target, name), "\uFEFF" + lines.join("\r\n") + "\r\n");
}

const summaryRows = [];
for (const period of M.windows) {
  for (const r of M.rank(groups, ds, period)) {
    summaryRows.push([
      period.label,
      r.group.name,
      r.group.docks.length,
      r.group.docks.map((d) => d.name).join("、"),
      r.rank,
      r.eligible ? "是" : "否",
      r.empty,
      r.valid,
      r.expected,
      (100 * r.coverage).toFixed(4),
      r.rate === null ? null : (100 * r.rate).toFixed(4),
      r.known.length,
      r.complete.length,
      r.censored,
      r.median,
    ]);
  }
}
saveCsv(
  "station-rankings.csv",
  [
    "觀察時段",
    "捷運站",
    "納入租借站數",
    "租借站名稱",
    "名次",
    "覆蓋達八成",
    "零車觀測數",
    "有效觀測數",
    "預期觀測數",
    "覆蓋率_percent",
    "空站觀測率_percent",
    "辨識到起點的事件數",
    "完整事件數",
    "追蹤中斷數",
    "完整事件中位間隔_分鐘",
  ],
  summaryRows,
);

const eventRows = groups.flatMap((group) =>
  group.episodes.map((e) => [
    group.name,
    e.date,
    M.clock(e.start),
    e.knownStart ? "已知" : "未知",
    M.clock(e.lastZero),
    e.end === null ? null : M.clock(e.end),
    { recovered: "再次見車", gap: "遇到缺測", boundary: "追蹤至10:30" }[e.status],
    e.duration,
    M.isIn(e.start, M.windows[0]) && e.knownStart ? "是" : "否",
    M.isIn(e.start, M.windows[1]) && e.knownStart ? "是" : "否",
    M.isIn(e.start, M.windows[2]) && e.knownStart ? "是" : "否",
  ]),
);
saveCsv(
  "empty-events.csv",
  [
    "捷運站",
    "日期",
    "首次見零",
    "起點是否已知",
    "最後見零",
    "首次再見有車",
    "追蹤結局",
    "完整觀察間隔_分鐘",
    "納入07-09事件數",
    "納入07-08事件數",
    "納入08-09事件數",
  ],
  eventRows,
);
console.log(
  summaryRows.length + " station/window records; " + eventRows.length + " tracking-window episodes",
);
