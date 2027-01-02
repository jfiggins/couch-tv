// The layout designer. The preview is the TV's own home page (/tv/index.html?designer=1) in a frame, fed
// with postMessage, so what shows here is what the TV draws. Positions are pixels of a 1920 x 1080 screen.
(function () {
  "use strict";
  const $ = id => document.getElementById(id), W = 1920, H = 1080, GRID = 20;
  const frame = $("frame"), over = $("over"), props = $("props");
  let design = { v: 1, objects: [] }, name = "", sel = null, ready = false, seq = 0, scale = 1, dirty = false, remote = false;
  let undo = [], redo = [], last = "", savedAs = "", backgrounds = [], onTv = "";   // onTv: the layout the TV has, as last heard
  let tvs = [], tvId = "", busy = false, want = "";   // tvId: the TV being designed for. busy: sending, or changing TV
  let seen = "", told = "";   // seen: which send of the TV's layout this page started from. told: the newer one it has said so about

  // what can be added, with a size to start at
  const PALETTE = [
    ["Apps", [["dock", "App dock", 1400, 160], ["appgrid", "App grid", 600, 420], ["keeprow", "Keep watching", 1100, 260]]],
    ["Home Assistant", [["controls", "Lights and switches", 560, 440], ["scenes", "Scenes", 560, 300], ["aircon", "Thermostat", 360, 360], ["camera", "Camera", 560, 320], ["doorbell", "Doorbell", 560, 320], ["sensor", "Sensor", 300, 200], ["energy", "Energy", 480, 300]]],
    ["Sports", [["myteams", "My teams", 620, 460]]],
    ["Weather", [["weather", "Weather", 380, 240], ["hourly", "Next few hours", 760, 240], ["week", "Next 7 days", 760, 300]]],
    ["Time", [["clock", "Clock", 560, 200], ["analog", "Analog clock", 320, 320], ["date", "Date", 480, 120], ["month", "Month", 420, 380], ["countdown", "Countdown", 360, 240], ["sleeptimer", "Sleep timer", 360, 240], ["agenda", "Calendar", 480, 400]]],
    ["Photos and more", [["slideshow", "Slideshow", 720, 405], ["nowplaying", "Now playing", 560, 220], ["stocks", "Stocks", 480, 360], ["note", "Family note", 400, 260], ["card", "Text card", 400, 200]]]
  ];
  const NAMES = {}; PALETTE.forEach(g => g[1].forEach(k => { NAMES[k[0]] = k[1]; }));
  const nameOf = o => (o.opts && o.opts.label) || NAMES[o.kind] || o.kind || o.type;

  // the settings shown for a tile: only the ones the TV's own rules (wopts) allow for its kind
  const FIELDS = {
    look: ["Clock style", { "": "Plain", tall: "Tall and thin", glass: "Glass (shows the scene)" }],
    label: ["Title", "text"], text: ["Text", "text"], sub: ["Second line", "text"], caption: ["Caption", "text"],
    format: ["Time format", { "": "Automatic", "12h": "12 hour", "24h": "24 hour" }], date: ["Date", { "": "Automatic", long: "Long", short: "Short" }], ampm: ["Show AM/PM", "bool"], seconds: ["Show seconds", "bool"],
    align: ["Align", { "": "Automatic", left: "Left", center: "Center", right: "Right" }], place: ["Show the town", "bool"], hilo: ["Show high and low", "bool"], names: ["Show app names", "bool"],
    more: ["Show the All apps button", "bool", true], cols: ["Columns", "num", 1, 6], shows: ["How many shows", "num", 1, 5], month: ["Month", "num", 1, 12], day: ["Day", "num", 1, 31], seconds_each: ["Seconds per photo", "num", 5, 600],
    wstart: ["Week starts on", { sun: "Sunday", mon: "Monday" }],
    from: ["Songs from", { "": "Any app", spotify: "Only Spotify" }], idle: ["When nothing is playing", { "": "Say so", hide: "Hide the tile" }], cover: ["Show the cover", "bool", true]
  };

  // ---------- small helpers ----------
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => { if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k in e && k !== "list") e[k] = v; else e.setAttribute(k, v); });
    e.append(...kids.filter(k => k != null)); return e;
  }
  const clone = x => JSON.parse(JSON.stringify(x)), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const obj = id => design.objects.find(o => o.id === id), tv = () => frame.contentWindow;
  function say(t, bad) { $("status").textContent = t; $("status").style.color = bad ? "var(--bad)" : ""; }
  // the bridge's /bridge/shim.js adds its password to these, and asks for it when it is missing
  async function api(path, opts) {
    const r = await fetch("/api/own/" + path, opts).catch(() => { throw new Error("Can't reach the bridge. Are you on your home network?"); }), j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong"), { status: r.status }); return j;
  }

  // ---------- which TV ----------
  // with one TV none of this shows. With more, the picker opens what that TV has, and Send names it
  const PICKED = "tv.tv";   // the TV picked in the phone remote (remote/src/App.jsx); empty is the default one
  const known = id => tvs.some(t => t.id === id), many = () => tvs.length > 1;
  const nameTv = id => { const t = many() && tvs.find(x => x.id === (id || tvId)); return t ? t.name : "the TV"; };
  const q = (id, more) => "design?" + new URLSearchParams(Object.assign(id ? { tv: id } : {}, more));
  const has = id => api(q(id));   // { design, sent }
  function drawTvs() {
    const s = $("which"), b = $("send");
    document.body.classList.toggle("many", many()); s.hidden = !many(); s.disabled = b.disabled = busy;
    s.replaceChildren(...tvs.map(t => el("option", { value: t.id }, t.name))); s.value = tvId;
    if (many()) { b.replaceChildren("Send", el("span", { className: "to" }, " to " + nameTv())); b.title = "Send to " + nameTv(); }
  }
  async function useTv(id) {
    if (busy || id === tvId || !known(id) || (dirty && !await ask("Leave without saving your changes?", "Leave them"))) { drawTvs(); return; }
    busy = true; drawTvs();
    try {
      const r = await has(id), d = r.design, first = d || await starter(FIRST);
      tvId = id; seen = r.sent; load(first, ""); onTv = d ? last : ""; await menu();
      say(d ? "" : nameTv() + " has no layout yet. Start from this one, or open another TV's from the list.");
    } catch (e) { say(e.message, true); } finally { busy = false; drawTvs(); follow(); }
  }
  // another TV was picked in the remote: go there too, but never away from unsaved changes
  function follow() { const id = want; if (busy || !id) return; want = ""; if (!dirty) useTv(id); }
  window.addEventListener("storage", e => { if (e.key === PICKED && tvs.length) { want = e.newValue || tvs[0].id; follow(); } });

  // ---------- the TV's layout was changed somewhere else ----------
  // this page stays loaded for days as a tab of the phone app, so it asks every few seconds while it can be seen. The new
  // layout is opened when the TV's own was here with nothing changed; else it only says so, and Send asks first
  let asking = false, syncs = 0, held = false;   // held: a tile is being dragged
  async function sync() {
    const off = () => busy || held || remote || document.hidden || document.querySelector("dialog") || props.contains(document.activeElement);   // or a setting is being typed
    if (asking || off()) return;
    asking = true;
    const id = tvId;
    try {
      const r = await api(q(id, { have: seen }));
      if (id !== tvId || off() || r.sent === seen || r.sent === told || !r.design) return;
      if (!dirty && last === onTv) {
        seen = r.sent; load(r.design, ""); onTv = last; await menu(); say("This is the newest layout. It was changed somewhere else.");
      } else { told = r.sent; say(nameTv() + "\u2019s layout was changed somewhere else. To see it, pick \u201cWhat's on " + nameTv() + " now\u201d from the list.", true); }
    } catch (e) { if (e.status === 401) clearInterval(syncs); } finally { asking = false; }
  }
  document.addEventListener("visibilitychange", sync);

  // ---------- the preview ----------
  let sendTimer = 0;
  function send() {
    if (!ready || sendTimer) return;
    sendTimer = setTimeout(() => { sendTimer = 0; tv().postMessage({ type: "couchtv:design", design: preview(), seq: ++seq }, location.origin); }, 60);
  }
  function check() {
    if (!ready) return;
    const D = tv().CouchDesign, notes = D.check(design).notes.slice(), load = D.cost(design).reduce((n, c) => n + c[1], 0);
    $("load").value = load; $("loadn").textContent = load < 45 ? "Light" : load < 70 ? "Medium" : "Heavy";
    const o = design.objects.filter(x => x.w);
    o.forEach((a, i) => o.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) notes.push(nameOf(a) + " and " + nameOf(b) + " overlap."); }));
    if (!o.some(x => ["dock", "appgrid", "app", "folder"].includes(x.kind))) notes.push("There are no apps on this layout, so nothing can be opened from it.");
    $("notes").replaceChildren(...notes.map(n => el("li", {}, n)));
  }
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || e.source !== tv()) return;
    const m = e.data || {};
    if (m.type === "couchtv:ready") { ready = true; $("wait").hidden = true; $("wait").style.display = "none"; tv().postMessage({ type: "couchtv:demo", on: true }, location.origin); send(); setTimeout(check, 200); drawProps(); }
    // the TV stays black while its pictures load; an editor should not
    if (m.type === "couchtv:applied") tv().document.documentElement.classList.remove("home-wait");
    if (m.type === "couchtv:open" && remote) say("On the TV, OK would open " + (m.name || "this") + ".");
    if (m.type === "couchtv:exit-remote") setRemote(false);
  });
  function fit() { scale = $("tv").clientWidth / W; frame.style.transform = "scale(" + scale + ")"; drawBoxes(); }
  new ResizeObserver(fit).observe($("tv"));

  // ---------- changes and undo ----------
  // unsaved changes are also kept on this device: a phone may close the page at any time
  const DRAFT = "own.designer.draft"; let draftTimer = 0, kept = true;
  function draft() {
    clearTimeout(draftTimer); draftTimer = 0;
    try { if (dirty) localStorage.setItem(DRAFT, JSON.stringify({ name, design, tv: tvId, seen })); else localStorage.removeItem(DRAFT); kept = true; } catch (e) { kept = false; }
  }
  window.addEventListener("pagehide", draft);
  document.addEventListener("visibilitychange", () => { if (document.hidden) draft(); });
  function changed(opts) {   // opts.live: still dragging, so no undo step yet
    send(); drawBoxes();
    if (opts && opts.live) return;
    const now = JSON.stringify(design);
    if (now !== last) { undo.push(last); if (undo.length > 100) undo.shift(); redo = []; last = now; dirty = last !== savedAs; }
    buttons(); check();
    if (!(opts && opts.keepProps)) drawProps();
  }
  function step(from, to) { if (!from.length) return; to.push(last); last = from.pop(); design = JSON.parse(last); if (!obj(sel)) sel = null; dirty = last !== savedAs; send(); drawBoxes(); drawProps(); check(); buttons(); }
  function buttons() { clearTimeout(draftTimer); draftTimer = setTimeout(draft, 400); $("undo").disabled = !undo.length; $("redo").disabled = !redo.length; $("save").textContent = dirty ? "Save*" : "Save"; $("del").disabled = !name; if (!name && $("layouts").options.length) $("layouts").options[0].textContent = last === onTv ? "On " + nameTv() + " now" : "Not saved yet"; document.body.classList.toggle("picked", !!sel); }
  function load(d, n) {
    design = Object.assign({ v: 1 }, d); design.objects = design.objects || [];
    name = n || ""; sel = null; undo = []; redo = []; last = savedAs = JSON.stringify(design); dirty = false; send(); drawBoxes(); drawProps(); check(); buttons();
  }

  // ---------- boxes over the preview: pick, move, resize ----------
  function drawBoxes() {
    over.replaceChildren(...design.objects.filter(o => o.w).map(o => {
      const b = el("div", { className: "box" + (o.id === sel ? " sel" : "") + (o.y * scale < 22 ? (( o.y + o.h) * scale > $("tv").clientHeight - 22 ? " tight" : " low") : "") }, el("span", { className: "tag" }, nameOf(o)),
        ...["nw", "ne", "sw", "se"].map(c => { const h = el("span", { className: "h " + c }); h.dataset.c = c; return h; }));
      Object.assign(b.style, { left: o.x * scale + "px", top: o.y * scale + "px", width: o.w * scale + "px", height: o.h * scale + "px" });
      b.dataset.id = o.id; return b;
    }));
  }
  function guides(list) { over.querySelectorAll(".guide").forEach(g => g.remove()); list.forEach(([dir, at]) => { const g = el("div", { className: "guide " + (dir === "x" ? "v" : "h1") }); g.style[dir === "x" ? "left" : "top"] = at * scale + "px"; over.append(g); }); }
  // snap to the other tiles' edges and middles and the screen's, else to the grid
  function snap(axis, edges, id) {
    const size = axis === "x" ? "w" : "h", full = axis === "x" ? W : H, marks = [60, full / 2, full - 60, 80, full - 80];
    design.objects.forEach(o => { if (o.id !== id && o.w) marks.push(o[axis], o[axis] + o[size], o[axis] + o[size] / 2); });
    let best = null;
    edges.forEach(e => marks.forEach(m => { const d = m - e; if (Math.abs(d) <= 10 && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, m }; }));
    return best || { d: Math.round(edges[0] / GRID) * GRID - edges[0] };
  }
  over.addEventListener("pointerdown", e => {
    if (remote || e.button) return;
    const b = e.target.closest(".box"), corner = e.target.dataset.c;
    sel = b ? b.dataset.id : null; adding(false); drawBoxes(); drawProps(); buttons();
    if (!b) return;
    const o = obj(sel), s = { x: o.x, y: o.y, w: o.w, h: o.h }, px = e.clientX, py = e.clientY; let moved = false;
    over.setPointerCapture(e.pointerId); held = true;
    const move = ev => {
      let dx = (ev.clientX - px) / scale, dy = (ev.clientY - py) / scale; const g = [];
      if (!moved && Math.hypot(dx, dy) * scale < 4) return;
      moved = true;
      if (!corner) {
        o.x = s.x + dx; o.y = s.y + dy;
        if (!ev.altKey) { const a = snap("x", [o.x, o.x + o.w, o.x + o.w / 2], o.id), c = snap("y", [o.y, o.y + o.h, o.y + o.h / 2], o.id); o.x += a.d; o.y += c.d; if (a.m != null) g.push(["x", a.m]); if (c.m != null) g.push(["y", c.m]); }
        o.x = Math.round(clamp(o.x, 0, W - o.w)); o.y = Math.round(clamp(o.y, 0, H - o.h));
      } else {
        let l = s.x, t = s.y, r = s.x + s.w, m = s.y + s.h;
        const edge = (axis, v) => { if (ev.altKey) return v; const a = snap(axis, [v], o.id); if (a.m != null) g.push([axis, a.m]); return v + a.d; };
        if (corner[1] === "w") l = clamp(edge("x", l + dx), 0, r - 80); else r = clamp(edge("x", r + dx), l + 80, W);
        if (corner[0] === "n") t = clamp(edge("y", t + dy), 0, m - 60); else m = clamp(edge("y", m + dy), t + 60, H);
        Object.assign(o, { x: Math.round(l), y: Math.round(t), w: Math.round(r - l), h: Math.round(m - t) });
      }
      changed({ live: true }); guides(g);
    };
    const up = () => { held = false; over.removeEventListener("pointermove", move); over.removeEventListener("pointerup", up); over.removeEventListener("pointercancel", up); guides([]); if (moved) changed(); };
    over.addEventListener("pointermove", move); over.addEventListener("pointerup", up); over.addEventListener("pointercancel", up);
  });

  // ---------- tiles ----------
  function addTile(kind, w, h) {
    let n = 1; while (obj(kind + n)) n++;
    // the first free spot, reading from the top left; the middle when the screen is full
    let at = { x: (W - w) / 2, y: (H - h) / 2 };
    find: for (let y = 60; y <= H - h - 40; y += 40) for (let x = 60; x <= W - w - 40; x += 40)
      if (!design.objects.some(o => o.w && x < o.x + o.w + 20 && o.x < x + w + 20 && y < o.y + o.h + 20 && o.y < y + h + 20)) { at = { x, y }; break find; }
    const o = { id: kind + n, type: "widget", kind, x: Math.round(at.x), y: Math.round(at.y), w, h, opts: {}, style: ["clock", "date", "dock", "keeprow", "slideshow"].includes(kind) ? {} : { panel: "solid" } };
    if (kind === "myteams") o.opts.teams = ["mlb:cin", "mlb:tb", "nfl:cin", "nhl:tb"];
    if (kind === "nowplaying") o.opts.idle = "hide";
    if (kind === "dock" || kind === "appgrid") o.opts.apps = ["youtube", "netflix"];
    design.objects.push(o); sel = o.id; adding(false); changed();
  }
  // on a phone the tiles to add take the place of the settings
  function adding(on) { document.body.classList.toggle("adding", on); $("addbtn").textContent = on ? "Close" : "Add a tile"; if (on) { sel = null; drawBoxes(); drawProps(); buttons(); } }
  function removeSel() { if (!obj(sel)) return; design.objects = design.objects.filter(o => o.id !== sel); sel = null; changed(); }
  function copySel() { const o = obj(sel); if (!o) return; const c = clone(o); let n = 1; while (obj(o.kind + n)) n++; c.id = o.kind + n; c.x = clamp(o.x + 40, 0, W - o.w); c.y = clamp(o.y + 40, 0, H - o.h); delete c.start; design.objects.push(c); sel = c.id; changed(); }

  // ---------- the settings panel ----------
  const row = (label, input) => el("label", { className: "row" }, el("span", {}, label), input);
  function pick(choices, value, set) { const s = el("select", { onchange: () => set(s.value) }, ...Object.entries(choices).map(([v, t]) => el("option", { value: v }, t))); s.value = value == null ? "" : value; return s; }
  function number(value, lo, hi, set) { const i = el("input", { type: "number", min: lo, max: hi, value: value == null ? "" : Math.round(value), onchange: () => { if (i.value !== "") set(clamp(Math.round(+i.value), lo, hi)); } }); return i; }
  function tick(value, set) { const i = el("input", { type: "checkbox", checked: !!value, onchange: () => set(i.checked) }); return i; }
  // an ordered list (apps, teams): move, remove, add from a menu
  function listEditor(items, labelOf, choices, max, set) {
    const swap = (i, j) => { const l = items.slice(); [l[i], l[j]] = [l[j], l[i]]; set(l); };
    const add = el("select", { className: "full", disabled: items.length >= max, onchange: () => { if (add.value) set(items.concat(add.value)); } }, el("option", { value: "" }, items.length >= max ? "That's the most it holds" : "Add\u2026"),
      ...choices.filter(c => !items.includes(c[0])).map(c => el("option", { value: c[0] }, c[1])));
    return el("div", {}, el("ul", { className: "list" }, ...items.map((x, i) => el("li", {}, el("span", {}, labelOf(x)),
      el("button", { title: "Move earlier", ariaLabel: "Move " + labelOf(x) + " earlier", disabled: !i, onclick: () => swap(i, i - 1) }, "\u2191"),
      el("button", { title: "Move later", ariaLabel: "Move " + labelOf(x) + " later", disabled: i === items.length - 1, onclick: () => swap(i, i + 1) }, "\u2193"),
      el("button", { title: "Remove", ariaLabel: "Remove " + labelOf(x), onclick: () => set(items.filter((_, j) => j !== i)) }, "\u00d7")))), add);
  }
  function drawProps() {
    const o = obj(sel);
    if (!ready) { props.replaceChildren(); return; }
    props.replaceChildren(...(o ? tileProps(o) : screenProps()));
  }
  function tileProps(o) {
    const D = tv().CouchDesign, opts = o.opts = o.opts || {}, style = o.style = o.style || {}, allowed = ((D.wopts() || {})[o.kind] || "").split(" "), out = [el("h2", {}, nameOf(o))];
    const setOpt = (k, v) => { if (v === "" || v == null) delete opts[k]; else opts[k] = v; changed(); }, setStyle = (k, v) => { if (!v) delete style[k]; else style[k] = v; changed(); };
    const place = (k, lo, hi) => number(o[k], lo, hi, v => { o[k] = v; o.x = clamp(o.x, 0, W - o.w); o.y = clamp(o.y, 0, H - o.h); changed(); });
    out.push(el("div", { className: "two" }, row("Left", place("x", 0, W)), row("Top", place("y", 0, H)), row("Width", place("w", 80, W)), row("Height", place("h", 60, H))));
    if (allowed.includes("apps")) {
      const cat = (tv().APP_CATALOGUE || { apps: [] }).apps.filter(a => !a.regions || !a.regions.length || a.regions.includes("US")).sort((a, b) => a.name.localeCompare(b.name)), get = id => (tv().CouchApps.get(id) || { name: id }).name;
      out.push(el("h3", {}, "Apps, in order"), listEditor(opts.apps || [], get, cat.map(a => [a.id, a.name]), o.kind === "dock" ? 12 : 16, l => setOpt("apps", l)));
      if (o.kind === "dock") out.push(row("Icon size", number(opts.icon || 112, 48, 200, v => setOpt("icon", v))));
    }
    if (allowed.includes("teams")) out.push(el("h3", {}, "Teams"), listEditor(opts.teams || [], t => TEAMS[t] || t, Object.entries(TEAMS).sort((a, b) => a[1].localeCompare(b[1])), 8, l => setOpt("teams", l.length ? l : null)), el("p", { className: "dim" }, "Live games always move to the top. Out of season teams take one line."));
    const fields = Object.keys(FIELDS).filter(k => allowed.includes(k));
    if (fields.length) out.push(el("h3", {}, "Settings"));
    fields.forEach(k => {
      const f = FIELDS[k], v = opts[k];
      if (f[1] === "text") { const i = el("input", { type: "text", value: v || "", maxLength: 40, onchange: () => { setOpt(k, i.value.trim()); if (i.value.trim() && !D.words(i.value)) say("The TV only shows letters and simple punctuation in titles, not numbers or symbols.", true); } }); out.push(row(f[0], i)); }
      else if (f[1] === "bool") out.push(row(f[0], tick(v === undefined ? f[2] : v, x => setOpt(k, x))));
      else if (f[1] === "num") out.push(row(f[0], number(v, f[2], f[3], x => setOpt(k, x))));
      else out.push(row(f[0], pick(f[1], v, x => setOpt(k, x))));
    });
    if (["controls", "scenes", "aircon", "camera", "doorbell", "sensor", "energy"].includes(o.kind)) out.push(el("p", { className: "dim" }, "Shows sample devices here. On the TV it uses the ones you pick from Home Assistant."));
    out.push(el("h3", {}, "Look"), row("Background", pick({ "": "Automatic", glass: "Frosted glass (slower)", solid: "Solid", none: "None" }, style.panel === "colour" ? "solid" : style.panel, v => { delete style.colour; setStyle("panel", v); })));
    if (style.panel === "solid" || style.panel === "colour") { const c = el("input", { type: "color", value: style.colour || "#1e222b", onchange: () => { style.panel = "colour"; setStyle("colour", c.value); } }); out.push(row("Color", c)); if (style.colour) out.push(el("button", { onclick: () => { style.panel = "solid"; setStyle("colour", ""); } }, "Use the standard color")); }
    out.push(row("Text", pick({ "": "Automatic", white: "White", ink: "Dark", accent: "Accent color", glass: "Glass", liquid: "Liquid glass (slower)" }, style.ink, v => setStyle("ink", v))),
      row("Font", pick({ "": "Automatic", inter: "Inter", antonio: "Antonio", rounded: "Rounded", condensed: "Condensed", jost: "Jost", serif: "Serif", cormorant: "Elegant serif", mono: "Mono" }, style.font, v => setStyle("font", v))));
    if (["dock", "appgrid", "folder", "app"].includes(o.kind)) out.push(row("App shape", pick({ "": "Automatic", rounded: "Rounded", square: "Square", circle: "Circle", words: "Names only" }, style.app_shape, v => setStyle("app_shape", v))));
    out.push(row("Corners", pick({ "": "Automatic", square: "Square", soft: "Soft", round: "Round" }, style.corners, v => setStyle("corners", v))));
    out.push(row("Remote starts here", tick(o.start, v => { design.objects.forEach(x => delete x.start); if (v) o.start = true; changed(); })));
    out.push(el("div", { className: "acts" }, el("button", { onclick: copySel, title: "Ctrl+D" }, "Duplicate"), el("button", { onclick: removeSel, title: "Delete" }, "Remove")));
    return out;
  }
  // a collection of photos for each time of day (background.times): the TV shows one of them each day. The hours are
  // design.js's (TIMES). slot: the time being picked, peek: the photo of it the preview shows
  const TIMES = [["dawn", "Morning", "6 to 10 AM"], ["day", "Daytime", "10 AM to 2 PM"], ["afternoon", "Afternoon", "2 to 5 PM"], ["dusk", "Evening", "5 to 8 PM"], ["night", "Night", "8 PM to midnight"], ["overnight", "Overnight", "12:01 to 6 AM"]];
  const BUILT = { dawn: "backgrounds/scene-dawn.jpg", day: "backgrounds/scene-water.jpg", dusk: "backgrounds/scene-golden.jpg", night: "backgrounds/scene-night.jpg" };
  let slot = "day", peek = "";
  const inSlot = (bg, k) => [].concat(bg.times[k] || bg.times[{ afternoon: "day", overnight: "night" }[k]] || bg.image || []);
  const peeked = bg => { const l = inSlot(bg, slot); return l.includes(peek) ? peek : l[0]; };
  const url = u => u.startsWith("data:") ? u : "/tv/" + u;
  function preview() {
    const d = clone(design), bg = d.background;
    if (bg && bg.times) { bg.image = peeked(bg); delete bg.times; }
    return d;
  }
  // in a collection a second press takes the photo out again, but never the last one (add: an upload, only ever put in)
  function usePhoto(u, darken, add) {
    const bg = design.background || {};
    if (bg.times) {
      const l = inSlot(bg, slot), had = l.includes(u);
      if (had && !add && l.length < 2) { say("Each time of day needs at least one photo. Add another first."); return; }
      if (!had && l.length >= 24) { say("A time of day holds up to 24 photos.", true); return; }
      bg.times[slot] = had ? (add ? l : l.filter(x => x !== u)) : l.concat(u);
      peek = had && !add ? "" : u;
      if (slot === "day") bg.image = bg.times.day[0];   // image: what shows if a time has none
    }
    else design.background = { image: u, darken: bg.image ? bg.darken : darken };
    changed();
  }
  function screenProps() {
    const bg = design.background = design.background || {}, out = [el("h2", {}, "Screen background")];
    const file = el("input", { type: "file", accept: "image/*", hidden: true, onchange: () => file.files[0] && photo(file.files[0]) });
    const own = t => el("button", { onclick: () => file.click() }, t), slide = el("input", { type: "range", min: 0, max: 0.9, step: 0.05, value: bg.darken || 0, onchange: () => { bg.darken = +slide.value; changed(); } });
    out.push(row("Change through the day", tick(bg.times, on => {
      if (on) design.background = { image: bg.image || BUILT.day, darken: bg.image ? bg.darken : 0.2, times: Object.assign({}, BUILT, bg.image ? { day: bg.image } : {}) };
      else { bg.image = peeked(bg); delete bg.times; }
      changed();
    })));
    if (bg.times) {
      out.push(el("div", { className: "times" }, ...TIMES.map(([k, t, h]) => { const l = inSlot(bg, k); return el("button", { title: h, ariaPressed: String(slot === k), onclick: () => { slot = k; peek = ""; send(); drawProps(); } }, el("img", { src: url(l[0]), alt: "" }), l.length > 1 ? t + " (" + l.length + ")" : t); })),
        el("p", { className: "dim" }, TIMES.find(t => t[0] === slot)[1] + " is " + TIMES.find(t => t[0] === slot)[2] + ". Press photos to add them to it or take them out. The TV shows a different one each day."));
    }
    if (bg.image) {
      out.push(row("Darken", slide), el("div", { className: "acts" }, own("Use your own photo"), bg.times ? null : el("button", { onclick: () => { design.background = { colour: "#1b2a4a", colour2: "#0a0d16", angle: 160 }; changed(); } }, "Use colors instead")));
    } else {
      [["colour", "Top color", "#1b2a4a"], ["colour2", "Bottom color", "#0a0d16"]].forEach(([k, t, d]) => { const c = el("input", { type: "color", value: bg[k] || d, onchange: () => { bg.colour = bg.colour || "#1b2a4a"; bg[k] = c.value; changed(); } }); out.push(row(t, c)); });
      out.push(el("div", { className: "acts" }, own("Use your own photo")));
    }
    const now = bg.times ? inSlot(bg, slot) : [bg.image], title = b => /\/photo-/.test(b) ? "your photo" : b.replace(/^backgrounds\/(mine\/)?(scene-)?(w-)?|\.jpg$/g, "").replace(/-/g, " ");
    const shown = backgrounds.filter(b => !/@2x|-glass|\/loop-/.test(b));
    if (shown.length) out.push(el("h3", {}, bg.times ? "Photos for " + TIMES.find(t => t[0] === slot)[1].toLowerCase() : "Photos"), el("div", { className: "photos" }, ...shown.map(b => el("button", { title: title(b), ariaLabel: title(b), ariaPressed: String(now.includes(b)), onclick: () => usePhoto(b, 0.2) }, el("img", { src: url(b), alt: "", loading: "lazy" })))));
    // one look for every tile with a box; a clock with no box keeps none
    const all = (panel, corners) => { design.objects.forEach(o => { const st = o.style = o.style || {}; if (st.panel === "none" || /clock|^date$/.test(o.kind)) return; delete st.colour; st.panel = panel; st.corners = corners; }); changed(); };
    out.push(el("h3", {}, "All tiles"), el("div", { className: "acts", style: "margin-top:0" }, el("button", { onclick: () => all("glass", "round") }, "Frosted glass"), el("button", { onclick: () => all("solid", "round") }, "Solid")));
    const look = design.look = design.look || {}, acc = el("input", { type: "color", value: look.accent || "#6fb1ff", onchange: () => { look.accent = acc.value; changed(); } });
    out.push(row("Accent color", acc));
    out.push(file, el("h3", {}, "Tips"), el("p", { className: "dim" }, "Click a tile to change it. Drag to move, or drag a corner to resize. Hold Alt to turn off snapping. Arrow keys nudge the selected tile."));
    return out;
  }
  // a photo is shrunk to the TV's own size and kept on the bridge; the layout only names it, so four of them still fit
  async function photo(f) {
    try {
      const img = await createImageBitmap(f), k = Math.max(W / img.width, H / img.height), c = el("canvas", { width: W, height: H });
      c.getContext("2d").drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
      img.close();
      const b = await new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
      say("Adding your photo\u2026");
      const p = (await api("photos", { method: "PUT", body: b })).photo;
      if (!backgrounds.includes(p)) backgrounds.unshift(p);
      usePhoto(p, 0.3, true); say("");
    } catch (e) { say(e.status || /bridge/.test(e.message) ? e.message : "That picture couldn't be opened. Try a JPG or PNG.", true); }
  }

  // ---------- trying it with the remote ----------
  function setRemote(on) {
    remote = on; $("remote").textContent = on ? "Back to editing" : "Try with remote"; over.style.display = on ? "none" : "";
    tv().postMessage({ type: "couchtv:mode", remote: on }, location.origin);
    if (on) { sel = null; drawBoxes(); drawProps(); frame.focus(); tv().focus(); say("Use the arrow keys and Enter like the remote. Esc goes back to editing."); } else { say(""); $("remote").focus(); }
  }

  // ---------- opening and saving ----------
  async function menu() {
    const l = await api("layouts"), s = $("layouts"), group = (label, key, list) => list.length ? [el("optgroup", { label }, ...list.map(x => el("option", { value: key + (x.id || x) }, x.name || x)))] : [];
    // the default TV first; the one to design for is the one picked in the remote until another is picked here
    tvs = (l.tvs || []).sort((a, b) => (b.id === l.default_tv) - (a.id === l.default_tv));
    if (!known(tvId)) { let p = ""; try { p = localStorage.getItem(PICKED); } catch (e) { /* private mode */ } tvId = known(p) ? p : tvs.length ? tvs[0].id : ""; }
    drawTvs();
    s.replaceChildren(el("option", { value: "" }, name || (last === onTv ? "On " + nameTv() + " now" : "Not saved yet")), el("option", { value: "n:" }, "What's on " + nameTv() + " now"), ...group("Copy from another TV", "o:", tvs.filter(t => t.has && t.id !== tvId)), ...group("Saved", "s:", l.saved), ...group("Start from", "t:", l.starters));
    backgrounds = l.photos; return l;
  }
  const FIRST = "Storm sunset", starter = async n => (await fetch("starters/" + encodeURIComponent(n) + ".json")).json();
  // a small in-page question (never the browser's own pop-up)
  function ask(text, yes, field) {
    return new Promise(done => {
      const i = field != null ? el("input", { type: "text", value: field, maxLength: 48, className: "full" }) : null, d = el("dialog", {}, el("form", { method: "dialog" }, el("p", {}, text), i, el("div", { className: "acts" }, el("button", { className: "main", value: "yes" }, yes), el("button", { value: "no", formNoValidate: true }, "Cancel"))));
      d.addEventListener("close", () => { const ok = d.returnValue === "yes"; d.remove(); done(ok ? (i ? i.value.trim() : true) : null); });
      document.body.append(d); d.showModal(); if (i) i.select();
    });
  }
  async function save(as) {
    let n = name;
    if (as || !n) { n = await ask("Name this layout", "Save", name || (many() && nameTv().replace(/[^A-Za-z0-9 _-]/g, "").trim()) || "Living room"); if (!n) return; }
    try {
      if (n !== name && (await api("layouts")).saved.some(x => x.toLowerCase() === n.toLowerCase()) && !await ask("Replace the saved layout \u201c" + n + "\u201d?", "Replace")) return;
      await api("layouts/" + encodeURIComponent(n), { method: "PUT", body: JSON.stringify(design) }); name = n; savedAs = last; dirty = false; buttons(); await menu(); say("Saved.");
    } catch (e) { say(e.message, true); }
  }
  // ---------- sending to the TV ----------
  // a layout with a name is saved as it is sent; one without stays on the TV, to open again from the list
  async function toTv() {
    const id = tvId, body = JSON.stringify(design), now = last;
    if (!design.objects.length) { say("Add a tile before sending.", true); return; }
    busy = true; drawTvs(); say("Sending to " + nameTv() + "\u2026");
    try {
      if (name && dirty) await api("layouts/" + encodeURIComponent(name), { method: "PUT", body });
      const put = more => api(q(id, more), { method: "PUT", body });
      const r = await put({ base: seen }).catch(async e => {
        if (e.status !== 412) throw e;
        if (await ask("The layout on " + nameTv(id) + " was changed somewhere else since you opened it. Replace it with this one?", "Replace it")) return put();
      });
      if (!r) { say("Not sent. To see the newer layout, pick \u201cWhat's on " + nameTv(id) + " now\u201d from the list."); return; }
      seen = r.sent;
      onTv = savedAs = now; dirty = last !== savedAs; buttons(); await menu();
      say(r.shown ? "On " + nameTv(id) + " now." : "Sent. " + (many() ? nameTv(id) : "The TV") + " will show it the next time its home screen is open.");
    } catch (e) { say(e.message, true); } finally { busy = false; drawTvs(); follow(); }
  }
  $("send").onclick = toTv; $("which").onchange = () => useTv($("which").value); $("addbtn").onclick = () => adding(!document.body.classList.contains("adding")); $("done").onclick = () => { sel = null; drawBoxes(); drawProps(); buttons(); };
  $("morebtn").onclick = () => $("morebtn").setAttribute("aria-expanded", String(document.body.classList.toggle("more")));
  async function open(v) {
    if (dirty && !await ask("Leave without saving your changes?", "Leave them")) { $("layouts").value = ""; return; }
    const n = v.slice(2); let note = "";
    try {
      if (v[0] === "s") load((await api("layouts/" + encodeURIComponent(n))).design, n);
      else if (v[0] === "t") load(await starter(n), "");
      else {
        const r = await has(v[0] === "o" ? n : tvId), d = r.design;
        if (!d) { say((many() ? nameTv(n) : "The TV") + " has no layout of its own yet.", true); $("layouts").value = ""; return; }
        load(d, "");
        if (v[0] === "o") note = "A copy of what's on " + nameTv(n) + ". Send puts it on " + nameTv() + " too."; else { onTv = last; seen = r.sent; }
      }
      await menu(); say(note);
    } catch (e) { say(e.message, true); }
  }
  $("layouts").onchange = e => { if (e.target.value) open(e.target.value); };
  $("save").onclick = () => save(false); $("saveas").onclick = () => save(true); $("undo").onclick = () => step(undo, redo); $("redo").onclick = () => step(redo, undo); $("remote").onclick = () => setRemote(!remote);
  $("del").onclick = async () => { if (name && await ask("Delete the saved layout \u201c" + name + "\u201d? What's on screen stays until you leave.", "Delete")) { try { await api("layouts/" + encodeURIComponent(name), { method: "DELETE" }); name = ""; savedAs = ""; dirty = true; buttons(); await menu(); say("Deleted."); } catch (e) { say(e.message, true); } } };
  window.addEventListener("beforeunload", e => { draft(); if (dirty && !kept) e.preventDefault(); });
  document.addEventListener("keydown", e => {
    if (remote || document.querySelector("dialog")) return;
    const k = e.key.toLowerCase(), typing = /^(input|select|textarea)$/i.test(e.target.tagName);
    if (e.ctrlKey && k === "s") { e.preventDefault(); save(false); return; }
    if (typing) return;
    if (e.ctrlKey && k === "z") { e.preventDefault(); e.shiftKey ? step(redo, undo) : step(undo, redo); }
    else if (e.ctrlKey && k === "y") { e.preventDefault(); step(redo, undo); }
    else if (e.ctrlKey && k === "d") { e.preventDefault(); copySel(); }
    else if (obj(sel) && (k === "delete" || k === "backspace")) { e.preventDefault(); removeSel(); }
    else if (obj(sel) && k.startsWith("arrow")) { e.preventDefault(); const o = obj(sel), n = e.shiftKey ? 1 : 10; if (k === "arrowleft") o.x -= n; if (k === "arrowright") o.x += n; if (k === "arrowup") o.y -= n; if (k === "arrowdown") o.y += n; o.x = clamp(o.x, 0, W - o.w); o.y = clamp(o.y, 0, H - o.h); changed(); }
    else if (k === "escape" && sel) { sel = null; drawBoxes(); drawProps(); }
  });

  $("palette").append(...PALETTE.flatMap(g => [el("h3", {}, g[0]), ...g[1].map(k => el("button", { onclick: () => addTile(k[0], k[2], k[3]) }, k[1]))]));
  (async () => {
    await menu();
    let d = null; try { d = JSON.parse(localStorage.getItem(DRAFT)); } catch (e) { /* none */ }
    if (d && d.design && Array.isArray(d.design.objects)) { tvId = known(d.tv) ? d.tv : tvs.length ? tvs[0].id : ""; load(d.design, d.name); seen = d.seen === undefined ? "?" : d.seen; savedAs = ""; dirty = true; buttons(); say("Your unsaved changes are still here."); }
    else { const r = await has(tvId); d = r.design; seen = r.sent; load(d || await starter(FIRST), ""); if (d) onTv = last; }
    await menu(); syncs = setInterval(sync, 5000);
    // mock: no TV or bridge needed; weblive: real scores; unit=f and wx: sample weather in Fahrenheit
    frame.src = "/tv/index.html?mock=1&designer=1&weblive=1&ha=1&unit=f&wx=22,1&reset=1";
    setTimeout(() => { if (!ready) $("wait").textContent = "The TV preview didn't start. Reload the page to try again."; }, 25000);
  })().catch(e => say(e.message, true));
})();
