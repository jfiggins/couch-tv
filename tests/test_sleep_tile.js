// The Sleep timer tile (tv-home/web/own/sleeptimer.js): the phone remote's choices, minutes left counted
// the way the phone shows them, and a design may carry the tile with a title and nothing else.
// Run: node tests/test_sleep_tile.js
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const T = require("../tv-home/web/own/sleeptimer.js"), MIN = 60000, now = 1e12;

const phone = JSON.parse(/const SLEEP = (\[[^\]]*\])/.exec(read("remote/src/Sheets.jsx"))[1]);
assert.deepStrictEqual(T.CHOICES, phone, "the same choices as the phone remote");
assert.strictEqual(T.left(null, now), 0);
assert.strictEqual(T.left(now + 30 * MIN, now), 30);
assert.strictEqual(T.left(now + 29.2 * MIN, now), 30);
assert.strictEqual(T.left(now + 5000, now), 1, "never 0 while it is still on");
assert.strictEqual(T.endsOf({ data: { sleep: { ends: now - 1 } } }, now), null, "a timer that ran out is off");
assert.strictEqual(T.endsOf({ data: { sleep: { ends: now + 1 } } }, now), now + 1);
assert.strictEqual(T.endsOf({ data: null }, now), null);

const noop = () => {};
const box = { location: { search: "", origin: "http://tv" }, innerWidth: 1920, innerHeight: 1080, addEventListener: noop,
  document: { documentElement: { classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }, addEventListener: noop } };
box.window = box; vm.createContext(box); vm.runInContext(read("tv-home/web/design.js"), box);
const o = JSON.parse(JSON.stringify(box.CouchDesign.sanitize({ objects: [{ id: "s", type: "widget", kind: "sleeptimer", x: 0, y: 0, w: 360, h: 240, opts: { label: "Bedtime", apps: ["netflix"] } }] }))).objects;
assert.strictEqual(o.length, 1);
assert.deepStrictEqual(o[0].opts, { label: "Bedtime" });
assert.ok(box.CouchDesign.wact().includes("sleeptimer"), "the remote stops on it");
console.log("ok: sleep timer tile");
