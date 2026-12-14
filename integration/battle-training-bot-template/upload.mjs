#!/usr/bin/env node
// Upload a controller as a new ranked version of your battle.training bot.
//
//   BATTLE_TRAINING_KEY=... node upload.mjs examples/bot.js --bot my-bot --label v2
//
// The key comes from the environment only — never hard-code or commit it.
// The upload runs the arena's 400-tick smoke test (nature, city, bridge);
// on success the version becomes your active ranked controller.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const file = args.find(a => !a.startsWith("--"));
const bot = opt("bot", null);
const label = opt("label", "v1");
const key = process.env.BATTLE_TRAINING_KEY;
if (!file || !bot || !key) {
  console.error("usage: BATTLE_TRAINING_KEY=... node upload.mjs <controller.js> --bot <name> --label <label>");
  process.exit(2);
}
const source = readFileSync(file, "utf8");
const res = await fetch(`https://api.battle.training/api/bots/${encodeURIComponent(bot)}/versions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
  body: JSON.stringify({ label, source }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`upload failed: HTTP ${res.status}`, JSON.stringify(body).slice(0, 500));
  process.exit(1);
}
console.log(JSON.stringify({
  bot, label, smoke_ok: body.smoke_ok ?? body.version?.smoke_ok ?? null,
  version: body.version?.label ?? body.label ?? label,
  note: "watch progress at https://battle.training/bots/" + bot,
}));
