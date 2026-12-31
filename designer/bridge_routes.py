"""Send to TV, the bridge's side. The bridge loads it through bridge/private_routes.py (not in git):

    import os, sys
    sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from designer.bridge_routes import register

PUT /api/own/design   a layout from the designer (needs the bridge's password): saved, then shown on the TV
GET /own/design       the TV asks which layout it should be showing (tv-home/web/own/live.js)
"""
import asyncio
import json
import os
import shutil
import time

MAX = 4_000_000    # config._design's own limit
WAIT_S = 25        # how long a send waits for the TV to say it is showing the layout


def register(app, bridge):
    config, shown = bridge.config, {}    # shown: tv id -> the layout that TV last said it has

    async def which(request):
        tv, have = bridge._current.get(), request.query.get("have", "")
        t, who = bridge.TVS[tv], (request.remote or "").removeprefix("::ffff:")
        if have and who in {getattr(t, "ip", None), getattr(t, "fallback_ip", None)}:   # only the TV itself counts
            shown[tv] = have[:20]
        return bridge.web.json_response({"sent": (config.TV_DESIGNS.get(tv) or {}).get("sent", "")}, headers={"Cache-Control": "no-store"})

    async def send(request):
        tv = bridge._current.get()
        path = (config.CONFIG.get("tv_designs") or {}).get(tv)
        if not isinstance(path, str):
            raise bridge.ApiError(409, 'config.json needs "tv_designs": {"%s": "<path to a layout file>"} first.' % tv)
        raw = b""
        async for part in request.content.iter_any():
            raw += part
            if len(raw) > MAX:
                raise bridge.ApiError(413, "That layout is too big for the TV. Try a smaller photo.")
        try:
            design = json.loads(raw)
        except (ValueError, RecursionError):
            design = None
        if not isinstance(design, dict) or not isinstance(design.get("objects"), list) or not design["objects"]:
            raise bridge.ApiError(400, "That is not a layout, or it has no tiles.")
        design = config._design(design)    # drops anything that looks like a link or markup
        if not design:
            raise bridge.ApiError(400, "The TV can't use that layout.")
        design.update(owner_config=True, sent=str(int(time.time() * 1000)))
        path = os.path.expanduser(path)
        if os.path.isfile(path):
            shutil.copyfile(path, path + ".bak")    # the layout before this one
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(design, f, indent=1)
        os.replace(path + ".tmp", path)
        config.TV_DESIGNS[tv] = design
        for _ in range(WAIT_S * 2):
            if shown.get(tv) == design["sent"]:
                break
            await asyncio.sleep(0.5)
        return bridge.ok(shown=shown.get(tv) == design["sent"])

    app.router.add_get("/own/design", which)
    app.router.add_put("/api/own/design", send)
