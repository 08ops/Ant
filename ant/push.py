"""Reminders on your phone, as notifications (Web Push).

A phone that has Ant on its Home Screen can subscribe to notifications. Its browser gives Ant an address at
its push service (Apple's, for an iPhone) and a public key. When a reminder is due and nobody is at the PC,
Ant encrypts the reminder for that phone (RFC 8291), signs a short token that says who is sending (VAPID,
RFC 8292), and posts it there; the push service only ever sees the encrypted bytes.

Standard library only: P-256 (ECDSA for the token, ECDH for the key), HKDF and AES-128-GCM are written out
below. They only ever handle a few hundred bytes at a time.
"""
import base64
import ctypes
import hashlib
import hmac
import json
import logging
import os
import secrets
import struct
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from urllib.parse import urlparse

from . import buddy, remote

IDLE_AFTER = 10 * 60          # nobody has touched the PC for this long: reminders go to the phone
CHECK_EVERY = 60
SUB = "mailto:ant@example.com"
# where browsers keep their push services; a subscription anywhere else is refused
PUSH_HOSTS = ("push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com")
MAX_SUBS = 10


class PushError(Exception):
    pass


def b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def unb64u(s):
    s = str(s or "")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# ------------------------------------------------------------------ P-256

P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
A = P - 3
B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b
N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
G = (0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296,
     0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5)


def _add(p, q):
    if p is None:
        return q
    if q is None:
        return p
    (x1, y1), (x2, y2) = p, q
    if x1 == x2:
        if (y1 + y2) % P == 0:
            return None
        lam = (3 * x1 * x1 + A) * pow(2 * y1, -1, P) % P
    else:
        lam = (y2 - y1) * pow(x2 - x1, -1, P) % P
    x3 = (lam * lam - x1 - x2) % P
    return x3, (lam * (x1 - x3) - y1) % P


def _mul(k, p):
    out = None
    while k:
        if k & 1:
            out = _add(out, p)
        p = _add(p, p)
        k >>= 1
    return out


def _on_curve(p):
    x, y = p
    return 0 <= x < P and 0 <= y < P and (y * y - (x * x * x + A * x + B)) % P == 0


def point_bytes(p):
    return b"\x04" + p[0].to_bytes(32, "big") + p[1].to_bytes(32, "big")


def point_from(raw):
    if len(raw) != 65 or raw[0] != 4:
        raise PushError("not an uncompressed P-256 public key")
    p = (int.from_bytes(raw[1:33], "big"), int.from_bytes(raw[33:], "big"))
    if not _on_curve(p):
        raise PushError("that public key is not on P-256")
    return p


def new_key():
    """(private number, public key as 65 bytes)"""
    d = secrets.randbelow(N - 1) + 1
    return d, point_bytes(_mul(d, G))


def sign(d, msg):
    """ECDSA P-256 with SHA-256, as JOSE wants it: r and s, 32 bytes each."""
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    while True:
        k = secrets.randbelow(N - 1) + 1
        r = _mul(k, G)[0] % N
        s = pow(k, -1, N) * (z + r * d) % N
        if r and s:
            return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def verify(pub, msg, sig):
    q = point_from(pub)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if not (0 < r < N and 0 < s < N):
        return False
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    w = pow(s, -1, N)
    pt = _add(_mul(z * w % N, G), _mul(r * w % N, q))
    return pt is not None and pt[0] % N == r


def ecdh(d, pub):
    return _mul(d, point_from(pub))[0].to_bytes(32, "big")


# ------------------------------------------------------------------ AES-128-GCM

def _make_sbox():
    sbox = [0] * 256
    p = q = 1
    while True:
        p = (p ^ (p << 1) ^ (0x1b if p & 0x80 else 0)) & 0xff        # p * 3
        q ^= q << 1                                                    # q / 3
        q ^= q << 2
        q ^= q << 4
        q &= 0xff
        if q & 0x80:
            q ^= 0x09
        rot = lambda v, s: ((v << s) | (v >> (8 - s))) & 0xff  # noqa: E731
        sbox[p] = q ^ rot(q, 1) ^ rot(q, 2) ^ rot(q, 3) ^ rot(q, 4) ^ 0x63
        if p == 1:
            break
    sbox[0] = 0x63
    return sbox


SBOX = _make_sbox()


def _xtime(a):
    return ((a << 1) ^ 0x1b) & 0xff if a & 0x80 else a << 1


def _round_keys(key):
    w = list(key)
    rcon = 1
    while len(w) < 176:
        t = w[-4:]
        if len(w) % 16 == 0:
            t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]
            rcon = _xtime(rcon)
        w += [w[-16 + i] ^ t[i] for i in range(4)]
    return [w[i:i + 16] for i in range(0, 176, 16)]


def aes_block(rk, block):
    s = [b ^ k for b, k in zip(block, rk[0])]
    for r in range(1, 11):
        s = [SBOX[b] for b in s]
        s = [s[(i + 4 * (i % 4)) % 16] for i in range(16)]           # shift rows
        if r != 10:                                                    # mix columns
            m = []
            for c in range(0, 16, 4):
                a = s[c:c + 4]
                t = a[0] ^ a[1] ^ a[2] ^ a[3]
                m += [a[i] ^ t ^ _xtime(a[i] ^ a[(i + 1) % 4]) for i in range(4)]
            s = m
        s = [b ^ k for b, k in zip(s, rk[r])]
    return bytes(s)


def _gmul(x, y):
    z, v = 0, y
    for i in range(127, -1, -1):
        if (x >> i) & 1:
            z ^= v
        v = (v >> 1) ^ (0xe1 << 120) if v & 1 else v >> 1
    return z


def _ghash(h, data):
    y = 0
    for i in range(0, len(data), 16):
        y = _gmul(y ^ int.from_bytes(data[i:i + 16].ljust(16, b"\0"), "big"), h)
    return y


def gcm_encrypt(key, iv, plain, aad=b""):
    """AES-128-GCM with a 12-byte nonce: ciphertext followed by the 16-byte tag."""
    rk = _round_keys(key)
    h = int.from_bytes(aes_block(rk, bytes(16)), "big")
    j0 = iv + b"\0\0\0\1"
    out = bytearray()
    for n, i in enumerate(range(0, len(plain), 16)):
        ks = aes_block(rk, iv + struct.pack(">I", n + 2))
        out += bytes(a ^ b for a, b in zip(plain[i:i + 16], ks))
    pad = lambda b: b + bytes(-len(b) % 16)  # noqa: E731
    s = _ghash(h, pad(aad) + pad(bytes(out)) + struct.pack(">QQ", len(aad) * 8, len(out) * 8))
    tag = bytes(a ^ b for a, b in zip(aes_block(rk, j0), s.to_bytes(16, "big")))
    return bytes(out) + tag


# ------------------------------------------------------------------ Web Push

def _hkdf(salt, ikm, info, n):
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    return hmac.new(prk, info + b"\x01", hashlib.sha256).digest()[:n]


def encrypt(plain, ua_public, auth, as_key=None, salt=None):
    """RFC 8291 (aes128gcm): the body to post for one phone. as_key and salt are for tests."""
    d, as_public = as_key or new_key()
    salt = salt or secrets.token_bytes(16)
    secret = ecdh(d, ua_public)
    ikm = _hkdf(auth, secret, b"WebPush: info\0" + ua_public + as_public, 32)
    cek = _hkdf(salt, ikm, b"Content-Encoding: aes128gcm\0", 16)
    nonce = _hkdf(salt, ikm, b"Content-Encoding: nonce\0", 12)
    return salt + struct.pack(">IB", 4096, 65) + as_public + gcm_encrypt(cek, nonce, plain + b"\x02")


def vapid_token(d, endpoint, now=None, exp=None):
    """The signed token that says who is sending. exp: when it runs out (default: in 12 hours; at most 24)."""
    u = urlparse(endpoint)
    claims = {"aud": f"{u.scheme}://{u.netloc}", "exp": int(exp or int(now or time.time()) + 12 * 3600), "sub": SUB}
    signing = (b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode()) + "."
               + b64u(json.dumps(claims, separators=(",", ":")).encode()))
    return signing + "." + b64u(sign(d, signing.encode("ascii")))


# ------------------------------------------------------------------ keys and subscriptions (in settings)

def _get(db, key, default=""):
    v = db.val("SELECT value FROM settings WHERE key=?", (key,))
    return default if v is None else v


def _put(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def keys(db):
    """Ant's own VAPID key pair, made the first time: (private number, public key as base64url)."""
    d = _get(db, "vapid_d")
    pub = _get(db, "vapid_pub")
    if not d or not pub:
        n, raw = new_key()
        d, pub = format(n, "064x"), b64u(raw)
        _put(db, "vapid_d", d)
        _put(db, "vapid_pub", pub)
    return int(d, 16), pub


def subs(db):
    try:
        out = json.loads(_get(db, "push_subs", "[]"))
        return out if isinstance(out, list) else []
    except ValueError:
        return []


def _save(db, items):
    _put(db, "push_subs", json.dumps(items))


def allowed(endpoint):
    u = urlparse(endpoint)
    test = os.environ.get("ANT_PUSH_ALLOW")                     # a test's stand-in push service
    if test and endpoint.startswith(test):
        return True
    host = (u.hostname or "").lower()
    return u.scheme == "https" and any(host == h or host.endswith("." + h) for h in PUSH_HOSTS)


def subscribe(db, device, sub):
    """Keep a phone's push subscription ({endpoint, keys: {p256dh, auth}}), one per paired device."""
    if not device:
        raise PushError("only a paired phone can get reminders")
    if not isinstance(sub, dict):
        raise PushError("send the subscription")
    endpoint = str(sub.get("endpoint") or "")
    k = sub.get("keys") or {}
    if len(endpoint) > 1000 or not allowed(endpoint):
        raise PushError("that isn't a push service Ant knows")
    try:
        p256dh, auth = unb64u(k.get("p256dh")), unb64u(k.get("auth"))
        point_from(p256dh)
    except (ValueError, TypeError, PushError):
        raise PushError("the subscription's keys aren't right") from None
    if len(auth) != 16:
        raise PushError("the subscription's keys aren't right")
    items = [s for s in subs(db) if s.get("device") != device and s.get("endpoint") != endpoint]
    items.append({"device": device, "endpoint": endpoint, "p256dh": b64u(p256dh), "auth": b64u(auth),
                  "created": datetime.now().isoformat(timespec="seconds")})
    _save(db, items[-MAX_SUBS:])


def unsubscribe(db, device):
    _save(db, [s for s in subs(db) if s.get("device") != device])


def forget_missing_devices(db):
    """A device removed in Phone settings gets no more reminders."""
    known = {d.get("id") for d in remote.devices(db)}
    items = subs(db)
    keep = [s for s in items if s.get("device") in known]
    if len(keep) != len(items):
        _save(db, keep)


def has(db, device):
    return any(s.get("device") == device for s in subs(db))


# ------------------------------------------------------------------ sending

def topic(payload):
    return "".join(ch for ch in str(payload.get("tag") or "ant") if ch.isascii() and (ch.isalnum() or ch in "-_"))[:32] or "ant"


def prepare(d, pub, sub, payload, ttl=4 * 3600, urgency="normal", exp=None):
    """One notification, encrypted for this phone and ready to post: here, or later by the relay (relay.py)."""
    return {"endpoint": sub["endpoint"], "ttl": ttl, "urgency": urgency, "topic": topic(payload),
            "body": encrypt(json.dumps(payload).encode("utf-8"), unb64u(sub["p256dh"]), unb64u(sub["auth"])),
            "vapid": f"vapid t={vapid_token(d, sub['endpoint'], exp=exp)}, k={pub}"}


def send_one(d, pub, sub, payload, ttl=4 * 3600, urgency="normal"):
    """Post one notification. Returns the push service's HTTP status (or 0 if it couldn't be reached)."""
    m = prepare(d, pub, sub, payload, ttl, urgency)
    req = urllib.request.Request(m["endpoint"], data=m["body"], method="POST", headers={
        "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
        "TTL": str(ttl), "Urgency": urgency, "Topic": m["topic"], "Authorization": m["vapid"],
    })
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except (urllib.error.URLError, OSError):
        return 0


def notify(db, payload, device=None):
    """Send to every subscribed phone (or one). Subscriptions the push service says are gone are dropped."""
    with db.lock:
        forget_missing_devices(db)
        d, pub = keys(db)
        items = [s for s in subs(db) if device is None or s.get("device") == device]
        db.commit()
    gone, sent = [], 0
    for s in items:
        status = send_one(d, pub, s, payload)
        if status in (404, 410):
            gone.append(s["endpoint"])
        elif 200 <= status < 300:
            sent += 1
        else:
            logging.warning("push to %s: HTTP %s", urlparse(s["endpoint"]).hostname, status)
    if gone:
        with db.lock:
            _save(db, [s for s in subs(db) if s["endpoint"] not in gone])
            db.commit()
    return sent


# ------------------------------------------------------------------ when

class _LastInput(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]


def idle_seconds():
    """How long since anyone used this PC's keyboard or mouse (Windows); elsewhere, always 'a long time'."""
    if os.name != "nt":
        return 10 ** 6
    li = _LastInput()
    li.cbSize = ctypes.sizeof(li)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li)):
        return 0
    return ((ctypes.windll.kernel32.GetTickCount() - li.dwTime) & 0xffffffff) / 1000


def away(db, idle=None):
    """The phone should get reminders now: it is set up for them and nobody is at the PC."""
    if not remote.enabled(db) or not subs(db):
        return False
    return (idle_seconds() if idle is None else idle) >= IDLE_AFTER


def tick(db, build_state, now=None, idle=None):
    """Send the reminder that's due, if nobody is at the PC. The PC's ants then won't say it again."""
    now = now or datetime.now()
    with db.lock:
        if not away(db, idle) or buddy.snoozed(db, now):
            return None
        st = build_state(db)
        msg, skip = buddy.due(st, buddy.seen_today(db, st["today"]), now, phone=True)
        if skip or msg:
            buddy.mark_seen(db, st["today"], *skip, *([msg["kind"]] if msg else []))
            db.commit()
    if msg:
        notify(db, {"title": "Ant", "body": msg["text"], "do": msg["do"], "tag": msg["kind"]})
    return msg


def _safe(fn, what):
    try:
        fn()
    except Exception:  # noqa: BLE001 - keep reminding tomorrow
        logging.exception(what)


def loop(db, build_state):
    from . import relay          # it builds on this module
    # first, before anything is said: what the relay sent while the PC was off
    _safe(lambda: relay.tick(db, build_state), "relay")
    while True:
        time.sleep(CHECK_EVERY)
        _safe(lambda: tick(db, build_state), "phone reminders")
        _safe(lambda: relay.tick(db, build_state), "relay")


def start(db, build_state):
    threading.Thread(target=loop, args=(db, build_state), daemon=True).start()
