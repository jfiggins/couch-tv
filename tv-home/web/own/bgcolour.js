// The lights by the TV follow the home's photo: when another photo shows, its main colour goes to the bridge
// (POST /api/background-colour), which writes it into a Home Assistant text helper. What the lights do with it is
// an automation there. Only while the home is on screen, and not at all for a TV config.json does not name
// (background_colour): the bridge says so once and this stops.
(function (root) {
  "use strict";
  var EVERY = 5000, WARM = [255, 197, 143], BINS = 12;
  // the colour that stands out most: each pixel counts by how colourful and bright it is, the strongest hue (with
  // its two neighbours) wins. Made stronger, as a pale colour looks plain white on a light strip, and as bright as
  // it goes: how bright the lights are stays their own. A grey photo gives a warm white.
  function pick(d) {
    var w = [], i, n = 0, all = 0, best = 0, top = -1;
    for (i = 0; i < BINS; i++) w.push([0, 0, 0, 0]);
    for (i = 0; i + 3 < d.length; i += 4) {
      var r = d[i], g = d[i + 1], b = d[i + 2], hi = Math.max(r, g, b), c = hi - Math.min(r, g, b), k = c / 255;
      n++;
      if (c < 12) continue;
      var h = hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4, x = w[Math.floor(h * BINS / 6) % BINS];
      x[0] += r * k; x[1] += g * k; x[2] += b * k; x[3] += k; all += k;
    }
    if (!n || all / n < 0.04) return WARM.slice();
    function near(i) { return [w[(i + BINS - 1) % BINS], w[i], w[(i + 1) % BINS]]; }
    for (i = 0; i < BINS; i++) { var s = near(i).reduce(function (a, y) { return a + y[3]; }, 0); if (s > top) { top = s; best = i; } }
    var m = [0, 1, 2].map(function (j) { return near(best).reduce(function (a, y) { return a + y[j]; }, 0) / top; });
    var max = Math.max.apply(null, m), sat = (max - Math.min.apply(null, m)) / max, more = Math.max(sat, 0.7) / sat;
    return m.map(function (v) { return Math.round(255 * Math.max(0, 1 - (1 - v / max) * more)); });
  }
  if (typeof module !== "undefined" && module.exports) { module.exports = { pick: pick, WARM: WARM }; return; }
  if (/[?&](offline|designer|preview)\b/.test(location.search)) return;

  var sent = "", busy = false, timer = 0;
  function look() {
    var C = root.CouchDesign, T = root.tv, src = C && C.photo ? C.photo() : "";
    if (busy || document.hidden || !src || src === sent || !T || !T.backgroundColour) return;
    busy = true;
    var img = new Image();
    img.onerror = function () { busy = false; };
    img.onload = function () {
      var rgb;
      try {
        var c = document.createElement("canvas"), x = c.getContext("2d");
        c.width = 32; c.height = 18;
        x.drawImage(img, 0, 0, 32, 18);
        rgb = pick(x.getImageData(0, 0, 32, 18).data);
      } catch (e) { clearInterval(timer); return; }   // this TV can't read a picture's pixels: it never will
      T.backgroundColour(rgb).then(function (j) {
        busy = false;
        if (j && j.result && j.result.ok) sent = src;
        else if (j && j.result && j.result.error === "off") clearInterval(timer);
      }, function () { busy = false; });   // the bridge was away: the next look tries again
    };
    img.src = src;
  }
  timer = setInterval(look, EVERY);
})(typeof window !== "undefined" ? window : this);
