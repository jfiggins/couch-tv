// A fan's speeds: OK on a lights and switches tile lists them under the switches, and one press sets one.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_fan_speed_browser.mjs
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
const DESIGN = { v: 1, background: { colour: "#26303f" }, objects: [
  { id: "own", type: "widget", kind: "controls", x: 80, y: 572, w: 460, h: 240, opts: { label: "This room", switches: ["light.lounge", "fan.bedroom"] } },
  { id: "plain", type: "widget", kind: "controls", x: 560, y: 572, w: 460, h: 240, opts: { switches: ["light.lounge"] } }] };

const browser = await chromium.launch();
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(URL_ + "&reset=1");
await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, DESIGN);
await page.goto(URL_ + "&design=local&ha=1");
await page.waitForFunction(() => { const e = document.querySelector('.cw-o[data-obj="own"] .cw-mod'); return e && window.CouchDetail; }, null, { timeout: 15000 });
await page.waitForTimeout(500);
const chips = () => page.evaluate(() => [...document.querySelectorAll(".cwd-row .cwd-chip")].map((e) => e.textContent + (e.classList.contains("on") ? "*" : "")).join(" "));
const at = () => page.evaluate(() => { const e = document.querySelector(".cwd-f"); return e && e.getAttribute("data-name"); });
const last = () => page.evaluate(() => window.MOCK_HA_LAST || "");
const press = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(150); } };
const open = async (id) => {
  await page.evaluate((i) => { const s = window.CouchDesign.nav; for (let k = 0; k < 8 && s.current().id !== i; k++) s.move(k % 2 ? 1 : 0, k % 2 ? 0 : 1); }, id);
  ok(await page.evaluate(() => window.CouchDesign.nav.current().id) === id, "the remote is on " + id);
  await press("Enter"); await page.waitForTimeout(900);
};
ok(/Speed 2/.test(await page.evaluate(() => document.querySelector('.cw-o[data-obj="own"]').textContent)), "the tile says the speed");
await open("own");
ok(await chips() === "1 2* 3 4 5 6", "six speeds with the one it is on lit, " + await chips());
await press("ArrowDown", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft");
ok(await at() === "Ceiling fan speed 1", "Down and Left reach speed 1, " + await at());
await press("ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "Enter");
await page.waitForTimeout(400);
ok(await last() === "set fan.bedroom 83", "speed 5 of 6 is sent as Home Assistant's 83 percent, " + await last());
ok(await chips() === "1 2 3 4 5* 6", "speed 5 lit, " + await chips());
await page.waitForTimeout(2000);
ok(await chips() === "1 2 3 4 5* 6" && await at() === "Ceiling fan speed 5", "still after it is read again, " + await chips() + ", " + await at());
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
const fits = await page.evaluate(() => { const p = document.querySelector(".cwd-panel").getBoundingClientRect(); return [...document.querySelectorAll(".cwd-stop")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= p.left && r.right <= p.right && r.top >= p.top && r.bottom <= p.bottom; }); });
ok(fits, "every button is inside the panel");
await press("ArrowUp"); if (await at() !== "Ceiling fan") await press("ArrowRight");
await press("Enter"); await page.waitForTimeout(400);
ok(await last() === "set fan.bedroom off" && await chips() === "1 2 3 4 5 6", "off lights no speed, " + await last() + ", " + await chips());
await press("Escape"); await page.waitForTimeout(700);
await open("plain");
ok(await chips() === "", "a tile with no fan has no speeds, " + await chips());
ok(!errors.length, "page errors " + errors.join("; "));
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: a fan's speed is set from the TV");
process.exit(bad ? 1 : 0);
