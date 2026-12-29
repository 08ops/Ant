#!/usr/bin/env python3
"""Talk to Ant, the goal tracker running on this computer, for the ant-plan skill. Standard library only.

    python ant.py status                       is Ant running? its goals, weekly hours and reminder times
    python ant.py add plan.json                make the goal with its steps and tasks, then show it in Ant
    python ant.py steps <goal_id> plan.json    add steps to a goal you already have (--replace: swap the
                                               steps you haven't started for these)
    python ant.py goal <goal_id>               a goal's steps, numbered, with their tasks, and whether it has
                                               a 3D model and a page
    python ant.py model <goal_id> model.json   give a goal a 3D model (or replace its model); "ant": n in its
                                               build steps is the goal's step n, as `goal` numbers them
    python ant.py page <goal_id> <path>        give a goal a page (or replace its page): a web page shown on
                                               its 3D tab, like a claude.ai artifact. <path> is the page's
                                               folder (with index.html), one .html file or a .zip
    python ant.py open <goal_id>               show a goal in the Ant window

plan.json (or "-" to read it from stdin):
    {"goal": {"title": "Play guitar", "why": "...", "kind": "field", "level": "new", "hours_per_week": 4,
              "target_date": "2027-04-30", "icon": "🎸", "trackers": [{"name": "songs", "target": 10}]},
     "steps": [{"title": "...", "detail": "...", "tasks": [{"title": "Tune the guitar by ear", "minutes": 20}],
                "resources": [{"kind": "video", "title": "...", "author": "...", "url": "https://..."}]}]}
"steps" only needs "steps". Either can carry "model": a 3D model of what's being built, in the format in
references/model.md, whose build steps say which step of this plan they belong to with "ant": 1, 2, ...

Ant listens on http://localhost:4268 (ANT_PORT to change). If it isn't running, this starts it from the Ant
shortcut on your Desktop (or ANT_HOME/main.py). --no-window (or ANT_NO_WINDOW=1) never starts or focuses a
window, for trying things against a test copy of Ant.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

PORT = int(os.environ.get("ANT_PORT") or 4268)
BASE = f"http://localhost:{PORT}"
KINDS = ("field", "course", "project", "habit")
LEVELS = ("new", "beginner", "intermediate", "advanced")
RES_KINDS = ("book", "course", "video", "article", "tool", "other")
WINDOWLESS = os.environ.get("ANT_NO_WINDOW") == "1"


class Fail(Exception):
    pass


# ------------------------------------------------------------------ talking to Ant

def call(method, path, body=None, timeout=15):
    data = json.dumps(body or {}).encode() if method != "GET" else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"X-Ant": "1", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8")).get("error") or e.reason
        except ValueError:
            msg = e.reason
        raise Fail(f"Ant said: {msg}") from None
    except (urllib.error.URLError, OSError) as e:
        raise Fail(f"can't reach Ant at {BASE}: {e}") from None


def running():
    try:
        return call("GET", "/api/ping", timeout=1.5).get("ant") is True
    except Fail:
        return False


def desktop_dir():
    if os.name == "nt":
        import ctypes
        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 0x10, None, 0, buf) == 0:   # CSIDL_DESKTOPDIRECTORY
            return buf.value
    return os.path.join(os.path.expanduser("~"), "Desktop")


def start_ant():
    """Start Ant the way you would: its Desktop shortcut, through Explorer, so it isn't tied to this terminal."""
    lnk = os.path.join(desktop_dir(), "Ant.lnk")
    home = os.environ.get("ANT_HOME")
    if os.name == "nt" and os.path.isfile(lnk):
        subprocess.Popen(["explorer.exe", lnk])
    elif home and os.path.isfile(os.path.join(home, "main.py")):
        exe = sys.executable
        if os.name == "nt":
            pyw = os.path.join(os.path.dirname(exe), "pythonw.exe")
            exe = pyw if os.path.isfile(pyw) else exe
        flags = 0x00000008 | 0x00000200 if os.name == "nt" else 0   # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        subprocess.Popen([exe, os.path.join(home, "main.py")], cwd=home, creationflags=flags,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=os.name != "nt")
    else:
        raise Fail("Ant isn't running and there's no Ant shortcut on the Desktop. Start Ant, or set ANT_HOME "
                   "to the folder with Ant's main.py.")
    for _ in range(60):
        time.sleep(0.5)
        if running():
            return
    raise Fail("started Ant, but it didn't answer within 30 seconds")


def ensure_running():
    if running():
        return False
    if WINDOWLESS:
        raise Fail(f"Ant isn't running at {BASE}")
    start_ant()
    return True


def find_window():
    """The Ant app window (Windows), or None."""
    if os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes as wt
    user32 = ctypes.windll.user32
    title_rx = re.compile(r"(^|\s·\s)Ant$")
    found = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            n = user32.GetWindowTextLengthW(hwnd)
            t = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, t, n + 1)
            if cls.value == "Chrome_WidgetWin_1" and title_rx.search(t.value):
                found.append(hwnd)
        return True

    user32.EnumWindows(each, 0)
    return found[0] if found else None


def focus_window():
    """Bring the Ant window to the front. True if there was one."""
    hwnd = find_window()
    if not hwnd:
        return False
    import ctypes
    user32 = ctypes.windll.user32
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)                        # SW_RESTORE
    # Windows only lets the app in front hand focus over; a tap of Alt counts as input and lifts that lock
    user32.keybd_event(0x12, 0, 0, 0)
    user32.keybd_event(0x12, 0, 2, 0)
    user32.SetForegroundWindow(hwnd)
    return True


def show(what, just_started=False):
    """Ask the Ant window to open something (it does when it next has focus) and bring it to the front."""
    try:
        call("POST", "/api/show", {"what": what})
    except Fail as e:
        if "not found" not in str(e) or what.split(":")[-1] in str(e):
            raise
        # an Ant from before this skill existed: it can't be told which goal to open
        if not WINDOWLESS:
            focus_window()
        return "Ant is open, but it's an older version: restart Ant once so it can jump straight to new goals"
    if WINDOWLESS:
        return "not shown (--no-window)"
    if just_started:
        return "opened in the new Ant window"
    if focus_window():
        return "opened in the Ant window"
    start_ant()   # Ant is running but has no window (closed, or a browser tab): opening it again makes one
    return "opened in a new Ant window"


# ------------------------------------------------------------------ checking a plan before sending it

def read_plan(arg):
    try:
        text = sys.stdin.read() if arg == "-" else open(arg, encoding="utf-8").read()
        plan = json.loads(text)
    except (OSError, ValueError) as e:
        raise Fail(f"can't read the plan: {e}") from None
    if not isinstance(plan, dict):
        raise Fail("the plan must be a JSON object")
    return plan


def clean_steps(steps, notes):
    if not isinstance(steps, list) or not steps:
        raise Fail('the plan has no "steps"')
    if len(steps) > 16:
        raise Fail(f"{len(steps)} steps: Ant holds at most 16 per plan. Merge some, or plan the rest later.")
    out = []
    for i, s in enumerate(steps, 1):
        title = str((s or {}).get("title") or "").strip()
        if not title:
            raise Fail(f"step {i} has no title")
        tasks = s.get("tasks") or []
        if not isinstance(tasks, list):
            raise Fail(f"step {i}: tasks must be a list")
        if len(tasks) > 12:
            raise Fail(f"step “{title}” has {len(tasks)} tasks: at most 12 per step. Split the step.")
        tt = []
        for t in tasks:
            name = str((t or {}).get("title") or "").strip()
            if not name:
                continue
            m = t.get("minutes", t.get("est_min", 30))
            try:
                m = int(round(float(m)))
            except (TypeError, ValueError):
                m = 30
            if m < 5 or m > 240:
                notes.append(f"“{name}”: {m} min is outside 5 to 240, kept at {max(5, min(240, m))}")
                m = max(5, min(240, m))
            tt.append({"title": name[:200], "est_min": m})
        res = []
        for r in (s.get("resources") or [])[:6]:
            rt = str((r or {}).get("title") or "").strip()
            if not rt:
                continue
            url = str(r.get("url") or "").strip()
            res.append({"kind": r.get("kind") if r.get("kind") in RES_KINDS else "other", "title": rt[:200],
                        "author": str(r.get("author") or "").strip()[:120], "unit": str(r.get("unit") or "chapters")[:20],
                        "total": max(0, int(r.get("total") or 0)), "url": url if re.match(r"https?://", url) else ""})
        out.append({"title": title[:140], "detail": str(s.get("detail") or "").strip()[:400], "tasks": tt, "resources": res})
    return out


def clean_goal(g):
    if not isinstance(g, dict) or not str(g.get("title") or "").strip():
        raise Fail('the plan needs "goal" with a "title"')
    out = {"title": str(g["title"]).strip()[:120], "why": str(g.get("why") or "").strip()[:300],
           "kind": g.get("kind") if g.get("kind") in KINDS else "field",
           "level": g.get("level") if g.get("level") in LEVELS else "",
           "icon": str(g.get("icon") or "").strip()[:16], "brief": str(g.get("brief") or "").strip()[:6000]}
    try:
        out["hours_per_week"] = max(0.5, min(80.0, float(g.get("hours_per_week") or 5)))
    except (TypeError, ValueError):
        raise Fail("hours_per_week must be a number") from None
    if g.get("target_date"):
        try:
            d = date.fromisoformat(str(g["target_date"])[:10])
        except ValueError:
            raise Fail("target_date must look like 2027-04-30") from None
        if d <= date.today():
            raise Fail("target_date is not in the future")
        out["target_date"] = d.isoformat()
    tr = g.get("trackers") or []
    if isinstance(tr, list):
        out["trackers"] = [{"name": str(t.get("name"))[:30], **({"target": t["target"]} if t.get("target") else {})}
                           for t in tr[:6] if isinstance(t, dict) and t.get("name")]
    return out


def check_model(m):
    """A 3D model from the plan: Ant reads it forgivingly, so only make sure it's there and has parts."""
    if m is None:
        return None
    if not isinstance(m, dict) or not isinstance(m.get("parts"), list) or not m["parts"]:
        raise Fail('"model" must be an object with a list of "parts" (see references/model.md)')
    return m


def relink(model, plan_ids, goal_ids):
    """The model's "ant": n means this plan's step n; Ant reads it as the goal's step n. Renumber for a goal
    that had steps before these."""
    model = json.loads(json.dumps(model))
    for st in model.get("steps") or []:
        if not isinstance(st, dict):
            continue
        try:
            n = int(st.get("ant"))
        except (TypeError, ValueError):
            st.pop("ant", None)
            continue
        if 1 <= n <= len(plan_ids) and plan_ids[n - 1] in goal_ids:
            st["ant"] = goal_ids.index(plan_ids[n - 1]) + 1
        else:
            st.pop("ant", None)
    return model


def send_model(gid, model):
    out = call("POST", f"/api/goals/{gid}/scene", {"text": json.dumps(model, ensure_ascii=False)}, timeout=30)
    sc = out.get("scene") or {}
    steps = sc.get("steps") or []
    linked = sum(1 for x in steps if x.get("ms"))
    lines = [f"3D model: {plural(len(sc.get('parts') or []), 'part')}, {plural(len(steps), 'build step')}, "
             f"{linked} linked to the goal's steps; it's on the goal's 3D tab"]
    lines += [f"  model note: {w}" for w in out.get("warnings") or []]
    return "\n".join(lines)


def goal_steps(st, gid):
    return [m["id"] for m in sorted((m for m in st["milestones"] if m["goal_id"] == gid),
                                    key=lambda m: (m.get("position") or 0, m["id"]))]


# ------------------------------------------------------------------ telling Claude what happened

def plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def fmt_min(m):
    h, mm = divmod(int(m), 60)
    return f"{h}h {mm}m" if h and mm else f"{h}h" if h else f"{mm}m"


def day_word(d, today):
    if d == today:
        return "today"
    if d == (date.fromisoformat(today) + timedelta(days=1)).isoformat():
        return "tomorrow"
    return date.fromisoformat(d).strftime("%a %d %b")


def report(st, gid):
    g = next(x for x in st["goals"] if x["id"] == gid)
    s = g["stats"]
    pace = s.get("pace") or {}
    lines = [f"Goal #{gid}: {g['icon'] + ' ' if g['icon'] else ''}{g['title']}",
             f"  {plural(s['ms_total'], 'step')}, {plural(s['tasks_total'] - s['tasks_done'], 'task')} to do, {fmt_min(s['min_left'])} of work",
             f"  {g['hours_per_week']:g} h/week, about {s['daily_min']} min a day"]
    if s.get("finish"):
        lines.append(f"  at that pace it's done around {s['finish']}")
    if g.get("target_date"):
        lines.append(f"  target {g['target_date']}: {pace.get('label', '')}"
                     + (f" (needs about {pace['need_hpw']} h/week)" if pace.get("need_hpw") and pace.get("state") in ("behind", "tight") else ""))
    first = []
    for d in sorted(st["schedule"]):
        for e in st["schedule"][d]:
            if e["goal_id"] == gid and len(first) < 4:
                t = next((x for x in st["tasks"] if x["id"] == e["task_id"]), None)
                if t:
                    part = f" ({fmt_min(e['minutes'])} of {fmt_min(e['of'])})" if e["minutes"] < e["of"] else f" ({fmt_min(e['minutes'])})"
                    first.append(f"  {day_word(d, st['today'])}: {t['title']}{part}")
    if first:
        lines.append("First up:")
        lines += first
    lk = st["look"]
    times = [f"{k} {lk['r_' + k]}" for k in ("morning", "afternoon", "evening") if lk.get("r_" + k, "off") != "off"]
    on = [w for w, k in (("in the app", "buddy"), ("on the desktop", "desk")) if lk.get(k) == "on"]
    lines.append(f"Reminders: {', '.join(times) or 'off'}" + (f" ({' and '.join(on)})" if on and times else "")
                 + (", plus a journal nudge after each task" if lk.get("r_journal") == "on" and on else ""))
    return "\n".join(lines)


def status():
    if not running():
        print(f"Ant is not running at {BASE}. `add` starts it from the Desktop shortcut.")
        return
    st = call("GET", "/api/state")["state"]
    today = st["today"]
    open_goals = [g for g in st["goals"] if g["status"] in ("active", "paused")]
    print(f"Ant is running at {BASE}. Today is {today}.")
    if not open_goals:
        print("No goals yet.")
    for g in open_goals:
        s = g["stats"]
        side = f", side project of #{g['parent_id']}" if g["parent_id"] else ""
        print(f"  #{g['id']} {g['icon'] + ' ' if g['icon'] else ''}{g['title']} [{g['status']}{side}] "
              f"{g['hours_per_week']:g} h/week, {round(s['progress'] * 100)}% done, {plural(s['ms_total'], 'step')}"
              + (f", target {g['target_date']}" if g["target_date"] else ""))
    hours = sum(g["hours_per_week"] or 0 for g in open_goals if g["status"] == "active" and not g["parent_id"])
    print(f"Active goals already take {hours:g} h a week.")
    load = sum(e["minutes"] for e in st["schedule"].get(today, []))
    print(f"Today's list: {fmt_min(load) if load else 'empty'}.")
    lk = st["look"]
    print("Reminders: " + ", ".join(f"{k} {lk.get('r_' + k)}" for k in ("morning", "afternoon", "evening"))
          + f"; journal nudge {lk.get('r_journal')}; in-app ant {lk.get('buddy')}, desktop ant {lk.get('desk')}")


def add(path, force=False):
    plan = read_plan(path)
    notes = []
    goal = clean_goal(plan.get("goal"))
    steps = clean_steps(plan.get("steps"), notes)
    model = check_model(plan.get("model"))
    started = ensure_running()
    st = call("GET", "/api/state")["state"]
    same = [g for g in st["goals"] if g["title"].strip().lower() == goal["title"].lower() and g["status"] in ("active", "paused")]
    if same and not force:
        raise Fail(f"there's already a goal called “{same[0]['title']}” (#{same[0]['id']}). Add these steps to it "
                   f"with `steps {same[0]['id']} plan.json`, or pass --force to make a second one.")
    gid = call("POST", "/api/goals", goal)["goal_id"]
    try:
        out = call("POST", f"/api/goals/{gid}/roadmap", {"milestones": steps, "source": "claude"})
    except Fail:
        call("DELETE", f"/api/goals/{gid}")     # no half-made goals
        raise
    print(report(out["state"], gid))
    if model:
        try:
            print(send_model(gid, model))    # a new goal: its steps are this plan's, in order
        except Fail as e:
            print(f"The goal and its steps are in, but not the 3D model ({e}). Fix it and run `model {gid} <file>`.")
    for n in notes:
        print("Note:", n)
    print("Window:", show(f"planned:{gid}", started))


def add_steps(gid, path, replace=False):
    plan = read_plan(path)
    notes = []
    steps = clean_steps(plan.get("steps"), notes)
    model = check_model(plan.get("model"))
    started = ensure_running()
    out = call("POST", f"/api/goals/{int(gid)}/roadmap",
               {"milestones": steps, "source": "claude", "mode": "replace" if replace else "append"})
    print(report(out["state"], int(gid)))
    if model:
        try:
            print(send_model(int(gid), relink(model, out.get("milestone_ids") or [], goal_steps(out["state"], int(gid)))))
        except Fail as e:
            print(f"The steps are in, but not the 3D model ({e}). Fix it and run `model {int(gid)} <file>`.")
    for n in notes:
        print("Note:", n)
    print("Window:", show(f"goal:{int(gid)}", started))


def show_goal(gid):
    if not running():
        raise Fail(f"Ant is not running at {BASE}")
    st = call("GET", "/api/state")["state"]
    g = next((x for x in st["goals"] if x["id"] == gid), None)
    if not g:
        raise Fail(f"there's no goal #{gid}")
    print(f"Goal #{gid}: {g['icon'] + ' ' if g['icon'] else ''}{g['title']} [{g['kind']}, {g['status']}]"
          + (f", why: {g['why']}" if g.get("why") else ""))
    print(f"  {g['hours_per_week']:g} h/week" + (f", target {g['target_date']}" if g.get("target_date") else "")
          + f"; 3D model: {'yes' if g.get('has_scene') else 'none'}"
          + f"; page: {g['page']['title'] if g.get('page') else 'none'}")
    for i, mid in enumerate(goal_steps(st, gid), 1):
        m = next(x for x in st["milestones"] if x["id"] == mid)
        print(f"  {i}. {m['title']}{' (done)' if m['status'] == 'done' else ''}")
        for t in (x for x in st["tasks"] if x.get("milestone_id") == mid):
            print(f"     {'x' if t['status'] == 'done' else '-'} {t['title']} ({fmt_min(t.get('est_min') or 0)})")


def set_model(gid, path):
    raw = read_plan(path)
    model = check_model(raw.get("model", raw) if "parts" not in raw else raw)
    started = ensure_running()
    print(send_model(gid, model))
    print("Window:", show(f"goal:{gid}", started))


PAGE_MAX_BYTES = 17 * 1024 * 1024
PAGE_MAX_FILES = 400
PAGE_SKIP = re.compile(r"(^|/)(\.[^/]*|__MACOSX|node_modules|Thumbs\.db|desktop\.ini)(/|$)", re.I)


def page_files(path):
    """The page's files as (served path, bytes): a folder's files, or one .html or .zip as it is."""
    path = os.path.abspath(os.path.expanduser(path))
    if os.path.isfile(path):
        if not re.search(r"\.(html?|zip)$", path, re.I):
            raise Fail(f"{os.path.basename(path)} isn't a page: give its folder, its .html file or a .zip")
        with open(path, "rb") as fh:
            return [(os.path.basename(path), fh.read())]
    if not os.path.isdir(path):
        raise Fail(f"there's nothing at {path}")
    out, total = [], 0
    for top, dirs, names in os.walk(path):
        dirs[:] = sorted(d for d in dirs if not PAGE_SKIP.search(d))
        for name in sorted(names):
            rel = os.path.relpath(os.path.join(top, name), path).replace(os.sep, "/")
            if PAGE_SKIP.search(rel):
                continue
            with open(os.path.join(top, name), "rb") as fh:
                data = fh.read()
            out.append((rel, data))
            total += len(data)
            if len(out) > PAGE_MAX_FILES:
                raise Fail(f"that folder has more than {PAGE_MAX_FILES} files: is it the page's own folder?")
            if total > PAGE_MAX_BYTES:
                raise Fail("that page is more than 17 MB")
    if not any(rel.lower() in ("index.html", "index.htm") for rel, _ in out):
        raise Fail(f"{path} has no index.html: the page needs one, the file that opens first")
    return out


def kb(n):
    return f"{max(1, round(n / 1024))} KB" if n < 1024 * 1024 else f"{n / 1048576:.1f} MB"


def set_page(gid, path):
    import base64
    files = page_files(path)
    started = ensure_running()
    body = {"files": [{"path": rel, "b64": base64.b64encode(data).decode("ascii")} for rel, data in files]}
    try:
        r = call("POST", f"/api/goals/{gid}/page", body, timeout=120)
    except Fail as e:
        if str(e) == "Ant said: not found":
            raise Fail("this Ant is older than pages: restart Ant once (close it and open it from the Desktop "
                       "shortcut), then run this again") from None
        raise
    p = r["page"]
    print(f"Page: {p['title']}, {plural(p['files'], 'file')}, {kb(p['bytes'])}, on goal #{gid}'s 3D tab")
    print("Window:", show(f"goal:{gid}/3d", started))


def main(argv):
    global WINDOWLESS
    if "--no-window" in argv:
        WINDOWLESS = True
        argv = [a for a in argv if a != "--no-window"]
    flags = {a for a in argv if a.startswith("--")}
    args = [a for a in argv if not a.startswith("--")]
    if not args or args[0] in ("-h", "help"):
        print(__doc__)
        return 0
    cmd = args[0]
    if cmd == "status":
        status()
    elif cmd == "add" and len(args) == 2:
        add(args[1], force="--force" in flags)
    elif cmd == "steps" and len(args) == 3 and args[1].isdigit():
        add_steps(args[1], args[2], replace="--replace" in flags)
    elif cmd == "goal" and len(args) == 2 and args[1].isdigit():
        show_goal(int(args[1]))
    elif cmd == "model" and len(args) == 3 and args[1].isdigit():
        set_model(int(args[1]), args[2])
    elif cmd == "page" and len(args) == 3 and args[1].isdigit():
        set_page(int(args[1]), args[2])
    elif cmd == "open" and len(args) == 2 and args[1].isdigit():
        started = ensure_running()
        print("Window:", show(f"goal:{args[1]}", started))
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main(sys.argv[1:]))
    except Fail as e:
        print("Error:", e, file=sys.stderr)
        sys.exit(1)
