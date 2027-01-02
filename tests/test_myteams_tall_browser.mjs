// My teams in a tall, slim card: one full row for each team from top to bottom, and no line cut off.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_myteams_tall_browser.mjs [picture.png]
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
const BASE = "http://127.0.0.1:" + server.address().port + "/tv-home/web/index.html?mock=1";
const DAY = 86400000, SIDE = (a, n, home, s, w) => ({ homeAway: home ? "home" : "away", winner: !!w, score: { displayValue: s }, team: { abbreviation: a, shortDisplayName: n } });
const game = (id, days, state, us, them, detail) => ({ id, date: new Date(Date.now() + days * DAY).toISOString(), competitions: [{ status: { type: { state, shortDetail: detail } }, competitors: [us, them] }] });
const team = (name, abbreviation, color, recordSummary, events) => ({ team: { name, abbreviation, color, recordSummary }, events });
const FEED = {
  "hockey/nhl/teams/tb": team("Lightning", "TB", "003e7e", "20-15-6", [game("1", 0, "in", SIDE("TB", "Lightning", 1, "3"), SIDE("VGK", "Golden Knights", 0, "2"), "8:14 - 2nd")]),
  "football/nfl/teams/cin": team("Bengals", "CIN", "fb4f14", "11-5", [game("2", -5, "post", SIDE("CIN", "Bengals", 1, "37", 1), SIDE("WSH", "Commanders", 0, "30"), "Final/OT"), game("3", 1, "pre", SIDE("CIN", "Bengals", 1), SIDE("WSH", "Commanders", 0), "")]),
  "baseball/mlb/teams/cin": team("Reds", "CIN", "c6011f", "75-87", [game("4", 83, "pre", SIDE("CIN", "Reds", 1), SIDE("STL", "Cardinals", 0), "")]),
  "baseball/mlb/teams/tb": team("Rays", "TB", "092c5c", "98-64", []) };
const DESIGN = { v: 1, background: { colour: "#26303f" }, objects: [
  { id: "teams", type: "widget", kind: "myteams", x: 1380, y: 60, w: 460, h: 752, opts: { teams: ["mlb:cin", "mlb:tb", "nfl:cin", "nhl:tb"] }, style: { panel: "glass" } }] };

const browser = await chromium.launch(process.env.COUCHTV_CHANNEL ? { channel: process.env.COUCHTV_CHANNEL } : {});
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.route("**/site.api.espn.com/**", (r) => {
  const key = Object.keys(FEED).find((k) => r.request().url().includes(k));
  return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(key ? FEED[key] : { events: [] }) });
});
// the Rays' logo can't be read: their letters stay
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"), logos = [];
await page.route("**/a.espncdn.com/**", (r) => { logos.push(r.request().url()); return /mlb\/[^/]*\/tb\.png/.test(r.request().url()) ? r.fulfill({ status: 404, body: "" }) : r.fulfill({ contentType: "image/png", body: PNG }); });
await page.goto(BASE + "&reset=1");
await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, DESIGN);
await page.goto(BASE + "&design=local&weblive=1");
await page.waitForFunction(() => /Bengals/.test((document.querySelector('[data-obj="teams"]') || {}).innerText || ""), null, { timeout: 15000 });
await page.waitForTimeout(300);
const r = await page.evaluate(() => {
  const box = document.querySelector('[data-obj="teams"]'), B = box.getBoundingClientRect(), all = [...box.querySelectorAll("*")];
  const col = all.find((e) => e.children.length === 4 && getComputedStyle(e).flexDirection === "column"), rows = col ? [...col.children] : [];
  return { text: box.innerText, h: B.height, logos: [...box.querySelectorAll("img")].filter((i) => i.naturalWidth && getComputedStyle(i).visibility === "visible").length, rows: rows.map((e) => { const q = e.getBoundingClientRect(); return [Math.round(q.top - B.top), Math.round(q.height), e.scrollHeight - e.clientHeight]; }),
    cut: all.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) };
});
ok(r.rows.length === 4, "four team rows, " + JSON.stringify(r.rows));
ok(r.rows.every((x) => Math.abs(x[1] - r.rows[0][1]) <= 1), "every row is the same height, " + JSON.stringify(r.rows));
ok(r.rows.length && r.rows[0][0] < 90 && r.rows[3][0] + r.rows[3][1] > r.h - 40, "the rows fill the card, " + JSON.stringify(r.rows));
ok(r.rows.every((x) => x[2] <= 1), "no row is taller than its place, " + JSON.stringify(r.rows));
ok(!r.cut.length, "no line is cut, " + r.cut.join(" | "));
ok(/Live/.test(r.text) && /3\u20132/.test(r.text) && /vs Golden Knights/.test(r.text), "the live game and its score");
ok(/Season over/.test(r.text) && !/98-64|75-87/.test(r.text), "out of season: no old record");
ok(!/My teams/.test(r.text), "no heading when the layout gives no title");
ok(r.logos === 3 && /\bTB\b/.test(r.text) && !/\bCIN\b/.test(r.text), "three logos, and letters for the one that can't be read, " + r.logos);
ok(logos.length && logos.every((u) => /\/500-dark\//.test(u)), "a dark card takes the logos made for dark, " + logos[0]);
// shorter, under another tile: out of season takes two lines; with every team in season the last results go
const short = async (events) => {
  if (events) for (const k of Object.keys(FEED)) FEED[k].events = events;
  await page.goto(BASE + "&reset=1");
  const d = JSON.parse(JSON.stringify(DESIGN)); Object.assign(d.objects[0], { y: 260, h: 552 });
  await page.evaluate((x) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(x)); }, d);
  await page.goto(BASE + "&design=local&weblive=1");
  await page.waitForFunction(() => /Bengals/.test((document.querySelector('[data-obj="teams"]') || {}).innerText || ""), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const all = [...document.querySelectorAll('[data-obj="teams"] *')], col = all.find((e) => e.children.length === 4 && getComputedStyle(e).flexDirection === "column");
    return { text: document.querySelector('[data-obj="teams"]').innerText, over: col ? [...col.children].filter((e) => e.scrollHeight > e.clientHeight + 1 || [...e.children].some((c) => c.offsetHeight > e.clientHeight)).map((e) => e.textContent) : ["no rows"],
      cut: all.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) };
  });
};
for (const every of [false, true]) {
  const both = (o) => ["TB", "CIN"].map((a, i) => game(o[0] + i, o[1], o[2], SIDE(a, a, 1, "37", 1), SIDE("WSH", "Commanders", 0, "30"), o[3]));
  const q = await short(every ? both(["8", -2, "post", "Final/OT"]).concat(both(["9", 1, "pre", ""])) : null), w = every ? "shorter, all in season: " : "shorter: ";
  ok(!q.over.length && !q.cut.length, w + "all fits, " + JSON.stringify([q.over, q.cut]));
  ok(/Won 37/.test(q.text) === !every, w + "the last results only when there is room");
  if (process.argv[2]) await page.screenshot({ path: process.argv[2].replace(".png", every ? "-all.png" : "-short.png"), clip: { x: 1360, y: 240, width: 500, height: 600 } });
}
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: My teams fills a tall card");
process.exit(bad ? 1 : 0);
