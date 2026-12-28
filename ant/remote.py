"""Reaching Ant from your phone.

Ant only listens on this computer (127.0.0.1). Tailscale's `serve` passes requests from your own devices,
over your private tailnet and HTTPS, to that address. Anything that arrives that way counts as remote: it
must come from a device you paired with a one-time code shown on the PC, and carry that device's token in
a cookie. Requests from this computer itself need nothing (that is the Ant window).
"""
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta

COOKIE = "ant_device"
COOKIE_AGE = 400 * 86400          # the longest browsers keep a cookie; it is renewed as the phone uses Ant
CODE_TTL = 600                    # a pairing code lasts 10 minutes
CODE_TRIES = 5
SEEN_EVERY = timedelta(minutes=10)
DEFAULT_CLI = r"C:\Program Files\Tailscale\tailscale.exe"

# set by main.py: only the real app may change Tailscale's settings (tests set ANT_TAILSCALE to a fake)
REAL = False
PORT = 4268

_lock = threading.Lock()
_code = {"code": "", "until": 0.0, "tries": 0}


class RemoteError(Exception):
    pass


# ------------------------------------------------------------------ Tailscale

def cli():
    p = os.environ.get("ANT_TAILSCALE")
    if p:                               # a test's stand-in, and nothing else
        return p if os.path.isfile(p) else None
    return shutil.which("tailscale") or (DEFAULT_CLI if os.path.isfile(DEFAULT_CLI) else None)


def may_change():
    return REAL or bool(os.environ.get("ANT_TAILSCALE"))


def _run(args, timeout=10):
    """(exit code, output) of a tailscale command, or (None, '') when Tailscale isn't installed."""
    c = cli()
    if not c:
        return None, ""
    cmd = ([sys.executable, c] if c.endswith(".py") else [c]) + args
    flags = 0x08000000 if os.name == "nt" else 0          # no console window
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=flags)
        return r.returncode, (r.stdout or "") + (r.stderr or "")
    except subprocess.TimeoutExpired as e:      # `serve` waits when HTTPS isn't on yet; what it printed says why
        out = e.stdout or b""
        out = out.decode("utf-8", "replace") if isinstance(out, bytes) else out
        return -1, out
    except OSError:
        return None, ""


def _json(args):
    code, out = _run(args)
    if code != 0:
        return None
    try:
        return json.loads(out or "{}")
    except ValueError:
        return None


def status(port=None):
    """What the Phone settings show: is Tailscale here and signed in, and does it pass this name to Ant?"""
    port = port or PORT
    out = {"installed": bool(cli()), "running": False, "name": "", "https": False, "serving": False, "url": "", "other": ""}
    if not out["installed"]:
        return out
    st = _json(["status", "--json"])
    if not st:
        return out
    out["running"] = st.get("BackendState") == "Running"
    name = ((st.get("Self") or {}).get("DNSName") or "").rstrip(".")
    out["name"] = name
    out["https"] = bool(name) and name in (st.get("CertDomains") or [])
    if not out["running"] or not name:
        return out
    sv = _json(["serve", "status", "--json"]) or {}
    web = (sv.get("Web") or {}).get(f"{name}:443") or {}
    target = ((web.get("Handlers") or {}).get("/") or {}).get("Proxy", "")
    mine = {f"http://127.0.0.1:{port}", f"http://localhost:{port}", f"127.0.0.1:{port}", str(port)}
    out["serving"] = target.rstrip("/") in mine
    out["other"] = target if target and not out["serving"] else ""
    out["url"] = f"https://{name}" if out["serving"] else ""
    return out


def share(port=None):
    """Ask Tailscale to pass https://<this PC's name>/ to Ant. Returns a link to open when the tailnet
    still has to allow HTTPS (Tailscale prints one), or ''."""
    if not may_change():
        raise RemoteError("only the Ant app itself can change Tailscale's settings")
    code, out = _run(["serve", "--bg", f"http://127.0.0.1:{port or PORT}"], timeout=20)
    if code is None:
        raise RemoteError("Tailscale isn't installed on this PC")
    link = next((w for w in out.split() if w.startswith("https://login.tailscale.com/")), "")
    if code != 0 and not link:
        raise RemoteError("Tailscale said: " + (out.strip().splitlines() or ["it couldn't share Ant"])[-1][:200])
    return link


def unshare():
    if not may_change():
        raise RemoteError("only the Ant app itself can change Tailscale's settings")
    _run(["serve", "--https=443", "off"])


def keep_shared(db):
    """At start-up: if the phone was set up, make sure Tailscale still points at the port Ant got this time."""
    try:
        with db.lock:
            on = enabled(db)
        if on and may_change():
            st = status()
            if st["running"] and st["https"] and not st["serving"]:
                share()
                st = status()
            remember_host(db, st)
    except Exception:  # noqa: BLE001 - never stop Ant starting over this
        pass


def remember_host(db, st):
    """Note the name Tailscale passes to Ant: requests from other devices must be sent to it."""
    if st.get("serving") and st.get("name"):
        with db.lock:
            if host(db) != st["name"].lower():
                _put(db, "phone_host", st["name"].lower())
                db.commit()


def host(db):
    return _get(db, "phone_host", "")


# ------------------------------------------------------------------ settings and devices

def _get(db, key, default=""):
    v = db.val("SELECT value FROM settings WHERE key=?", (key,))
    return default if v is None else v


def _put(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def enabled(db):
    return _get(db, "phone", "off") == "on"


def set_enabled(db, on):
    _put(db, "phone", "on" if on else "off")


def devices(db):
    try:
        out = json.loads(_get(db, "phone_devices", "[]"))
        return out if isinstance(out, list) else []
    except ValueError:
        return []


def _save(db, devs):
    _put(db, "phone_devices", json.dumps(devs))


def _hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def device_for(db, token, now=None):
    """The paired device with this token, or None. Notes when it was last seen (at most every 10 minutes)."""
    if not token or len(token) > 200:
        return None
    h = _hash(token)
    devs = devices(db)
    for d in devs:
        if secrets.compare_digest(d.get("hash", ""), h):
            now = now or datetime.now()
            try:
                stale = now - datetime.fromisoformat(d.get("seen") or d["created"]) > SEEN_EVERY
            except (KeyError, ValueError):
                stale = True
            if stale:
                d["seen"] = now.isoformat(timespec="seconds")
                _save(db, devs)
                db.commit()
            return d
    return None


def remove_device(db, did):
    devs = devices(db)
    keep = [d for d in devs if d.get("id") != did]
    if len(keep) == len(devs):
        raise RemoteError("that device isn't paired")
    _save(db, keep)


def public_devices(db):
    return [{"id": d["id"], "name": d.get("name", "Phone"), "created": d.get("created"), "seen": d.get("seen")} for d in devices(db)]


# ------------------------------------------------------------------ pairing

def new_code(now=None):
    now = now or time.time()
    with _lock:
        _code.update(code=f"{secrets.randbelow(10 ** 6):06d}", until=now + CODE_TTL, tries=0)
        return _code["code"], int(_code["until"])


def current_code(now=None):
    now = now or time.time()
    with _lock:
        return (_code["code"], int(_code["until"])) if _code["code"] and now < _code["until"] else ("", 0)


def device_name(user_agent):
    ua = user_agent or ""
    for key, name in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android phone"), ("Macintosh", "Mac"), ("Windows", "Windows PC")):
        if key in ua:
            return name
    return "Phone"


def pair(db, code, name, now=None):
    """Swap a code shown on the PC for a token kept by the phone. Five wrong tries end the code."""
    now = now or time.time()
    code = "".join(ch for ch in str(code or "")[:40] if ch in "0123456789")
    with _lock:
        live = _code["code"] and now < _code["until"]
        if not live:
            raise RemoteError("that code has run out: show a new one in Ant on your PC")
        if not secrets.compare_digest(code, _code["code"]):
            _code["tries"] += 1
            if _code["tries"] >= CODE_TRIES:
                _code.update(code="", until=0.0)
                raise RemoteError("too many wrong codes: show a new one in Ant on your PC")
            raise RemoteError("that isn't the code on your PC; check it and try again")
        _code.update(code="", until=0.0)
    token = secrets.token_urlsafe(32)
    stamp = datetime.now().isoformat(timespec="seconds")
    devs = devices(db)
    devs.append({"id": secrets.token_hex(4), "name": name or "Phone", "hash": _hash(token), "created": stamp, "seen": stamp})
    _save(db, devs)
    return token
