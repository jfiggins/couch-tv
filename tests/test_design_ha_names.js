// Which Home Assistant names a design may hold (design.js haId): long ones made of words are kept, a key is not.
// Run: node tests/test_design_ha_names.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const noop = () => {};
const sandbox = {
  location: { search: "", origin: "http://tv" },
  document: { documentElement: { classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }, addEventListener: noop },
  innerWidth: 1920, innerHeight: 1080, addEventListener: noop
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../tv-home/web/design.js"), "utf8"), sandbox);
const opts = (kind, o) => (sandbox.CouchDesign.sanitize({ v: 1, objects: [{ id: "a", type: "widget", kind, x: 0, y: 0, w: 400, h: 240, opts: o }] }).objects[0].opts) || {};

const long = "sensor.upstairs_study_upstairs_study_climate_temperature";
assert.strictEqual(opts("sensor", { reading: long }).reading, long, "a long name made of words is kept");
assert.strictEqual(opts("controls", { switches: ["fan.upstairs_study_upstairs_study_ceiling_fan"] }).switches.length, 1, "in a list too");
const HEX = "0123456789abcdef";
for (const key of ["sensor." + HEX + HEX, "sensor.room_" + HEX + HEX, "sensor.eyjhbgcioijiuzi1niisinr5cci6ikpxvcj9", "sensor." + "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "sensor.a b", "http://ha/sensor.a", "light.lamp"])
  assert.strictEqual(opts("sensor", { reading: key }).reading, undefined, "dropped: " + key);
console.log("ok: Home Assistant names in a design");
