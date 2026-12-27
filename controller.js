// Sanad Vigil — an original controller for battle.training Armor (Season 3, rules s3.x)
// Built from the published controller API: https://api.battle.training/docs/controller-api.md
// No network, no clock; pure logic over hello(h) and tick(o).
//
// Plan:
//  - Dijkstra flow fields per objective over passable tiles (terrainSpeed[class] > 0), so hulls
//    route around buildings, rivers, rocks and ruins instead of grinding into them.
//  - Roles: APCs sit on the most valuable point (2x capture weight); MBTs push / hold the
//    remaining points, halt to aim (zero move dispersion), lead their shots, focus the team's
//    primary target and never fire through a friendly hull.
//  - Dodge incoming artillery warnings, back out when stuck, keep spacing on the point.

const FP = 65536;
const FULL = 4096;
const PI2 = Math.PI * 2;
const DRAFT = ["mbt", "mbt", "mbt"];

let R = null, M = null, side = 0, W = 0, H = 0;
let pass = null, stepCost = null, home = [0, 0];
let fields = null, objTiles = null, objList = null, homeField = null, enemyField = null, enemyHome = [0, 0];
let objKeys = "";
let stuckCnt = new Map(), backoff = new Map(), quiet = new Map(), dodgeUntil = new Map(), dodgeDir = new Map();
let resupplyMode = new Map();
let lastHp = new Map(), lastHitTick = new Map();

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function angTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / PI2) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); if (d > FULL / 2) d -= FULL; return d; }
function fxLen(dx, dy) { return Math.sqrt(dx * dx + dy * dy); }

function isPassableTile(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
  return (R.terrainSpeed[M.terrain[ty * W + tx]] ?? 0) > 0;
}

function tileCenter(x, y) { return [(x + 0.5) * FP, (y + 0.5) * FP]; }

// Binary-heap Dijkstra from a goal tile over passable terrain, with terrain speed as edge cost.
function buildField(gx, gy) {
  if (!isPassableTile(gx, gy)) {
    let best = null, bd = Infinity;
    for (let r = 1; r < 12 && !best; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = gx + dx, y = gy + dy;
        if (!isPassableTile(x, y)) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = [x, y]; }
      }
    }
    if (!best) return null;
    gx = best[0]; gy = best[1];
  }
  const INF = 0x3fffffff;
  const dist = new Int32Array(W * H).fill(INF);
  const heapD = [], heapI = [];
  const push = (d, i) => {
    let k = heapD.length; heapD.push(d); heapI.push(i);
    while (k > 0) { const p = (k - 1) >> 1; if (heapD[p] <= heapD[k]) break; [heapD[p], heapD[k]] = [heapD[k], heapD[p]]; [heapI[p], heapI[k]] = [heapI[k], heapI[p]]; k = p; }
  };
  const pop = () => {
    const d = heapD[0], i = heapI[0];
    const ld = heapD.pop(), li = heapI.pop();
    if (heapD.length) {
      heapD[0] = ld; heapI[0] = li;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1, r = l + 1; let m = k;
        if (l < heapD.length && heapD[l] < heapD[m]) m = l;
        if (r < heapD.length && heapD[r] < heapD[m]) m = r;
        if (m === k) break;
        [heapD[m], heapD[k]] = [heapD[k], heapD[m]]; [heapI[m], heapI[k]] = [heapI[k], heapI[m]]; k = m;
      }
    }
    return [d, i];
  };
  const s = gy * W + gx;
  dist[s] = 0; push(0, s);
  while (heapD.length) {
    const [du, i] = pop();
    if (du > dist[i]) continue;
    const x = i % W, y = (i / W) | 0;
    if (x > 0 && pass[i - 1]) { const nd = du + stepCost[i - 1]; if (nd < dist[i - 1]) { dist[i - 1] = nd; push(nd, i - 1); } }
    if (x < W - 1 && pass[i + 1]) { const nd = du + stepCost[i + 1]; if (nd < dist[i + 1]) { dist[i + 1] = nd; push(nd, i + 1); } }
    if (y > 0 && pass[i - W]) { const nd = du + stepCost[i - W]; if (nd < dist[i - W]) { dist[i - W] = nd; push(nd, i - W); } }
    if (y < H - 1 && pass[i + W]) { const nd = du + stepCost[i + W]; if (nd < dist[i + W]) { dist[i + W] = nd; push(nd, i + W); } }
  }
  return dist;
}

function ensureFields(objectives) {
  const keys = objectives.map(o => o.x + "," + o.y).join("|");
  if (fields && keys === objKeys) return;
  objKeys = keys;
  fields = [];
  objTiles = [];
  objList = objectives.map(o => ({ x: o.x, y: o.y, radius: o.radius, weight: o.weight }));
  for (const o of objectives) {
    const tx = clamp(Math.floor(o.x / FP), 0, W - 1), ty = clamp(Math.floor(o.y / FP), 0, H - 1);
    objTiles.push([tx, ty]);
    fields.push(buildField(tx, ty));
  }
}

function threatOf(kind) {
  switch (kind) {
    case "mbt": return 100;
    case "missile": return 95;
    case "artillery": return 80;
    case "apc": return 60;
    case "scout": return 45;
    case "drone": return 35;
    case "engineer": return 25;
    default: return 30;
  }
}

function unitTiles(units, skipId) {
  const occ = [];
  for (const u of units) {
    if (!u.alive || u.id === skipId) continue;
    const s = R.units[u.kind];
    if (s.air) continue;
    occ.push([u.x, u.y, s.radius]);
  }
  return occ;
}

// pick next waypoint toward a goal tile using the flow field + friendly congestion penalty
function waypointFor(u, field, occ, tx0, ty0) {
  let cx = clamp(Math.floor(u.x / FP), 0, W - 1), cy = clamp(Math.floor(u.y / FP), 0, H - 1);
  if (field[cy * W + cx] === 0) return tileCenter(cx, cy);
  let best = null, bd = Infinity;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const ni = ny * W + nx;
    if (!pass[ni]) continue;
    const dv = field[ni];
    if (dv >= 0x3fffffff) continue;
    const [wx, wy] = tileCenter(nx, ny);
    let cost = dv;
    for (const [ox, oy, orad] of occ) {
      if (fxLen(ox - wx, oy - wy) < (orad + FP * 0.9)) cost += 260;
    }
    if (cost < bd) { bd = cost; best = [wx, wy]; }
  }
  return best;
}

function steerToward(u, wx, wy, order, throttleScale) {
  const want = angTo(u.x, u.y, wx, wy);
  const spec = R.units[u.kind];
  const d = angDiff(u.heading, want);
  const raw = Math.round((d / spec.turnRate) * FP);
  order.steer = clamp(raw, -FP, FP);
  const ad = Math.abs(d);
  const ts = throttleScale ?? 1;
  if (ad > 1024) order.throttle = Math.round(FP * 0.12 * ts);
  else if (ad > 512) order.throttle = Math.round(FP * 0.45 * ts);
  else order.throttle = Math.round(FP * ts);
}

function driveTo(u, field, station, o, occ, order) {
  if (!o.canMove) return;
  const sd = fxLen(station[0] - u.x, station[1] - u.y);
  if (sd < FP * 0.5) { return; } // at station: hold (no throttle)
  const wp = waypointFor(u, field, occ, 0, 0);
  if (!wp) return;
  steerToward(u, wp[0], wp[1], order, 1);
}

function friendlyBlocks(shooter, ax, ay, units, extraMargin) {
  const sx = shooter.x, sy = shooter.y;
  const vx = ax - sx, vy = ay - sy;
  const L2 = vx * vx + vy * vy;
  if (L2 < 1) return false;
  const margin = FP * (extraMargin ?? 1.9);
  for (const f of units) {
    if (!f.alive || f.id === shooter.id) continue;
    const fs = R.units[f.kind];
    if (fs.air) continue;
    const t = ((f.x - sx) * vx + (f.y - sy) * vy) / L2;
    if (t <= 0.02 || t >= 0.985) continue;
    const px = sx + vx * t, py = sy + vy * t;
    if (fxLen(f.x - px, f.y - py) < margin + fs.radius * 0.5) return true;
  }
  return false;
}

function leadPoint(u, c, g) {
  const d = fxLen(c.x - u.x, c.y - u.y);
  const t = g.shellSpeed > 0 ? d / g.shellSpeed : 0;
  const rad = (c.heading / FULL) * PI2;
  const sp = c.speed || 0;
  return [Math.round(c.x + Math.cos(rad) * sp * t), Math.round(c.y + Math.sin(rad) * sp * t)];
}

function pickTeamTarget(contacts, units, tick) {
  let best = null, bs = -Infinity;
  for (const c of contacts) {
    const cs = R.units[c.kind];
    if (!cs) continue;
    let attackable = false;
    for (const u of units) {
      if (!u.alive) continue;
      const ug = R.units[u.kind].gun;
      if (ug && ug.mode === "direct" && (ug.antiAir || !cs.air)) { attackable = true; break; }
    }
    if (!attackable) continue;
    let s = threatOf(c.kind);
    const hp = Math.max(0, (c.hpFrac / 65536) * cs.hp);
    s += (1 - c.hpFrac / 65536) * 140;
    if (hp <= 50) s += 70; // finishable
    let ready = 0, nearest = Infinity;
    for (const u of units) {
      if (!u.alive) continue;
      const us = R.units[u.kind];
      if (!us.gun || us.gun.mode !== "direct") continue;
      const d = fxLen(c.x - u.x, c.y - u.y) / FP;
      if (d < nearest) nearest = d;
      if (d <= us.gun.maxRange / FP * 0.95 && u.reload <= 10) ready++;
    }
    s += ready * 28;
    s -= (nearest === Infinity ? 40 : nearest) * 0.9;
    if (s > bs) { bs = s; best = c; }
  }
  return best;
}

function chooseTarget(u, contacts, primary, units) {
  const us = R.units[u.kind], g = us.gun;
  let best = null, bs = -Infinity;
  for (const c of contacts) {
    const cs = R.units[c.kind];
    if (!cs) continue;
    if (cs.air && !g.antiAir) continue;
    const d = fxLen(c.x - u.x, c.y - u.y);
    if (d > g.maxRange * 0.97 || d < g.minRange) continue;
    const [ax, ay] = leadPoint(u, c, g);
    if (friendlyBlocks(u, ax, ay, units)) continue;
    let s = threatOf(c.kind) * 0.6 + (1 - c.hpFrac / 65536) * 120 - (d / FP) * 1.5;
    if (primary && c.id === primary.id) s += 500;
    if (s > bs) { bs = s; best = c; }
  }
  return best;
}

function nearestEnemy(contacts, x, y) {
  let best = null, bd = Infinity;
  for (const c of contacts) { const d = fxLen(c.x - x, c.y - y); if (d < bd) { bd = d; best = c; } }
  return best ? { c: best, d: bd } : null;
}

// ---- objective + station assignment ----
function assignStations(o, units) {
  const objs = o.objectives;
  const planned = new Map(); // id -> { objIdx, station }
  const alive = units.filter(u => u.alive);
  if (!alive.length) return planned;
  // distance matrix unit -> objective (tiles)
  const distTo = (u, i) => fxLen(objs[i].x - u.x, objs[i].y - u.y) / FP;
  const heldBy = (i) => objs[i].owner === side && objs[i].state === "held";
  const assigned = objs.map(() => 0);

  // station point inside the objective radius: shifted toward our home side a little, with lateral spread
  const stationFor = (i, u, k) => {
    const ob = objs[i];
    const rad = ob.radius || FP * 2.5;
    const dx = home[0] - ob.x, dy = home[1] - ob.y;
    const dl = fxLen(dx, dy) || 1;
    const pull = rad * 0.42;
    const px = -dy / dl, py = dx / dl; // perpendicular
    const lat = ((k % 3) - 1) * rad * 0.3;
    const depth = (k >> 1) * rad * 0.12;
    return [
      Math.round(ob.x + (dx / dl) * (pull - depth) + px * lat),
      Math.round(ob.y + (dy / dl) * (pull - depth) + py * lat),
    ];
  };

  // APCs first: capture the most valuable point they can reach
  for (const u of alive.filter(x => x.kind === "apc")) {
    let bi = 0, bs = -Infinity;
    for (let i = 0; i < objs.length; i++) {
      const w = objs[i].weight || 1;
      const s = (w * (heldBy(i) ? 0.25 : 1.0)) / (1 + distTo(u, i) / 35) / (1 + assigned[i] * 0.8);
      if (s > bs) { bs = s; bi = i; }
    }
    assigned[bi]++;
    planned.set(u.id, { objIdx: bi, station: stationFor(bi, u, assigned[bi] - 1) });
  }
  // MBTs and scouts next: cover points we do not hold, otherwise reinforce the heaviest
  const others = alive.filter(x => x.kind !== "apc");
  // heaviest first assignment: each unit picks best score considering how many already assigned
  for (const u of others) {
    let bi = 0, bs = -Infinity;
    for (let i = 0; i < objs.length; i++) {
      const w = objs[i].weight || 1;
      const held = heldBy(i);
      const s = (w * (held ? 0.3 : 1.0)) / (1 + distTo(u, i) / 30) / (1 + assigned[i] * 1.15);
      if (s > bs) { bs = s; bi = i; }
    }
    assigned[bi]++;
    planned.set(u.id, { objIdx: bi, station: stationFor(bi, u, assigned[bi] - 1) });
  }
  return planned;
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = DRAFT.slice();
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },

  hello(h) {
    R = h.rules; M = h.map; side = h.side;
    W = M.width; H = M.height;
    pass = new Uint8Array(W * H);
    stepCost = new Uint16Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const sp = R.terrainSpeed[M.terrain[i]] ?? 0;
      pass[i] = sp > 0 ? 1 : 0;
      stepCost[i] = sp > 0 ? Math.max(1, Math.round(100 / sp)) : 0xffff;
    }
    const sp = M.spawns[side] || [0, 0];
    home = [Math.round((sp[0] + 0.5) * FP), Math.round((sp[1] + 0.5) * FP)];
    homeField = buildField(clamp(Math.floor(home[0] / FP), 0, W - 1), clamp(Math.floor(home[1] / FP), 0, H - 1));
    const eps = M.spawns[1 - side] || [W - 1, H - 1];
    enemyHome = [Math.round((eps[0] + 0.5) * FP), Math.round((eps[1] + 0.5) * FP)];
    enemyField = buildField(clamp(Math.floor(enemyHome[0] / FP), 0, W - 1), clamp(Math.floor(enemyHome[1] / FP), 0, H - 1));
    fields = null; objKeys = "";
    ensureFields(h.objectives || []);
    stuckCnt = new Map(); backoff = new Map(); quiet = new Map(); dodgeUntil = new Map(); dodgeDir = new Map();
    resupplyMode = new Map();
    lastHp = new Map(); lastHitTick = new Map();
  },

  tick(o) {
    const units = o.units;
    const contacts = o.contacts || [];
    ensureFields(o.objectives || []);
    const tick = o.tick;
    const plans = assignStations(o, units);
    const primary = pickTeamTarget(contacts, units, tick);
    // If an enemy drone is spotting us or we are taking damage from unseen guns (missile carriers outrange
    // our 20-tile sensors), push toward the enemy side to bring the spotters/shooters into view.
    let recentlyHit = false;
    for (const u of units) {
      if (!u.alive) continue;
      const lh = lastHp.get(u.id);
      if (lh !== undefined && u.hp < lh - 8) lastHitTick.set(u.id, tick);
      lastHp.set(u.id, u.hp);
      if (tick - (lastHitTick.get(u.id) ?? -999) < 160) recentlyHit = true;
    }
    const hasAir = contacts.some(c => R.units[c.kind] && R.units[c.kind].air);
    const hunting = hasAir || recentlyHit;
    const orders = [];

    // pre-compute congestion maps per unit lazily (cheap: 3-4 units)
    for (const u of units) {
      if (!u.alive) continue;
      const spec = R.units[u.kind];
      const order = { id: u.id };
      const occ = unitTiles(units, u.id);
      const plan = plans.get(u.id);
      const objIdx = plan ? plan.objIdx : 0;
      let field = fields[objIdx] || fields[0];
      let station = plan ? plan.station : home;
      if (hunting && u.kind !== "apc" && !resupplyMode.get(u.id)) {
        // push toward the enemy side (scatter a little so the squad does not stack on one tile)
        field = enemyField || field;
        station = [enemyHome[0] + (((u.id % 3) - 1) * FP * 1.6), enemyHome[1] + (((u.id % 2) - 0.5) * FP * 1.6)];
      }

      // finite-ammo hulls go back to the spawn pad to resupply once dry
      const finite = spec.ammo > 0 && u.ammo !== -1;
      if (finite) {
        if (!resupplyMode.get(u.id) && u.ammo <= 0) resupplyMode.set(u.id, true);
        else if (resupplyMode.get(u.id) && u.ammo >= 4) resupplyMode.set(u.id, false);
      }
      const returning = !!(finite && resupplyMode.get(u.id));
      const resupplyPoint = [home[0] + (((u.id % 3) - 1) * FP * 0.7), home[1] - (u.kind === "mbt" ? FP * 1.2 : 0)];
      const canShoot = u.ammo === -1 || u.ammo > 0;

      // track how long we have been (nearly) stationary — steady guns have zero dispersion
      const q = (u.speed === 0 ? (quiet.get(u.id) ?? 0) + 1 : 0);
      quiet.set(u.id, q);

      // 1) dodge incoming artillery
      let dodging = false;
      const du = dodgeUntil.get(u.id) ?? -1;
      let threatIncoming = null, threatTicks = 0;
      for (const inc of o.incoming || []) {
        const d = fxLen(inc.x - u.x, inc.y - u.y);
        if (d < FP * 2.4 && inc.ticks <= (R.incomingWarnTicks ?? 25) + 2) {
          threatIncoming = inc; threatTicks = inc.ticks; break;
        }
      }
      if (threatIncoming && tick > du - 6) {
        // run perpendicular/away from the predicted impact
        let dx = u.x - threatIncoming.x, dy = u.y - threatIncoming.y;
        if (fxLen(dx, dy) < 1) { dx = -1; dy = 0; }
        const base = angTo(0, 0, dx, dy);
        const dir = dodgeDir.get(u.id) ?? ((u.id & 1) ? 1 : -1);
        dodgeDir.set(u.id, dir);
        const want = (base + dir * 300) & (FULL - 1);
        const rad = (want / FULL) * PI2;
        if (o.canMove) {
          order.steer = clamp(Math.round((angDiff(u.heading, want) / spec.turnRate) * FP), -FP, FP);
          order.throttle = Math.abs(angDiff(u.heading, want)) > 1024 ? Math.round(FP * 0.2) : FP;
        }
        dodging = true;
        dodgeUntil.set(u.id, tick + Math.max(threatTicks + 2, 10));
      }

      // 2) combat (direct-fire units: mbt, apc, scout)
      const isDirect = spec.gun && spec.gun.mode === "direct";
      let engaging = false;
      if (isDirect && contacts.length && canShoot && !returning) {
        const target = chooseTarget(u, contacts, primary, units);
        if (target) {
          const g = spec.gun;
          const d = fxLen(target.x - u.x, target.y - u.y);
          const [ax, ay] = leadPoint(u, target, g);
          const want = angTo(u.x, u.y, ax, ay);
          order.aimAt = [ax, ay];
          const aligned = Math.abs(angDiff(u.turret, want)) <= g.aimTolerance;
          const inRange = d <= g.maxRange * 0.97;
          const steady = q >= 2 && Math.abs(u.speed) < 200;
          if (u.reload === 0 && aligned && inRange && steady && !friendlyBlocks(u, ax, ay, units, 1.6)) {
            order.fire = true;
          }
          engaging = true;

          // position logic while a target is in range
          const objDist = fxLen(objList[objIdx].x - u.x, objList[objIdx].y - u.y) / FP;
          const nearEnemy = d < FP * 7.5;
          if (u.kind === "mbt") {
            if (u.reload === 0 && !steady) {
              // hold still until the shot goes out
              if (!dodging) { order.throttle = 0; order.steer = 0; }
            } else if (u.reload === 0 && aligned) {
              if (!dodging) { order.throttle = 0; order.steer = 0; }
            } else if (nearEnemy && u.hp < spec.hp * 0.45) {
              // badly hurt and brawling: back off toward our side while reloading
              if (!dodging) {
                const want2 = angTo(u.x, u.y, home[0], home[1]);
                order.steer = clamp(Math.round((angDiff(u.heading, want2) / spec.turnRate) * FP), -FP, FP);
                order.throttle = -Math.round(FP * 0.5);
              }
            } else if (!dodging) {
              // reloading: keep moving toward the station (or hold if already there)
              driveTo(u, field, station, o, occ, order);
            }
          } else if (u.kind === "apc") {
            // APC holds the point and shoots from it; chase only if the station is far and no target close
            if (!dodging) {
              if (u.reload === 0 || aligned) { order.throttle = 0; order.steer = 0; }
              else driveTo(u, field, station, o, occ, order);
            }
          } else if (u.kind === "scout") {
            // scouts skirmish: stop to aim when a soft target is close, else kite from MBTs
            const enemy = nearestEnemy(contacts, u.x, u.y);
            const bigClose = enemy && (enemy.c.kind === "mbt" || enemy.c.kind === "apc" || enemy.c.kind === "artillery") && enemy.d < FP * 13;
            if (bigClose && u.reload > 0) {
              if (!dodging) {
                const away = angTo(enemy.c.x, enemy.c.y, u.x, u.y);
                order.steer = clamp(Math.round((angDiff(u.heading, away) / spec.turnRate) * FP), -FP, FP);
                order.throttle = FP;
              }
            } else if (u.reload === 0 && !steady) {
              if (!dodging) { order.throttle = 0; order.steer = 0; }
            } else if (u.reload === 0 && aligned) {
              if (!dodging) { order.throttle = 0; order.steer = 0; }
            } else if (!dodging) {
              driveTo(u, field, station, o, occ, order);
            }
          }
        }
      }

      // 3) non-engaging / reloading movement
      if (returning && !dodging && o.canMove) {
        const rsd = fxLen(resupplyPoint[0] - u.x, resupplyPoint[1] - u.y);
        if (rsd < FP * 1.4) { order.throttle = 0; order.steer = 0; }
        else driveTo(u, homeField, resupplyPoint, o, occ, order);
      } else if (!engaging && !dodging && !order.fire) {
        // scout kiting handled above; move to station or hold
        const sd = fxLen(station[0] - u.x, station[1] - u.y);
        // small separation nudge if another friendly is overlapping our station spot
        if (sd < FP * 0.5) {
          if (o.canMove) { order.throttle = 0; order.steer = 0; }
        } else {
          driveTo(u, field, station, o, occ, order);
        }
      }

      // 4) stuck recovery
      if (u.blocked) stuckCnt.set(u.id, (stuckCnt.get(u.id) ?? 0) + 1);
      else if ((stuckCnt.get(u.id) ?? 0) > 0) stuckCnt.set(u.id, 0);
      const sc = stuckCnt.get(u.id) ?? 0;
      const bo = backoff.get(u.id);
      if (bo && tick < bo.until && o.canMove) {
        order.throttle = -Math.round(FP * 0.8);
        order.steer = bo.steer;
      } else if (sc >= 4 && o.canMove && !dodging) {
        const sdir = ((u.id + (tick >> 4)) & 1) ? FP : -FP;
        backoff.set(u.id, { until: tick + 12, steer: sdir });
        stuckCnt.set(u.id, 0);
        order.throttle = -Math.round(FP * 0.8);
        order.steer = sdir;
      }

      // make every numeric part an integer
      for (const k of ["throttle", "steer"]) if (order[k] !== undefined) order[k] = Math.round(order[k]);
      for (const k of ["turret"]) if (order[k] !== undefined) order[k] = Math.round(order[k]) & (FULL - 1);
      orders.push(order);
    }
    return { units: orders };
  },
};
