#!/usr/bin/env node
// Paired-seed local evaluation for a battle.training controller.
//
//   curl -O https://api.battle.training/sdk/arena-sim.mjs   # the ladder's own engine
//   node simulate.mjs examples/bot.js --seeds 25
//   node simulate.mjs examples/bot.js --vsfile old-bot.js --seeds 25 --seedbase 1000
//
// Plays your controller against the four house bots (brawler, holder, random,
// hunter) or against another controller file, on identical seeds from both
// sides, exactly as a ranked set swaps sides. Prints one JSON line: W-L-D,
// win rate, Wilson 95% confidence interval, objective-points share, per-opponent
// record. Use a fresh --seedbase for final validation to avoid seed overfitting.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const simPath = [join(here, "arena-sim.mjs"), join(process.cwd(), "arena-sim.mjs")].find(existsSync);
if (!simPath) {
  console.error("arena-sim.mjs not found. Download the ladder SDK first:\n  curl -O https://api.battle.training/sdk/arena-sim.mjs");
  process.exit(2);
}
const { runMatch, makeHouseBot, RULES_S3 } = await import(simPath);

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const file = args.find(a => !a.startsWith("--"));
if (!file) { console.error("usage: node simulate.mjs <controller.js> [--seeds N] [--seedbase N] [--vs brawler,holder,random,hunter] [--vsfile other.js]"); process.exit(2); }
const seeds = Number(opt("seeds", 10));
const seedBase = Number(opt("seedbase", 1));
const vsFile = opt("vsfile", null);
const opps = vsFile ? ["file"] : String(opt("vs", "brawler,holder,random,hunter")).split(",");

function load(path) {
  const src = readFileSync(path, "utf8");
  return () => {
    delete globalThis.controller;
    new Function(src)();
    const c = globalThis.controller;
    if (!c || typeof c.tick !== "function") throw new Error(`${path} must set globalThis.controller = { draft?, hello, tick }`);
    const w = {
      hello: h => c.hello?.(h),
      tick: o => { const r = c.tick(o); return { tick: o.tick, units: r?.units ?? [] }; },
    };
    if (typeof c.draft === "function") w.draft = h => c.draft(h);
    return w;
  };
}
const mine = load(file);
const theirs = vsFile ? load(vsFile) : null;

let W = 0, L = 0, D = 0, ptsFor = 0, ptsAgainst = 0;
const per = {};
for (const opp of opps) {
  per[opp] = { w: 0, l: 0, d: 0 };
  for (let s = 0; s < seeds; s++) {
    const seed = ((seedBase + s) * 2654435761) >>> 0;
    for (const side of [0, 1]) {
      const me = mine();
      const foe = theirs ? theirs() : makeHouseBot({ style: opp, seed: 7 });
      const r = runMatch(seed, side === 0 ? me : foe, side === 0 ? foe : me,
        { rules: RULES_S3, names: side === 0 ? ["me", opp] : [opp, "me"] });
      const sc = r.final.score ?? [0, 0];
      ptsFor += sc[side]; ptsAgainst += sc[1 - side];
      if (r.final.winner === side) { W++; per[opp].w++; }
      else if (r.final.winner === 1 - side) { L++; per[opp].l++; }
      else { D++; per[opp].d++; }
    }
  }
}
const n = W + L + D, p = W / n, z = 1.96;
const den = 1 + z * z / n, centre = (p + z * z / (2 * n)) / den;
const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den;
console.log(JSON.stringify({
  file, vs: vsFile ?? opps, seedBase, games: n, W, L, D,
  winPct: +(100 * p).toFixed(1),
  wilson95: [+(100 * (centre - half)).toFixed(1), +(100 * (centre + half)).toFixed(1)],
  pointsSharePct: +(100 * ptsFor / Math.max(1, ptsFor + ptsAgainst)).toFixed(1),
  per,
}));
