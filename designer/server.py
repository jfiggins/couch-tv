"""The layout designer's local server. Standard library only.

    python designer/server.py            then open http://127.0.0.1:8377

Serves the designer page, the real TV home page under /tv/ (so the preview is what the TV draws), and
saves layouts as JSON files in designer/layouts/. It only answers this computer.
"""
import json, os, re, sys, time, urllib.error, urllib.request, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "tv-home" / "web"
LOGOS = HERE.parent / "remote" / "src" / "app-logos"   # where the preview looks for app icons
LOGO_URL = "/remote/src/app-logos/"
SAVED = HERE / "layouts"
STARTERS = HERE / "starters"
PORT = int(os.environ.get("DESIGNER_PORT", "8377"))
HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,48}$")
MAX = 12 * 1024 * 1024
# where Send to TV sends: the bridge's address and password. Outside the project (the fork is public) and
# never given to the page
BRIDGE = Path(os.environ.get("DESIGNER_BRIDGE") or Path.home() / ".couch-tv-designer.json")
ADDRESS = re.compile(r"^https?://[A-Za-z0-9.-]+(:\d{1,5})?$")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None    # the password only ever goes to the address that was typed


def bridge():
    try:
        return json.loads(BRIDGE.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def ask_bridge(b, method, path, body=None):
    """(status, reply) from the bridge; a plain reason when it can't be reached."""
    req = urllib.request.Request(b["address"] + path, data=body, method=method, headers={"Authorization": "Bearer " + b["key"], "Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect).open(req, timeout=60) as r:
            return 200, json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 401:
            return 401, {"error": "The bridge didn't accept that password."}
        try:
            return e.code, {"error": str(json.loads(e.read())["error"])}
        except (ValueError, KeyError, TypeError):
            return 502, {"error": "The bridge can't take layouts yet. Its Send to TV add-on is missing."}
    except ValueError:
        return 502, {"error": "That address answered, but it isn't the bridge."}
    except OSError:
        return 502, {"error": f"Couldn't reach the bridge at {b['address']}. Is it on, and are you on your home network?"}



class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json"}

    def translate_path(self, path):
        p = unquote(urlsplit(path).path)
        root, rel = (WEB, p[4:]) if p.startswith("/tv/") else (LOGOS, p[len(LOGO_URL):]) if p.startswith(LOGO_URL) else (HERE, p.lstrip("/") or "index.html")
        full = (root / rel).resolve()
        return str(full if full == root or root in full.parents else root / "__none__")

    def send_json(self, code, value):
        body = json.dumps(value).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def allowed(self, write=False):
        # only this computer's own pages: refuses other sites pointing a browser here
        origin = self.headers.get("Origin")
        ok = self.headers.get("Host") in HOSTS and (origin is None or urlsplit(origin).netloc in HOSTS)
        if write:
            ok = ok and self.headers.get("X-Designer") == "1"
        if not ok:
            self.send_json(403, {"error": "Only the designer page on this computer may do that."})
        return ok

    def layout_file(self):
        name = unquote(urlsplit(self.path).path[len("/api/layouts/"):])
        if not NAME.match(name):
            self.send_json(400, {"error": "Use letters, numbers, spaces, - and _ in the name."})
            return None
        return SAVED / f"{name}.json"

    def do_GET(self):
        if not self.allowed():
            return
        p = urlsplit(self.path).path
        if p == "/api/layouts":
            SAVED.mkdir(exist_ok=True)
            files = sorted(SAVED.glob("*.json"), key=lambda f: -f.stat().st_mtime)
            return self.send_json(200, {"saved": [{"name": f.stem, "at": int(f.stat().st_mtime * 1000)} for f in files],
                                        "starters": sorted(f.stem for f in STARTERS.glob("*.json"))})
        if p == "/api/tv":
            return self.send_json(200, {"address": bridge().get("address", "")})
        if p == "/api/backgrounds":
            d = WEB / "backgrounds"
            return self.send_json(200, sorted(f"backgrounds/{f.name}" for f in d.glob("*.jpg")) if d.is_dir() else [])
        if p.startswith("/api/layouts/"):
            f = self.layout_file()
            if f is None:
                return
            return self.send_json(200, json.loads(f.read_text("utf-8"))) if f.is_file() else self.send_json(404, {"error": "No layout by that name."})
        if p == "/tv/config.js" and not (WEB / "config.js").is_file():
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        super().do_GET()

    def do_PUT(self):
        if not self.allowed(True):
            return
        p, n = urlsplit(self.path).path, int(self.headers.get("Content-Length") or 0)
        if p == "/api/tv":
            return self.connect(n)
        send = p == "/api/send"
        if not send and not p.startswith("/api/layouts/"):
            return self.send_json(404, {"error": "Not found"})
        f = None if send else self.layout_file()
        if f is None and not send:
            return
        if not 0 < n <= MAX:
            return self.send_json(413, {"error": "That layout is too big. Try a smaller photo."})
        try:
            design = json.loads(self.rfile.read(n))
            assert isinstance(design, dict)
        except (ValueError, AssertionError):
            return self.send_json(400, {"error": "That is not a layout."})
        if send:
            b = bridge()
            return self.send_json(*(ask_bridge(b, "PUT", "/api/own/design", json.dumps(design).encode()) if b else (401, {"error": "Connect to the TV's bridge first."})))
        SAVED.mkdir(exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(design, indent=1), "utf-8")
        os.replace(tmp, f)
        self.send_json(200, {"ok": True, "at": int(time.time() * 1000)})

    def connect(self, n):
        """Keeps the bridge's address and password, once the bridge has accepted them."""
        try:
            d = json.loads(self.rfile.read(n)) if 0 < n < 2000 else {}
            b = {"address": str(d["address"]).strip().rstrip("/"), "key": str(d["key"]).strip()}
        except (ValueError, KeyError, TypeError):
            b = {"address": "", "key": ""}
        if b["address"] and "://" not in b["address"]:
            b["address"] = "http://" + b["address"]
        if not ADDRESS.match(b["address"]) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", b["key"]):
            return self.send_json(400, {"error": "Enter the bridge's address, like 192.168.1.20:5400, and its password."})
        code, reply = ask_bridge(b, "GET", "/api/tvs")
        if code == 200 and isinstance(reply, dict) and reply.get("tvs"):
            tmp = BRIDGE.with_name(BRIDGE.name + ".tmp")
            tmp.write_text(json.dumps(b), "utf-8")
            os.replace(tmp, BRIDGE)
            return self.send_json(200, {"ok": True, "address": b["address"]})
        self.send_json(code if code != 200 else 502, reply if code != 200 else {"error": "That address answered, but it isn't the bridge."})

    def do_DELETE(self):
        if not self.allowed(True):
            return
        f = self.layout_file() if urlsplit(self.path).path.startswith("/api/layouts/") else None
        if f is None:
            return
        f.unlink(missing_ok=True)
        self.send_json(200, {"ok": True})

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1])[:1] in "45" and "/tv/" not in str(args[0]) and LOGO_URL not in str(args[0]):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"TV designer: http://127.0.0.1:{PORT}  (Ctrl+C to stop)", flush=True)
    if "--open" in sys.argv:
        webbrowser.open(f"http://127.0.0.1:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
