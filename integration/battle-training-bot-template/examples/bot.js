// battle.training template bot: Dijkstra flow-fields per objective (precomputed in hello),
// role-based objective assignment, focus fire on estimated remaining HP, lead targeting,
// halt-to-fire for direct guns, artillery post + friendly-splash guard, incoming dodge.
// Edit DRAFT to try other compositions; measure with simulate.mjs before uploading.
const FP = 65536, FULL = 4096;
const DRAFT = ["mbt", "apc", "apc", "scout"];

let rules, map, side, fields = [], spawnField = null, objectives0 = [], mySpawn = [0, 0], enemySpawn = [0, 0];
let lastHp = {}, smokeTick = -999;

function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// Dijkstra over tiles; cost ~ 10 / terrainSpeedFactor, impassable = Infinity.
function flowField(gx, gy) {
  const W = map.width, H = map.height, N = W * H;
  const d = new Float64Array(N).fill(Infinity);
  const cost = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const sp = rules.terrainSpeed[map.terrain[i]] ?? 0;
    cost[i] = sp > 0 ? 10 * FP / sp : Infinity;
  }
  // nearest passable goal tile (objective centres can sit on odd terrain)
  let gi = clamp(gy, 0, H - 1) * W + clamp(gx, 0, W - 1);
  if (!isFinite(cost[gi])) {
    let best = Infinity;
    for (let r = 1; r < 12 && best === Infinity; r++)
      for (let y = gy - r; y <= gy + r; y++) for (let x = gx - r; x <= gx + r; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (isFinite(cost[i])) { const dd = (x - gx) * (x - gx) + (y - gy) * (y - gy); if (dd < best) { best = dd; gi = i; } }
      }
  }
  d[gi] = 0;
  const heap = [gi]; // binary heap of tile indices keyed by d[]
  const push = (i) => { heap.push(i); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (d[heap[p]] <= d[heap[c]]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { let l = 2 * c + 1, r = l + 1, m = c; if (l < heap.length && d[heap[l]] < d[heap[m]]) m = l; if (r < heap.length && d[heap[r]] < d[heap[m]]) m = r; if (m === c) break; const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m; } } return top; };
  while (heap.length) {
    const i = pop(), x = i % W, y = (i - x) / W, di = d[i];
    const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
    for (const j of nb) {
      if (j < 0 || !isFinite(cost[j])) continue;
      const nd = di + cost[j];
      if (nd < d[j]) { d[j] = nd; push(j); }
    }
  }
  return d;
}
// waypoint: descend the field from the unit's tile, look a few tiles ahead
function waypoint(field, u, goalX, goalY) {
  const W = map.width, H = map.height;
  let x = clamp(Math.floor(u.x / FP), 0, W - 1), y = clamp(Math.floor(u.y / FP), 0, H - 1);
  if (!isFinite(field[y * W + x])) return [goalX, goalY];
  for (let step = 0; step < 4; step++) {
    const cur = field[y * W + x];
    if (cur === 0) break;
    let bx = x, by = y, bd = cur;
    const cand = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1], [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x + 1, y + 1]];
    for (const [cx, cy] of cand) {
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
      const dd = field[cy * W + cx];
      if (dd < bd) { bd = dd; bx = cx; by = cy; }
    }
    if (bx === x && by === y) break;
    x = bx; y = by;
  }
  // if the goal itself is close, drive straight at it (slot position inside the radius)
  if (dist(u.x, u.y, goalX, goalY) < FP * 7) return [goalX, goalY];
  return [x * FP + FP / 2, y * FP + FP / 2];
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const cost = DRAFT.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && DRAFT.length >= d.min && DRAFT.length <= d.max && DRAFT.every(k => d.roster.includes(k)) ? DRAFT.slice() : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side;
    objectives0 = h.objectives || [];
    const sp = map.spawns[side], ep = map.spawns[1 - side];
    mySpawn = [sp[0] * FP + FP / 2, sp[1] * FP + FP / 2];
    enemySpawn = [ep[0] * FP + FP / 2, ep[1] * FP + FP / 2];
    fields = objectives0.map(o => flowField(Math.floor(o.x / FP), Math.floor(o.y / FP)));
    spawnField = flowField(sp[0], sp[1]);
    lastHp = {}; smokeTick = -999;
  },
  tick(o) {
    const orders = [];
    const alive = o.units.filter(u => u.alive);
    const objs = o.objectives && o.objectives.length ? o.objectives : objectives0;
    const centreIdx = objs.reduce((bi, ob, i) => (ob.weight > (objs[bi]?.weight ?? -1) ? i : bi), 0);
    const opensAt = rules.objectives?.centreOpensAt ?? 0;
    // flank objectives sorted by distance from our spawn
    const flanks = objs.map((ob, i) => i).filter(i => i !== centreIdx)
      .sort((a, b) => dist(mySpawn[0], mySpawn[1], objs[a].x, objs[a].y) - dist(mySpawn[0], mySpawn[1], objs[b].x, objs[b].y));
    const estHp = (c) => (c.hpFrac / FP) * (rules.units[c.kind]?.hp ?? 100);
    const threat = { mbt: 26, missile: 22, artillery: 20, apc: 12, engineer: 8, scout: 6, drone: 4 };

    // role assignment: fast units take flanks first (one each), heavies centre, extras fill
    const fast = alive.filter(u => u.kind === "scout" || u.kind === "apc");
    const assign = new Map();
    fast.forEach((u, i) => { if (i < flanks.length) assign.set(u.id, flanks[i]); });
    for (const u of alive) if (!assign.has(u.id)) assign.set(u.id, centreIdx);
    // if an assigned objective is securely held and another is not, move on (keep one holder)
    for (const u of alive) {
      const ai = assign.get(u.id), ob = objs[ai];
      if (!ob || ob.owner !== side || ob.state !== "held") continue;
      const holders = alive.filter(v => assign.get(v.id) === ai && dist(v.x, v.y, ob.x, ob.y) < (ob.radius ?? FP * 5));
      if (holders.length <= 1 && holders[0]?.id === u.id) continue;
      if (o.contacts.some(c => dist(c.x, c.y, ob.x, ob.y) < FP * 16)) continue;
      const next = objs.map((x, i) => i).filter(i => i !== ai && !(objs[i].owner === side && objs[i].state === "held"))
        .sort((a, b) => objs[b].weight - objs[a].weight)[0];
      if (next !== undefined && u.kind !== "artillery" && u.kind !== "missile") assign.set(u.id, next);
    }

    for (const u of alive) {
      const spec = rules.units[u.kind];
      const order = { id: u.id };
      const ai = assign.get(u.id) ?? centreIdx;
      const ob = objs[ai] || { x: map.width * FP / 2, y: map.height * FP / 2, radius: FP * 5, weight: 1 };
      const slotAng = (u.id % 5) * (FULL / 5);
      const slotR = Math.min((ob.radius ?? FP * 5) * 0.55, FP * 3);
      let goal = [ob.x + Math.cos(slotAng / FULL * 2 * Math.PI) * slotR, ob.y + Math.sin(slotAng / FULL * 2 * Math.PI) * slotR];
      let field = fields[ai];

      // nearest + focus target
      let nearest = null, nd = Infinity;
      for (const c of o.contacts) { const d = dist(u.x, u.y, c.x, c.y); if (d < nd) { nd = d; nearest = c; } }
      let target = null, td = Infinity, tScore = Infinity;
      for (const c of o.contacts) {
        const d = dist(u.x, u.y, c.x, c.y);
        if (spec.gun.mode === "direct" && d > spec.gun.maxRange * 1.05) continue;
        if (c.kind === "drone" && spec.gun.mode === "direct" && !spec.gun.antiAir) continue;
        const s = estHp(c) - (threat[c.kind] ?? 0) + (d / FP) * 2.5;
        if (s < tScore) { tScore = s; target = c; td = d; }
      }
      if (!target && nearest && spec.gun.mode !== "none") { target = nearest; td = nd; }

      // ---- movement goals by role ----
      let holdStill = false;
      if (u.kind === "drone") {
        // spotter: hover between centre and enemy spawn, keep standoff from contacts
        const cx = objs[centreIdx]?.x ?? goal[0], cy = objs[centreIdx]?.y ?? goal[1];
        goal = [cx + (enemySpawn[0] - cx) * 0.28, cy + (enemySpawn[1] - cy) * 0.28];
        field = null;
        if (nearest && nd < FP * 24) goal = [u.x + (u.x - nearest.x), u.y + (u.y - nearest.y)];
      } else if (u.kind === "artillery" || u.kind === "missile") {
        // firing post part-way to centre, offset laterally; retreat if rushed
        const cx = objs[centreIdx]?.x ?? goal[0], cy = objs[centreIdx]?.y ?? goal[1];
        const lat = (u.id % 2 ? 1 : -1) * FP * 6;
        const dx = cx - mySpawn[0], dy = cy - mySpawn[1], L = Math.hypot(dx, dy) || 1;
        goal = [mySpawn[0] + dx * 0.42 - dy / L * lat, mySpawn[1] + dy * 0.42 + dx / L * lat];
        field = fields[centreIdx];
        if (nearest && nd < FP * 15) { goal = [u.x * 2 - nearest.x, u.y * 2 - nearest.y]; field = spawnField; }
        else if (dist(u.x, u.y, goal[0], goal[1]) < FP * 2.5) holdStill = true;
        if (u.ammo === 0) { goal = mySpawn; field = spawnField; holdStill = false; }
      } else if (u.kind === "scout") {
        // kite: don't sit in an MBT's face; keep ~13 tiles and keep shooting
        if (nearest && nd < FP * 11 && nearest.kind !== "scout" && nearest.kind !== "drone") {
          goal = [u.x + (u.x - nearest.x) * 0.9, u.y + (u.y - nearest.y) * 0.9];
          field = null;
        }
      } else {
        // mbt / apc / engineer: halt to fire when in good range (moving dispersion is real)
        if (target && spec.gun.mode === "direct" && td <= spec.gun.maxRange * 0.92 && (u.reload <= 6 || td < FP * 13)) holdStill = true;
        // already inside the assigned radius and it's ours/contested: stay and fight
        if (dist(u.x, u.y, ob.x, ob.y) < (ob.radius ?? FP * 5) * 0.9 && (ai !== centreIdx || o.tick >= opensAt)) {
          if (!target || td > spec.gun.maxRange) goal = [u.x, u.y];
          holdStill = holdStill || dist(u.x, u.y, goal[0], goal[1]) < FP * 1.2;
        }
      }
      // dodge incoming artillery
      for (const inc of o.incoming || []) {
        if (inc.ticks < 42 && dist(u.x, u.y, inc.x, inc.y) < FP * 4.5 && u.kind !== "drone") {
          const a = angleTo(inc.x, inc.y, u.x, u.y) + (u.id % 2 ? 700 : -700);
          goal = [u.x + Math.cos(a / FULL * 2 * Math.PI) * FP * 7, u.y + Math.sin(a / FULL * 2 * Math.PI) * FP * 7];
          field = null; holdStill = false;
          break;
        }
      }
      // low-hp heavy pulls back toward spawn unless it is the sole holder
      if ((u.kind === "mbt" || u.kind === "apc") && u.hp < u.maxHp * 0.22 && nearest && nd < FP * 18) {
        goal = mySpawn; field = spawnField; holdStill = false;
      }

      if (o.canMove && !holdStill) {
        const wp = field ? waypoint(field, u, goal[0], goal[1]) : goal;
        const want = angleTo(u.x, u.y, wp[0], wp[1]);
        const d = angDiff(u.heading, want);
        order.steer = clamp(Math.round((d / spec.turnRate) * FP), -FP, FP);
        order.throttle = Math.abs(d) > 640 ? Math.round(FP * 0.25) : FP;
        if (u.blocked) { order.throttle = -Math.round(FP * 0.7); order.steer = (u.id + (o.tick >> 4)) % 2 ? FP : -FP; }
        if (dist(u.x, u.y, goal[0], goal[1]) < FP * 0.8) order.throttle = 0;
      } else if (o.canMove && holdStill) {
        order.throttle = 0;
        // face the threat with the hull (front armor) while halted
        if (target && u.kind !== "artillery") {
          const d = angDiff(u.heading, angleTo(u.x, u.y, target.x, target.y));
          order.steer = clamp(Math.round((d / spec.turnRate) * FP), -FP, FP);
        }
      }

      // ---- weapons ----
      const predict = (c, ticks) => {
        const r = c.heading / FULL * 2 * Math.PI;
        return [Math.round(c.x + Math.cos(r) * c.speed * ticks), Math.round(c.y + Math.sin(r) * c.speed * ticks)];
      };
      if (spec.gun.lockTicks) { // missile
        if (target && td >= spec.gun.minRange && td <= spec.gun.maxRange) {
          order.target = target.id;
          order.aimAt = [target.x, target.y];
          if (u.lockTicks >= spec.gun.lockTicks && u.reload === 0 && u.ammo !== 0) order.fire = true;
        }
      } else if (spec.gun.mode === "direct") {
        if (target) {
          const flight = Math.max(1, Math.round(td / Math.max(1, spec.gun.shellSpeed)));
          const [px, py] = predict(target, flight);
          order.aimAt = [px, py];
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, px, py))) <= spec.gun.aimTolerance;
          // friendly-fire guard: don't shoot through a friendly hull
          let laneClear = true;
          for (const f of alive) {
            if (f.id === u.id || f.kind === "drone") continue;
            const vx = px - u.x, vy = py - u.y, L2 = vx * vx + vy * vy || 1;
            const t = ((f.x - u.x) * vx + (f.y - u.y) * vy) / L2;
            if (t > 0.08 && t < 0.92 && dist(f.x, f.y, u.x + vx * t, u.y + vy * t) < FP * 0.85) { laneClear = false; break; }
          }
          if (u.reload === 0 && aimed && td <= spec.gun.maxRange && laneClear) order.fire = true;
        }
      } else if (spec.gun.mode === "indirect") {
        // pick the most valuable cluster in range; guard friendly splash
        let best = null, bs = -Infinity, bd = 0;
        for (const c of o.contacts) {
          const d = dist(u.x, u.y, c.x, c.y);
          if (d < spec.gun.minRange || d > spec.gun.maxRange) continue;
          let s = (threat[c.kind] ?? 0) + (c.hpFrac < FP / 2 ? 18 : 0);
          for (const c2 of o.contacts) if (c2.id !== c.id && dist(c.x, c.y, c2.x, c2.y) < FP * 3) s += 14;
          if (s > bs) { bs = s; best = c; bd = d; }
        }
        if (best && u.reload === 0 && u.ammo !== 0) {
          const flight = Math.round(2 * (rules.tickHz ?? 20) + (bd / FP) * ((rules.tickHz ?? 20) * 0.05));
          const [px, py] = predict(best, flight);
          const friendlyNear = alive.some(f => f.kind !== "drone" && dist(f.x, f.y, px, py) < FP * 3.6);
          if (!friendlyNear) order.fire = [clamp(px, FP, (map.width - 1) * FP), clamp(py, FP, (map.height - 1) * FP)];
        }
        if (!order.fire && spec.secondary && nearest && nd <= spec.secondary.maxRange && u.reload2 === 0) order.fire = true;
      } else if (spec.secondary) { // engineer MG (fires along hull)
        if (nearest && nd <= spec.secondary.maxRange && u.reload2 === 0) {
          if (Math.abs(angDiff(u.heading, angleTo(u.x, u.y, nearest.x, nearest.y))) <= spec.secondary.aimTolerance) order.fire = true;
        }
      }
      // engineer abilities
      if (spec.abilities) {
        const hurt = lastHp[u.id] !== undefined && u.hp < lastHp[u.id];
        if (u.charges?.smoke > 0 && nearest && nd < FP * 15 && (hurt || u.hp < u.maxHp * 0.6) && o.tick - smokeTick > 220) {
          order.ability = "smoke"; smokeTick = o.tick;
        } else if (u.charges?.mine > 0 && dist(u.x, u.y, ob.x, ob.y) < FP * 7 && o.tick % 34 === 0) {
          order.ability = "mine";
        }
      }
      lastHp[u.id] = u.hp;
      orders.push(order);
    }
    return { units: orders };
  },
};
