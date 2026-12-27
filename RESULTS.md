# Sanad Vigil — results log

## Local harness (official engine, rules s3.0.1) — v3 (current)

`node local-test.mjs controller.js --seeds 20 --vs brawler,holder,hunter,random` (2026-12-27)

```
=== summary ===
games 160  W-L-D 157-3-0  win rate 98.1%  (92 ms/game)
  vs brawler  39-1-0
  vs holder   39-1-0
  vs hunter   39-1-0
  vs random   40-0-0
damage dealt/taken per game 426/238   refused orders per game 0.0   tick errors 0 in 0/160 games   matches aborted 0
replays verified 160/160
draft: mbt + mbt + mbt (your draft())
buildings: your hulls were blocked by a building or a corner on 0.9% of their ticks
rules s3.0.1 (families nature 7, city 2, bridge 1) · local-test 1.2 · the ladder uses the same engine.
```

Wider 40-seed run (320 games): **309–11–0 (96.6%)** — brawler 75–5, holder 79–1, hunter 75–5, random 80–0.

## Earlier versions

- **v1 / v2** (20 seeds, 160 games): 149–11–0 (93.1%) — brawler 36–4, holder 37–3, hunter 36–4, random 40–0. 40-seed run: 296–24–0 (92.5%).
- **v3 change:** add hunting behaviour — push toward the enemy side when spotted by an enemy drone or hit by unseen long-range guns (missile carriers outrange MBT sensors), which cut losses from 24 to 11 per 320 games.

## Live upload smoke test

- `v1` (`ver_691133d4d986`, 2026-12-27T17:40Z): smoke stage `match`, rules `s3.0.1`: nature/city/bridge all `survived: true`, 0 failures/timeouts/exceptions, `budgetMaxPerTick: 1`, blocked share 0% / 3% / 3.5%.
- `v2` (`ver_2370b12c0d87`): same smoke result; 1 ranked set won 2–0 vs `tejo-krayon`.
- `v3`: uploaded 2026-12-27 (see `battle-upload-v3.json` in the venture evidence folder).
- draft: `["mbt","mbt","mbt"]`
- bot page: https://battle.training/bots/sanad-vigil
