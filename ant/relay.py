"""Reminders while this PC is off, through a small relay you run on Cloudflare's free tier (relay/worker.js).

While Ant runs it works out the reminders of the next week as it would say them if nothing changed until then.
Nothing can change while the PC is off: ticking tasks off on the phone waits until the PC is back. It encrypts
each reminder for each phone, signs its sender token, and hands that queue to the relay, which posts each one at
its time. The relay holds only encrypted messages and tokens that run out an hour after their reminder: never
Ant's key, and never what the reminders say.

While Ant runs it sends reminders itself, so the queue leaves out anything due in the next couple of minutes.
Each time Ant starts it asks the relay what it sent, so the ants on the PC don't say the same thing again.
"""
import hashlib
import json
import logging
import secrets
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from urllib.parse import urlparse

from . import buddy, push, remote

HORIZON_DAYS = 7          # how far ahead the relay gets reminders
LEAD = 120                # seconds: a reminder this close is Ant's own to send
MIN_GAP = 600             # re-send the queue for changed wording at most this often
SYNC_EVERY = 1800         # ask the relay what it sent this often (and when Ant starts)
TTL = 4 * 3600            # the push service keeps an undelivered reminder this long
TOKEN_LIFE = 3600         # each sender token runs out this long after its reminder's time
TEST_TEXT = "Reminders will reach you like this even when your PC is off."


class RelayError(Exception):
    pass


def _get(db, key, default=""):
    v = db.val("SELECT value FROM settings WHERE key=?", (key,))
    return default if v is None else v


def _put(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def config(db):
    """(address, secret) of the connected relay, or None."""
    url, token = _get(db, "relay_url"), _get(db, "relay_token")
    return (url, token) if url and token else None


def clean_url(url):
    url = str(url or "").strip().rstrip("/")
    u = urlparse(url)
    local = u.scheme == "http" and u.hostname in ("127.0.0.1", "localhost")      # a relay running on this PC (tests)
    if not (u.scheme == "https" or local) or not u.hostname or u.path or u.query or len(url) > 200:
        raise RelayError("the relay's address looks like https://ant-relay.you.workers.dev")
    return url


def new_secret():
    return secrets.token_urlsafe(32)


# ------------------------------------------------------------------ talking to the relay

def call(url, token, method, path, data=None, timeout=20):
    """(HTTP status, JSON reply) from the relay; status 0 if it couldn't be reached."""
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url + path, data=body, method=method, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "Ant"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, OSError, ValueError):
        return 0, {}


def explain(status, reply):
    if status == 0:
        return "can't reach the relay"
    if status == 401:
        return "the relay's secret doesn't match"
    if status == 503:
        return "the relay has no secret yet"
    return f"the relay said {status}" + (f": {reply['error']}" if reply.get("error") else "")


# ------------------------------------------------------------------ what to queue

def _at(day, hhmm):
    h, m = (int(x) for x in hhmm.split(":"))
    return datetime(day.year, day.month, day.day, h, m)


def _snooze_until(db):
    try:
        return datetime.fromisoformat(_get(db, "buddy_snooze"))
    except ValueError:
        return None


def _endpoint_tag(endpoint):
    return hashlib.sha256(endpoint.encode("utf-8")).hexdigest()[:8]


def reminders(db, build_state, now):
    """The reminders the relay should send: [(id, when, payload, sub)], one per phone that gets reminders.
    Only reading the database holds its lock; planning the later days happens after."""
    from .api import _rows, state_on          # api imports this module
    with db.lock:
        if not remote.enabled(db):
            return []
        push.forget_missing_devices(db)
        subs = push.subs(db)
        st = build_state(db) if subs else None
        rows = _rows(db) if subs else None
        seen = buddy.seen_today(db, st["today"]) if subs else set()
        snooze = _snooze_until(db)
        db.commit()
    if not subs:
        return []
    look, today = st["look"], date.fromisoformat(st["today"])
    soon = now + timedelta(seconds=LEAD)
    out = []
    for n in range(HORIZON_DAYS + 1):
        day = today + timedelta(days=n)
        times = [(k, _at(day, look["r_" + k])) for k in buddy.TIMED if look.get("r_" + k, "off") != "off"]
        times = [(k, at) for k, at in times if soon < at <= now + timedelta(days=HORIZON_DAYS)
                 and not (n == 0 and k in seen) and not (snooze and at < snooze)]
        if not times:
            continue
        view = st if n == 0 else state_on(rows, day, look["daily_xp"])
        for kind, at in times:
            msg = buddy.message(view, kind, at)
            if msg:
                out.append((day, kind, at, msg))
    # the journal nudge, today: half an hour after the latest task finished without a photo or note
    if look.get("r_journal", "on") == "on" and "journal" not in seen:
        open_ = buddy._undocumented(st, st["today"])
        if open_:
            try:
                at = datetime.fromisoformat(open_[0]["created_at"]) + buddy.JOURNAL_AFTER
            except ValueError:
                at = None
            if at and at > soon and at.date() == today and not (snooze and at < snooze):
                msg = buddy.message(st, "journal", at)
                if msg:
                    out.append((today, "journal", at, msg))
    items = []
    for day, kind, at, msg in out:
        payload = {"title": "Ant", "body": msg["text"], "do": msg["do"], "tag": kind}
        for s in subs:
            rid = f"{day.isoformat()}:{kind}:{s['device']}:{_endpoint_tag(s['endpoint'])}"
            items.append((rid, at, payload, s))
    return items


# ------------------------------------------------------------------ keeping the relay up to date

class _State:
    """What this run of Ant last told the relay. Kept in memory: after a restart the queue is sent again."""
    def __init__(self):
        self.reset()

    def reset(self):
        self.sig = self.ids = None
        self.sent_at = 0.0
        self.changes = self.day = None
        self.first = None          # when the earliest queued reminder is due
        self.dirty = False
        self.synced = 0.0
        self.error = ""
        self.fails = 0
        self.retry_at = 0.0
        self.cache = {}            # encrypted messages, so unchanged reminders aren't encrypted again


_S = _State()
_busy = threading.Lock()


def _message(d, pub, rid, at, payload, sub):
    key = (rid, sub["endpoint"], sub["p256dh"], at, json.dumps(payload, sort_keys=True))
    m = _S.cache.get(key)
    if m is None:
        when = at.timestamp()
        m = push.prepare(d, pub, sub, payload, ttl=TTL, exp=int(when) + TOKEN_LIFE)
        m = {**m, "id": rid, "at": int(when), "body": push.b64u(m["body"])}
        _S.cache[key] = m
    return m


def sync(db, url, token, now=None):
    """Ask the relay what it sent: today's reminders it sent aren't said again on the PC, and a phone whose
    push service says it's gone stops getting reminders. Returns the relay's status, or None."""
    status, reply = call(url, token, "GET", "/status")
    if status != 200:
        _S.error = explain(status, reply)
        return None
    today = (now or datetime.now()).date().isoformat()
    kinds, gone = set(), set()
    for e in reply.get("sent") or []:
        parts = str(e.get("id", "")).split(":")
        if len(parts) != 4:
            continue
        day, kind, dev, tag = parts
        code = e.get("status")
        if isinstance(code, int) and 200 <= code < 300 and day == today:
            kinds.add(kind)
        if code in (404, 410):
            gone.add((dev, tag))
    with db.lock:
        if kinds:
            buddy.mark_seen(db, today, *kinds)
        if gone:
            keep = [s for s in push.subs(db) if (s["device"], _endpoint_tag(s["endpoint"])) not in gone]
            if len(keep) != len(push.subs(db)):
                push._save(db, keep)
        db.commit()
    _S.synced = time.time()
    return reply


def tick(db, build_state, now=None, force=False):
    """Bring the relay up to date if anything changed. Called every minute by push.loop, and when you connect."""
    with _busy:
        return _tick(db, build_state, now, force)


def _tick(db, build_state, now, force):
    now = now or datetime.now()
    with db.lock:
        cfg = config(db)
    if not cfg:
        return None
    url, token = cfg
    t = time.time()
    if not force and t < _S.retry_at:
        return None
    if force or t - _S.synced >= SYNC_EVERY:
        if sync(db, url, token, now) is None:
            return _failed(t)
    with db.lock:
        changes = db.conn.total_changes
    near = _S.first is not None and (_S.first - now).total_seconds() <= LEAD + push.CHECK_EVERY
    if not (force or _S.dirty or changes != _S.changes or now.date() != _S.day or near or _S.sig is None):
        return None
    plan = reminders(db, build_state, now)
    with db.lock:
        d, pub = push.keys(db)
        db.commit()
    _S.changes, _S.day = changes, now.date()      # as it was before planning: a change made meanwhile counts next time
    _S.first = min((at for _, at, _, _ in plan), default=None)
    ids = tuple(sorted(rid for rid, _, _, _ in plan))
    sig = hashlib.sha256(json.dumps([(rid, at.isoformat(), p, s["endpoint"]) for rid, at, p, s in plan],
                                    sort_keys=True).encode("utf-8")).hexdigest()
    if sig == _S.sig and not force:
        _S.dirty = False
        return None
    if ids == _S.ids and t - _S.sent_at < MIN_GAP and not force:
        _S.dirty = True              # only the wording changed: send it in a while
        return None
    items = [_message(d, pub, *p) for p in plan]
    status, reply = call(url, token, "PUT", "/queue", {"items": items}, timeout=30)
    if status != 200:
        _S.error = explain(status, reply)
        return _failed(t)
    live = {(m["id"], m["endpoint"], m["at"]) for m in items}
    _S.cache = {k: m for k, m in _S.cache.items() if (m["id"], m["endpoint"], m["at"]) in live}
    _S.sig, _S.ids, _S.sent_at, _S.dirty = sig, ids, t, False
    _S.error, _S.fails, _S.retry_at = "", 0, 0.0
    return reply


def _failed(t):
    _S.fails += 1
    _S.retry_at = t + min(2 ** _S.fails, 30) * 60
    logging.warning("relay: %s", _S.error)
    return None


# ------------------------------------------------------------------ for Settings, Phone

def connect(db, build_state, url, token):
    url = clean_url(url)
    token = str(token or "").strip()
    if len(token) < 16 or len(token) > 200 or not token.isascii() or " " in token:
        raise RelayError("paste the relay's secret: the one you set as RELAY_TOKEN")
    status, reply = call(url, token, "GET", "/status")
    if status != 200:
        raise RelayError(explain(status, reply))
    with db.lock:
        _put(db, "relay_url", url)
        _put(db, "relay_token", token)
        db.commit()
    _S.reset()
    tick(db, build_state, force=True)


def disconnect(db):
    with db.lock:
        cfg = config(db)
        db.run("DELETE FROM settings WHERE key IN ('relay_url', 'relay_token')")
        db.commit()
    if cfg:
        call(*cfg, "DELETE", "/queue", timeout=10)        # best effort: it sends nothing more either way
    _S.reset()


def info(db):
    """For the Phone settings: where the relay is, what it will send next, what it sent lately."""
    with db.lock:
        cfg = config(db)
    if not cfg:
        return {"on": False}
    url, token = cfg
    status, reply = call(url, token, "GET", "/status", timeout=10)
    out = {"on": True, "host": urlparse(url).hostname, "error": "" if status == 200 else explain(status, reply)}
    if status == 200:
        out["items"] = reply.get("items", 0)
        out["next"] = _local(reply.get("next"))
        sent = [e for e in reply.get("sent") or [] if isinstance(e.get("status"), int) and 200 <= e["status"] < 300]
        out["last"] = _local(sent[-1]["t"] / 1000) if sent else None
    elif _S.error:
        out["error"] = _S.error
    return out


def _local(epoch):
    return datetime.fromtimestamp(epoch).isoformat(timespec="minutes") if epoch else None


def test(db):
    """Send a test to every phone through the relay, now."""
    with db.lock:
        cfg = config(db)
        push.forget_missing_devices(db)
        subs = push.subs(db)
        d, pub = push.keys(db)
        db.commit()
    if not cfg:
        raise RelayError("connect a relay first")
    if not subs:
        raise RelayError("turn on reminders on your phone first")
    ok = 0
    for s in subs:
        m = push.prepare(d, pub, s, {"title": "Ant", "body": TEST_TEXT, "do": "today", "tag": "test"}, ttl=600)
        item = {**m, "id": f"test:{s['device']}", "body": push.b64u(m["body"])}
        status, reply = call(*cfg, "POST", "/send", {"item": item})
        if status != 200:
            raise RelayError(explain(status, reply))
        code = reply.get("status")
        if isinstance(code, int) and 200 <= code < 300:
            ok += 1
        elif code in (404, 410):
            with db.lock:
                push.unsubscribe(db, s["device"])
                db.commit()
    if not ok:
        raise RelayError("the push service didn't take it; turn reminders off and on again on your phone")
    return ok
