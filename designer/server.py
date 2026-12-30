"""The layout designer's local server. Standard library only.

    python designer/server.py            then open http://127.0.0.1:8377

Serves the designer page, the real TV home page under /tv/ (so the preview is what the TV draws), and
saves layouts as JSON files in designer/layouts/. It only answers this computer.
"""
import json, os, re, sys, time, webbrowser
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
        if not urlsplit(self.path).path.startswith("/api/layouts/"):
            return self.send_json(404, {"error": "Not found"})
        f, n = self.layout_file(), int(self.headers.get("Content-Length") or 0)
        if f is None:
            return
        if not 0 < n <= MAX:
            return self.send_json(413, {"error": "That layout is too big. Try a smaller photo."})
        try:
            design = json.loads(self.rfile.read(n))
            assert isinstance(design, dict)
        except (ValueError, AssertionError):
            return self.send_json(400, {"error": "That is not a layout."})
        SAVED.mkdir(exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(design, indent=1), "utf-8")
        os.replace(tmp, f)
        self.send_json(200, {"ok": True, "at": int(time.time() * 1000)})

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
