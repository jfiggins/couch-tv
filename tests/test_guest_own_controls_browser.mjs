// Guest mode hides the smart home, except a lights and switches tile that names its own devices (a guest's own
// light and fan) and a sensor tile that names its own (the room's temperature), and a
// thermostat tile that does. It shows only those, never the rest of the house, and its panel can stay open.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_guest_own_controls_browser.mjs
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
const box = (id, kind, x, opts) => ({ id, type: "widget", kind, x, y: 572, w: 460, h: 240, opts });
const DESIGN = { v: 1, background: { colour: "#26303f" }, objects: [
  box("own", "controls", 80, { label: "This room", switches: ["light.lounge"] }),
  box("gone", "controls", 560, { switches: ["light.not_there"] }),
  box("all", "controls", 1040, {}),
  { id: "temp", type: "widget", kind: "sensor", x: 1520, y: 572, w: 280, h: 240, opts: { reading: "sensor.rain_today" } },
  { id: "heat", type: "widget", kind: "aircon", x: 760, y: 60, w: 310, h: 170, opts: { entity: "climate.living_room" } },
  { id: "heatall", type: "widget", kind: "aircon", x: 1100, y: 60, w: 310, h: 170, opts: {} },
  { id: "any", type: "widget", kind: "sensor", x: 1520, y: 300, w: 280, h: 240, opts: {} },
  { id: "cam", type: "widget", kind: "camera", x: 80, y: 60, w: 640, h: 420 }] };

const browser = await chromium.launch();
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
for (const guest of [false, true]) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_ + "&reset=1");
  await page.evaluate(([d, g]) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); if (g) localStorage.setItem("tvhome.guestmode", JSON.stringify({ enabled: true, apps: [] })); }, [DESIGN, guest]);
  await page.goto(URL_ + "&design=local&ha=1");
  await page.waitForFunction(() => { const e = document.querySelector('.cw-o[data-obj="own"] .cw-mod'); return e && window.CouchDetail; }, null, { timeout: 15000 });
  await page.waitForTimeout(500);
  const text = (id) => page.evaluate((i) => { const e = document.querySelector('.cw-o[data-obj="' + i + '"]'); return e ? e.textContent : null; }, id);
  const mods = (id) => page.evaluate((i) => document.querySelectorAll('.cw-o[data-obj="' + i + '"] .cw-mod').length, id);
  const w = "guest " + guest + ": ";
  ok(await mods("own") === 1 && /This room.*Lounge/.test(await text("own")), w + "its own light only, " + await text("own"));
  ok(guest ? await text("all") === null : await mods("all") > 1, w + "the tile with every device, " + await text("all"));
  ok(guest ? await text("cam") === null : await text("cam") !== null, w + "the camera");
  ok(guest ? await mods("gone") === 0 : await mods("gone") > 1, w + "a device that is gone never brings the others, " + await text("gone"));
  ok(/Rain gauge.*12/.test(await text("temp")), w + "the sensor it names, " + await text("temp"));
  ok(guest ? await text("any") === null : await text("any") !== null, w + "a sensor tile that names none");
  await page.evaluate(() => window.CouchDesign.nav.focus("temp"));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const chips = await page.evaluate(() => window.CouchDetail.isOpen() ? document.querySelectorAll(".cwd-chip").length : -1);
  ok(chips === (guest ? 0 : 2), w + "its panel offers the other sensors only outside Guest mode, " + chips);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  ok(/Living room/.test(await text("heat")), w + "the thermostat it names, " + await text("heat"));
  ok(guest ? await text("heatall") === null : await text("heatall") !== null, w + "a thermostat tile that names none");
  await page.evaluate(() => window.CouchDesign.nav.focus("heat"));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const rooms = await page.evaluate(() => window.CouchDetail.isOpen() ? document.querySelectorAll(".cwd-room").length : -1);
  ok(rooms === (guest ? 1 : 2), w + "its panel lists the other rooms only outside Guest mode, " + rooms);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  await page.evaluate(() => { const s = window.CouchDesign.nav; for (let k = 0; k < 8 && s.current().id !== "own"; k++) s.move(k % 2 ? -1 : 0, k % 2 ? 0 : 1); });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const names = () => page.evaluate(() => [...document.querySelectorAll(".cwd-toggle .cwd-mid")].map((e) => e.textContent));
  ok((await names()).length === 1, w + "the panel lists its own light only, " + await names());
  await page.evaluate(() => window.CouchDesign.dataChanged("test", Date.now()));
  await page.waitForTimeout(700);
  ok(await page.evaluate(() => window.CouchDetail.isOpen()), w + "the panel stays open when the home is drawn again");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  ok((await names()).length === 1, w + "and after a press, " + await names());
  ok(!errors.length, w + "page errors " + errors.join("; "));
  await page.close();
}
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: guest mode keeps a tile's own devices");
process.exit(bad ? 1 : 0);
