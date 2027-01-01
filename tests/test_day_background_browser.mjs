// A background with a photo for each time of day (background.times): each shows in its turn, and the screen is never without one.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_day_background_browser.mjs
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
let chromium;
try { chromium = createRequire(path.join(process.env.COUCHTV_PLAYWRIGHT || process.cwd(), "package.json"))("playwright").chromium; }
catch (e) { console.log("SKIP: Playwright is not installed (set COUCHTV_PLAYWRIGHT to a folder that has it)"); process.exit(0); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, path.normalize(decodeURIComponent(req.url.split("?")[0])));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const URL_ = "http://127.0.0.1:" + server.address().port + "/tv-home/web/index.html?mock=1";
const P = (n) => "backgrounds/scene-" + n + ".jpg";
const DESIGN = { v: 1, background: { image: P("water"), darken: 0.2, times: { dawn: P("dawn"), day: P("water"), dusk: P("golden"), night: P("night") } }, objects: [
  { id: "dock", type: "widget", kind: "dock", x: 220, y: 868, w: 1480, h: 152, start: true, opts: { apps: ["youtube", "netflix"] } }] };

const browser = await chromium.launch();
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
const errors = [];
// the photo the page has settled on: read from its style rule, as what is drawn is a mix of two during the fade
const shown = (page) => page.evaluate(() => { const m = /#cd-bg i\{[^}]*scene-([a-z]+)\.jpg/.exec((document.getElementById("cd-style") || {}).textContent || ""); return m && document.documentElement.classList.contains("cd-bg") ? m[1] : "none"; });
// a whole day, half an hour at a time (dawn and dusk last longer than that): each photo as it came
async function day(background) {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(), seen = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_ + "&reset=1");
  await page.evaluate((x) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(x)); }, { ...DESIGN, background });
  // the sun's height is worked out from the clock, so the page's clock is moved
  await page.clock.install({ time: new Date("2027-01-01T12:00:00Z") });
  await page.goto(URL_ + "&design=local");
  await page.clock.runFor(3000);
  await page.waitForFunction(() => document.documentElement.classList.contains("cd-bg"), null, { timeout: 15000, polling: 100 });
  for (let i = 0; i <= 48; i++) {
    const n = await shown(page);
    if (n !== seen[seen.length - 1]) seen.push(n);
    await page.clock.fastForward(30 * 60000); await page.clock.runFor(2500); await page.waitForTimeout(80);
  }
  return { page, seen };
}
const [all, some] = await Promise.all([day(DESIGN.background), day({ image: P("water"), times: { night: P("night"), dusk: P("nothere") } })]);
const ring = ["dawn", "water", "golden", "night"], seen = all.seen, page = all.page;
ok(seen.length >= 4 && seen.every((x, i) => ring.includes(x) && (!i || ring.indexOf(x) === (ring.indexOf(seen[i - 1]) + 1) % 4)), "each time's photo in turn: " + seen.join(", "));
// a time with no photo of its own uses the main one, and a missing photo leaves the one before it
ok([...new Set(some.seen)].sort().join() === "night,water", "a time with none, and a missing photo: " + some.seen.join(", "));

// what a layout may name
const san = await page.evaluate(() => { const s = (b) => window.CouchDesign.sanitize({ v: 1, background: b, objects: [] }).background; return [
  s({ image: "backgrounds/a.jpg", times: { dawn: "https://x.test/a.jpg", noon: "backgrounds/b.jpg" } }),
  s({ image: "backgrounds/a.jpg", times: { dawn: "backgrounds/mine/photo-0123456789abcdef.jpg" } })]; });
ok(!san[0].times, "no links and no other names"); ok(san[1].times && san[1].times.dawn, "a photo of your own");
ok(!errors.length, "page errors " + errors.join("; "));
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: the background changes through the day");
process.exit(bad ? 1 : 0);
