// Send to TV, the TV's side: asks the bridge every few seconds which layout it should be showing
// (designer/bridge_routes.py) and loads the page again when a new one was sent. The same answer says when
// the smart home devices, this TV's guest mode or its sleep timer were changed from a phone. Does nothing in the
// designer's preview, in the copy the TV shows with the bridge off, or on a bridge without the add-on.
(function () {
  "use strict";
  var Q = location.search, EVERY = 4000, timer = 0, home, guest, sleep;
  if (/[?&](offline|designer|mock)=/.test(Q) || !/^\/tv\//.test(location.pathname)) return;
  var have = String((window.COUCH_CONFIG && window.COUCH_CONFIG.design || {}).sent || ""), tv = (/[?&]tv=([a-z0-9-]+)/.exec(Q) || [])[1];
  // Apps changed with the remote win over the layout's (design.js, "couchtv.design.appedits"). When a sent
  // layout changes a dock's own apps, that is the newer choice, so the remote's list for that dock goes.
  // Not when it is the list this TV told the bridge (told, below): the TV may have apps a layout can't name.
  // This file loads before design.js, which reads the remote's lists as it starts.
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  try {
    var now = {}, said = read("own.told") || {}, was = JSON.parse(localStorage.getItem("own.apps") || "null"), edits = JSON.parse(localStorage.getItem("couchtv.design.appedits") || "null");
    (window.COUCH_CONFIG.design.objects || []).forEach(function (o) { if (o && o.opts && o.opts.apps) now[o.id + "|" + o.kind] = o.opts.apps.join(); });
    if (was && edits) {
      Object.keys(edits).forEach(function (k) { if (k in now && k in was && now[k] !== was[k] && now[k] !== String(said[k])) delete edits[k]; });
      localStorage.setItem("couchtv.design.appedits", JSON.stringify(edits));
    }
    localStorage.setItem("own.apps", JSON.stringify(now));
  } catch (e) {}
  function tried(v) { try { if (v === undefined) return sessionStorage.getItem("own.tried"); sessionStorage.setItem("own.tried", v); } catch (e) {} return null; }
  // what the remote changed, in the names layouts use, so the designer opens with the dock as it is here
  function told() {
    var A = window.CouchApps, edits = read("couchtv.design.appedits") || {}, out = {};
    if (!A) return "";   // still loading
    Object.keys(edits).forEach(function (k) { out[k] = edits[k].map(function (p) { return p === "tvsettings" || A.get(p) ? p : A.idOf(p); }).filter(Boolean); });
    out = JSON.stringify(out);
    try { localStorage.setItem("own.told", out); } catch (e) {}
    return "&apps=" + encodeURIComponent(out);
  }
  function ask() {
    if (document.hidden) return;
    var x = new XMLHttpRequest();
    x.open("GET", "/own/design?have=" + have + (tv ? "&tv=" + tv : "") + told());
    x.timeout = EVERY;
    x.onload = function () {
      var sent, r;
      try { r = JSON.parse(x.responseText); sent = r.sent; } catch (e) { clearInterval(timer); return; }   // no add-on here
      // Home Assistant was set up or changed from a phone: read the list again
      if (home !== undefined && home !== r.home && window.smartHome) window.smartHome.phoneChanged();
      home = r.home;
      // guest mode was switched on or off for this TV from a phone
      if (guest !== undefined && guest !== r.guest && window.tv && window.tv.guestMode) window.tv.guestMode();
      guest = r.guest;
      // the sleep timer was set, changed or ran out
      if (sleep !== undefined && sleep !== r.sleep && window.tv && window.tv.sleepTimer) window.tv.sleepTimer();
      sleep = r.sleep;
      if (!sent || sent === have || tried() === sent) return;   // one reload for each layout, never a loop
      tried(sent);
      location.reload();
    };
    x.send();
  }
  timer = setInterval(ask, EVERY);
  ask();
})();
