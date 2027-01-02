// The screensaver's page (own/saver.html): the time, the date, the weather, the song, and the photo the home would show.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_saver_browser.mjs
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tv-home", "web"));
let chromium;
try { chromium = createRequire(path.join(process.env.COUCHTV_PLAYWRIGHT || process.cwd(), "package.json"))("playwright").chromium; }
catch (e) { console.log("SKIP: Playwright is not installed (set COUCHTV_PLAYWRIGHT to a folder that has it)"); process.exit(0); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
let asked = null, down = false;
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/api/weather") {
    asked = { url: req.url, key: req.headers.authorization };
    res.writeHead(down ? 502 : 200, { "content-type": "application/json" });
    return res.end(down ? "no" : JSON.stringify({ ok: true, temp: 18, text: "Partly cloudy" }));
  }
  const f = path.join(WEB, path.normalize(decodeURIComponent(url.replace(/^\/tv\//, "/"))));
  if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const AT = "http://127.0.0.1:" + server.address().port + "/tv/";
const P = (n) => "backgrounds/scene-" + n + ".jpg";
const DESIGN = { v: 1, background: { image: P("water"), times: { dawn: P("dawn"), dusk: P("golden"), night: P("night") } }, objects: [
  { id: "dock", type: "widget", kind: "dock", x: 220, y: 868, w: 1480, h: 152, start: true, opts: { apps: ["youtube"] } }] };

const browser = await chromium.launch();
let bad = 0;
const errors = [], ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: "America/Bogota" })).newPage();
page.on("pageerror", (e) => errors.push(String(e)));
// what the TV app gives the page (Saver.kt)
await page.addInitScript(() => { window.Saver = { settings: () => JSON.stringify({ s: { wx_unit: "f" } }), song: () => sessionStorage.getItem("song") || "{}" }; });
const words = () => page.evaluate(() => ({ time: document.getElementById("time").textContent, day: document.getElementById("day").textContent.replace(/\s+/g, " "),
  song: document.getElementById("song").classList.contains("on") ? document.getElementById("title").textContent + " / " + document.getElementById("artist").textContent : "",
  photo: (/scene-([a-z]+)/.exec(document.getElementById("photo").getAttribute("data-src") || "") || [])[1] || "none",
  night: document.documentElement.classList.contains("night") }));

// the home writes the photos down (design.js), the screensaver reads them
await page.goto(AT + "index.html?mock=1&reset=1");
await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, DESIGN);
await page.goto(AT + "index.html?mock=1&design=local");
for (let i = 0; i < 100 && !(await page.evaluate(() => localStorage.getItem("own.photos"))); i++) await page.waitForTimeout(100);

const see = async (iso, song, off) => {
  down = !!off; asked = null;
  await page.evaluate((s) => sessionStorage.setItem("song", JSON.stringify(s || {})), song);
  await page.clock.setFixedTime(new Date(iso));
  await page.goto(AT + "own/saver.html?tv=den&key=abc");
  await page.waitForTimeout(400);
  return words();
};
const eve = await see("2027-01-01T23:42:00Z", { state: "playing", title: "A Song", artist: "A Band" });
ok(eve.time === "6:42PM", "time " + eve.time);
ok(eve.day === "Friday, January 1 · 64°F Partly cloudy", "date and weather: " + eve.day);
ok(eve.song === "A Song / A Band", "song: " + eve.song);
ok(eve.photo === "golden" && !eve.night, "evening photo: " + eve.photo);
ok(asked && asked.url.endsWith("tv=den") && asked.key === "Bearer abc", "the weather is asked for this TV, with the key");
const late = await see("2027-01-02T04:05:00Z", { state: "paused", title: "A Song", artist: "A Band" }, true);
ok(late.time === "11:05PM" && late.photo === "night" && late.night, "late: " + JSON.stringify(late));
ok(late.song === "" && late.day === "Friday, January 1", "no song while paused, no weather when there is none: " + JSON.stringify(late));
ok((await see("2027-01-01T16:00:00Z")).photo === "water", "a time with no photo of its own has the main one");
// it stays where it is: in the top left, from one minute to the next and with or without a song
const spot = () => page.evaluate(() => { const r = document.getElementById("all").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)].join(); });
const first = await spot();
await page.clock.setFixedTime(new Date("2027-01-01T16:01:00Z")); await page.waitForTimeout(1300);
ok((await words()).time === "11:01AM" && await spot() === first && first === "134,151", "it does not move: " + first + " then " + await spot());
await see("2027-01-01T16:02:00Z", { state: "playing", title: "A Song", artist: "A Band" });
ok(await spot() === first, "the same place with a song: " + await spot());
await page.evaluate(() => localStorage.removeItem("own.photos"));
ok((await see("2027-01-01T16:00:00Z")).photo === "none", "no photo: plain black");
ok(!errors.length, "page errors " + errors.join("; "));
await browser.close();
server.close();
console.log(bad ? bad + " failed" : "ok: the screensaver's page");
process.exit(bad ? 1 : 0);
