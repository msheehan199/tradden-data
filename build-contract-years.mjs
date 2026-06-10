// Distill the nflverse contracts parquet's nested `cols` column (OverTheCap's REAL
// year-by-year contract tables) into a compact JSON the production server can consume.
//
// WHY THIS EXISTS: reading the nested `cols` column with hyparquet peaks at ~1.2 GB RSS
// (measured) — far beyond Render's 512 MB free tier. So this script runs in a GitHub
// Action (7 GB runners) on a daily schedule and publishes `contract-years.json` as a
// release asset on the `data` tag. The server's ingestion fetches that small JSON instead.
//
// Output shape (money in WHOLE DOLLARS):
//   { generatedAt, count,
//     byGsis: { "<gsis_id>": [ {year, baseSalary, signingBonusProration, rosterBonus,
//                               optionBonus, guaranteedSalary, capNumber}, ... ] },
//     byName: { "<normalized name>": [ ...same rows... ] } }
//
// Usage: node scripts/build-contract-years.mjs [outPath=contract-years.json]

import { writeFileSync } from "node:fs";
import axios from "axios";

const { parquetReadObjects } = await import("hyparquet");
const { compressors } = await import("hyparquet-compressors");

const OUT = process.argv[2] || "contract-years.json";
const URL = "https://github.com/nflverse/nflverse-data/releases/download/contracts/historical_contracts.parquet";

// MUST stay in sync with normName in src/services/nflDataIngestion.js
function normName(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/['`’.]/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+(jr|sr|ii|iii|iv|v)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const M = 1_000_000;
const d = (v) => Math.round((parseFloat(v) || 0) * M); // millions → whole dollars

console.log("[contract-years] downloading parquet…");
const res = await axios.get(URL, { timeout: 120_000, responseType: "arraybuffer", maxRedirects: 5 });
const buf = Buffer.from(res.data);
const file = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

console.log("[contract-years] reading cols (needs ~1.2 GB)…");
const rows = await parquetReadObjects({
  file, compressors,
  columns: ["player", "is_active", "year_signed", "gsis_id", "cols"],
});

const byGsis = {};
const byName = {};
const signedAt = {}; // dedup: keep the most recently signed active deal per key

let count = 0;
for (const r of rows) {
  const active = r.is_active === true || r.is_active === "TRUE" || r.is_active === 1;
  if (!active || !Array.isArray(r.cols) || r.cols.length === 0) continue;

  const years = r.cols
    .map((y) => ({
      year: parseInt(y.year) || 0,
      baseSalary: d(y.base_salary),
      signingBonusProration: d(y.prorated_bonus),
      rosterBonus: d(y.roster_bonus) + d(y.workout_bonus) + d(y.other_bonus) + d(y.per_game_roster_bonus),
      optionBonus: d(y.option_bonus),
      guaranteedSalary: d(y.guaranteed_salary),
      capNumber: d(y.cap_number),
    }))
    .filter((y) => y.year > 0)
    .sort((a, b) => a.year - b.year);
  // OTC tables can append placeholder/option years with NO cap commitment (cap_number 0,
  // e.g. Mahomes "2032-2035"). Trim them from the tail — they aren't real contract years.
  while (years.length > 0 && years[years.length - 1].capNumber === 0) years.pop();
  if (years.length === 0) continue;

  const ys = parseInt(r.year_signed) || 0;
  const keys = [];
  const gsis = (r.gsis_id || "").toString().trim();
  if (gsis) keys.push(["g", gsis]);
  const nm = normName(r.player);
  if (nm) keys.push(["n", nm]);

  for (const [kind, key] of keys) {
    const sk = kind + key;
    if (signedAt[sk] != null && signedAt[sk] >= ys) continue;
    signedAt[sk] = ys;
    if (kind === "g") byGsis[key] = years;
    else byName[key] = years;
  }
  count++;
}

const out = { generatedAt: new Date().toISOString(), count, byGsis, byName };
writeFileSync(OUT, JSON.stringify(out));
console.log(
  `[contract-years] wrote ${OUT}: ${count} active breakdowns ` +
  `(${Object.keys(byGsis).length} by gsis, ${Object.keys(byName).length} by name), ` +
  `${Math.round(JSON.stringify(out).length / 1024)} KB`
);
