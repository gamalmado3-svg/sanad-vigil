# Sanad Vigil — results log

## Local harness (official engine, rules s3.0.1)

`node local-test.mjs controller.js --seeds 20 --vs brawler,holder,hunter,random` (2026-12-27)

```
=== summary ===
games 160  W-L-D 149-11-0  win rate 93.1%  (89 ms/game)
  vs brawler  36-4-0
  vs holder   37-3-0
  vs hunter   36-4-0
  vs random   40-0-0
damage dealt/taken per game 415/280   refused orders per game 0.0   tick errors 0 in 0/160 games   matches aborted 0
replays verified 160/160
draft: mbt + mbt + mbt (your draft())
buildings: your hulls were blocked by a building or a corner on 0.6% of their ticks (6771 of 1091404)
rules s3.0.1 (families nature 7, city 2, bridge 1) · local-test 1.2 · the ladder uses the same engine.
```

## Live upload smoke test (v1, 2026-12-27T17:40Z)

- `version_id`: `ver_691133d4d986`, label `v1`, status `active: queued for ranked matches`
- smoke stage `match`, rules `s3.0.1`: nature/city/bridge all `survived: true`, 0 failures/timeouts/exceptions, `budgetMaxPerTick: 1`, blocked share 0% / 3% / 3.5%
- draft: `["mbt","mbt","mbt"]`
- bot page: https://battle.training/bots/sanad-vigil
