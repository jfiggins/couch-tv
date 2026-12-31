"""The bridge opened by a web name (https, through a reverse proxy) instead of its home address.

At home the TV's own pages are open to everyone on the network, because the TV reads them with no
password, and they name the town. By a web name the whole internet may be asking, so there everything is
closed until the bridge's password has been used once, except the phone app's own files and typing the
password. The TV, and anyone using the home address, never meet this.
The name goes in config.json as "bridge": {"away_hosts": ["tv.example.com"]}, not in fallback_hosts: the bridge
refuses names it does not know, and this file makes it known only once the guard is in place. So if this
file ever fails to load, the web name stops working instead of opening up.
"""
import hashlib
import hmac
import re

COOKIE = "couchtv_away"
SHELL = re.compile(r"^/(index\.html|manifest\.webmanifest|favicon\.[a-z]+|bridge/shim\.js|designer|designer/.*"
                   r"|(assets|icons|splash|remote/src/app-logos)/.*)?$")    # the app and the designer: nothing private in them
FORWARDED = ("Forwarded", "X-Forwarded-For", "X-Forwarded-Proto", "X-Forwarded-Host", "X-Real-IP")


def is_away(request, bridge):
    if any(h in request.headers for h in FORWARDED):
        return True
    raw = request.headers.get("Host")
    if raw is None:
        return False    # a script on the home network, not a browser
    name = bridge.host_name(raw)
    return not (bridge.is_ip(name) or name == "localhost" or name.endswith(".local") or name == bridge.host_name(bridge.config.BRIDGE.get("host")))


def guard(app, bridge):
    web, key = bridge.web, bridge.config.PAIRING_KEY
    # made from the password, so a new password signs every phone out; the password can't be worked out from it
    pass_ = hmac.new(key.encode(), b"couch-tv away", hashlib.sha256).hexdigest() if key else ""

    def signed_in(request):
        return bool(pass_) and hmac.compare_digest(request.cookies.get(COOKIE, "").encode(), pass_.encode())

    @web.middleware
    async def away(request, handler):
        if not is_away(request, bridge):
            return await handler(request)
        resp = await answer(request, handler)
        # A proxy may keep copies of files and hand them to the next visitor, signed in or not. Nginx Proxy
        # Manager's "Cache Assets" does, and ignores Cache-Control; "Vary: *" it obeys: nothing is kept.
        if not resp.prepared:
            resp.headers["Vary"] = "*"
        return resp

    async def answer(request, handler):
        if not key:
            return web.Response(status=403, text="Set bridge.pairing_key in config.json before opening the bridge by a web name.")
        path, api = request.path, request.path.startswith("/api/")
        if api and path in bridge.OPEN_PATHS:
            # these need no password at home. From outside: only "are you there" and typing the password,
            # never the short code, and never a code popping up on the TV
            if path == "/api/pair":
                try:
                    b = await request.json()
                except (ValueError, LookupError, RecursionError):
                    b = None
                if not isinstance(b, dict) or "key" not in b:
                    raise bridge.ApiError(403, "Away from home, type the bridge's password.")
            elif path != "/api/health":
                raise bridge.ApiError(403, "This only works on your home network.")
        elif not api and not SHELL.match(path) and not signed_in(request):
            return web.Response(status=403, text="Open the app and type the bridge's password first.")
        resp = await handler(request)
        # an /api answer means the password was right (bridge/server.py checks it before this): the preview's
        # pages can't send the password themselves, so this browser gets a cookie for them
        if api and path != "/api/health" and resp.status < 400 and not resp.prepared and not signed_in(request):
            resp.set_cookie(COOKIE, pass_, max_age=365 * 86400, path="/", secure=True, httponly=True, samesite="Strict")
        return resp

    app.middlewares.append(away)
    names = bridge.config.BRIDGE.get("away_hosts")
    if key and isinstance(names, list):
        bridge.config.BRIDGE["fallback_hosts"] = list(bridge.config.BRIDGE.get("fallback_hosts") or []) + [n for n in names if isinstance(n, str)]
