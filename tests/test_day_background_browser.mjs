// A background with a photo for each time of day (background.times): each shows at its hours, and a collection shows another one each day.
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
// a page whose clock starts at 6:30 in the morning where the TV is
async function open(background) {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: "America/Bogota" })).newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_ + "&reset=1");
  await page.evaluate((x) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(x)); }, { ...DESIGN, background });
  await page.clock.install({ time: new Date("2027-01-01T11:30:00Z") });
  await page.goto(URL_ + "&design=local");
  await page.clock.runFor(3000);
  for (let i = 0; i < 150 && await shown(page) === "none"; i++) await page.waitForTimeout(100);   // not waitForFunction: the page's security policy refuses it
  return page;
}
const on = async (page, minutes) => { await page.clock.fastForward(minutes * 60000); await page.clock.runFor(61000); await page.waitForTimeout(80); return shown(page); };
// a whole day, an hour at a time: the photo at 6:30, 7:30 and so on
async function day(background) {
  const page = await open(background), seen = [await shown(page)];
  for (let i = 0; i < 23; i++) seen.push(await on(page, 59));
  return { page, seen: seen.join(" ") };
}
// the same time each day, for two weeks, and a second TV beside it
async function days(list) {
  const page = await open({ image: P("water"), times: { dawn: list } }), seen = [await shown(page)];
  for (let i = 0; i < 13; i++) seen.push(await on(page, 24 * 60 - 1));
  return seen;
}
// one photo through the evening and up to 12:00 am itself, then the night after 12:01
async function midnight() {
  const page = await open({ image: P("water"), times: { night: [P("dawn"), P("golden")], overnight: P("night") } });
  const late = await on(page, 17 * 60 + 28), twelve = await (async () => { await page.clock.runFor(80000); return shown(page); })(), after = await on(page, 3);
  return [late, twelve, after];
}
const four = [P("dawn"), P("water"), P("golden"), P("night")];
const [all, old, one, two, mid] = await Promise.all([
  day({ image: P("water"), times: { overnight: [P("night")], dawn: [P("dawn")], day: [P("water")], afternoon: [P("golden")], dusk: [P("dawn")], night: [P("golden")] } }),
  day({ image: P("water"), times: { dawn: P("nothere"), dusk: P("golden"), night: P("night") } }), days(four), days(four), midnight()]);
const page = all.page, x = (n, w) => Array(n).fill(w).join(" ");
ok(all.seen === [x(4, "dawn"), x(4, "water"), x(3, "golden"), x(3, "dawn"), x(4, "golden"), x(6, "night")].join(" "), "each time's photo at its hours: " + all.seen);
// one photo a time (a layout from before the collections): overnight is as the night, a time with none uses the main one
ok(old.seen.endsWith([x(7, "water"), x(3, "golden"), x(10, "night")].join(" ")), "a layout with one photo each: " + old.seen);
ok(new Set(one).size === 4 && one.every((n, i) => !i || n !== one[i - 1]), "a different photo each day, all of them: " + one.join(", "));
ok(one.join() === two.join(), "every TV picks the same: " + two.join(", "));
ok(mid[0] === mid[1] && mid[0] !== "night" && mid[2] === "night", "midnight: " + mid.join(", "));

// what a layout may name
const san = await page.evaluate(() => { const s = (b) => window.CouchDesign.sanitize({ v: 1, background: b, objects: [] }).background; return [
  s({ image: "backgrounds/a.jpg", times: { dawn: ["https://x.test/a.jpg"], noon: "backgrounds/b.jpg" } }),
  s({ image: "backgrounds/a.jpg", times: { dawn: ["backgrounds/mine/photo-0123456789abcdef.jpg", "https://x.test/a.jpg"] } })]; });
ok(!san[0].times, "no links and no other names"); ok(san[1].times && san[1].times.dawn.length === 1, "a photo of your own, and the link beside it left out");
ok(!errors.length, "page errors " + errors.join("; "));
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: the background changes through the day");
process.exit(bad ? 1 : 0);
