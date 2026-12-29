"""JSON API for Ant. Every mutating call returns the fresh state so the UI just re-renders."""
import base64
import json
import os
import re
import secrets
from datetime import date, datetime

from . import ai, buddy, page, planner, plantext, push, relay, remote, scene, weather
from .db import now_iso

# Categorical line colours (validated for the dark soil surface), assigned in fixed order.
PALETTE = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"]
KINDS = ("field", "course", "project", "habit")
LEVELS = ("", "new", "beginner", "intermediate", "advanced")
GOAL_STATUS = ("active", "paused", "done", "archived")
RES_KINDS = ("book", "course", "video", "article", "tool", "other")
RES_STATUS = ("queued", "active", "done")
LOG_KINDS = ("study", "read", "build", "practice", "note")
# appearance settings: name -> (default, allowed values)
LOOK = {
    "theme": ("light", ("light", "dark")),
    "accent": ("amber", ("amber", "blue", "green", "pink", "violet", "coral")),
    "size": ("100", ("90", "100", "110", "125")),
    "daily_xp": ("30", ("10", "20", "30", "50", "80")),     # points a day that count as "goal met"
    "tour": ("", ("", "done")),                             # the first-run guide, once finished or skipped
    # the ant who reminds you: in the app, on the desktop (starts with Windows), and when
    "buddy": ("on", ("on", "off")),
    "desk": ("on", ("on", "off")),
    "r_morning": ("09:00", ("off", "07:00", "08:00", "09:00", "10:00", "11:00")),
    "r_afternoon": ("15:00", ("off", "13:00", "14:00", "15:00", "16:00", "17:00")),
    "r_evening": ("20:00", ("off", "18:00", "19:00", "20:00", "21:00", "22:00")),
    "r_journal": ("on", ("on", "off")),
}
AUTO_KINDS = ("create", "branch", "merge", "milestone", "finish", "plan")
PHOTO_TYPES = {"image/jpeg": ("jpg", (b"\xff\xd8\xff",)), "image/png": ("png", (b"\x89PNG\r\n\x1a\n",)),
               "image/webp": ("webp", (b"RIFF",))}
MAX_PHOTOS = 8                      # per journal entry
MAX_PHOTO_BYTES = 8 * 1024 * 1024
_DATA_URL = re.compile(r"^data:(image/[a-z]+);base64,(.+)$", re.S)



def _setting(db, key, default=""):
    v = db.val("SELECT value FROM settings WHERE key=?", (key,))
    return default if v is None else v


def _put_setting(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) "
           "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def _json_setting(db, key):
    try:
        v = json.loads(_setting(db, key) or "null")
    except ValueError:
        return None
    return v if isinstance(v, dict) else None


def _ai_config(db):
    """The Gemini key and model. A key saved in Settings wins over the GEMINI_API_KEY variable."""
    saved = _setting(db, "gemini_key")
    key = saved or ai.env_key()
    model = _setting(db, "gemini_model", ai.DEFAULT_MODEL)
    return key, (model if model in ai.MODEL_IDS else ai.DEFAULT_MODEL), ("settings" if saved else "env" if key else "")


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# ----------------------------------------------------------------- validation

def _s(body, key, maxlen=200, required=False):
    v = body.get(key)
    v = "" if v is None else str(v).strip()[:maxlen]
    if required and not v:
        raise ApiError(f"{key} is required")
    return v


def _int(body, key, default=0, lo=0, hi=10**6):
    try:
        v = int(float(body.get(key, default)))
    except (TypeError, ValueError):
        raise ApiError(f"{key} must be a number")
    return max(lo, min(hi, v))


def _float(body, key, default=0.0, lo=0.0, hi=168.0):
    try:
        v = float(body.get(key, default))
    except (TypeError, ValueError):
        raise ApiError(f"{key} must be a number")
    return max(lo, min(hi, v))


def _date(body, key):
    v = body.get(key)
    if not v:
        return None
    try:
        return date.fromisoformat(str(v)[:10]).isoformat()
    except ValueError:
        raise ApiError(f"{key} must be a date (YYYY-MM-DD)")


def _choice(body, key, options, default):
    v = body.get(key, default)
    if v not in options:
        raise ApiError(f"{key} must be one of: {', '.join(o or '(blank)' for o in options)}")
    return v


def _optid(body, key):
    v = body.get(key)
    if v in (None, "", 0, "0"):
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ApiError(f"{key} must be an id")


def _color(body, default):
    v = str(body.get("color") or "").strip()
    if not v:
        return default
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", v):
        raise ApiError("color must look like #3388ee")
    return v.lower()


def _icon(body):
    # an emoji or a couple of characters; emoji with joiners can run to several code points
    return str(body.get("icon") or "").strip()[:16]


def _trackers(body):
    """What else the goal counts besides time: [{"name": "pages", "target": 300}, ...]."""
    raw = body.get("trackers") or []
    if not isinstance(raw, list):
        raise ApiError("trackers must be a list")
    out, seen = [], set()
    for t in raw[:6]:
        if isinstance(t, str):
            t = {"name": t}
        if not isinstance(t, dict):
            raise ApiError("each tracker needs a name")
        name = str(t.get("name") or "").strip()[:24]
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        try:
            target = max(0, min(10**7, int(float(t.get("target") or 0))))
        except (TypeError, ValueError):
            raise ApiError(f"the target for {name} must be a number")
        out.append({"name": name, "target": target})
    return out


def _amounts(body, trackers):
    raw = body.get("amounts") or {}
    if not isinstance(raw, dict):
        raise ApiError("amounts must be an object")
    names = {t["name"] for t in trackers}
    out = {}
    for k, v in raw.items():
        if k not in names or v in (None, ""):
            continue
        try:
            n = float(v)
        except (TypeError, ValueError):
            raise ApiError(f"{k} must be a number")
        if n:
            out[k] = int(n) if n == int(n) else round(n, 2)
    return out


def _decode_photos(items, room=MAX_PHOTOS):
    """[{"data": "data:image/jpeg;base64,...", "caption": ""}] -> [(mime, bytes, caption)], checked."""
    if not items:
        return []
    if not isinstance(items, list):
        raise ApiError("photos must be a list")
    if len(items) > room:
        raise ApiError(f"an entry holds at most {MAX_PHOTOS} photos")
    out = []
    for it in items:
        if isinstance(it, str):
            it = {"data": it}
        m = _DATA_URL.match(str((it or {}).get("data") or ""))
        if not m or m.group(1) not in PHOTO_TYPES:
            raise ApiError("photos must be JPEG, PNG or WebP images")
        try:
            data = base64.b64decode(m.group(2), validate=False)
        except ValueError:
            raise ApiError("a photo couldn't be read")
        mime = m.group(1)
        if not any(data.startswith(sig) for sig in PHOTO_TYPES[mime][1]) or (mime == "image/webp" and data[8:12] != b"WEBP"):
            raise ApiError("a photo isn't the image type it claims to be")
        if len(data) > MAX_PHOTO_BYTES:
            raise ApiError("a photo is larger than 8 MB")
        out.append((mime, data, str(it.get("caption") or "").strip()[:200]))
    return out


def _store_photos(db, commit_id, goal_id, photos):
    if not photos:
        return
    os.makedirs(db.photo_dir, exist_ok=True)
    for mime, data, caption in photos:
        name = secrets.token_hex(12) + "." + PHOTO_TYPES[mime][0]
        with open(os.path.join(db.photo_dir, name), "wb") as f:
            f.write(data)
        db.run("INSERT INTO photos (commit_id, goal_id, file, caption, created_at) VALUES (?,?,?,?,?)",
               (commit_id, goal_id, name, caption, now_iso()))


def _photo_b64(db, file):
    path = os.path.join(db.photo_dir, file)
    mime = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[file.rsplit(".", 1)[1]]
    with open(path, "rb") as f:
        return mime, base64.b64encode(f.read()).decode("ascii")


def _documented(db, c):
    return bool((c.get("raw") or "").strip() or (c.get("body") or "").strip()
                or db.val("SELECT 1 FROM photos WHERE commit_id=? LIMIT 1", (c["id"],)))


def _drop_auto(db, where, args):
    """Remove automatic entries (a task ticked, a step finished...) that are being undone.
    One you have written up or added photos to is kept as a plain journal entry: documentation is never lost."""
    for c in db.q(f"SELECT * FROM commits WHERE {where}", args):
        if _documented(db, c):
            db.run("UPDATE commits SET kind='note', task_id=NULL WHERE id=?", (c["id"],))
        else:
            db.run("DELETE FROM commits WHERE id=?", (c["id"],))


def _get(db, table, id_):
    row = db.one(f"SELECT * FROM {table} WHERE id = ?", (id_,))
    if not row:
        raise ApiError(f"{table[:-1]} {id_} not found", 404)
    return row


def _next_pos(db, table, goal_id, extra=""):
    v = db.val(f"SELECT MAX(position) FROM {table} WHERE goal_id = ? {extra}", (goal_id,))
    return (v or 0) + 1


# ----------------------------------------------------------------- core actions

def log_commit(db, goal_id, kind, message, minutes=0, milestone_id=None, task_id=None,
               resource_id=None, when=None, amounts=None, raw="", body=""):
    return db.run(
        "INSERT INTO commits (goal_id, milestone_id, task_id, resource_id, kind, message, minutes, created_at, amounts,"
        " raw, body) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (goal_id, milestone_id, task_id, resource_id, kind, message[:300], int(minutes), when or now_iso(),
         json.dumps(amounts or {}), raw, body))


def create_goal(db, body, parent=None, when=None):
    title = _s(body, "title", 120, required=True)
    kind = _choice(body, "kind", KINDS, "project" if parent else "field")
    if parent:
        color = parent["color"]
    else:
        roots = db.val("SELECT COUNT(*) FROM goals WHERE parent_id IS NULL") or 0
        color = PALETTE[roots % len(PALETTE)]
    color = _color(body, color)
    hours = _float(body, "hours_per_week", 5)
    if parent:
        hours = min(hours, parent["hours_per_week"] or hours)
    ts = when or now_iso()
    gid = db.run(
        "INSERT INTO goals (parent_id, fork_milestone_id, title, kind, why, level, brief, target_date,"
        " hours_per_week, color, status, created_at, icon, trackers) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (parent["id"] if parent else None, _optid(body, "fork_milestone_id") if parent else None,
         title, kind, _s(body, "why", 300), _choice(body, "level", LEVELS, ""),
         _s(body, "brief", 6000), _date(body, "target_date"), hours, color, "active", ts,
         _icon(body), json.dumps(_trackers(body))))
    log_commit(db, gid, "create", f"Started “{title}”", when=ts)
    return gid


def insert_roadmap(db, goal_id, milestones, when=None):
    ts = when or now_iso()
    pos = _next_pos(db, "milestones", goal_id)
    made = []
    for m in milestones[:16]:
        title = str(m.get("title", "")).strip()[:140]
        if not title:
            continue
        mid = db.run("INSERT INTO milestones (goal_id, title, detail, position, status, created_at)"
                     " VALUES (?,?,?,?,?,?)",
                     (goal_id, title, str(m.get("detail", "")).strip()[:400], pos, "todo", ts))
        pos += 1
        made.append(mid)
        tpos = _next_pos(db, "tasks", goal_id)
        for t in m.get("tasks", [])[:12]:
            tt = str(t.get("title", "")).strip()[:200]
            if not tt:
                continue
            est = max(5, min(2400, int(t.get("est_min") or 60)))
            db.run("INSERT INTO tasks (goal_id, milestone_id, title, est_min, position, status, created_at)"
                   " VALUES (?,?,?,?,?,?,?)", (goal_id, mid, tt, est, tpos, "todo", ts))
            tpos += 1
        for r in m.get("resources", [])[:6]:
            rt = str(r.get("title", "")).strip()[:200]
            if not rt:
                continue
            url = str(r.get("url") or "").strip()[:500]
            db.run("INSERT INTO resources (goal_id, milestone_id, kind, title, author, url, unit, total, status, created_at)"
                   " VALUES (?,?,?,?,?,?,?,?,?,?)",
                   (goal_id, mid, r.get("kind") if r.get("kind") in RES_KINDS else "other", rt,
                    str(r.get("author", "")).strip()[:120], url if re.match(r"https?://", url) else "",
                    str(r.get("unit") or "chapters").strip()[:20], max(0, int(r.get("total") or 0)), "queued", ts))
    return made


def set_task_status(db, task, status, minutes=None, when=None):
    if task["status"] == status:
        return
    ts = when or now_iso()
    if status == "done":
        db.run("UPDATE tasks SET status='done', done_at=? WHERE id=?", (ts, task["id"]))
        log_commit(db, task["goal_id"], "task", task["title"],
                   task["est_min"] if minutes is None else minutes,
                   milestone_id=task["milestone_id"], task_id=task["id"], when=ts)
        _maybe_close_chamber(db, task["milestone_id"], ts)
    else:
        db.run("UPDATE tasks SET status=?, done_at=NULL WHERE id=?", (status, task["id"]))
        if task["status"] == "done":
            _drop_auto(db, "task_id=? AND kind='task'", (task["id"],))
        _maybe_reopen_chamber(db, task["milestone_id"])


def _maybe_close_chamber(db, milestone_id, ts):
    if not milestone_id:
        return
    m = db.one("SELECT * FROM milestones WHERE id=?", (milestone_id,))
    if not m or m["status"] == "done":
        return
    left = db.val("SELECT COUNT(*) FROM tasks WHERE milestone_id=? AND status='todo'", (milestone_id,))
    if left == 0:
        set_milestone_status(db, m, "done", ts)


def _maybe_reopen_chamber(db, milestone_id):
    if not milestone_id:
        return
    m = db.one("SELECT * FROM milestones WHERE id=?", (milestone_id,))
    left = db.val("SELECT COUNT(*) FROM tasks WHERE milestone_id=? AND status='todo'", (milestone_id,))
    if m and m["status"] == "done" and left:
        set_milestone_status(db, m, "todo")


def set_milestone_status(db, m, status, when=None):
    if m["status"] == status:
        return
    if status == "done":
        ts = when or now_iso()
        db.run("UPDATE milestones SET status='done', done_at=? WHERE id=?", (ts, m["id"]))
        log_commit(db, m["goal_id"], "milestone", f"Finished step “{m['title']}”", milestone_id=m["id"], when=ts)
    else:
        db.run("UPDATE milestones SET status='todo', done_at=NULL WHERE id=?", (m["id"],))
        _drop_auto(db, "milestone_id=? AND kind='milestone'", (m["id"],))


def _rows(db):
    return (db.q("SELECT * FROM goals ORDER BY id"),
            db.q("SELECT * FROM milestones ORDER BY goal_id, position, id"),
            db.q("SELECT * FROM tasks ORDER BY goal_id, position, id"),
            db.q("SELECT * FROM resources ORDER BY goal_id, id"),
            db.q("SELECT * FROM commits ORDER BY created_at DESC, id DESC"))


def state_on(rows, day, daily_xp):
    """What the reminders would see on a later day if nothing changed until then: the list the planner would
    give that day, nothing done yet, and the streak as it would stand. rows: from _rows(db), read once and
    left as they are (the planner works on copies), so this needs no lock. Used by relay.py."""
    goals, milestones, tasks, resources, commits = ([dict(r) for r in table] for table in rows)
    st = planner.compute(goals, milestones, tasks, resources, commits, today=day)
    st["xp"] = planner.compute_xp(commits, goals, int(daily_xp), today=day)
    st["commits"] = []
    return st


def build_state(db):
    goals, milestones, tasks, resources, commits = _rows(db)
    st = planner.compute(goals, milestones, tasks, resources, commits)
    # a whole task on today's list stays there until it's done; from tomorrow it shows as carried over
    by_id = {t["id"]: t for t in st["tasks"]}
    fresh = [e["task_id"] for e in st["schedule"].get(st["today"], [])
             if e["minutes"] >= e["of"] and not by_id[e["task_id"]].get("planned_for")]
    if fresh:
        db.run(f"UPDATE tasks SET planned_for=? WHERE id IN ({','.join('?' * len(fresh))}) AND planned_for IS NULL",
               (st["today"], *fresh))
        db.commit()
        for i in fresh:
            by_id[i]["planned_for"] = st["today"]
    # tracking fields: each goal's own counters and how much has been logged against them
    totals = {}
    for c in commits:
        for k, n in json.loads(c.get("amounts") or "{}").items():
            t = totals.setdefault(c["goal_id"], {})
            t[k] = t.get(k, 0) + n
    for g in st["goals"]:
        tr = json.loads(g.get("trackers") or "[]")
        got = totals.get(g["id"], {})
        g["trackers"] = [{**t, "total": got.get(t["name"], 0)} for t in tr]
    photos = {}
    for ph in db.q("SELECT id, commit_id, goal_id, file, caption FROM photos ORDER BY id"):
        photos.setdefault(ph["commit_id"], []).append(ph)
    for c in commits:
        c["photos"] = photos.get(c["id"], [])
        c["doc"] = bool(c["raw"].strip() or c["body"].strip() or c["photos"])
    for c in st["commits"]:
        c["amounts"] = json.loads(c.get("amounts") or "{}")
    st["look"] = {k: _setting(db, "look_" + k, d) for k, (d, _) in LOOK.items()}
    st["xp"] = planner.compute_xp(commits, goals, int(st["look"]["daily_xp"]))
    key, model, source = _ai_config(db)
    # never send the key itself to the page: only whether there is one, and its last 4 characters
    st["ai"] = {"configured": bool(key), "source": source, "key_hint": key[-4:] if key else "",
                "model": model, "models": ai.MODELS}
    for g in st["goals"]:      # models can be large: the 3D tab fetches its own
        g["has_scene"] = bool(g.pop("scene", ""))
        tok, title, at = g.pop("page", ""), g.pop("page_title", ""), g.pop("page_at", None)
        g["page"] = {"url": f"/p/{tok}/", "title": title, "at": at} if tok else None
    place = _json_setting(db, "weather_place")
    st["weather"] = {"place": place["label"] if place else ""}
    st["phone"] = {"on": remote.enabled(db), "paired": len(remote.devices(db))}
    return st


# ----------------------------------------------------------------- routing

ROUTES = []


def route(method, pattern, locked=True):
    def deco(fn):
        ROUTES.append((method, re.compile("^" + pattern + "$"), fn, locked))
        return fn
    return deco


def dispatch(db, method, path, body):
    for m, rx, fn, locked in ROUTES:
        if m != method:
            continue
        match = rx.match(path)
        if not match:
            continue
        args = [int(a) for a in match.groups()]
        if not locked:
            return fn(db, body, *args)
        with db.lock:
            try:
                out = fn(db, body, *args) or {}
                db.commit()
            except Exception:
                db.rollback()
                raise
            if method == "DELETE" or out.pop("_sweep", False):
                db.sweep_photos()
            if method != "GET" or "state" not in out:
                out.setdefault("state", build_state(db))
            return out
    raise ApiError("not found", 404)


@route("GET", r"/api/state")
def get_state(db, body):
    return {"state": build_state(db)}


@route("GET", r"/api/ping")
def ping(db, body):
    return {"ant": True, "state": None}


@route("GET", r"/api/export")
def export(db, body):
    return {"exported_at": now_iso(),
            **{t: db.q(f"SELECT * FROM {t} ORDER BY id") for t in
               ("goals", "milestones", "tasks", "resources", "commits", "photos")},
            "state": None}


# goals ------------------------------------------------------------------------

@route("POST", r"/api/goals")
def post_goal(db, body):
    return {"goal_id": create_goal(db, body)}


@route("PATCH", r"/api/goals/(\d+)")
def patch_goal(db, body, gid):
    g = _get(db, "goals", gid)
    sets = {}
    if "title" in body:
        sets["title"] = _s(body, "title", 120, required=True)
    for k, n in (("why", 300), ("brief", 6000), ("story", 40000)):
        if k in body:
            sets[k] = _s(body, k, n)
    if "story" in sets:
        sets["story_at"] = now_iso() if sets["story"] else None
    if "kind" in body:
        sets["kind"] = _choice(body, "kind", KINDS, g["kind"])
    if "level" in body:
        sets["level"] = _choice(body, "level", LEVELS, g["level"])
    if "target_date" in body:
        sets["target_date"] = _date(body, "target_date")
    if "hours_per_week" in body:
        sets["hours_per_week"] = _float(body, "hours_per_week", g["hours_per_week"])
    if "color" in body:
        sets["color"] = _color(body, g["color"])
    if "icon" in body:
        sets["icon"] = _icon(body)
    if "trackers" in body:
        sets["trackers"] = json.dumps(_trackers(body))
    if "status" in body and g["status"] != "merged":
        st = _choice(body, "status", GOAL_STATUS, g["status"])
        if st != g["status"]:
            sets["status"] = st
            if st == "done":
                sets["finished_at"] = now_iso()
                log_commit(db, gid, "finish", f"Finished “{g['title']}”")
            elif g["status"] == "done":
                sets["finished_at"] = None
                _drop_auto(db, "goal_id=? AND kind='finish'", (gid,))
    if sets:
        db.run(f"UPDATE goals SET {', '.join(k + '=?' for k in sets)} WHERE id=?", (*sets.values(), gid))


@route("DELETE", r"/api/goals/(\d+)")
def delete_goal(db, body, gid):
    _get(db, "goals", gid)
    db.run("DELETE FROM goals WHERE id=?", (gid,))


@route("POST", r"/api/goals/(\d+)/branch")
def branch_goal(db, body, gid):
    parent = _get(db, "goals", gid)
    if parent["status"] not in ("active", "paused"):
        raise ApiError("you can only start a side project from a goal that's still open")
    body = dict(body)
    if not body.get("fork_milestone_id"):
        cur = db.one("SELECT id FROM milestones WHERE goal_id=? AND status='todo' ORDER BY position, id LIMIT 1", (gid,))
        body["fork_milestone_id"] = cur["id"] if cur else None
    fork = _optid(body, "fork_milestone_id")
    if fork:
        m = _get(db, "milestones", fork)
        if m["goal_id"] != gid:
            raise ApiError("that step belongs to another goal")
    child = create_goal(db, body, parent=parent)
    title = _s(body, "title", 120)
    where = f" at “{m['title']}”" if fork else ""
    log_commit(db, gid, "branch", f"Started side project “{title}”{where}", milestone_id=fork)
    return {"goal_id": child}


@route("POST", r"/api/goals/(\d+)/merge")
def merge_goal(db, body, gid):
    g = _get(db, "goals", gid)
    if not g["parent_id"]:
        raise ApiError("only side projects go back to a main goal; use Finish for a main goal")
    if g["status"] == "merged":
        raise ApiError("this side project is already finished")
    into = _optid(body, "merge_milestone_id")
    if into:
        m = _get(db, "milestones", into)
        if m["goal_id"] != g["parent_id"]:
            raise ApiError("that step belongs to another goal")
    note = _s(body, "note", 300)
    ts = now_iso()
    dropped = db.val("SELECT COUNT(*) FROM tasks WHERE goal_id=? AND status='todo'", (gid,))
    db.run("UPDATE tasks SET status='dropped' WHERE goal_id=? AND status='todo'", (gid,))
    db.run("UPDATE goals SET status='merged', merge_milestone_id=?, merge_note=?, finished_at=? WHERE id=?",
           (into, note, ts, gid))
    msg = f"Finished side project “{g['title']}”" + (f": {note}" if note else "")
    log_commit(db, g["parent_id"], "merge", msg, milestone_id=into, when=ts)
    log_commit(db, gid, "merge", "Finished, back to the main goal" + (f": {note}" if note else ""), when=ts)
    return {"dropped": dropped}


@route("POST", r"/api/goals/(\d+)/suggest", locked=False)
def suggest(db, body, gid):
    with db.lock:
        g = _get(db, "goals", gid)
        ms = db.q("SELECT * FROM milestones WHERE goal_id=? ORDER BY position, id", (gid,))
        tasks = db.q("SELECT * FROM tasks WHERE goal_id=? AND status!='dropped' ORDER BY position, id", (gid,))
        res = db.q("SELECT * FROM resources WHERE goal_id=?", (gid,))
        done_res = db.q("SELECT title, author, kind FROM resources WHERE status='done'")
        parent = db.one("SELECT title FROM goals WHERE id=?", (g["parent_id"],)) if g["parent_id"] else None
        tree = [gid] + [r["id"] for r in db.q("SELECT id FROM goals WHERE parent_id=?", (gid,))]
        log = db.q(f"SELECT created_at, minutes, message, kind FROM commits WHERE goal_id IN ({','.join('?' * len(tree))})"
                   " AND kind NOT IN ('create','plan') ORDER BY created_at DESC LIMIT 40", tree)
        others = [r["title"] for r in db.q("SELECT title FROM goals WHERE id!=? AND status='active' AND parent_id IS NULL", (gid,))]
        key, model, _ = _ai_config(db)

    warning = None
    if body.get("use_ai") and key:
        context = {
            "today": date.today().isoformat(),
            "what_they_want": _s(body, "request", 4000) or None,
            "goal": {k: g[k] for k in ("title", "kind", "why", "level", "brief", "target_date", "hours_per_week")},
            "side_project_of": parent["title"] if parent else None,
            "chambers_so_far": [{"title": m["title"], "done": m["status"] == "done",
                                 "tasks": [{"title": t["title"], "done": t["status"] == "done"}
                                           for t in tasks if t["milestone_id"] == m["id"]]} for m in ms],
            "resources_in_this_goal": [{k: r[k] for k in ("kind", "title", "author", "status", "progress", "total", "unit")}
                                       for r in res],
            "finished_resources_anywhere": done_res,
            "recent_work_log": [f"{c['created_at'][:10]} · {c['minutes']} min · {c['message']}" for c in log],
            "other_goals": others,
        }
        try:
            return {"suggestion": ai.suggest(context, key, model), "state": None}
        except ai.AIError as e:
            warning = f"Gemini unavailable: {e}. Showing the built-in roadmap instead."
    elif body.get("use_ai"):
        warning = "No Gemini key yet: add a free one in Settings. Showing the built-in roadmap."
    out = planner.suggest_from_template(g, ms, res, done_res)
    if warning:
        out["warning"] = warning
    return {"suggestion": out, "state": None}


@route("POST", r"/api/plan/parse", locked=False)
def parse_plan(db, body):
    """Read a plan pasted from Claude (or anywhere) into steps and tasks, for a preview. Saves nothing.
    A 3D model of what's being built can come after the steps: it's read too, and handed back as text
    for the roadmap call to save once the steps exist."""
    text, model = plantext.split_model(_s(body, "text", 40000 + scene.MAX_TEXT))
    plan = plantext.parse_plan(text[:40000])
    if model:
        try:
            sc, warnings = scene.parse(model)
            plan["model"] = {"text": model, "title": sc["title"], "parts": len(sc["parts"]),
                             "steps": len(sc["steps"]), "warnings": warnings}
        except scene.SceneError as e:
            plan["model"] = {"error": str(e)}
    return {"plan": plan}


def _scene_steps(db, gid):
    return [m["id"] for m in db.q("SELECT id FROM milestones WHERE goal_id=? ORDER BY position, id", (gid,))]


def _scene(db, gid, text):
    try:
        return scene.parse(text, _scene_steps(db, gid))
    except scene.SceneError as e:
        raise ApiError(str(e))


@route("POST", r"/api/goals/(\d+)/scene/parse")
def parse_scene(db, body, gid):
    """Read a 3D model pasted from Claude, for the live preview. Saves nothing."""
    _get(db, "goals", gid)
    model, warnings = _scene(db, gid, _s(body, "text", scene.MAX_TEXT + 1))
    return {"scene": model, "warnings": warnings, "state": None}


@route("GET", r"/api/goals/(\d+)/scene")
def get_scene(db, body, gid):
    g = _get(db, "goals", gid)
    return {"scene": json.loads(g["scene"]) if g["scene"] else None, "at": g["scene_at"], "state": None}


@route("POST", r"/api/goals/(\d+)/scene")
def save_scene(db, body, gid):
    """Save the goal's 3D model from Claude's answer or the edited JSON; empty text removes it."""
    _get(db, "goals", gid)
    text = _s(body, "text", scene.MAX_TEXT + 1)
    if not text:
        db.run("UPDATE goals SET scene='', scene_at=NULL WHERE id=?", (gid,))
        return {"scene": None}
    model, warnings = _scene(db, gid, text)
    db.run("UPDATE goals SET scene=?, scene_at=? WHERE id=?",
           (json.dumps(model, ensure_ascii=False, separators=(",", ":")), now_iso(), gid))
    return {"scene": model, "warnings": warnings}


def _entry_context(db, g, mid, tid, body):
    step = db.one("SELECT title, detail FROM milestones WHERE id=?", (mid,)) if mid else None
    task = db.one("SELECT title, est_min FROM tasks WHERE id=?", (tid,)) if tid else None
    earlier = db.q("SELECT created_at, message, body FROM commits WHERE goal_id=? AND (body!='' OR raw!='')"
                   " ORDER BY created_at DESC LIMIT 5", (g["id"],))
    return {
        "today": date.today().isoformat(),
        "goal": {"title": g["title"], "kind": g["kind"], "why": g["why"]},
        "step": step["title"] if step else None,
        "task_just_finished": task["title"] if task else None,
        "minutes_spent": _int(body, "minutes", 0, 0, 2400) or None,
        "counts": body.get("amounts") if isinstance(body.get("amounts"), dict) else None,
        "rough_notes": _s(body, "raw", 8000),
        "earlier_entries_for_tone": [f"{c['created_at'][:10]}: {c['message']}" for c in earlier],
    }


@route("POST", r"/api/ai/entry", locked=False)
def ai_entry(db, body):
    """Turn rough notes and photos into a journal entry (title and write-up). Saves nothing."""
    with db.lock:
        g = _get(db, "goals", _int(body, "goal_id", 0, 1))
        c = _get(db, "commits", _int(body, "commit_id", 0, 1)) if body.get("commit_id") else None
        mid = _optid(body, "milestone_id") or (c["milestone_id"] if c else None)
        tid = c["task_id"] if c else None
        context = _entry_context(db, g, mid, tid, body)
        kept = []
        if c:
            ids = {int(i) for i in (body.get("photo_ids") or []) if str(i).isdigit()}
            kept = [ph["file"] for ph in db.q("SELECT id, file FROM photos WHERE commit_id=? ORDER BY id", (c["id"],))
                    if ph["id"] in ids]
        key, model, _ = _ai_config(db)
    if not key:
        raise ApiError("no Gemini key yet: add a free one in Settings, or use the prompt for Claude")
    images = []
    for f in kept:
        try:
            images.append(_photo_b64(db, f))
        except OSError:
            pass
    images += [(mime, base64.b64encode(data).decode("ascii"))
               for mime, data, _ in _decode_photos(body.get("photos"), MAX_PHOTOS - len(images))]
    if not context["rough_notes"] and not images and not context["task_just_finished"]:
        raise ApiError("write a few words or add a photo first")
    try:
        return {"entry": ai.write_entry(context, images, key, model)}
    except ai.AIError as e:
        raise ApiError(f"Gemini: {e}", 502)


def _story_context(db, gid):
    """Everything the story is compiled from: the goal, its steps, side projects, resources and the whole journal."""
    g = _get(db, "goals", gid)
    kids = db.q("SELECT id, title, status, why FROM goals WHERE parent_id=? ORDER BY id", (gid,))
    tree = [gid] + [k["id"] for k in kids]
    marks = ",".join("?" * len(tree))
    entries = db.q(f"SELECT id, goal_id, milestone_id, created_at, message, body, raw, minutes FROM commits"
                   f" WHERE goal_id IN ({marks}) AND kind NOT IN ('create','plan') ORDER BY created_at, id", tree)
    photos = {}
    for ph in db.q(f"SELECT id, commit_id, caption FROM photos WHERE goal_id IN ({marks}) ORDER BY id", tree):
        photos.setdefault(ph["commit_id"], []).append({"id": ph["id"], **({"caption": ph["caption"]} if ph["caption"] else {})})
    steps = db.q(f"SELECT id, goal_id, title, detail, status, done_at FROM milestones WHERE goal_id IN ({marks})"
                 " ORDER BY goal_id, position, id", tree)
    step_title = {m["id"]: m["title"] for m in steps}
    titles = {k["id"]: k["title"] for k in kids}
    journal, budget = [], 40000
    for e in reversed(entries):                    # newest first until the budget runs out, then back in order
        item = {"date": e["created_at"][:10], "title": e["message"]}
        text = (e["body"] or e["raw"]).strip()
        if text:
            item["text"] = text[:3000]
        if e["minutes"]:
            item["minutes"] = e["minutes"]
        if e["milestone_id"] in step_title:
            item["step"] = step_title[e["milestone_id"]]
        if e["goal_id"] != gid:
            item["side_project"] = titles.get(e["goal_id"])
        if e["id"] in photos:
            item["photos"] = photos[e["id"]]
        budget -= len(json.dumps(item, ensure_ascii=False))
        if budget < 0:
            break
        journal.append(item)
    journal.reverse()
    res = db.q(f"SELECT kind, title, author, status FROM resources WHERE goal_id IN ({marks}) ORDER BY id", tree)
    used = {p["id"] for e in journal for p in e.get("photos", [])}
    return g, {
        "goal": {k: g[k] for k in ("title", "kind", "why", "target_date", "status")},
        "started": g["created_at"][:10],
        "today": date.today().isoformat(),
        "hours_logged": round(sum(e["minutes"] for e in entries) / 60, 1),
        "steps": [{"title": m["title"], "detail": m["detail"] or None, "done": m["status"] == "done",
                   "done_on": (m["done_at"] or "")[:10] or None} for m in steps if m["goal_id"] == gid],
        "side_projects": [{"title": k["title"], "why": k["why"] or None, "finished": k["status"] in ("merged", "done")} for k in kids],
        "resources": [{k: r[k] for k in ("kind", "title", "author", "status") if r[k]} for r in res],
        "journal": journal,
    }, used


_PHOTO_REF = re.compile(r"!\[([^\]]*)\]\(photo:(\d+)\)")


def _story_doc(title, markdown, photo_ids):
    """The saved story: a "# title" line, then the markdown, keeping only photo references this goal has."""
    seen = set()

    def keep(m):
        pid = int(m.group(2))
        if pid not in photo_ids or pid in seen:
            return ""
        seen.add(pid)
        return m.group(0)
    body = _PHOTO_REF.sub(keep, markdown.strip())
    body = re.sub(r"\n{3,}", "\n\n", body)
    if title and not body.startswith("# "):
        body = f"# {title}\n\n{body}"
    return body[:40000]


@route("POST", r"/api/goals/(\d+)/story/ai", locked=False)
def ai_story(db, body, gid):
    """Compile the goal's journal into one formatted write-up with Gemini, and save it as the goal's story."""
    with db.lock:
        _, context, photo_ids = _story_context(db, gid)
        key, model, _ = _ai_config(db)
    if not key:
        raise ApiError("no Gemini key yet: add a free one in Settings, or use the prompt for Claude")
    if not context["journal"]:
        raise ApiError("there is nothing in this goal's journal yet")
    try:
        out = ai.write_story(context, key, model)
    except ai.AIError as e:
        raise ApiError(f"Gemini: {e}", 502)
    if not out["markdown"]:
        raise ApiError("Gemini sent back an empty story; try again", 502)
    doc = _story_doc(out["title"], out["markdown"], photo_ids)
    with db.lock:
        try:
            _get(db, "goals", gid)
            db.run("UPDATE goals SET story=?, story_at=? WHERE id=?", (doc, now_iso(), gid))
            db.commit()
        except Exception:
            db.rollback()
            raise
        return {"story": doc, "state": build_state(db)}


@route("POST", r"/api/settings/look")
def save_look(db, body):
    for k, (_, options) in LOOK.items():
        if k in body:
            v = str(body[k])
            if v not in options:
                raise ApiError(f"{k} must be one of: {', '.join(options)}")
            db.run("INSERT INTO settings (key, value) VALUES (?, ?) "
                   "ON CONFLICT(key) DO UPDATE SET value=excluded.value", ("look_" + k, v))
    if "desk" in body:
        buddy.sync(str(body["desk"]) == "on", db.path)
    return {}


# the weather over the colony -------------------------------------------------------

@route("GET", r"/api/weather", locked=False)
def get_weather(db, body):
    """The weather where you live, if you gave Ant your town: from Open-Meteo, fetched at most every half hour."""
    with db.lock:
        place, cached = _json_setting(db, "weather_place"), _json_setting(db, "weather_now")
    if not place:
        return {"weather": None, "state": None}
    w, new = weather.current(place, cached)       # may wait on the network: not under the lock
    if new:
        with db.lock:
            _put_setting(db, "weather_now", json.dumps(w))
            db.commit()
    return {"weather": w, "state": None}


@route("POST", r"/api/settings/weather", locked=False)
def save_weather_place(db, body):
    """Your town, for the colony's weather: looked up once to find where it is. An empty town turns the weather off."""
    town = _s(body, "town", 80)
    place = None
    if town:
        try:
            place = weather.find_place(town)
        except weather.WeatherError as e:
            raise ApiError(str(e))
        if not place:
            raise ApiError(f"couldn't find a town called \u201c{town}\u201d: check the spelling, or add the country after a comma")
    with db.lock:
        try:
            if place:
                _put_setting(db, "weather_place", json.dumps(place))
            else:
                db.run("DELETE FROM settings WHERE key='weather_place'")
            db.run("DELETE FROM settings WHERE key='weather_now'")
            db.commit()
        except Exception:
            db.rollback()
            raise
        return {"place": place["label"] if place else "", "state": build_state(db)}


# the ant who reminds you ----------------------------------------------------------

# phone -------------------------------------------------------------------------
# These are for the Ant window on the PC only (main.py turns away other devices).

def _phone(db, link=""):
    st = remote.status()        # asks Tailscale: done outside the lock
    remote.remember_host(db, st)
    with db.lock:
        on = remote.enabled(db)
        devs = remote.public_devices(db)
        for d in devs:
            d["push"] = push.has(db, d["id"])
    code, until = remote.current_code()
    return {"on": on, "tailscale": st, "devices": devs, "code": code, "code_until": until, "link": link, "state": None}


@route("GET", r"/api/phone", locked=False)
def get_phone(db, body):
    return _phone(db)


@route("POST", r"/api/phone/code", locked=False)
def post_phone_code(db, body):
    remote.new_code()
    return _phone(db)


@route("POST", r"/api/phone/setup", locked=False)
def post_phone_setup(db, body):
    """Ask Tailscale to pass this PC's tailnet name to Ant, and let paired phones in."""
    try:
        link = remote.share()
    except remote.RemoteError as e:
        raise ApiError(str(e))
    with db.lock:
        remote.set_enabled(db, True)
        db.commit()
    if not remote.current_code()[0]:
        remote.new_code()
    return _phone(db, link)


@route("POST", r"/api/phone/off", locked=False)
def post_phone_off(db, body):
    with db.lock:
        remote.set_enabled(db, False)
        db.commit()
    try:
        remote.unshare()
    except remote.RemoteError as e:
        raise ApiError(str(e))
    return _phone(db)


@route("POST", r"/api/phone/forget", locked=False)
def post_phone_forget(db, body):
    with db.lock:
        try:
            remote.remove_device(db, _s(body, "id", 20))
        except remote.RemoteError as e:
            raise ApiError(str(e))
        push.forget_missing_devices(db)
        db.commit()
    return _phone(db)


# reminders while this PC is off: a relay on Cloudflare (relay.py) ------------------

def _relay(fn):
    try:
        return fn()
    except relay.RelayError as e:
        raise ApiError(str(e))


@route("GET", r"/api/phone/relay", locked=False)
def get_relay(db, body):
    return {**relay.info(db), "state": None}


@route("POST", r"/api/phone/relay", locked=False)
def post_relay(db, body):
    _relay(lambda: relay.connect(db, build_state, _s(body, "url", 300), _s(body, "token", 300)))
    return {**relay.info(db), "state": None}


@route("POST", r"/api/phone/relay/off", locked=False)
def post_relay_off(db, body):
    relay.disconnect(db)
    return {**relay.info(db), "state": None}


@route("POST", r"/api/phone/relay/sync", locked=False)
def post_relay_sync(db, body):
    relay.tick(db, build_state, force=True)
    return {**relay.info(db), "state": None}


@route("POST", r"/api/phone/relay/test", locked=False)
def post_relay_test(db, body):
    return {"sent": _relay(lambda: relay.test(db)), "state": None}


# reminders as notifications on the phone ------------------------------------------

@route("GET", r"/api/push")
def get_push(db, body):
    """Ant's public key for the phone to subscribe with, and whether this phone already gets reminders."""
    return {"key": push.keys(db)[1], "on": push.has(db, body.get("_device")), "state": None}


@route("POST", r"/api/push/subscribe")
def post_push_subscribe(db, body):
    try:
        push.subscribe(db, body.get("_device"), body.get("sub"))
    except push.PushError as e:
        raise ApiError(str(e))
    return {"on": True, "state": None}


@route("POST", r"/api/push/unsubscribe")
def post_push_unsubscribe(db, body):
    push.unsubscribe(db, body.get("_device"))
    return {"on": False, "state": None}


@route("POST", r"/api/push/test", locked=False)
def post_push_test(db, body):
    dev = body.get("_device")
    with db.lock:
        if not dev or not push.has(db, dev):
            raise ApiError("turn on reminders on this phone first")
    sent = push.notify(db, {"title": "Ant", "body": "Reminders will show up here like this.", "do": "today", "tag": "test"}, device=dev)
    if not sent:
        raise ApiError("the push service didn't take it; try turning reminders off and on again")
    return {"sent": sent, "state": None}


def _due(db, now):
    st = build_state(db)
    msg, skip = (None, []) if buddy.snoozed(db, now) else buddy.due(st, buddy.seen_today(db, st["today"]), now)
    if skip:
        buddy.mark_seen(db, st["today"], *skip)
    return msg


@route("GET", r"/api/buddy")
def get_buddy(db, body):
    """What the ant in the page should say now (a reminder that's due), and anything the desktop ant handed over."""
    now = datetime.now()
    return {"say": _due(db, now), "do": buddy.take_from_window(db, now), "state": None}


@route("GET", r"/api/buddy/say")
def get_buddy_say(db, body):
    """The same for a phone, which leaves what the desktop ant handed over for the window on the PC."""
    return {"say": _due(db, datetime.now()), "state": None}


@route("POST", r"/api/buddy/seen")
def post_buddy_seen(db, body):
    """A reminder was shown. 'later' brings reminders back in a while instead of dropping this one."""
    now = datetime.now()
    if body.get("later"):
        buddy.snooze(db, now, 45)
    else:
        buddy.mark_seen(db, date.today().isoformat(), _choice(body, "kind", buddy.KINDS, "morning"))
    return {"state": None}


@route("POST", r"/api/show")
def post_show(db, body):
    """Ask the Ant window to open something when it next has focus: a goal ("goal:7"), a goal just planned
    for you, which the ant then announces ("planned:7"), or today's list ("today"). Used by the Claude skill."""
    what = _s(body, "what", 40)
    m = re.fullmatch(r"(goal|planned):(\d+)(?:/3d)?|today", what)
    if not m:
        raise ApiError("what must be today, goal:<id>, goal:<id>/3d or planned:<id>")
    if m.group(2):
        _get(db, "goals", int(m.group(2)))
    buddy.hand_to_window(db, what, datetime.now())
    return {"state": None}


@route("POST", r"/api/buddy/poke")
def post_buddy_poke(db, body):
    """Settings' 'Try it': the desktop ant walks on and says hello."""
    db.run("INSERT INTO settings (key, value) VALUES ('buddy_poke', ?) "
           "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (now_iso(),))
    buddy.sync(_setting(db, "look_desk", "on") == "on", db.path)
    return {"state": None}


@route("POST", r"/api/settings/ai")
def save_ai_settings(db, body):
    if body.get("clear_key"):
        db.run("DELETE FROM settings WHERE key='gemini_key'")
    key = body.get("key")
    if isinstance(key, str) and key.strip():
        key = key.strip()
        if not re.fullmatch(r"[A-Za-z0-9_\-]{20,200}", key):
            raise ApiError("that doesn't look like a Gemini API key (copy it again from aistudio.google.com/apikey)")
        db.run("INSERT INTO settings (key, value) VALUES ('gemini_key', ?) "
               "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key,))
    model = body.get("model")
    if model is not None:
        if model not in ai.MODEL_IDS:
            raise ApiError("unknown model")
        db.run("INSERT INTO settings (key, value) VALUES ('gemini_model', ?) "
               "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (model,))
    return {}


@route("POST", r"/api/goals/(\d+)/page")
def save_page(db, body, gid):
    """Keep a web page Claude made for the project (index.html and its files, a .zip, or pasted HTML) and
    show it on the goal's 3D tab. Replaces the page the goal had."""
    g = _get(db, "goals", gid)
    try:
        files = page.collect(body)
    except page.PageError as e:
        raise ApiError(str(e))
    token = page.save(db.page_dir, files)
    title = _s(body, "title", 80) or page.title_of(files["index.html"]) or g["title"]
    db.run("UPDATE goals SET page=?, page_title=?, page_at=? WHERE id=?", (token, title, now_iso(), gid))
    page.remove(db.page_dir, g["page"])
    return {"page": {"url": f"/p/{token}/", "title": title, "files": len(files), "bytes": page.size_of(files)}}


@route("DELETE", r"/api/goals/(\d+)/page")
def delete_page(db, body, gid):
    g = _get(db, "goals", gid)
    db.run("UPDATE goals SET page='', page_title='', page_at=NULL WHERE id=?", (gid,))
    page.remove(db.page_dir, g["page"])
    return {}


@route("POST", r"/api/goals/(\d+)/roadmap")
def apply_roadmap(db, body, gid):
    g = _get(db, "goals", gid)
    milestones = body.get("milestones") or []
    if not isinstance(milestones, list) or not milestones:
        raise ApiError("no steps to add")
    if body.get("mode") == "replace":
        # drop planned chambers that have no finished work in them
        for m in db.q("SELECT id FROM milestones WHERE goal_id=? AND status='todo'", (gid,)):
            if not db.val("SELECT COUNT(*) FROM tasks WHERE milestone_id=? AND status='done'", (m["id"],)):
                db.run("DELETE FROM tasks WHERE milestone_id=?", (m["id"],))
                db.run("DELETE FROM resources WHERE milestone_id=? AND status='queued'", (m["id"],))
                db.run("DELETE FROM milestones WHERE id=?", (m["id"],))
    made = insert_roadmap(db, gid, milestones)
    src = {"gemini": "Gemini", "claude": "Claude", "pasted": "your own plan"}.get(body.get("source"), "built-in roadmap")
    log_commit(db, gid, "plan", f"Planned {len(made)} step{'s' if len(made) != 1 else ''} ({src})")
    out = {"milestone_ids": made}
    text = _s(body, "scene", scene.MAX_TEXT + 1)
    if text:
        # the model came with the plan: its "ant": n is the plan's step n, which may not have been kept
        picked = body.get("picked")
        if not (isinstance(picked, list) and len(picked) == len(made)):
            picked = list(range(1, len(made) + 1))
        ms = [None] * max([0] + [p for p in picked if isinstance(p, int) and 0 < p <= 100])
        for p, mid in zip(picked, made):
            if isinstance(p, int) and 0 < p <= len(ms):
                ms[p - 1] = mid
        try:
            model, warnings = scene.parse(text, ms)
        except scene.SceneError as e:
            out["scene_error"] = str(e)    # the steps are in; the model can be pasted again on the 3D tab
        else:
            db.run("UPDATE goals SET scene=?, scene_at=? WHERE id=?",
                   (json.dumps(model, ensure_ascii=False, separators=(",", ":")), now_iso(), gid))
            out["scene"] = {"parts": len(model["parts"]), "steps": len(model["steps"]),
                            "linked": sum(1 for s in model["steps"] if s.get("ms")), "warnings": warnings}
    return out


# milestones -------------------------------------------------------------------

@route("POST", r"/api/milestones")
def post_milestone(db, body):
    gid = _int(body, "goal_id", 0, 1)
    _get(db, "goals", gid)
    mid = db.run("INSERT INTO milestones (goal_id, title, detail, position, status, created_at) VALUES (?,?,?,?,?,?)",
                 (gid, _s(body, "title", 140, required=True), _s(body, "detail", 400),
                  _next_pos(db, "milestones", gid), "todo", now_iso()))
    return {"milestone_id": mid}


@route("PATCH", r"/api/milestones/(\d+)")
def patch_milestone(db, body, mid):
    m = _get(db, "milestones", mid)
    if "title" in body:
        db.run("UPDATE milestones SET title=? WHERE id=?", (_s(body, "title", 140, required=True), mid))
    if "detail" in body:
        db.run("UPDATE milestones SET detail=? WHERE id=?", (_s(body, "detail", 400), mid))
    if "status" in body:
        set_milestone_status(db, m, _choice(body, "status", ("todo", "done"), m["status"]))


@route("POST", r"/api/milestones/(\d+)/move")
def move_milestone(db, body, mid):
    m = _get(db, "milestones", mid)
    _swap(db, "milestones", m, _int(body, "dir", 1, -1, 1), "")


@route("DELETE", r"/api/milestones/(\d+)")
def delete_milestone(db, body, mid):
    _get(db, "milestones", mid)
    db.run("DELETE FROM tasks WHERE milestone_id=?", (mid,))
    db.run("DELETE FROM milestones WHERE id=?", (mid,))


def _swap(db, table, row, direction, scope_sql, scope_args=()):
    op, order = ("<", "DESC") if direction < 0 else (">", "ASC")
    other = db.one(f"SELECT * FROM {table} WHERE goal_id=? {scope_sql} AND (position {op} ? OR (position = ? AND id {op} ?))"
                   f" ORDER BY position {order}, id {order} LIMIT 1",
                   (row["goal_id"], *scope_args, row["position"], row["position"], row["id"]))
    if not other:
        return
    pa, pb = row["position"], other["position"]
    if pa == pb:
        pb = pa + (0.5 if direction > 0 else -0.5)
    db.run(f"UPDATE {table} SET position=? WHERE id=?", (pb, row["id"]))
    db.run(f"UPDATE {table} SET position=? WHERE id=?", (pa, other["id"]))


# tasks ------------------------------------------------------------------------

@route("POST", r"/api/tasks")
def post_task(db, body):
    gid = _int(body, "goal_id", 0, 1)
    _get(db, "goals", gid)
    mid = _optid(body, "milestone_id")
    if mid:
        m = _get(db, "milestones", mid)
        if m["goal_id"] != gid:
            raise ApiError("that step belongs to another goal")
    planned = date.today().isoformat() if body.get("today") else _date(body, "planned_for")
    if not mid and body.get("today"):
        cur = db.one("SELECT id FROM milestones WHERE goal_id=? AND status!='done' ORDER BY position, id LIMIT 1", (gid,))
        mid = cur["id"] if cur else None
    tid = db.run("INSERT INTO tasks (goal_id, milestone_id, title, est_min, due, position, status, created_at, planned_for)"
                 " VALUES (?,?,?,?,?,?,?,?,?)",
                 (gid, mid, _s(body, "title", 200, required=True), _int(body, "est_min", 60, 5, 2400),
                  _date(body, "due"), _next_pos(db, "tasks", gid), "todo", now_iso(), planned))
    if mid:
        _maybe_reopen_chamber(db, mid)
    return {"task_id": tid}


@route("PATCH", r"/api/tasks/(\d+)")
def patch_task(db, body, tid):
    t = _get(db, "tasks", tid)
    if "title" in body:
        db.run("UPDATE tasks SET title=? WHERE id=?", (_s(body, "title", 200, required=True), tid))
    if "est_min" in body:
        db.run("UPDATE tasks SET est_min=? WHERE id=?", (_int(body, "est_min", 60, 5, 2400), tid))
    if "due" in body:
        db.run("UPDATE tasks SET due=? WHERE id=?", (_date(body, "due"), tid))
    if "planned_for" in body:            # move it to another day ("tomorrow") or back to today
        db.run("UPDATE tasks SET planned_for=? WHERE id=?", (_date(body, "planned_for"), tid))
    if "milestone_id" in body:
        mid = _optid(body, "milestone_id")
        if mid and _get(db, "milestones", mid)["goal_id"] != t["goal_id"]:
            raise ApiError("that step belongs to another goal")
        db.run("UPDATE tasks SET milestone_id=? WHERE id=?", (mid, tid))
    if "status" in body:
        t = _get(db, "tasks", tid)
        minutes = _int(body, "minutes", t["est_min"], 0, 2400) if "minutes" in body else None
        set_task_status(db, t, _choice(body, "status", ("todo", "done", "dropped"), t["status"]), minutes)


@route("POST", r"/api/tasks/(\d+)/move")
def move_task(db, body, tid):
    t = _get(db, "tasks", tid)
    if t["milestone_id"]:
        _swap(db, "tasks", t, _int(body, "dir", 1, -1, 1), "AND milestone_id = ?", (t["milestone_id"],))
    else:
        _swap(db, "tasks", t, _int(body, "dir", 1, -1, 1), "AND milestone_id IS NULL")


@route("DELETE", r"/api/tasks/(\d+)")
def delete_task(db, body, tid):
    t = _get(db, "tasks", tid)
    db.run("DELETE FROM commits WHERE task_id=? AND kind='task'", (tid,))
    db.run("DELETE FROM tasks WHERE id=?", (tid,))
    # removing the last open task of a chamber that has finished work closes it
    if t["milestone_id"] and db.val("SELECT COUNT(*) FROM tasks WHERE milestone_id=? AND status='done'",
                                    (t["milestone_id"],)):
        _maybe_close_chamber(db, t["milestone_id"], now_iso())


# resources --------------------------------------------------------------------

@route("POST", r"/api/resources")
def post_resource(db, body):
    gid = _int(body, "goal_id", 0, 1)
    _get(db, "goals", gid)
    status = _choice(body, "status", RES_STATUS, "queued")
    total = _int(body, "total", 0, 0, 100000)
    progress = _int(body, "progress", 0, 0, 100000)
    if status == "done" and total:
        progress = total
    ts = now_iso()
    title = _s(body, "title", 200, required=True)
    rid = db.run("INSERT INTO resources (goal_id, milestone_id, kind, title, author, url, unit, total, progress, status,"
                 " created_at, done_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                 (gid, _optid(body, "milestone_id"), _choice(body, "kind", RES_KINDS, "book"), title,
                  _s(body, "author", 120), _s(body, "url", 500), _s(body, "unit", 20) or "chapters",
                  total, progress, status, ts, ts if status == "done" else None))
    if status == "done":
        log_commit(db, gid, "read", f"Finished “{title}”", _int(body, "minutes", 0, 0, 100000), resource_id=rid)
    return {"resource_id": rid}


@route("PATCH", r"/api/resources/(\d+)")
def patch_resource(db, body, rid):
    r = _get(db, "resources", rid)
    sets = {}
    for k, n in (("title", 200), ("author", 120), ("url", 500), ("unit", 20)):
        if k in body:
            sets[k] = _s(body, k, n, required=(k == "title"))
    if "kind" in body:
        sets["kind"] = _choice(body, "kind", RES_KINDS, r["kind"])
    if "total" in body:
        sets["total"] = _int(body, "total", 0, 0, 100000)
    if "milestone_id" in body:
        sets["milestone_id"] = _optid(body, "milestone_id")
    if "status" in body:
        st = _choice(body, "status", RES_STATUS, r["status"])
        if st != r["status"]:
            sets["status"] = st
            if st == "done":
                sets["done_at"] = now_iso()
                total = sets.get("total", r["total"])
                if total:
                    sets["progress"] = total
                log_commit(db, r["goal_id"], "read", f"Finished “{r['title']}”", resource_id=rid)
            elif r["status"] == "done":
                sets["done_at"] = None
                _drop_auto(db, "resource_id=? AND message LIKE 'Finished %'", (rid,))
    if sets:
        db.run(f"UPDATE resources SET {', '.join(k + '=?' for k in sets)} WHERE id=?", (*sets.values(), rid))


@route("POST", r"/api/resources/(\d+)/log")
def log_resource(db, body, rid):
    r = _get(db, "resources", rid)
    amount = _int(body, "amount", 1, 0, 10000)
    minutes = _int(body, "minutes", 0, 0, 2400)
    progress = r["progress"] + amount
    if r["total"]:
        progress = min(progress, r["total"])
    unit = r["unit"] or "units"
    default = f"{unit.capitalize()} {r['progress'] + 1}" + (f"–{progress}" if amount > 1 else "") + f" of “{r['title']}”"
    message = _s(body, "message", 300) or default
    log_commit(db, r["goal_id"], "read", message, minutes, milestone_id=r["milestone_id"], resource_id=rid)
    status = "active" if r["status"] == "queued" else r["status"]
    db.run("UPDATE resources SET progress=?, status=? WHERE id=?", (progress, status, rid))
    if r["total"] and progress >= r["total"] and r["status"] != "done":
        patch_resource(db, {"status": "done"}, rid)


@route("DELETE", r"/api/resources/(\d+)")
def delete_resource(db, body, rid):
    _get(db, "resources", rid)
    db.run("DELETE FROM resources WHERE id=?", (rid,))


# commits ----------------------------------------------------------------------

@route("POST", r"/api/commits")
def post_commit(db, body):
    gid = _int(body, "goal_id", 0, 1)
    g = _get(db, "goals", gid)
    mid = _optid(body, "milestone_id")
    if mid and _get(db, "milestones", mid)["goal_id"] != gid:
        raise ApiError("that step belongs to another goal")
    day = _date(body, "date")
    when = None
    if day and day != date.today().isoformat():
        when = day + "T" + datetime.now().strftime("%H:%M:%S")
    minutes = _int(body, "minutes", 0, 0, 2400)
    amounts = _amounts(body, json.loads(g.get("trackers") or "[]"))
    raw, text = _s(body, "raw", 8000), _s(body, "body", 8000)
    photos = _decode_photos(body.get("photos"))
    message = _s(body, "message", 300) or _default_title(raw, text, photos, minutes or amounts)
    if not message:
        raise ApiError("write something, add a photo, or log some time")
    cid = log_commit(db, gid, _choice(body, "kind", LOG_KINDS, "study"), message, minutes,
                     milestone_id=mid, when=when, amounts=amounts, raw=raw, body=text)
    _store_photos(db, cid, gid, photos)
    return {"commit_id": cid}


def _default_title(raw, text, photos, logged):
    """A title when none was given: the first line of the notes, else a plain label."""
    first = next((l.strip(" -*#") for l in (text or raw).splitlines() if l.strip(" -*#")), "")
    if first:
        return first if len(first) <= 80 else first[:77].rsplit(" ", 1)[0] + "…"
    if photos:
        return "Photo" if len(photos) == 1 else f"{len(photos)} photos"
    return "Logged" if logged else ""


@route("PATCH", r"/api/commits/(\d+)")
def patch_commit(db, body, cid):
    """Edit a journal entry: its title, notes, write-up, time, counts and photos."""
    c = _get(db, "commits", cid)
    g = _get(db, "goals", c["goal_id"])
    sets = {}
    if "message" in body:
        sets["message"] = _s(body, "message", 300) or c["message"]
    for k in ("raw", "body"):
        if k in body:
            sets[k] = _s(body, k, 8000)
    if "minutes" in body:
        sets["minutes"] = _int(body, "minutes", 0, 0, 2400)
    if "amounts" in body:
        sets["amounts"] = json.dumps(_amounts(body, json.loads(g.get("trackers") or "[]")))
    if "date" in body and c["kind"] not in AUTO_KINDS:
        day = _date(body, "date")
        if day and day != c["created_at"][:10]:
            sets["created_at"] = day + c["created_at"][10:]
    if sets:
        db.run(f"UPDATE commits SET {', '.join(k + '=?' for k in sets)} WHERE id=?", (*sets.values(), cid))
    gone = [int(i) for i in (body.get("remove_photo_ids") or []) if str(i).isdigit()]
    for pid in gone:
        db.run("DELETE FROM photos WHERE id=? AND commit_id=?", (pid, cid))
    have = db.val("SELECT COUNT(*) FROM photos WHERE commit_id=?", (cid,)) or 0
    _store_photos(db, cid, c["goal_id"], _decode_photos(body.get("photos"), MAX_PHOTOS - have))
    for pid, cap in (body.get("captions") or {}).items():
        if str(pid).isdigit():
            db.run("UPDATE photos SET caption=? WHERE id=? AND commit_id=?", (str(cap or "").strip()[:200], int(pid), cid))
    return {"_sweep": bool(gone)}


@route("DELETE", r"/api/commits/(\d+)")
def delete_commit(db, body, cid):
    c = _get(db, "commits", cid)
    if c["kind"] in ("create", "branch", "merge", "milestone", "finish"):
        raise ApiError("automatic entries (start, side project, step, finish) can't be deleted")
    db.run("DELETE FROM commits WHERE id=?", (cid,))
    if c["kind"] == "task" and c["task_id"]:
        t = db.one("SELECT * FROM tasks WHERE id=?", (c["task_id"],))
        if t and t["status"] == "done":
            set_task_status(db, t, "todo")


# sample colony ----------------------------------------------------------------

@route("POST", r"/api/sample")
def load_sample(db, body):
    if db.val("SELECT COUNT(*) FROM goals WHERE title IN ('Embedded Systems', 'Signals & Systems (EE 302)')"):
        raise ApiError("the sample colony is already loaded")
    from . import sample
    sample.build(db)
