// Sleep timer: a tile that says when the TV turns itself off. OK opens the choices the phone remote has.
// The timer itself is the bridge's (/api/sleep), the same one the phone sets, so each always shows the other's.
// ES5 on purpose: old Android TV WebViews.
(function (root) {
  "use strict";
  var CHOICES = [0, 15, 30, 45, 60, 90], MIN = 60000;   // the phone remote's (remote/src/Sheets.jsx); 0 is off
  function endsOf(env, now) { var s = (env.data || {}).sleep || {}; return s.ends > now ? s.ends : null; }
  function left(ends, now) { return ends ? Math.max(1, Math.ceil((ends - now) / MIN)) : 0; }

  function draw(box, o, b, env) {
    var K = root.CouchWidgets.kit, E = K.E, sample = env.demo ? Date.now() + 30 * MIN : null, was = null;
    var W = b.w - K.ed(b) - 16, H = b.h - K.ed(b), wide = b.w >= b.h * 1.8, name = (o.opts || {}).label || "Sleep timer";
    var at = E("div", "", "height:100%"), ONE = "max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    box.setAttribute("data-act", "detail"); box.setAttribute("data-arg", "sleep"); box.setAttribute("data-name", name);
    K.add(box, at);
    function paint() {
      var now = Date.now(), ends = sample || endsOf(env, now), m = left(ends, now), key = ends + "|" + m;
      if (key === was) return;
      was = key;
      var big = m ? K.tl("{n} min", { n: m }) : K.wl("Off"), sub = m ? K.tl(W < 250 ? "at {time}" : "Turns off at {time}", { time: K.clockAt(new Date(ends), env.clock24) }) : K.wl("OK to set");
      var ink = m ? "var(--ink)" : "var(--sub)", room = wide ? W * 0.62 : W, lines = H >= 150 ? 2 : 1;
      var fs = K.clamp(Math.min(room / (Math.max(3, big.length) * 0.6), H * (wide ? 0.4 : 0.32)), 28, 120), s = K.clamp(H * (wide ? 0.5 : 0.22), 30, 110);
      var words = [E("div", "", ONE + "font-size:24px;font-weight:680;color:var(--sub)", [name]), E("div", "", ONE + "font-size:" + K.px(fs) + ";font-weight:740;line-height:1.1;color:" + ink, [big])];
      if (lines > 1) words.push(E("div", "", ONE + "margin-top:4px;font-size:24px;font-weight:600;color:var(--sub)", [sub]));
      while (at.firstChild) at.removeChild(at.firstChild);
      var moon = H >= 190 || wide ? K.ic("sleep-timer", s, m ? "#8e8cff" : "currentColor") : null;
      K.add(at, E("div", wide ? "cw-row" : "cw-col", "height:100%;align-items:center;justify-content:center;text-align:" + (wide ? "left" : "center"),
        [moon, E("div", "", "min-width:0;max-width:100%;" + (moon ? (wide ? "margin-left:20px" : "margin-top:6px") : ""), words)]));
    }
    paint();
    if (!sample) K.live(box, 1000, paint);
  }

  // what OK opens: how long is left, and the choices. A choice closes it; one the bridge refused stays, and says why
  function layer(o, env, P) {
    var K = root.CouchWidgets.kit, E = K.E, now = Date.now(), ends = env.demo ? null : endsOf(env, now), busy = false;
    var big = E("div", "cwd-huge", "font-size:150px"), sub = E("div", "cwd-mid", "margin-top:20px;opacity:.75");
    P.body.appendChild(P.head("sleep-timer", "Sleep timer", "Pauses what is playing, then turns the TV off", "#5e5ce6"));
    P.tick(function () {
      var t = Date.now(), m = ends > t ? left(ends, t) : 0;
      big.textContent = m ? K.tl("{n} min", { n: m }) : K.wl("Off");
      sub.textContent = m ? K.tl("Turns off at {time}", { time: K.clockAt(new Date(ends), env.clock24) }) : K.wl("No sleep timer is set");
    });
    var row = E("div", "cwd-row", "justify-content:center;margin-top:70px", CHOICES.map(function (c, i) {
      return P.stop(E("div", "cwd-tile", "width:236px;height:180px" + (i ? ";margin-left:28px" : ""), c ? [E("div", "cwd-big", "", [String(c)]), E("div", "cwd-small", "", ["minutes"])] : [E("div", "cwd-big", "", ["Off"])]), function () {
        if (P.studio() || busy || !P.api.sleep) return;
        busy = true;
        P.api.sleep(c).then(function (r) { busy = false; if (r && r.ok) P.close(); else P.msg((r && r.error) || "That did not work. Try again."); });
      }, c ? c + " minutes" : "Off");
    }));
    P.body.appendChild(E("div", "cwd-col cwd-grow cwd-center", "text-align:center", [big, sub, row]));
    return ends > now ? 0 : 2;   // the remote starts on Off with a timer running, else on 30 minutes
  }

  root.CouchSleepTimer = { CHOICES: CHOICES, left: left, endsOf: endsOf };
  if (root.CouchWidgets && root.CouchWidgets.define) root.CouchWidgets.define("sleeptimer", draw);
  if (root.CouchDetail && root.CouchDetail.define) root.CouchDetail.define("sleeptimer", "sleep", "Sleep timer", layer);
  if (typeof module !== "undefined" && module.exports) module.exports = root.CouchSleepTimer;
})(typeof window !== "undefined" ? window : this);
