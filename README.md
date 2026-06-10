# tradden-data

Daily-rebuilt open data artifacts for [Tradden](https://tradden.vercel.app), derived from the
public [nflverse](https://github.com/nflverse/nflverse-data) contracts dataset (OverTheCap data).

## Why this repo exists

The nflverse contracts parquet stores OverTheCap's **real year-by-year contract tables** in a
nested `cols` column. Decoding that column requires ~1.2 GB of memory — beyond the serving
backend's 512 MB budget. This repo's daily GitHub Action does the heavy decode on a 7 GB runner
and publishes a compact JSON to the [`data` release](../../releases/tag/data), which the backend
ingests directly.

## Artifact

`contract-years.json` — `{ generatedAt, count, byGsis, byName }`; per-player arrays of
`{ year, baseSalary, signingBonusProration, rosterBonus, optionBonus, guaranteedSalary, capNumber }`
in whole dollars. Active contracts only, deduped to each player's most recent deal.

Rebuilt daily at 02:00 UTC (before the app's 03:00 UTC ingestion).
