// A camera tile with a sensor of its own (opts.when) is on the home only while the sensor is on and for 30 seconds
// after, asks for no pictures while it is away, and never comes back with the last visit's picture.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_camera_when_browser.mjs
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
const SENSOR = "binary_sensor.front_porch_person_occupancy";
const DESIGN = { v: 1, background: { colour: "#26303f" }, objects: [
  { id: "porch", type: "widget", kind: "camera", x: 740, y: 392, w: 620, h: 420, opts: { cam: "camera.driveway", when: SENSOR } },
  { id: "always", type: "widget", kind: "camera", x: 80, y: 392, w: 620, h: 420, opts: { cam: "camera.backyard" } },
  { id: "dock", type: "widget", kind: "dock", x: 220, y: 868, w: 1480, h: 152, start: true, opts: { apps: ["youtube", "netflix"] } }] };

const browser = await chromium.launch();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + m); };
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, bypassCSP: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(URL_ + "&reset=1");
await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, DESIGN);
await page.goto(URL_ + "&design=local&ha=1");
await page.waitForFunction(() => document.querySelector('.cw-o[data-obj="porch"]') && window.CouchDetail && !document.documentElement.classList.contains("home-wait"), null, { timeout: 30000 });
await page.evaluate(() => {
  window.STILLS = {};
  const was = window.TVHA.request;
  window.TVHA.request = function (id, action, entity, value) { if (action === "still") window.STILLS[entity] = (window.STILLS[entity] || 0) + 1; return was.call(this, id, action, entity, value); };
});
const seen = (id) => page.evaluate((i) => getComputedStyle(document.querySelector('.cw-o[data-obj="' + i + '"]')).visibility !== "hidden", id);
const until = (want, ms) => page.waitForFunction((w) => (getComputedStyle(document.querySelector('.cw-o[data-obj="porch"]')).visibility !== "hidden") === w, want, { timeout: ms }).then(() => true, () => false);
const stills = () => page.evaluate(() => window.STILLS["camera.driveway"] || 0);
await page.waitForTimeout(5000);
ok(!await seen("porch"), "nobody there: the tile is away");
ok(await seen("always"), "a camera tile with no sensor is always there");
ok(await stills() === 0, "no pictures asked for while it is away, " + await stills());
await page.evaluate((s) => { window.MOCK_HA_SEEN = s; }, SENSOR);
ok(await until(true, 7000), "someone there: the tile comes");
await page.waitForTimeout(3000);
ok(await page.evaluate(() => /data:image/.test(document.querySelector('.cw-o[data-obj="porch"]').innerHTML)), "with a picture");
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await page.evaluate(() => window.CouchDesign.nav.focus("porch"));
// the page's clock is moved on, so the 30 seconds are not waited for
const later = (ms) => page.evaluate((m) => { const was = Date.now; Date.now = () => was() + m; }, ms);
await page.evaluate(() => { window.MOCK_HA_SEEN = ""; });
await page.waitForTimeout(4000);
await later(18000);
await page.waitForTimeout(4000);
ok(await seen("porch"), "it stays a while after they go");
await later(10000);
ok(await until(false, 7000), "then it goes");
const n = await stills();
await page.waitForTimeout(5000);
ok(await stills() === n, "and asks for no more pictures");
ok(await page.evaluate(() => !/data:image/.test(document.querySelector('.cw-o[data-obj="porch"]').innerHTML)), "the old picture is gone");
await page.keyboard.press("ArrowDown");
await page.waitForTimeout(600);
ok(await page.evaluate(() => { const f = document.querySelector(".cw-hasfocus"); return !!f && f.getAttribute("data-obj") !== "porch"; }), "the remote is not left on a tile that went away");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close(); server.close();
process.exit(bad ? 1 : 0);
