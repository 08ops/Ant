"""Ant: a personal colony for everything you're learning and building.

    python main.py               open Ant in its own app window (closing the window stops Ant)
    python main.py --shortcut    put an Ant icon on your Desktop, then exit
    python main.py --browser     open in a normal browser tab instead
    python main.py --no-window   only run the server
    python main.py --port 5000   use another port (default 4268)
    python main.py --db path.db  use another data file (default data/ant.db)
"""
import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
DATA = os.path.join(ROOT, "data")
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}
MAX_BODY = 24 * 1024 * 1024          # journal entries carry photos
PHOTO_NAME = re.compile(r"^/photos/([0-9a-f]{16,40}\.(?:jpg|png|webp))$")
# a project's page (ant/page.py): its random folder name is what lets you in, since a page loads its own
# files without Ant's cookie. It runs in a sandbox, with an origin of its own that is no one's: its scripts
# run and it can fetch its own files, but it can't read Ant's storage or cookies, and Ant's API answers
# it nothing it can read (no CORS) and does nothing for it (changes need the X-Ant header).
PAGE_PATH = re.compile(r"^/p/([0-9a-f]{24})/(.*)$")
PAGE_HEADERS = (
    ("Content-Security-Policy", "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms "
                                "allow-modals allow-downloads allow-pointer-lock"),
    ("Access-Control-Allow-Origin", "*"),
    ("Cross-Origin-Resource-Policy", "cross-origin"),
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "no-referrer"),
)
# a paired phone may load these before it has a token: the page, its pieces, and the pairing call
OPEN_TO_PHONES = ("/api/phone/pair", "/api/ping")

# Started from the Desktop icon (pythonw) there is no console: keep a log file instead.
if sys.stdout is None or sys.stderr is None:
    os.makedirs(DATA, exist_ok=True)
    _log = open(os.path.join(DATA, "ant.log"), "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stdout or _log
    sys.stderr = sys.stderr or _log

from ant import buddy, push, remote  # noqa: E402
from ant.api import ApiError, build_state, dispatch  # noqa: E402
from ant.db import DB  # noqa: E402


class Server(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR lets two servers share a port; we want a clean "port busy" instead.
    allow_reuse_address = os.name != "nt"
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    server_version = "Ant/1.0"
    db = None  # set in main()

    def log_message(self, fmt, *args):  # keep the console quiet
        pass

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    def _cookie(self, name):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == name:
                return v
        return ""

    def _remote(self):
        """The name a request was sent to, and whether it came from another device (through Tailscale) rather
        than from this computer. Ant listens only on 127.0.0.1, so other devices reach it only through a proxy."""
        h = self.headers
        fwd = (h.get("X-Forwarded-Host") or "").split(",")[0].strip()
        host = (fwd or h.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower()
        proxied = bool(fwd or h.get("X-Forwarded-For") or h.get("Tailscale-User-Login"))
        return host, proxied or host not in ALLOWED_HOSTS

    def _handle(self, method):
        host, remote_req = self._remote()
        path = urlparse(self.path).path
        self.extra = []
        device = None
        if remote_req:
            # only your tailnet's names, only once the phone is set up, and only from a paired device
            with self.db.lock:
                on = remote.enabled(self.db)
                mine = on and host.endswith(".ts.net") and host == remote.host(self.db)
                device = remote.device_for(self.db, self._cookie(remote.COOKIE)) if mine else None
            if not mine:
                return self._send(403, {"error": "forbidden host"})
            if path.startswith("/api/phone") and path != "/api/phone/pair":
                return self._send(403, {"error": "only Ant on your PC can change this"})
            if not device and path.startswith(("/api/", "/photos/")) and path not in OPEN_TO_PHONES:
                return self._send(401, {"error": "pair this phone with Ant on your PC first", "pair": True})
            if device and method == "GET" and path == "/api/state":
                self._set_device_cookie(self._cookie(remote.COOKIE))     # keep it from expiring
            if path == "/api/phone/pair" and method == "POST":
                return self._pair()
        elif host not in ALLOWED_HOSTS:
            return self._send(403, {"error": "forbidden host"})
        if not path.startswith("/api/"):
            if method != "GET":
                return self._send(405, {"error": "method not allowed"})
            m = PHOTO_NAME.match(path)
            if m:
                return self._file(os.path.join(self.db.photo_dir, m.group(1)), cache=True)
            m = PAGE_PATH.match(path)
            if m:
                return self._page(m.group(1), m.group(2))
            return self._static(path)
        # mutating calls must come from Ant's own page (blocks cross-site form posts)
        if method != "GET" and self.headers.get("X-Ant") != "1":
            return self._send(403, {"error": "missing X-Ant header"})
        body = {}
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return self._send(413, {"error": "request too large"})
        if length:
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if not isinstance(body, dict):
                    raise ValueError
            except ValueError:
                return self._send(400, {"error": "body must be a JSON object"})
        # which paired phone this is (routes for the phone itself use it); never taken from the request
        body["_device"] = device["id"] if remote_req and device else ""
        try:
            out = dispatch(self.db, method, path, body)
            if path == "/api/export":
                out.pop("state", None)
                return self._send(200, out, download="ant-export.json")
            self._send(200, out)
        except ApiError as e:
            self._send(e.status, {"error": str(e)})
        except Exception as e:  # keep the server alive; show the error in the UI
            traceback.print_exc()
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def _set_device_cookie(self, token):
        secure = "; Secure" if (self.headers.get("X-Forwarded-Proto") or "").lower() == "https" else ""
        self.extra.append(("Set-Cookie", f"{remote.COOKIE}={token}; Max-Age={remote.COOKIE_AGE}; Path=/; HttpOnly; SameSite=Lax{secure}"))

    def _pair(self):
        if self.headers.get("X-Ant") != "1":
            return self._send(403, {"error": "missing X-Ant header"})
        try:
            length = min(int(self.headers.get("Content-Length") or 0), 4096)
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}") if length else {}
            with self.db.lock:
                token = remote.pair(self.db, body.get("code"), remote.device_name(self.headers.get("User-Agent")))
                self.db.commit()
        except remote.RemoteError as e:
            return self._send(400, {"error": str(e)})
        except (ValueError, AttributeError):
            return self._send(400, {"error": "send the code as JSON"})
        self._set_device_cookie(token)
        return self._send(200, {"paired": True})

    def _static(self, path):
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        full = os.path.normpath(os.path.join(WEB, rel))
        if not full.startswith(WEB + os.sep):
            return self._send(404, {"error": "not found"})
        return self._file(full)

    def _page(self, token, rel):
        root = os.path.join(self.db.page_dir, token)
        rel = unquote(rel)
        if rel in ("", "/") or rel.endswith("/"):
            rel += "index.html"
        full = os.path.normpath(os.path.join(root, rel))
        if not full.startswith(root + os.sep):
            return self._send(404, {"error": "not found"})
        self.extra += PAGE_HEADERS
        return self._file(full, cache=True)    # a page is never changed in place: saving it makes a new folder

    def _file(self, full, cache=False):
        if not os.path.isfile(full):
            return self._send(404, {"error": "not found"})
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            data = f.read()
        # a part of the file, as Safari asks for before it plays a sound or a video
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", (self.headers.get("Range") or "").strip())
        part = None
        if rng and (rng.group(1) or rng.group(2)) and data:
            a, b = rng.group(1), rng.group(2)
            start, end = (int(a), min(int(b or len(data) - 1), len(data) - 1)) if a else (max(0, len(data) - int(b)), len(data) - 1)
            if start > end or start >= len(data):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{len(data)}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            part, data = (start, end, len(data)), data[start:end + 1]
        self.send_response(206 if part else 200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Accept-Ranges", "bytes")
        if part:
            self.send_header("Content-Range", f"bytes {part[0]}-{part[1]}/{part[2]}")
        # photo names are random and never reused, so the window may keep them
        self.send_header("Cache-Control", "private, max-age=31536000, immutable" if cache else "no-store")
        for k, v in getattr(self, "extra", []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _send(self, status, payload, download=None):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if download:
            self.send_header("Content-Disposition", f'attachment; filename="{download}"')
        for k, v in getattr(self, "extra", []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)


# ------------------------------------------------------------------ desktop window

def find_app_browser():
    """Edge or Chrome can show a page as a standalone app window (no tabs, no address bar)."""
    names = [("Microsoft", "Edge", "Application", "msedge.exe"), ("Google", "Chrome", "Application", "chrome.exe")]
    cands = []
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        base = os.environ.get(env)
        if base:
            cands += [os.path.join(base, *n) for n in names]
    cands += ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    cands += [shutil.which(n) for n in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser")]
    return next((c for c in cands if c and os.path.isfile(c)), None)


def open_window(url):
    """Open Ant in an app window. Returns the window's process, or None if we fell back to a browser tab."""
    exe = find_app_browser()
    if not exe:
        webbrowser.open(url)
        return None
    profile = os.path.join(DATA, "window")   # own profile: the window is its own process and remembers its size
    tune_window_profile(profile, url)
    flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW: no stray console
    return subprocess.Popen(
        [exe, f"--app={url}", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
         "--window-size=1440,920", "--disable-features=Translate",
         "--overscroll-history-navigation=0"],   # a two-finger swipe on the touchpad doesn't go "back" like a browser
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)


def tune_window_profile(profile, url):
    """Ant's window has a profile of its own (only Ant uses it). Turn off Edge's pop-ups there, the mini menu
    on selected text and the search button over photos, and let Ant's own Paste read the clipboard without
    Edge asking. Edge reads these when the window starts; if one is open already, they apply next time."""
    path = os.path.join(profile, "Default", "Preferences")
    try:
        with open(path, encoding="utf-8") as f:
            prefs = json.load(f)
    except FileNotFoundError:
        prefs = {}
    except (OSError, ValueError):
        return
    if not isinstance(prefs, dict):
        return
    changed = False

    def put(keys, value):
        nonlocal changed
        node = prefs
        for k in keys[:-1]:
            if not isinstance(node.get(k), dict):
                node[k] = {}
            node = node[k]
        if node.get(keys[-1]) != value:
            node[keys[-1]] = value
            changed = True

    put(("edge_quick_search", "show_mini_menu"), False)
    put(("smart_explore", "on_image_hover"), False)
    origin = "{0.scheme}://{0.netloc}".format(urlparse(url))
    clip = ("profile", "content_settings", "exceptions", "clipboard", origin + ",*")
    node = prefs
    for k in clip:
        node = node.get(k) if isinstance(node, dict) else None
    if not (isinstance(node, dict) and node.get("setting") == 1):
        since_1601 = int((time.time() + 11644473600) * 1_000_000)   # how Chromium stamps its settings
        put(clip, {"last_modified": str(since_1601), "setting": 1})
    if not changed:
        return
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".ant-tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(prefs, f, separators=(",", ":"))
        os.replace(tmp, path)
    except OSError:
        pass


def already_running(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=0.8) as r:
            return json.loads(r.read().decode("utf-8")).get("ant") is True
    except Exception:
        return False


def install_shortcut():
    if os.name != "nt":
        sys.exit("The Desktop shortcut is Windows-only. Run `python main.py` to start Ant.")
    pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    target = pyw if os.path.isfile(pyw) else sys.executable
    icon = os.path.join(WEB, "ant.ico")
    q = lambda s: s.replace("'", "''")  # noqa: E731  (PowerShell single-quoted string)
    ps = (
        "$d = [Environment]::GetFolderPath('Desktop');"
        "$p = Join-Path $d 'Ant.lnk';"
        "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($p);"
        f"$s.TargetPath = '{q(target)}';"
        f"$s.Arguments = '\"{q(os.path.join(ROOT, 'main.py'))}\"';"
        f"$s.WorkingDirectory = '{q(ROOT)}';"
        + (f"$s.IconLocation = '{q(icon)}';" if os.path.isfile(icon) else "")
        + "$s.Description = 'Ant: track what you are learning and building';"
        "$s.Save(); Write-Output $p"
    )
    r = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("Couldn't create the shortcut:\n" + (r.stderr or r.stdout))
    print(f"  Shortcut created: {r.stdout.strip()}")
    print("  Double-click Ant on your Desktop to open it.")


# ------------------------------------------------------------------ main

def main():
    p = argparse.ArgumentParser(description="Ant: track what you're learning and building.")
    p.add_argument("--port", type=int, default=4268)
    p.add_argument("--db", default=os.path.join(DATA, "ant.db"))
    p.add_argument("--browser", action="store_true", help="open in a normal browser tab")
    p.add_argument("--no-window", "--no-browser", dest="no_window", action="store_true", help="only run the server")
    p.add_argument("--shortcut", action="store_true", help="create a Desktop shortcut and exit")
    p.add_argument("--buddy", action="store_true", help="run the ant on your desktop that reminds you (Windows)")
    p.add_argument("--demo", action="store_true", help="with --buddy: walk on and say hello right away")
    args = p.parse_args()

    if args.shortcut:
        return install_shortcut()
    if args.buddy:
        from ant import desk
        return desk.main(args.db, args.demo)

    # Ant already running (e.g. the icon was double-clicked twice): just show another window.
    if already_running(args.port):
        url = f"http://localhost:{args.port}/"
        if args.browser:
            webbrowser.open(url)
        elif not args.no_window:
            open_window(url)
        print(f"  Ant is already running at {url}")
        return

    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("text/css", ".css")
    mimetypes.add_type("image/svg+xml", ".svg")
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("application/manifest+json", ".webmanifest")
    # what a project's page may bring with it (Windows' own list is patchy)
    for ctype, ext in (("application/javascript", ".mjs"), ("application/json", ".json"), ("application/wasm", ".wasm"),
                       ("model/gltf-binary", ".glb"), ("model/gltf+json", ".gltf"), ("audio/wav", ".wav"),
                       ("audio/mpeg", ".mp3"), ("audio/ogg", ".ogg"), ("video/mp4", ".mp4"), ("font/woff2", ".woff2"),
                       ("font/woff", ".woff"), ("image/png", ".png"), ("image/jpeg", ".jpg"), ("image/gif", ".gif"),
                       ("text/plain", ".txt"), ("text/csv", ".csv")):
        mimetypes.add_type(ctype, ext)
    Handler.db = DB(args.db)

    server = None
    for port in range(args.port, args.port + 10):
        try:
            server = Server(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    if not server:
        sys.exit(f"No free port between {args.port} and {args.port + 9}.")

    url = f"http://localhost:{server.server_address[1]}/"
    remote.PORT = server.server_address[1]
    print(f"\n  Ant is running at {url}")
    if not args.no_window:
        # the real app: it may keep Tailscale pointed at this port for the phone
        remote.REAL = True
        threading.Thread(target=remote.keep_shared, args=(Handler.db,), daemon=True).start()
        push.start(Handler.db, build_state)
        # the real app (not a test server): keep the desktop ant and its Startup shortcut in step with Settings
        buddy.DESKTOP_OK = True
        desk_on = (Handler.db.val("SELECT value FROM settings WHERE key='look_desk'") or "on") == "on"
        custom_db = None if os.path.abspath(args.db) == os.path.abspath(os.path.join(DATA, "ant.db")) else args.db
        threading.Thread(target=buddy.sync, args=(desk_on, custom_db), daemon=True).start()
    print(f"  Data: {os.path.abspath(args.db)}")

    if args.no_window or args.browser:
        if args.browser:
            threading.Timer(0.4, lambda: webbrowser.open(url)).start()
        print("  Press Ctrl+C to stop.\n")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n  Ant stopped.")
        finally:
            server.server_close()
        return

    threading.Thread(target=server.serve_forever, daemon=True).start()
    started = time.time()
    proc = open_window(url)
    print("  Close the Ant window (or press Ctrl+C) to stop.\n")
    try:
        if proc is not None:
            proc.wait()
            # A window that closes within seconds was handed to an Ant window that was already open:
            # keep serving it until Ctrl+C.
            if time.time() - started < 5:
                while True:
                    time.sleep(3600)
        else:
            while True:
                time.sleep(3600)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        server.server_close()
        print("  Ant stopped.")


if __name__ == "__main__":
    main()
