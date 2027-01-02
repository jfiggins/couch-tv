// My teams: one tile for several teams across leagues (MLB, NFL, NHL, NBA). Live games first, then each
// team's next game, record and last result; a team out of season takes one line.
//
// Data: ESPN's public feeds (free, no key, unofficial). Each team's schedule is read at most every 6 hours.
// A league's scoreboard is only read around game time, so a quiet day asks for almost nothing.
// Adds itself to widget-web.js's loader (SOURCES), so caching, retries and "last known scores" are the
// same as every other web widget. ES5 on purpose: old Android TV WebViews. CommonJS for tests.
(function (root) {
  "use strict";
  var MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  var BASE = "https://site.api.espn.com/apis/site/v2/sports/";
  var SPORTS = { mlb: "baseball/mlb", nfl: "football/nfl", nhl: "hockey/nhl", nba: "basketball/nba" };
  var DEFAULT = ["mlb:cin", "mlb:tb", "nfl:cin", "nhl:tb"];
  var TEAM = /^(mlb|nfl|nhl|nba):[a-z]{2,5}$/;
  var SCHED = {};   // this session's schedules: { "nhl:tb": { at, t } }

  function teamsOf(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (x) { x = String(x || "").toLowerCase(); if (TEAM.test(x) && out.indexOf(x) < 0 && out.length < 8) out.push(x); });
    return out.length ? out : DEFAULT.slice();
  }
  function text(x, n) { return String(x === undefined || x === null ? "" : x).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n || 40); }
  function hex(c) { return /^#?[0-9a-f]{6}$/i.test(String(c || "")) ? "#" + String(c).replace("#", "").toLowerCase() : ""; }
  // a score is a plain string on a scoreboard and { displayValue } on a schedule
  function score(s) { return text(s && typeof s === "object" ? s.displayValue : s, 8); }

  // one event from this team's side, or null when the team is not in it
  function game(e, abbr) {
    var c = ((e && e.competitions) || [])[0] || {}, cs = c.competitors || [], us = null, them = null;
    cs.forEach(function (x) { if (String(((x || {}).team || {}).abbreviation || "").toLowerCase() === abbr) us = x; else them = x; });
    if (!us || !them) return null;
    var st = (c.status || e.status || {}).type || {}, o = them.team || {}, state = st.state === "in" || st.state === "post" ? st.state : "pre";
    var off = /postponed|cancell?ed/i.test(String(st.name || "") + " " + String(st.description || ""));
    return { id: text(e.id, 20), at: Date.parse(e.date) || 0, tbd: c.timeValid === false || e.timeValid === false || /^tbd$/i.test(st.shortDetail || ""), state: state, off: off, home: us.homeAway === "home",
      opp: text(o.shortDisplayName || o.displayName || o.abbreviation, 24), oa: text(o.abbreviation, 5).toUpperCase(),
      us: state === "pre" ? "" : score(us.score), them: state === "pre" ? "" : score(them.score), win: us.winner === true, lose: them.winner === true, detail: text(st.shortDetail || st.detail, 30) };
  }
  // a schedule, kept small: who the team is, its last result and its next few games
  function parseSchedule(j, id) {
    var t = (j && j.team) || {}, abbr = id.split(":")[1], all = ((j && j.events) || []).map(function (e) { return game(e, abbr); }).filter(Boolean);
    all.sort(function (a, b) { return a.at - b.at; });
    var past = all.filter(function (g) { return g.state === "post" && !g.off; }), next = all.filter(function (g) { return g.state !== "post" && !g.off; });
    return { id: id, name: text(t.name || t.shortDisplayName || t.displayName || abbr.toUpperCase(), 24), abbr: text(t.abbreviation || abbr, 5).toUpperCase(), colour: hex(t.color),
      record: text(t.recordSummary, 12), games: past.slice(-1).concat(next.slice(0, 6)) };
  }
  // today's scoreboard laid over the schedule's games
  function merge(t, board) {
    var abbr = t.id.split(":")[1], by = {};
    ((board && board.events) || []).forEach(function (e) { var g = game(e, abbr); if (g) by[g.id] = g; });
    var games = t.games.map(function (g) { var n = by[g.id]; delete by[g.id]; return n || g; });
    Object.keys(by).forEach(function (k) { games.push(by[k]); });
    games.sort(function (a, b) { return a.at - b.at; });
    return { id: t.id, name: t.name, abbr: t.abbr, colour: t.colour, record: t.record, games: games };
  }
  // is a game of this team on, or close enough that the scoreboard is worth asking for?
  function near(t, now) { return t.games.some(function (g) { return g.state === "in" || (g.state === "pre" && !g.off && g.at - now < 20 * MIN && now - g.at < 8 * HOUR); }); }

  // what one team shows now
  function view(t, now) {
    var live = null, next = null, last = null;
    (t.games || []).forEach(function (g) {
      if (g.off) return;
      if (g.state === "in") live = live || g;
      else if (g.state === "post") last = g;
      else if (!next && g.at > now - (g.tbd ? 20 : 5) * HOUR) next = g;
    });
    // a result more than 10 days old is history, not news
    if (last && now - last.at > 10 * DAY) last = null;
    var kind = live ? "live" : next && next.at - now < 21 * DAY ? "on" : last ? "on" : "off";
    return { t: t, kind: kind, live: live, next: next, last: last };
  }
  var RANK = { live: 0, on: 1, off: 2 };
  function order(teams, now) {
    return teams.map(function (t, i) { var v = view(t, now); v.i = i; return v; }).sort(function (a, b) {
      return RANK[a.kind] - RANK[b.kind] || (a.next ? a.next.at : 9e15) - (b.next ? b.next.at : 9e15) || a.i - b.i;
    });
  }

  // ---------------- words ----------------
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function when(g, now, h24) {
    var d = new Date(g.at), n = new Date(now), h = d.getHours(), m = ("0" + d.getMinutes()).slice(-2);
    var time = g.tbd ? "time TBD" : h24 ? h + ":" + m : ((h % 12) || 12) + ":" + m + (h < 12 ? " AM" : " PM");
    var day = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / DAY);
    if (day === 0) return g.tbd ? "Today, time TBD" : "Today " + time;
    if (day === 1) return g.tbd ? "Tomorrow, time TBD" : "Tomorrow " + time;
    if (day > 1 && day < 7) return WD[d.getDay()] + (g.tbd ? ", " : " ") + time;
    return MO[d.getMonth()] + " " + d.getDate() + (day < 21 && !g.tbd ? ", " + time : "");
  }
  function versus(g) { return (g.home ? "vs " : "at ") + g.opp; }
  function nextWords(g, now, h24) { return g ? versus(g) + ", " + when(g, now, h24) : "No game scheduled yet"; }
  function lastWords(g) {
    if (!g) return "";
    var tag = /\/(ot|so|\d+ot|\d+)$/i.exec(g.detail || ""), extra = tag ? " (" + (/^\d+$/.test(tag[1]) ? tag[1] + " inn." : tag[1].toUpperCase()) + ")" : "";
    return (g.win ? "Won " : g.lose ? "Lost " : "Tied ") + (g.win || !g.lose ? g.us + "\u2013" + g.them : g.them + "\u2013" + g.us) + (g.win ? " over " : g.lose ? " to " : " with ") + g.opp + extra;
  }
  function offWords(v, now) { return v.next ? "Opens " + when(v.next, now) + " " + versus(v.next) : "Season over"; }

  // ---------------- the source, for widget-web.js's loader ----------------
  // a baseball schedule is a big file: the loader's own 15 seconds is too short on slow internet, so a
  // schedule gets 90. Without fetch or AbortController (an old TV, the tests) it goes the loader's way.
  function schedule(h, url) {
    if (!root.document || !root.fetch || !root.AbortController) return h.json(url);
    var ac = new root.AbortController(), tm = setTimeout(function () { ac.abort(); }, 90000);
    return root.fetch(url, { signal: ac.signal }).then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .then(function (j) { clearTimeout(tm); return j; }, function (e) { clearTimeout(tm); throw e; });
  }
  var SOURCE = {
    key: function (w) { return teamsOf((w.opts || {}).teams).join(","); },
    // every minute while a game is on, every 3 while a team is missing, every 5 near a game, else every 30
    every: function (v, t) {
      var ts = (v && v.teams) || [];
      return ts.some(function (x) { return x.games.some(function (g) { return g.state === "in"; }); }) ? MIN : v && v.missing && v.missing.length ? 3 * MIN : ts.some(function (x) { return near(x, t); }) ? 5 * MIN : 30 * MIN;
    },
    get: function (h, key) {
      var now = h.now ? h.now() : Date.now(), ids = teamsOf(key.split(",")), chain = Promise.resolve();
      // one at a time: a slow TV reads one big schedule before the next
      ids.forEach(function (id) {
        var kept = SCHED[id], p = id.split(":");
        if (kept && now - kept.at < 6 * HOUR && !kept.t.games.some(function (g) { return g.state === "pre" && now - g.at > 8 * HOUR; })) return;
        chain = chain.then(function () {
          return schedule(h, BASE + SPORTS[p[0]] + "/teams/" + p[1] + "/schedule").then(function (j) { SCHED[id] = { at: now, t: parseSchedule(j, id) }; }, function () { /* one team failing never hides the rest */ });
        });
      });
      return chain.then(function () {
        var teams = ids.map(function (id) { return SCHED[id] && SCHED[id].t; }).filter(Boolean);
        if (!teams.length) throw new Error("failed");
        var leagues = [];
        teams.forEach(function (t) { var l = t.id.split(":")[0]; if (near(t, now) && leagues.indexOf(l) < 0) leagues.push(l); });
        return Promise.all(leagues.map(function (l) { return h.json(BASE + SPORTS[l] + "/scoreboard").then(function (b) { return { l: l, b: b }; }, function () { return null; }); })).then(function (boards) {
          boards.forEach(function (x) {
            if (!x) return;
            teams = teams.map(function (t) { if (t.id.split(":")[0] !== x.l) return t; t = merge(t, x.b); if (SCHED[t.id]) SCHED[t.id].t = t; return t; });
          });
          return { teams: teams, missing: ids.filter(function (id) { return !teams.some(function (t) { return t.id === id; }); }) };
        });
      });
    }
  };

  // ---------------- drawing ----------------
  function sample(now) {
    var g = function (id, days, state, home, opp, us, them, detail) { return { id: id, at: now + days * DAY, state: state, home: home, opp: opp, us: us, them: them, win: +us > +them, lose: +us < +them, detail: detail }; };
    return [{ id: "nhl:tb", name: "Lightning", abbr: "TB", colour: "#003e7e", record: "20-14-6", games: [g("1", 0, "in", true, "Canadiens", "3", "2", "8:14 - 2nd")] },
      { id: "nfl:cin", name: "Bengals", abbr: "CIN", colour: "#fb4f14", record: "10-5", games: [g("2", -6, "post", true, "Browns", "27", "20", "Final"), g("3", 1, "pre", true, "Ravens", "", "", "")] },
      { id: "mlb:cin", name: "Reds", abbr: "CIN", colour: "#c6011f", record: "", games: [g("4", 85, "pre", true, "Cardinals", "", "", "")] },
      { id: "mlb:tb", name: "Rays", abbr: "TB", colour: "#092c5c", record: "", games: [g("5", 85, "pre", false, "Yankees", "", "", "")] }];
  }
  // A team's logo, from ESPN's picture server at a small size (the full ones are 500 px). Its "dark" set is made
  // for a dark card. The team's letters on its colour show until the logo is here, and stay if it can't be read.
  var HAVE = {};   // logos already loaded, so a redraw never flashes the letters
  function logoUrl(id, onDark) { var x = id.split(":"); return "https://a.espncdn.com/combiner/i?img=/i/teamlogos/" + x[0] + "/" + (onDark ? "500-dark" : "500") + "/" + x[1] + ".png&w=200&h=200"; }
  function badge(E, t, size, letters, margin, onDark) {
    var px = function (n) { return Math.round(n) + "px"; }, col = t.colour || "#3a3f4a", url = logoUrl(t.id, onDark);
    var plate = E("div", "", "position:absolute;left:0;top:0;width:100%;height:100%;border-radius:" + px(size * 0.28) + ";background:" + col + ";color:" + root.CouchWidgets.autoInk(col) +
      ";display:flex;align-items:center;justify-content:center;font-weight:800;font-size:" + px(letters) + ";box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.22)", [t.abbr]);
    var img = root.document.createElement("img"), box = E("div", "", "position:relative;flex:none;width:" + px(size) + ";height:" + px(size) + ";margin:" + margin, [plate, img]);
    // "" and not "visible", which would show through a page still hidden for its fade in
    var show = function () { HAVE[url] = true; img.style.visibility = ""; plate.style.display = "none"; };
    img.alt = ""; img.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;object-fit:contain;visibility:hidden";
    img.onload = show; img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); plate.style.display = "flex"; };
    if (HAVE[url]) show();
    img.src = url;
    return box;
  }
  // light words mean a dark card
  function darkCard(sh, env) {
    var own = sh && sh.root && sh.root.style.getPropertyValue("--ink"), c = own ? sh.ink : (env.look || {}).ink;
    if (typeof c === "string") { c = /^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map(function (i) { return parseInt(c.substr(i, 2), 16); }) : null; }
    return !c || c[0] + c[1] + c[2] > 384;
  }
  // one line for sure: a long opponent goes by its letters
  function shortLast(g) {
    var w = lastWords(g);
    return w.length > 26 && g.oa ? w.replace(g.opp, g.oa) : w;
  }
  function drawTall(box, list, c) {
    var E = c.K.E, s = c.K.clamp(c.W / 400, 0.85, 1.15), SUB = c.SUB;
    var f = function (n) { return Math.max(22, Math.round(n * s)) + "px"; }, p = function (n) { return Math.round(n * s) + "px"; };
    var line = function (size, css, kids) { return E("div", "", "font-size:" + f(size) + ";line-height:1.22;" + css, kids); };
    var rows = list.map(function (v) {
      var t = v.t, g = v.live, n = v.next, lines;
      if (v.gone) lines = [line(24, SUB, ["Couldn't load, trying again"])];
      else if (g) lines = [line(24, "font-weight:650", [E("span", "", c.PILL + "margin-right:" + p(10), ["Live"]), g.detail || ""]), line(24, SUB, [versus(g)])];
      else if (v.kind === "off" && !c.even) lines = [line(23, SUB, [offWords(v, c.now)])];
      else if (v.kind === "off") lines = n ? [line(25, "font-weight:600", [versus(n)]), line(24, SUB, ["Opens " + when(n, c.now, c.h24)])] : [line(24, SUB, ["Season over"])];
      else lines = (n ? [line(25, "font-weight:600", [versus(n)]), line(24, "font-weight:600", [when(n, c.now, c.h24)])] : [line(24, "", ["No game scheduled yet"])])
        .concat(v.last && c.last ? [line(23, SUB, [c.even ? lastWords(v.last) : shortLast(v.last)])] : []);
      var size = v.kind === "off" && !c.even ? 50 : 64, grow = c.even ? 1 : v.kind === "off" ? 72 : v.last && c.last && !g ? 136 : 108;
      return E("div", "", "display:flex;align-items:center;flex:" + grow + " 1 0;min-height:0;border-top:1.5px solid rgba(255,255,255,.14)", [
        badge(E, t, size * s, size * 0.36 * s, "0 " + p((64 - size) / 2), c.dark),
        E("div", "", "flex:1;min-width:0;margin-left:" + p(16), [E("div", "", "display:flex;align-items:baseline", [line(31, "font-weight:740;min-width:0", [t.name]),
          t.record && v.kind === "on" ? line(23, SUB + "flex:none;margin-left:" + p(12) + ";font-weight:600", [t.record]) : null])].concat(lines)),
        g ? E("div", "", "flex:none;margin-left:" + p(12) + ";font-size:" + f(42) + ";font-weight:800;font-variant-numeric:tabular-nums", [g.us + "\u2013" + g.them]) : null]);
    });
    if (!c.head) rows[0].style.borderTop = "0";
    else rows.unshift(E("div", "", "display:flex;align-items:center;justify-content:space-between;flex:none;height:52px", [
      E("span", "", SUB + "font-size:" + f(25) + ";font-weight:680", [c.title]), c.note ? E("span", "", SUB + "font-size:" + f(22), [c.note]) : null]));
    c.K.add(box, E("div", "", "height:100%;box-sizing:border-box;padding:0 8px;display:flex;flex-direction:column;text-align:left", rows));
  }
  function draw(box, o, b, env, sh) {
    var K = root.CouchWidgets.kit, E = K.E, now = Date.now(), opts = o.opts || {}, key = teamsOf(opts.teams).join(",");
    var web = (K.dataOf(env) || {}).web, rec = web && web.myteams && web.myteams[key];
    // the designer shows the real scores once they are here, and a sample until then
    var teams = rec && rec.ok ? rec.v.teams : env.demo ? sample(now) : null, isSample = !(rec && rec.ok) && !!env.demo;
    var ONE = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;", SUB = "color:var(--sub);", PILL = "display:inline-block;background:#d92d27;color:#fff;font-weight:750;line-height:1.25;padding:0 .45em;border-radius:.35em;";
    if (!teams) { K.empty(box, b, "tv", rec ? "Scores can't be read right now" : "Getting scores", rec ? "Trying again in a few minutes" : "They show here in a moment"); return; }
    // a team that could not be read says so, instead of quietly going missing
    var list = order(teams, now).concat(((rec && rec.ok && rec.v.missing) || []).map(function (id) { var x = id.split(":"); return { kind: "off", gone: true, t: { id: id, name: x[1].toUpperCase() + " (" + x[0].toUpperCase() + ")", abbr: x[1].toUpperCase(), colour: "" } }; })), PAD = b.w >= 380 ? 16 : 6, W = b.w - K.ed(b) - 2 * PAD, H = b.h - K.ed(b) - 12, live = list.some(function (v) { return v.kind === "live"; });
    // no heading unless the layout gives the tile a title, or there is something to say about the scores
    var title = opts.label || "", say = isSample ? "Sample" : rec && rec.stale ? "Not updated lately" : "", dark = darkCard(sh, env);
    var head = b.h >= 260 && !!(title || say), showLast = true, need = function () { return (head ? 52 : 0) + list.reduce(function (n, v) { return n + (v.kind === "off" ? 58 : showLast && v.last && v.kind !== "live" ? 136 : 104); }, 0); };
    if (need() > H * 1.12) showLast = false;
    var s = K.clamp(Math.min(H / need(), W / 520), 0.8, 1.45), f = function (n) { return Math.max(22, Math.round(n * s)) + "px"; }, p = function (n) { return Math.round(n * s) + "px"; };
    // a small box: as many teams as fit, the ones that matter most first
    var used = head ? 52 * s : 0, shown = list.filter(function (v) { used += (v.kind === "off" ? 58 : showLast && v.last && v.kind !== "live" ? 136 : 104) * s; return used <= H + 12; });
    if (!shown.length) shown = list.slice(0, 1);
    var narrow = W < 380;
    // a slim card: full rows spread from the heading to the bottom, with who and when on lines of their own.
    // With less height a team out of season takes two lines, and then the last results go
    var ons = list.filter(function (v) { return v.kind !== "off"; }).length, offs = list.length - ons, room = H - (head ? 52 : 0);
    if (b.h >= 260 && W < 480 && room >= 108 * ons + 72 * offs) {
      drawTall(box, list, { K: K, W: W + 16, even: room >= 150 * list.length, last: room >= 136 * ons + 72 * offs, now: now, h24: env.clock24, SUB: SUB, PILL: PILL, title: title, note: say, head: head, dark: dark });
      return;
    }
    var kids = shown.map(function (v) {
      var t = v.t, off = v.kind === "off", size = off ? 42 : 64;
      var logo = badge(E, t, size * s, (off ? 16 : 23) * s, "0", dark);
      if (off) return E("div", "", "display:flex;align-items:center;flex:none;height:" + p(58), [logo,
        E("div", "", ONE + "margin-left:" + p(16) + ";font-size:" + f(24), [E("b", "", "font-weight:700", [t.name]), E("span", "", SUB, ["  " + (v.gone ? "Couldn't load, trying again" : offWords(v, now))])])]);
      var top = E("div", "", "display:flex;align-items:baseline;min-width:0", [E("span", "", ONE + "font-size:" + f(31) + ";font-weight:740;line-height:1.2", [t.name]),
        t.record && !narrow ? E("span", "", SUB + "flex:none;margin-left:" + p(12) + ";font-size:" + f(23) + ";font-weight:600", [t.record]) : null]);
      var g = v.live, lines = g ? [E("div", "", ONE + "font-size:" + f(24) + ";font-weight:650", [E("span", "", PILL + "margin-right:" + p(10), ["Live"]), g.detail || ""])]
        : [E("div", "", ONE + "font-size:" + f(25) + ";font-weight:600", [nextWords(v.next, now, env.clock24)]), showLast && v.last ? E("div", "", ONE + SUB + "font-size:" + f(23), [lastWords(v.last)]) : null];
      var right = g ? E("div", "", "flex:none;text-align:right;margin-left:" + p(14), [E("div", "", "font-size:" + f(42) + ";font-weight:800;line-height:1.05;font-variant-numeric:tabular-nums", [g.us + "\u2013" + g.them]),
        E("div", "", SUB + "font-size:" + f(22) + ";font-weight:600", [versus(g)])]) : null;
      return E("div", "", "display:flex;align-items:center;flex:none;height:" + p(showLast && v.last && !g ? 136 : 104) + ";border-top:1.5px solid rgba(255,255,255,.1)", [logo,
        E("div", "", "flex:1;min-width:0;margin-left:" + p(18), [top].concat(lines)), right]);
    });
    if (kids[0] && !head) kids[0].style.borderTop = "0";
    var note = live && !isSample ? E("span", "", PILL + "font-size:" + f(22), ["Live now"]) : say ? E("span", "", SUB + "font-size:" + f(22), [say]) : null;
    if (head) kids.unshift(E("div", "", "display:flex;align-items:center;justify-content:space-between;flex:none;height:" + p(52), [E("span", "", ONE + SUB + "font-size:" + f(25) + ";font-weight:680", [title]), note]));
    K.add(box, E("div", "", "height:100%;box-sizing:border-box;padding:6px " + PAD + "px;display:flex;flex-direction:column;justify-content:center;text-align:left", kids));
  }

  var API = { DEFAULT: DEFAULT, teamsOf: teamsOf, parseSchedule: parseSchedule, merge: merge, near: near, view: view, order: order, when: when, nextWords: nextWords, lastWords: lastWords, offWords: offWords, SOURCE: SOURCE };
  root.CouchMyTeams = API;
  if (root.CouchWidgetWeb && root.CouchWidgetWeb.SOURCES) root.CouchWidgetWeb.SOURCES.myteams = SOURCE;
  if (root.CouchWidgets && root.CouchWidgets.define) root.CouchWidgets.define("myteams", draw);
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
