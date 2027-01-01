// The remote starts on an app of the dock, never on the dock as a whole, also when the page is still hidden for its
// fade in (html.home-wait) at the moment the start is worked out; and Down from a tile above goes to an app.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_dock_start_browser.mjs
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
  { id: "dock", type: "widget", kind: "dock", x: 220, y: 868, w: 1480, h: 152, start: true, opts: { apps: ["youtube", "netflix", "disney", "prime"] } },
  { id: "room", type: "widget", kind: "controls", x: 80, y: 572, w: 460, h: 240, opts: { switches: ["light.lounge"] } }] };

const browser = await chromium.launch();
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(URL_ + "&reset=1");
await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, DESIGN);
await page.goto(URL_ + "&design=local&ha=1");
await page.waitForFunction(() => document.querySelectorAll('.cw-o[data-obj="dock"] [data-act="app"]').length > 1 && document.querySelector('.cw-o[data-obj="room"] .cw-mod'), null, { timeout: 15000 });
await page.waitForTimeout(500);
const at = () => page.evaluate(() => { const c = window.CouchDesign.nav.current(), f = document.querySelector(".cw-ifocus, .cw-focus"); return c && c.id + " " + c.i + " " + (f && f.classList.contains("cw-ifocus") ? "one" : "whole"); });
for (const hidden of [false, true]) {
  const w = hidden ? "hidden for the fade in: " : "";
  await page.evaluate((h) => {
    const r = document.documentElement, n = window.CouchDesign.nav;
    r.classList.toggle("home-wait", h); n.reset(); n.refresh(); r.classList.remove("home-wait"); n.refresh();
  }, hidden);
  ok(await at() === "dock 0 one", w + "starts on the first app, " + await at());
  await page.keyboard.press("ArrowUp"); await page.waitForTimeout(150);
  ok(/^room/.test(await at()), w + "Up goes to the tile above, " + await at());
  await page.keyboard.press("ArrowDown"); await page.waitForTimeout(150);
  ok(await at() === "dock 0 one", w + "Down goes to the first app, not the whole dock, " + await at());
}
// the outline of the app you are on is whole: nothing around it cuts it off
const ring = await page.evaluate(() => {
  const f = document.querySelector('.cw-o[data-obj="dock"] .cw-ifocus'), c = getComputedStyle(f), q = f.getBoundingClientRect(), grow = (parseFloat(c.outlineWidth) + parseFloat(c.outlineOffset)) * q.height / f.offsetHeight, cut = [];
  for (let e = f.parentElement; e && e !== document.body; e = e.parentElement) {
    const b = e.getBoundingClientRect();
    if (getComputedStyle(e).overflowY !== "visible" && (b.top > q.top - grow || b.bottom < q.bottom + grow)) cut.push(e.className + " " + b.height + " for " + (q.height + 2 * grow));
  }
  return cut;
});
ok(!ring.length, "the outline of the app you are on is cut off by " + ring.join(", "));
ok(!errors.length, "page errors " + errors.join("; "));
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: the remote starts on an app of the dock");
process.exit(bad ? 1 : 0);
