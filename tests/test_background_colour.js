// The colour a photo gives the lights (tv-home/web/own/bgcolour.js). Run: node tests/test_background_colour.js
const assert = require("assert");
const { pick, WARM } = require("../tv-home/web/own/bgcolour.js");
const px = (...runs) => runs.flatMap(([n, r, g, b]) => Array(n).fill([r, g, b, 255]).flat());

assert.deepStrictEqual(pick(px([100, 128, 128, 128])), WARM, "a grey photo is a warm white");
assert.deepStrictEqual(pick([]), WARM, "no pixels");
let c = pick(px([70, 200, 90, 30], [30, 40, 40, 44]));
assert(c[0] === 255 && c[1] > c[2] && c[2] < 90, "a sunset is orange: " + c);
c = pick(px([99, 60, 90, 150], [1, 255, 0, 0]));
assert(c[2] === 255 && c[0] < c[2], "one red dot does not beat a blue sky: " + c);
c = pick(px([100, 150, 170, 190]));
assert(c[2] === 255 && c[0] < 90, "a pale blue is made stronger: " + c);
c = pick(px([50, 220, 20, 30], [50, 220, 30, 20]));
assert(c[0] === 255 && c[1] < 60 && c[2] < 60, "reds on both sides of the hue circle count together: " + c);
for (let i = 0; i < 500; i++) {
  const v = () => Math.floor(Math.random() * 256);
  c = pick(px([3, v(), v(), v()], [2, v(), v(), v()]));
  assert(c.length === 3 && c.every((x) => Number.isInteger(x) && x >= 0 && x <= 255), "always a colour: " + c);
}
console.log("ok: the photo's colour");
