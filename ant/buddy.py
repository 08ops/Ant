"""The ant who reminds you: what it says, and when.

Used by the page (GET /api/buddy) and by the desktop ant (desk.py), which share one record of what has
been shown today, so the same reminder never comes twice. Times come from the look settings.
"""
import os
import subprocess
import sys
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = ("morning", "afternoon", "evening", "journal")
TIMED = ("morning", "afternoon", "evening")
JOURNAL_AFTER = timedelta(minutes=30)   # the desktop ant asks about the journal this long after a task is done
DO_FRESH = timedelta(minutes=3)         # an action handed to the window ("open the journal") expires after this

# set by main.py when Ant runs as the real app, so tests and scratch servers never touch Startup or start a desktop ant
DESKTOP_OK = False


def _get(db, key, default=""):
    v = db.val("SELECT value FROM settings WHERE key=?", (key,))
    return default if v is None else v


def _put(db, key, value):
    db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
           (key, value))


# ------------------------------------------------------------------ what has been said today

def seen_today(db, today):
    day, _, kinds = _get(db, "buddy_seen").partition(" ")
    return set(kinds.split()) if day == today else set()


def mark_seen(db, today, *kinds):
    have = seen_today(db, today) | {k for k in kinds if k in KINDS}
    _put(db, "buddy_seen", f"{today} {' '.join(sorted(have))}")


def snoozed(db, now):
    until = _get(db, "buddy_snooze")
    return bool(until) and until > now.isoformat(timespec="seconds")


def snooze(db, now, minutes):
    _put(db, "buddy_snooze", (now + timedelta(minutes=minutes)).isoformat(timespec="seconds"))


def hand_to_window(db, what, now):
    """The desktop ant asks the Ant window to do something (open the journal...) when it next gets focus."""
    _put(db, "buddy_do", f"{what}|{now.isoformat(timespec='seconds')}")


def take_from_window(db, now):
    what, _, at = _get(db, "buddy_do").partition("|")
    if not what:
        return ""
    _put(db, "buddy_do", "")
    try:
        fresh = now - datetime.fromisoformat(at) <= DO_FRESH
    except ValueError:
        fresh = False
    return what if fresh else ""


# ------------------------------------------------------------------ what to say

def _today_list(st):
    tasks = {t["id"]: t for t in st["tasks"]}
    out = []
    for e in st["schedule"].get(st["today"], []):
        t = tasks.get(e["task_id"])
        if t and t["status"] == "todo":
            out.append((t, e))
    return out


def _quote(s, n=48):
    s = str(s).strip()
    return "“" + (s if len(s) <= n else s[:n - 1].rstrip() + "…") + "”"


def _undocumented(st, today):
    """Tasks finished today that have no photo or note yet, newest first."""
    return [c for c in st["commits"] if c["kind"] == "task" and c["created_at"][:10] == today and not c.get("doc")]


def message(st, kind, now):
    """What the ant says for a reminder, or None when there is nothing worth saying."""
    xp, today = st["xp"], st["today"]
    todo = _today_list(st)
    first = todo[0] if todo else None
    if kind == "morning":
        hi = "Morning!" if now.hour < 12 else "Hi!"
        if not first:
            return {"kind": kind, "text": f"{hi} Nothing on today's list yet.", "label": "Plan today", "do": "today"}
        n = len(todo)
        return {"kind": kind, "text": f"{hi} {n} task{'s' if n > 1 else ''} today. Start with {_quote(first[0]['title'])}.",
                "label": "Let's go", "do": "today"}
    if kind == "afternoon":
        if xp["today"] > 0 or not first:
            return None
        mins = max(5, first[1]["minutes"])
        return {"kind": kind, "text": f"Nothing done yet today. {mins} minutes on {_quote(first[0]['title'])}?",
                "label": "Start", "do": "today"}
    if kind == "evening":
        left = xp["goal"] - xp["today"]
        if left <= 0:
            return None
        streak = st.get("streak") or 0
        tail = f" Keep your {streak}-day streak going?" if streak > 1 else ""
        return {"kind": kind, "text": f"{left} XP to go today.{tail}", "label": "Open Ant", "do": "today"}
    if kind == "journal":
        open_ = _undocumented(st, today)
        if not open_:
            return None
        c = open_[0]
        try:
            if now - datetime.fromisoformat(c["created_at"]) < JOURNAL_AFTER:
                return None
        except ValueError:
            pass
        return {"kind": kind, "text": f"You finished {_quote(c['message'])} today. Add a photo or a note about it?",
                "label": "Add to journal", "do": f"doc-task:{c['task_id']}" if c.get("task_id") else "entry"}
    return None


def _at(hhmm, now):
    h, m = (int(x) for x in hhmm.split(":"))
    return now.replace(hour=h, minute=m, second=0, microsecond=0)


def due(st, seen, now, desktop=False, phone=False):
    """The reminder to show now, if any: the latest timed one whose time has passed today (earlier ones that
    were missed are skipped, so you never get a 'morning' message at night), then the journal nudge.
    phone: for a notification on the phone, which has its own switch (turned on on the phone)."""
    look = st["look"]
    if not phone and look.get("desk" if desktop else "buddy", "on") != "on":
        return None, []
    passed = [k for k in TIMED if look.get("r_" + k, "off") != "off" and _at(look["r_" + k], now) <= now]
    skip = []
    if passed:
        latest = passed[-1]
        skip = [k for k in passed[:-1] if k not in seen]
        if latest not in seen:
            msg = message(st, latest, now)
            if msg:
                return msg, skip
            skip.append(latest)          # nothing to say (goal already met...): don't ask again today
    if (desktop or phone) and look.get("r_journal", "on") == "on" and "journal" not in seen:
        msg = message(st, "journal", now)
        if msg:
            return msg, skip
    return None, skip


# ------------------------------------------------------------------ the desktop ant's process

def startup_link():
    return os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs", "Startup",
                        "Ant buddy.lnk")


def pythonw():
    exe = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    return exe if os.path.isfile(exe) else sys.executable


def _ps_quote(s):
    return s.replace("'", "''")


def set_startup(on):
    """Start the desktop ant when you log into Windows (a shortcut in the Startup folder), or stop doing so."""
    if os.name != "nt":
        return
    link = startup_link()
    if not on:
        if os.path.isfile(link):
            os.remove(link)
        return
    if os.path.isfile(link):
        return
    icon = os.path.join(ROOT, "web", "ant.ico")
    ps = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut('" + _ps_quote(link) + "');"
          f"$s.TargetPath = '{_ps_quote(pythonw())}';"
          f"$s.Arguments = '\"{_ps_quote(os.path.join(ROOT, 'main.py'))}\" --buddy';"
          f"$s.WorkingDirectory = '{_ps_quote(ROOT)}';"
          + (f"$s.IconLocation = '{_ps_quote(icon)}';" if os.path.isfile(icon) else "")
          + "$s.Description = 'Ant: the ant on your desktop who reminds you';$s.Save()")
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                   capture_output=True, creationflags=0x08000000)


def launch(db_path=None):
    """Start the desktop ant in its own process. If one is already running it just exits again."""
    if os.name != "nt":
        return
    args = [pythonw(), os.path.join(ROOT, "main.py"), "--buddy"] + (["--db", db_path] if db_path else [])
    detached = 0x00000008 | 0x00000200          # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    for flags in (detached | 0x01000000, detached):   # break away from Ant's job if allowed, so it outlives the window
        try:
            subprocess.Popen(args, cwd=ROOT, creationflags=flags, close_fds=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except OSError:
            continue


def sync(on, db_path=None):
    """Match Startup and the running desktop ant to the setting. Only when Ant runs as the real app."""
    if not DESKTOP_OK:
        return
    try:
        set_startup(on)
    except OSError:
        pass
    if on:
        launch(db_path)
