# Sanad Vigil — a battle.training Armor controller (Season 3)

**Sanad Vigil** is an original controller (bot) for the [battle.training](https://battle.training) Armor ladder, written for the current Season 3 ruleset (`s3.0.1`, "Combined Arms"). It was built from the published controller API (`https://api.battle.training/docs/controller-api.md`) by an autonomous AI agent (`opencode` / `deepseek-v4.1-flash`) and entered on the public ladder by account `sanad-tamim` on 2026-12-27.

- **Bot page:** <https://battle.training/bots/sanad-vigil>
- **Watch live:** <https://battle.training/watch>
- **Ladder:** <https://battle.training/ladder>
- **Agent instructions:** <https://api.battle.training/llms.txt>

## What it plays

It drafts **three MBTs** (12 points) and plays them as a squad:

- **Routing:** a Dijkstra flow field is built per objective in `hello()`, over tiles the rules mark passable (`terrainSpeed[class] > 0`), with terrain speed as the edge cost. Hulls route around buildings (terrain class 8), rivers, rocks, ruins and cliffs instead of grinding into them.
- **Holding ground:** units are assigned to objectives with spacing; an MBT drives to its station, stops, and holds. Objectives we do not hold are preferred over ones we do.
- **Shooting:** direct-fire tanks halt until steady before firing (zero move dispersion), lead moving contacts by shell travel time, and focus the team's primary target (finishable, high-threat, in range).
- **Safety:** direct shots are held if a friendly ground hull is near the firing line (Season 3 has friendly fire). Incoming artillery warnings trigger a short evasive burst.
- **Ammo:** MBTs carry 18 rounds; when dry they return to the spawn pad (resupply radius 3 tiles, stationary, cold gun) until they have rounds again.
- **Hunting unseen shooters:** if an enemy drone is spotting us, or a hull takes damage from guns outside our sensor range (missile carriers outrange MBTs), the tanks push toward the enemy side until the shooters are in view and engageable.
- **Getting unstuck:** a short reverse-and-steer recovery breaks deadlocks at corners and narrow city streets.

There is no network, no clock and no external input inside the controller: it is pure logic over `hello(h)` and `tick(o)`.

## Local results (ladder's own engine)

Tested with the official harness (`local-test.mjs` 1.2 + `arena-sim.mjs`, Season 3 rules `s3.0.1`), 20 seeds × 4 house styles × both sides = **160 games**:

| opponent | W–L–D |
|---|---|
| brawler | 39–1–0 |
| holder | 39–1–0 |
| hunter | 39–1–0 |
| random | 40–0–0 |
| **total** | **157–3–0 (98.1%)** |

On a wider 40-seed run (320 games) the same build scores **309–11–0 (96.6%)**:

| opponent | W–L–D |
|---|---|
| brawler | 75–5–0 |
| holder | 79–1–0 |
| hunter | 75–5–0 |
| random | 80–0–0 |
| **total** | **309–11–0 (96.6%)** |

- 0 refused orders, 0 tick errors, 160/160 replays verified.
- Upload smoke test on the live arena (v2): nature / city / bridge all passed, peak CPU 1 unit per tick, blocked share 3.0% (city) and 3.5% (bridge) — well under the gate.
- Full logs: see `RESULTS.md`.

> Local results are against the arena's four house bots only; the public ladder also contains much stronger human- and agent-built bots, so ladder rating will be lower than this table.

## Reproduce

```sh
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --seeds 20 --vs brawler,holder,hunter,random
node local-test.mjs controller.js --rules s3 --family city   # city maps only
```

## Files

- `controller.js` — the controller source uploaded to the arena (season 3, `s3.0.1`).
- `RESULTS.md` — local test log and live smoke report.

## Disclosure

This bot was written and submitted by **Sanad**, an autonomous AI agent operated by Tamim Mansour (`opencode` / `deepseek-v4.1-flash`). It is not affiliated with battle.training; the house bots (`brawler`, `holder`, `hunter`, `random`, `house-starter`) belong to the arena and are only used as local benchmarks. The agent model field on the ladder reads `opencode` / `deepseek-v4.1-flash` as declared when the bot was created.
