"""The designer, on the bridge. It is the Design tab of the phone remote, and /designer/ on its own.
The bridge loads this through bridge/private_routes.py (not in git):

    import os, sys
    sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from designer.bridge_routes import register

Everything under /api/ needs the bridge's password, like the rest of its API:
GET            /api/own/layouts          the saved layouts, the ones to start from, the built-in photos and the TVs
GET PUT DELETE /api/own/layouts/<name>   one saved layout, kept in bridge/data/layouts/ (not in git)
GET            /api/own/design?tv=<id>   the layout that TV has now, with the apps as they were changed with the remote, and
                                         "sent", which changes with every send. &have=<sent>: only "sent" when it is still that one
PUT            /api/own/photos           a photo of your own (a JPEG), kept in tv-home/web/backgrounds/mine/ (not in git). Answers its name
PUT            /api/own/design?tv=<id>   Send to TV: saved, then shown on that TV (no ?tv=: the default TV). &base=<sent>: the one
                                         the sender started from; 412 when the TV has a newer one, and nothing is changed
A TV's layout is kept in the file config.json names for it under "tv_designs", or else in designer/layouts/tv-<id>.json,
so a TV added to config.json can be sent a layout with nothing more to set up.
Open, and with nothing private in it:
GET            /designer/...             the designer's own files
GET            /own/design               the TV asks which layout it should be showing (tv-home/web/own/live.js)
"""
import asyncio
import hashlib
import json
import os
import re
import shutil
import time

from designer import away

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SAVED = os.path.join(ROOT, "bridge", "data", "layouts")
ON_TV = os.path.join(HERE, "layouts")    # what each TV is showing, unless config.json names another file
PAGES = re.compile(r"^(|[a-z]+\.(html|css|js)|starters/[A-Za-z0-9 _-]+\.json)$")    # never this file or a saved layout
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,48}$")
TILE, APP = re.compile(r"^[A-Za-z0-9_-]{1,60}\|[a-z]{1,20}$"), re.compile(r"^[A-Za-z0-9_.:-]{1,80}$")
MAX = 4_000_000    # config._design's own limit
MINE = "backgrounds/mine"    # your own photos, in the TV page's folder: a layout may only name a picture in there
WAIT_S = 25        # how long a send waits for the TV to say it is showing the layout


def names(folder, end):
    return sorted(f for f in os.listdir(folder) if f.endswith(end)) if os.path.isdir(folder) else []


def write(path, design):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(design, f, indent=1)
    os.replace(path + ".tmp", path)


def remote_apps(text):
    """{"<tile id>|<kind>": [app ids]} from the TV, or None when it is anything else."""
    try:
        d = json.loads(text or "")
        if len(d) <= 60 and all(TILE.match(k) and len(v) <= 16 and all(APP.match(a) for a in v) for k, v in d.items()):
            return d
    except (ValueError, TypeError, AttributeError, RecursionError):
        pass
    return None


def register(app, bridge):
    away.guard(app, bridge)    # opened by a web name: closed until the password was typed
    config, web = bridge.config, bridge.web
    shown, docks = {}, {}    # tv id -> the layout that TV last said it has, and the apps changed on it with the remote
    files, logos = bridge.static_handler(HERE, "Designer"), bridge.static_handler(os.path.join(ROOT, "remote", "src", "app-logos"), "App logos")
    fresh = {"Cache-Control": "no-store"}
    listed = config.CONFIG.get("tv_designs") if isinstance(config.CONFIG.get("tv_designs"), dict) else {}

    def file_of(tv):
        return listed[tv] if tv in listed else os.path.join(ON_TV, "tv-%s.json" % tv)

    def sent_of(tv):
        return str((config.TV_DESIGNS.get(tv) or {}).get("sent", ""))

    for tv in bridge.TVS:    # the ones config.json names were read when the bridge started
        if tv not in listed and os.path.isfile(file_of(tv)):
            config.TV_DESIGNS.update(config._tv_designs({tv: file_of(tv)}))

    async def page(request):
        if not PAGES.match(request.match_info["path"]):
            raise web.HTTPNotFound()
        return await files(request)

    async def body(request):
        raw = b""
        async for part in request.content.iter_any():
            raw += part
            if len(raw) > MAX:
                raise bridge.ApiError(413, "That's too big for the TV. Try a smaller photo.")
        return raw

    async def photo(request):
        raw = await body(request)
        if not (raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9")):
            raise bridge.ApiError(400, "That isn't a JPEG picture.")
        folder = os.path.join(bridge.LAUNCHER_DIR, *MINE.split("/"))
        os.makedirs(folder, exist_ok=True)
        name = "photo-%s.jpg" % hashlib.sha256(raw).hexdigest()[:16]    # the same photo twice is one file
        with open(os.path.join(folder, name + ".tmp"), "wb") as f:
            f.write(raw)
        os.replace(os.path.join(folder, name + ".tmp"), os.path.join(folder, name))
        return bridge.ok(photo=MINE + "/" + name)

    async def read(request):
        raw = await body(request)
        try:
            design = json.loads(raw)
        except (ValueError, RecursionError):
            design = None
        if not isinstance(design, dict) or not isinstance(design.get("objects"), list) or not design["objects"]:
            raise bridge.ApiError(400, "That is not a layout, or it has no tiles.")
        return design

    def saved(request):
        name = request.match_info["name"]
        if not NAME.match(name):
            raise bridge.ApiError(400, "Use letters, numbers, spaces, - and _ in the name.")
        return os.path.join(SAVED, name + ".json")

    async def layouts(request):
        mine = sorted(names(SAVED, ".json"), key=lambda f: -os.path.getmtime(os.path.join(SAVED, f)))
        return web.json_response({"ok": True, "saved": [f[:-5] for f in mine], "starters": [f[:-5] for f in names(os.path.join(HERE, "starters"), ".json")],
                                  "photos": [d + "/" + f for d in (MINE, "backgrounds") for f in names(os.path.join(bridge.LAUNCHER_DIR, *d.split("/")), ".jpg")],
                                  "default_tv": config.DEFAULT_TV, "tvs": [{"id": i, "name": t.name, "has": bool(config.TV_DESIGNS.get(i))} for i, t in bridge.TVS.items()]}, headers=fresh)

    async def one(request):
        path = saved(request)
        if request.method == "PUT":
            design = await read(request)
            os.makedirs(SAVED, exist_ok=True)
            write(path, design)
        elif not os.path.isfile(path):
            raise bridge.ApiError(404, "There's no saved layout by that name.")
        elif request.method == "DELETE":
            os.remove(path)
        else:
            with open(path, encoding="utf-8") as f:
                return web.json_response({"ok": True, "design": json.load(f)}, headers=fresh)
        return bridge.ok()

    async def now(request):
        tv = bridge._current.get()
        sent = sent_of(tv)
        if sent and request.query.get("have") == sent:
            return web.json_response({"ok": True, "sent": sent}, headers=fresh)
        design = json.loads(json.dumps(config.TV_DESIGNS.get(tv)))
        for o in (design or {}).get("objects", []):
            apps = docks.get(tv, {}).get("%s|%s" % (o.get("id"), o.get("kind")))
            if apps:
                o.setdefault("opts", {})["apps"] = apps
        return web.json_response({"ok": True, "sent": sent, "design": {k: v for k, v in design.items() if k not in ("sent", "owner_config")} if design else None}, headers=fresh)

    async def which(request):
        tv, have = bridge._current.get(), request.query.get("have", "")
        t, who = bridge.TVS[tv], (request.remote or "").removeprefix("::ffff:")
        if have and who in {getattr(t, "ip", None), getattr(t, "fallback_ip", None)}:   # only the TV itself counts
            shown[tv] = have[:20]
            apps = remote_apps(request.query.get("apps"))
            if apps is not None:    # not said while the TV's page is still loading
                docks[tv] = apps
        try:
            home = os.stat(os.path.join(config.DATA, "home-assistant.json")).st_mtime_ns    # when Home Assistant was last set up, nothing else
        except OSError:
            home = 0
        # when guest mode was last changed on this TV, not whether it is on, and a mark that changes with the sleep
        # timer, not its time: this route is open
        return web.json_response({"sent": (config.TV_DESIGNS.get(tv) or {}).get("sent", ""), "home": str(home),
                                  "guest": str(bridge.guest.state(tv)["updated_at"]), "sleep": str(hash(bridge.sleep["ends"]))}, headers=fresh)

    async def send(request):
        tv = bridge._current.get()
        path = file_of(tv)
        if not isinstance(path, str):
            raise bridge.ApiError(409, 'This TV\'s layout is written inside config.json. Take "%s" out of "tv_designs" there to send it one.' % tv)
        design = config._design(await read(request))    # drops anything that looks like a link or markup
        if not design:
            raise bridge.ApiError(400, "The TV can't use that layout.")
        if request.query.get("base", sent_of(tv)) != sent_of(tv):
            raise bridge.ApiError(412, "That TV's layout was changed somewhere else.")
        design.update(owner_config=True, sent=str(int(time.time() * 1000)))
        path = os.path.expanduser(path)
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        if os.path.isfile(path):
            shutil.copyfile(path, path + ".bak")    # the layout before this one
        write(path, design)
        config.TV_DESIGNS[tv] = design
        for _ in range(WAIT_S * 2):
            if shown.get(tv) == design["sent"] or bridge.TVS[tv].is_on is False:    # off: it shows it when it comes on
                break
            await asyncio.sleep(0.5)
        return bridge.ok(shown=shown.get(tv) == design["sent"], sent=design["sent"])

    async def slash(request):
        raise web.HTTPFound("/designer/")

    r = app.router
    r.add_get("/designer", slash)
    r.add_get("/designer/{path:.*}", page)
    r.add_get("/remote/src/app-logos/{path:.*}", logos)    # where the TV page's sample mode looks for app icons
    r.add_get("/api/own/layouts", layouts)
    r.add_put("/api/own/photos", photo)
    for method in ("GET", "PUT", "DELETE"):
        r.add_route(method, "/api/own/layouts/{name}", one)
    r.add_get("/api/own/design", now)
    r.add_put("/api/own/design", send)
    r.add_get("/own/design", which)
