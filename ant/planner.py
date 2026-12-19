"""Scheduling, pace, and progress for Ant.

The plan is never stored: every time state is read, each goal's open tasks are
flowed across the coming days using that goal's daily time budget. Finish a task
or log time and the plan re-flows. A side project (branch) borrows its weekly
hours from its parent while it is active, and gives them back when it merges.
"""
from collections import defaultdict
from datetime import date, datetime, timedelta

HORIZON_DAYS = 14          # days of plan sent to the UI
MAX_FLOW_DAYS = 3650       # safety stop for the flow
HEAT_DAYS = 26 * 7         # contribution grid length
ZERO_TIME_KINDS = {"create", "branch", "merge", "milestone", "finish", "plan"}


def _d(s):
    return date.fromisoformat(s[:10]) if s else None


def _task_order(task, ms_pos):
    mid = task["milestone_id"]
    # tasks in a chamber follow chamber order; loose tasks come after
    return (ms_pos.get(mid, 1e9) if mid else 1e9, task["position"], task["id"])


def weekly_budget(goal, children):
    """Minutes per week this goal gets for itself, after active branches borrow theirs."""
    if goal["status"] != "active":
        return 0.0
    own = (goal["hours_per_week"] or 0) * 60
    borrowed = sum((c["hours_per_week"] or 0) * 60 for c in children if c["status"] == "active")
    return max(0.0, own - borrowed)


def flow(tasks, cap, used_today, today):
    """Lay tasks onto days. Returns (per-day entries, per-task span, finish date)."""
    days = defaultdict(list)
    spans = {}
    if cap <= 0 or not tasks:
        return days, spans, None
    off, used = 0, float(used_today)
    last = None
    for t in tasks:
        est = max(5, int(t["est_min"] or 30))
        remaining = est
        first = None
        while remaining > 0 and off <= MAX_FLOW_DAYS:
            if est <= cap * 1.15:
                # normal task: keep it whole on one day
                if used == 0 or used + est <= cap * 1.15:
                    take = est
                else:
                    off, used = off + 1, 0.0
                    continue
            else:
                # big task: spread across days
                avail = cap - used
                if avail < min(30, cap * 0.3):
                    off, used = off + 1, 0.0
                    continue
                take = min(avail, remaining)
            d = today + timedelta(days=off)
            if off < HORIZON_DAYS:
                days[d.isoformat()].append({"task_id": t["id"], "minutes": round(take), "of": est})
            first = first or d
            used += take
            remaining -= take
            last = d
        spans[t["id"]] = {"start": first.isoformat() if first else None,
                          "end": last.isoformat() if last else None}
    return days, spans, last


def compute(goals, milestones, tasks, resources, commits, today=None, commit_limit=1500):
    today = today or date.today()
    today_s = today.isoformat()

    children = defaultdict(list)
    for g in goals:
        children[g["parent_id"]].append(g)
    ms_by_goal = defaultdict(list)
    for m in milestones:
        ms_by_goal[m["goal_id"]].append(m)
    tasks_by_goal = defaultdict(list)
    for t in tasks:
        tasks_by_goal[t["goal_id"]].append(t)

    week_ago = (today - timedelta(days=6)).isoformat()
    minutes_today = defaultdict(int)
    minutes_week = defaultdict(int)
    minutes_all = defaultdict(int)
    commits_week = defaultdict(int)
    last_commit = {}
    heat = defaultdict(lambda: [0, 0])          # day -> [minutes, commits]
    for c in commits:
        day = c["created_at"][:10]
        gid = c["goal_id"]
        minutes_all[gid] += c["minutes"]
        if c["kind"] not in ZERO_TIME_KINDS or c["minutes"]:
            heat[day][0] += c["minutes"]
            heat[day][1] += 1
        if day == today_s:
            minutes_today[gid] += c["minutes"]
        if day >= week_ago:
            minutes_week[gid] += c["minutes"]
            if c["kind"] != "create":
                commits_week[gid] += 1
        if gid not in last_commit or c["created_at"] > last_commit[gid]:
            last_commit[gid] = c["created_at"]

    schedule = defaultdict(list)                # day -> [{task_id, goal_id, minutes, of}]
    task_spans = {}
    ms_stats = {}
    goal_stats = {}

    for m in milestones:
        ms_stats[m["id"]] = {"tasks_total": 0, "tasks_done": 0, "min_total": 0, "min_done": 0}
    for t in tasks:
        if t["status"] == "dropped" or not t["milestone_id"] or t["milestone_id"] not in ms_stats:
            continue
        s = ms_stats[t["milestone_id"]]
        s["tasks_total"] += 1
        s["min_total"] += t["est_min"]
        if t["status"] == "done":
            s["tasks_done"] += 1
            s["min_done"] += t["est_min"]

    for g in goals:
        gid = g["id"]
        ms = ms_by_goal[gid]
        ms_pos = {m["id"]: i for i, m in enumerate(ms)}
        live = [t for t in tasks_by_goal[gid] if t["status"] != "dropped"]
        open_tasks = sorted((t for t in live if t["status"] == "todo"), key=lambda t: _task_order(t, ms_pos))
        min_total = sum(t["est_min"] for t in live)
        min_done = sum(t["est_min"] for t in live if t["status"] == "done")
        min_left = min_total - min_done
        ms_done = sum(1 for m in ms if m["status"] == "done")
        current = next((m for m in ms if m["status"] != "done"), None)

        if g["status"] in ("done", "merged"):
            progress = 1.0
        elif min_total:
            progress = min_done / min_total
        elif ms:
            progress = ms_done / len(ms)
        else:
            progress = 0.0

        weekly = weekly_budget(g, children[gid])
        cap = weekly / 7
        # a task already put on a day stays there; one still open from an earlier day is carried over to today
        pinned = {}
        if g["status"] == "active":
            for t in open_tasks:
                if t.get("planned_for"):
                    pinned[t["id"]] = max(t["planned_for"][:10], today_s)
        est = {t["id"]: max(5, int(t["est_min"] or 30)) for t in open_tasks}
        busy_today = sum(est[i] for i, d in pinned.items() if d == today_s)
        days, spans, finish = flow([t for t in open_tasks if t["id"] not in pinned], cap, minutes_today[gid] + busy_today, today)
        for t in open_tasks:
            day = pinned.get(t["id"])
            if not day:
                continue
            d = date.fromisoformat(day)
            if (d - today).days < HORIZON_DAYS:
                schedule[day].append({"task_id": t["id"], "minutes": est[t["id"]], "of": est[t["id"]], "goal_id": gid,
                                      "pinned": True, "carried": t["planned_for"][:10] < today_s})
            spans[t["id"]] = {"start": day, "end": day}
            finish = max(finish, d) if finish else d
        for d, entries in days.items():
            for e in entries:
                schedule[d].append({**e, "goal_id": gid})
        task_spans.update(spans)

        pace = _pace(g, weekly, min_left, open_tasks, finish, today, ms, ms_done)
        goal_stats[gid] = {
            "progress": round(progress, 4),
            "tasks_total": len(live),
            "tasks_done": sum(1 for t in live if t["status"] == "done"),
            "min_total": min_total,
            "min_left": min_left,
            "ms_total": len(ms),
            "ms_done": ms_done,
            "current_milestone_id": current["id"] if current else None,
            "weekly_min": round(weekly),
            "daily_min": round(cap),
            "minutes_today": minutes_today[gid],
            "minutes_week": minutes_week[gid],
            "minutes_all": minutes_all[gid],
            "commits_week": commits_week[gid],
            "last_commit": last_commit.get(gid),
            "finish": finish.isoformat() if finish else None,
            "pace": pace,
        }

    # roll up time logged on side projects into their parents ("tree" totals)
    def tree_minutes(gid, key):
        return goal_stats[gid][key] + sum(tree_minutes(c["id"], key) for c in children[gid])
    for g in goals:
        st = goal_stats[g["id"]]
        st["tree_minutes_all"] = tree_minutes(g["id"], "minutes_all")
        st["tree_minutes_week"] = tree_minutes(g["id"], "minutes_week")

    # streak: consecutive days with real work, counting back from today (or yesterday)
    worked = {d for d, (mins, n) in heat.items() if n > 0}
    streak = 0
    cursor = today if today_s in worked else today - timedelta(days=1)
    while cursor.isoformat() in worked:
        streak += 1
        cursor -= timedelta(days=1)

    heat_start = today - timedelta(days=HEAT_DAYS - 1)
    heat_out = {d: v for d, v in heat.items() if d >= heat_start.isoformat()}

    done_today = [t["id"] for t in tasks if t["status"] == "done" and (t["done_at"] or "")[:10] == today_s]

    for g in goals:
        g["stats"] = goal_stats[g["id"]]
    for m in milestones:
        m["stats"] = ms_stats[m["id"]]
    for t in tasks:
        t["span"] = task_spans.get(t["id"])

    return {
        "today": today_s,
        "goals": goals,
        "milestones": milestones,
        "tasks": tasks,
        "resources": resources,
        "commits": commits[:commit_limit],
        "commits_total": len(commits),
        "schedule": dict(schedule),
        "done_today": done_today,
        "heat": heat_out,
        "heat_start": heat_start.isoformat(),
        "streak": streak,
    }


# --------------------------------------------------------------------------- #
# Points (XP): worked out from the history every time, never stored
# --------------------------------------------------------------------------- #

XP_TASK, XP_STEP, XP_FINISH, XP_SIDE, XP_BOOK, XP_LOG, XP_DOC = 10, 25, 50, 30, 20, 5, 15


def entry_xp(c, side_goal_ids):
    """Points one journal entry earns. Writing it up (notes, write-up or photos) adds XP_DOC."""
    k = c["kind"]
    if k == "task":
        base = XP_TASK
    elif k == "milestone":
        base = XP_STEP
    elif k == "finish":
        base = XP_FINISH
    elif k == "merge":
        base = XP_SIDE if c["goal_id"] in side_goal_ids else 0
    elif k in ("create", "plan", "branch"):
        base = 0
    elif k == "read" and c.get("resource_id") and c["message"].startswith("Finished “"):
        base = XP_BOOK
    else:
        base = XP_LOG
    return base + (XP_DOC if c.get("doc") else 0)


def level_for(total):
    """Level n starts at 25·n·(n-1) XP: 0, 50, 150, 300, 500, 750 ..."""
    n = 1
    while 25 * (n + 1) * n <= total:
        n += 1
    return {"level": n, "floor": 25 * n * (n - 1), "next": 25 * (n + 1) * n}


def compute_xp(commits, goals, daily_goal, today=None):
    today = today or date.today()
    side = {g["id"] for g in goals if g["parent_id"]}
    by_day = defaultdict(int)
    total = 0
    for c in commits:
        c["xp"] = entry_xp(c, side)
        total += c["xp"]
        by_day[c["created_at"][:10]] += c["xp"]
    week = []
    for i in range(6, -1, -1):
        d = (today - timedelta(days=i)).isoformat()
        week.append({"day": d, "xp": by_day.get(d, 0)})
    # days in a row the daily goal was met (today counts once it is met)
    met = 0
    cursor = today if by_day.get(today.isoformat(), 0) >= daily_goal else today - timedelta(days=1)
    while by_day.get(cursor.isoformat(), 0) >= daily_goal:
        met += 1
        cursor -= timedelta(days=1)
    return {"today": by_day.get(today.isoformat(), 0), "goal": daily_goal, "total": total,
            "week": week, "goal_days": met, **level_for(total)}


def _pace(g, weekly, min_left, open_tasks, finish, today, ms, ms_done):
    if g["status"] in ("done", "merged"):
        return {"state": "done", "label": "Finished" if g["status"] == "done" else "Finished"}
    if g["status"] == "paused":
        return {"state": "paused", "label": "Paused"}
    if g["status"] == "archived":
        return {"state": "paused", "label": "Archived"}
    if not open_tasks:
        if ms and ms_done == len(ms):
            return {"state": "ready", "label": "All steps done"}
        return {"state": "empty", "label": "Needs tasks"}
    if weekly <= 0:
        return {"state": "no_time", "label": "No time budgeted"}
    out = {"finish": finish.isoformat() if finish else None}
    target = _d(g["target_date"])
    if not target:
        out.update(state="no_target", label="Est. finish " + finish.strftime("%b %d").replace(" 0", " "))
        return out
    days_left = (target - today).days + 1
    need = (min_left / max(days_left, 1)) * 7 / 60
    out["need_hpw"] = round(need, 1)
    out["days_left"] = days_left
    slack = (target - finish).days
    out["slack"] = slack
    if days_left <= 0:
        out.update(state="overdue", label="Past target date")
    elif slack >= 0:
        out.update(state="on_track", label="On track" + (f" · {slack}d spare" if slack > 0 else ""))
    elif slack >= -7:
        out.update(state="tight", label=f"{-slack}d behind")
    else:
        out.update(state="behind", label=f"{-slack}d behind")
    return out


# --------------------------------------------------------------------------- #
# Built-in roadmaps (used when Gemini is not set up or unreachable)
# --------------------------------------------------------------------------- #

def _m(title, tier, detail, tasks, resources=()):
    return {"title": title, "tier": tier, "detail": detail,
            "tasks": [{"title": t, "est_min": m} for t, m in tasks],
            "resources": [{"kind": k, "title": ti, "author": a, "unit": u, "total": n}
                          for k, ti, a, u, n in resources]}


EMBEDDED = [
    _m("C for embedded", "basic", "Pointers, bit manipulation, memory, and the keywords firmware relies on.", [
        ("Review pointers, arrays and pointer arithmetic with small exercises", 120),
        ("Bitwise drills: set, clear, toggle and test bits in a register value", 90),
        ("Learn volatile, const, static and where variables live in memory", 60),
        ("Write a ring buffer in C and test it on your PC", 180),
    ], [("book", "The C Programming Language", "Brian Kernighan & Dennis Ritchie", "chapters", 8)]),
    _m("Electronics you need", "basic", "Enough circuits to wire a board safely and read a datasheet.", [
        ("Ohm's law, voltage dividers, pull-up and pull-down resistors", 90),
        ("Learn to use a multimeter: voltage, continuity, current", 45),
        ("Breadboard an LED and a push button circuit", 60),
        ("Read one sensor datasheet end to end and note the key specs", 90),
    ], [("book", "Practical Electronics for Inventors", "Paul Scherz & Simon Monk", "chapters", 0)]),
    _m("First microcontroller: GPIO", "basic", "Toolchain, flashing, and talking to pins through registers.", [
        ("Pick a board (an STM32 Nucleo is a great choice) and set up the toolchain", 120),
        ("Flash a blinky using the vendor HAL", 60),
        ("Blink an LED by writing the GPIO registers directly (no HAL)", 180),
        ("Read a button with polling and software debounce", 120),
    ], [("book", "Making Embedded Systems", "Elecia White", "chapters", 0)]),
    _m("Interrupts, timers and PWM", "core", "React to the world and keep time without blocking.", [
        ("External interrupt on a button press", 120),
        ("Periodic timer interrupt driving a heartbeat LED", 120),
        ("PWM: dim an LED or drive a servo", 150),
        ("Understand NVIC priorities and the rules for writing ISRs", 60),
    ]),
    _m("Serial buses: UART, I2C, SPI", "core", "How chips talk to each other.", [
        ("UART: printf debugging and an echo console", 120),
        ("Capture a UART and an I2C frame with a logic analyzer", 90),
        ("Read an I2C sensor (temperature or IMU)", 180),
        ("Drive an SPI device (display or flash chip)", 180),
    ]),
    _m("Writing drivers", "core", "Clean, reusable driver APIs and firmware structure.", [
        ("Write your own driver for the I2C sensor with a clean header API", 300),
        ("Model a device with a state machine", 120),
        ("Study layered firmware: HAL, BSP, application", 90),
    ]),
    _m("Debugging and the build", "core", "See inside the chip and understand what the toolchain produces.", [
        ("Debug with breakpoints and register views over SWD/GDB", 120),
        ("Read and annotate the startup code and linker script", 150),
        ("Measure ISR timing by toggling a GPIO and probing it", 90),
    ]),
    _m("RTOS fundamentals", "advanced", "Tasks, queues and synchronisation with FreeRTOS.", [
        ("Run FreeRTOS with two tasks blinking at different rates", 150),
        ("Producer/consumer with a queue and a semaphore", 180),
        ("Mutexes and priority inversion: make it happen, then fix it", 90),
    ], [("book", "Mastering the FreeRTOS Real Time Kernel", "Richard Barry", "chapters", 0)]),
    _m("DMA and low power", "advanced", "Move data without the CPU and make batteries last.", [
        ("UART or ADC transfers with DMA", 180),
        ("Sleep and stop modes: measure current before and after", 150),
    ]),
    _m("Capstone device", "advanced", "Design and build a complete device end to end.", [
        ("Write requirements for a sensor node or data logger", 90),
        ("Draw the schematic and pick the parts", 180),
        ("Write the firmware using your own drivers", 600),
        ("Write up what you built and what you learned", 120),
    ]),
]

WEB = [
    _m("HTML and CSS", "basic", "Structure and layout of the web page.", [
        ("Build a semantic HTML page about something you like", 90),
        ("CSS layout drills: flexbox and grid", 150),
        ("Make the page responsive on phone and desktop", 90),
    ], [("article", "MDN Learn Web Development", "Mozilla", "sections", 0)]),
    _m("JavaScript fundamentals", "basic", "The language of the browser.", [
        ("Drills: variables, functions, arrays and objects", 180),
        ("DOM: build a to-do list without a framework", 180),
        ("Async JS: fetch and show data from a public API", 120),
    ], [("book", "Eloquent JavaScript", "Marijn Haverbeke", "chapters", 21)]),
    _m("Git and tooling", "core", "Version control and the developer toolbox.", [
        ("Git: commit, branch, merge, and push to GitHub", 90),
        ("Use the browser devtools debugger on your to-do app", 60),
        ("Set up a project with npm and a bundler", 90),
    ]),
    _m("A frontend framework", "core", "Components and state with React (or similar).", [
        ("Work through the official tutorial: components, props, state", 240),
        ("Rebuild the to-do app in the framework", 240),
        ("Add routing and forms", 180),
    ], [("article", "react.dev Learn", "React team", "sections", 0)]),
    _m("Backend and HTTP", "core", "Servers, APIs and auth.", [
        ("HTTP methods, status codes and REST design", 60),
        ("Build a REST API (Node/Express or Python/Flask)", 300),
        ("Auth basics: sessions versus tokens", 90),
    ]),
    _m("Databases", "core", "Store and query data properly.", [
        ("SQL basics: SELECT, JOIN, GROUP BY", 180),
        ("Connect your API to a database", 180),
        ("Model relations and write migrations", 120),
    ]),
    _m("Test and deploy", "advanced", "Ship it.", [
        ("Write basic tests for your API", 150),
        ("Manage configuration and secrets with environment variables", 45),
        ("Deploy the frontend and backend", 180),
    ]),
    _m("Capstone app", "advanced", "A full-stack app of your own.", [
        ("Plan the features and data model", 90),
        ("Build the minimum version", 900),
        ("Polish, deploy, and write it up", 240),
    ]),
]

ML = [
    _m("Python and math foundations", "basic", "The tools and the maths underneath ML.", [
        ("NumPy and pandas basics on a real dataset", 240),
        ("Linear algebra refresher: vectors, matrices, dot products", 180),
        ("Probability and statistics refresher", 180),
        ("Calculus refresher: derivatives and gradients", 120),
    ], [("book", "Mathematics for Machine Learning", "Marc Peter Deisenroth, A. Aldo Faisal & Cheng Soon Ong", "chapters", 0)]),
    _m("Classical machine learning", "basic", "Models, evaluation, and not fooling yourself.", [
        ("Linear and logistic regression from scratch", 240),
        ("Train/test splits, cross-validation and metrics", 120),
        ("Trees, random forests and gradient boosting with scikit-learn", 240),
    ], [("book", "Hands-On Machine Learning with Scikit-Learn, Keras & TensorFlow", "Aurélien Géron", "chapters", 0)]),
    _m("First end-to-end project", "core", "Frame a problem and see it through.", [
        ("Pick a dataset and frame the problem", 60),
        ("Explore the data and engineer features", 240),
        ("Train, evaluate, and write up the findings", 240),
    ]),
    _m("Neural networks", "core", "Backprop and training loops.", [
        ("Implement a tiny neural net and backprop by hand", 300),
        ("Train an MLP with PyTorch", 240),
    ], [("video", "Neural Networks: Zero to Hero", "Andrej Karpathy", "videos", 0)]),
    _m("Deep learning architectures", "core", "CNNs, transfer learning and transformers.", [
        ("Train a CNN image classifier", 300),
        ("Fine-tune a pretrained model", 180),
        ("Transformer basics: attention from scratch", 240),
    ], [("course", "Practical Deep Learning for Coders", "fast.ai", "lessons", 0)]),
    _m("Specialise", "advanced", "Go deep in one area.", [
        ("Choose NLP, vision, RL or MLOps and pick a core resource", 60),
        ("Reproduce a result from a paper", 600),
    ]),
    _m("Capstone model", "advanced", "Ship a model people can use.", [
        ("Build a model and serve it behind an API or demo", 900),
        ("Write up the approach and results", 180),
    ]),
]

DSA = [
    _m("Complexity and arrays", "basic", "Big-O and the most common patterns.", [
        ("Big-O analysis practice", 120),
        ("Arrays and strings: 10 easy problems", 300),
        ("Two pointers and sliding window: 6 problems", 240),
    ]),
    _m("Hashing, stacks and queues", "basic", "The everyday structures.", [
        ("Hash maps and sets: 8 problems", 240),
        ("Stacks and queues: 6 problems", 180),
    ]),
    _m("Linked lists and recursion", "core", "Pointers and thinking recursively.", [
        ("Implement a linked list with its core operations", 120),
        ("Recursion and backtracking: 6 problems", 300),
    ]),
    _m("Trees and heaps", "core", "Hierarchies and priorities.", [
        ("Binary trees and BSTs: traversals plus 8 problems", 300),
        ("Heaps and priority queues: 5 problems", 180),
    ], [("book", "Introduction to Algorithms", "Cormen, Leiserson, Rivest & Stein", "chapters", 0)]),
    _m("Graphs", "core", "Search, shortest paths and ordering.", [
        ("BFS and DFS: 6 problems", 240),
        ("Dijkstra and topological sort", 240),
    ], [("book", "The Algorithm Design Manual", "Steven Skiena", "chapters", 0)]),
    _m("Dynamic programming", "advanced", "Overlapping subproblems.", [
        ("1-D DP: 6 problems", 300),
        ("2-D DP and knapsack: 6 problems", 360),
    ]),
    _m("Contests and mock interviews", "advanced", "Perform under time pressure.", [
        ("Two timed contests", 240),
        ("Three mock interviews", 180),
    ]),
]

TOPICS = [
    (("embedded", "microcontroller", "firmware", "stm32", "arduino", "avr", "mcu", "rtos", "esp32"), EMBEDDED, "embedded systems"),
    (("machine learning", "deep learning", "neural", "data science", "artificial intelligence"), ML, "machine learning"),
    (("algorithm", "data structure", "dsa", "leetcode", "competitive programming"), DSA, "data structures & algorithms"),
    (("web dev", "web development", "frontend", "front-end", "backend", "back-end", "full stack", "fullstack", "react", "javascript"), WEB, "web development"),
]


def _generic_field(name):
    return [
        _m(f"Map out {name}", "basic", "Know what you're getting into.", [
            (f"Write down what {name} covers and what you want from it", 45),
            (f"Choose one core book and one course for {name}", 60),
            ("List three projects you'd like to build", 30),
        ]),
        _m("Foundations", "basic", "The first third of your core resource.", [
            ("Work through the first third of the core resource", 600),
            ("Summarise the key ideas in your own notes", 120),
        ]),
        _m("First small project", "core", "Use only the basics, finish it fast.", [
            ("Build a tiny project with only what you know so far", 300),
            ("Write a short note on what was hard", 30),
        ]),
        _m("Core concepts", "core", "The middle of the subject.", [
            ("Work through the middle third of the core resource", 600),
            ("Do the exercises or problem sets", 300),
        ]),
        _m("Medium project", "core", "Something that stretches you.", [
            ("Plan and build a medium-sized project", 900),
        ]),
        _m("Advanced topics", "advanced", "Go deeper in what interests you.", [
            ("Finish the core resource", 600),
            ("Pick one advanced topic and study it", 480),
        ]),
        _m("Capstone and share", "advanced", "Show what you can do.", [
            ("Build a capstone project", 1200),
            ("Write it up and share it", 180),
        ]),
    ]


def _project(name):
    return [
        _m("Define", "core", "What done looks like.", [
            ("Write a one-paragraph goal and success criteria", 30),
            ("List features: must-have versus nice-to-have", 30),
            ("Research prior work, parts and libraries", 90),
        ]),
        _m("Design", "core", "Decide how it fits together.", [
            ("Sketch the architecture or schematic", 120),
            ("Break the build into small tasks", 30),
        ]),
        _m("Build the core", "core", "The smallest version that works.", [
            ("Implement the core feature", 300),
            ("Test the core feature end to end", 90),
        ]),
        _m("Iterate", "core", "Make it good.", [
            ("Add the next most important features", 300),
            ("Fix bugs and clean up", 120),
        ]),
        _m("Ship and write up", "core", "Close the loop.", [
            ("Write a README or write-up with what you learned", 90),
            ("Demo or publish it", 60),
        ]),
    ]


def _course(name, brief):
    topics = []
    for line in (brief or "").splitlines():
        s = line.strip().lstrip("-*•0123456789.)( \t").strip()
        if 3 <= len(s) <= 140:
            topics.append(s)
    topics = topics[:16]
    out = []
    if not topics:
        out.append(_m("Get the course outline", "core", "Know exactly what the course covers.", [
            ("Get the syllabus or course outline", 30),
            ("List every topic, assignment and exam date", 45),
            ("Paste the topic list into this goal's brief and suggest again", 10),
        ]))
    for i, topic in enumerate(topics, 1):
        out.append(_m(f"{topic}", "core", f"Topic {i} of {len(topics)}.", [
            (f"Lecture or reading: {topic}", 90),
            (f"Notes and one-page summary: {topic}", 60),
            (f"Practice questions: {topic}", 90),
        ]))
    out.append(_m("Assignments and labs", "core", "Stay ahead of graded work.", [
        ("List every assignment with its due date (set due dates on tasks)", 30),
    ]))
    out.append(_m("Revision", "core", "Consolidate before the exam.", [
        ("Make summary sheets for every topic", 180),
        ("Work through past papers under time limits", 300),
        ("Review weak topics", 180),
    ]))
    out.append(_m("Exam", "core", "The finish line.", [("Sit the exam", 180)]))
    return out


def _norm(s):
    return " ".join((s or "").lower().split())


def suggest_from_template(goal, existing_milestones, goal_resources, done_resources):
    title = goal["title"].strip()
    hay = " " + _norm(title + " " + goal.get("brief", "") + " " + goal.get("why", "")) + " "
    kind = goal.get("kind", "field")
    notes = []

    plan, topic = None, None
    if kind == "course":
        plan, topic = _course(title, goal.get("brief")), "course"
    elif kind == "project":
        plan, topic = _project(title), "project"
    else:
        for keys, tpl, label in TOPICS:
            if any(k in hay for k in keys):
                plan, topic = [dict(m) for m in tpl], label
                break
        if plan is None:
            plan, topic = _generic_field(title), "a new field"

    level = goal.get("level") or ""
    if level in ("intermediate", "advanced") and kind not in ("course", "project"):
        skip = {"basic"} if level == "intermediate" else {"basic", "core"}
        kept = [m for m in plan if m["tier"] not in skip]
        if kept:
            notes.append(f"Skipped {len(plan) - len(kept)} foundation steps because you said you're {level}.")
            plan = kept

    have = {_norm(m["title"]) for m in existing_milestones}
    plan = [m for m in plan if _norm(m["title"]) not in have]

    def matches(a, b):
        a, b = _norm(a), _norm(b)
        return bool(a) and bool(b) and (a in b or b in a)

    finished = []
    for m in plan:
        kept = []
        for r in m["resources"]:
            done = next((d for d in done_resources if matches(d["title"], r["title"])), None)
            if done:
                finished.append(done["title"])
                continue
            if any(matches(x["title"], r["title"]) for x in goal_resources):
                continue
            kept.append(r)
        m["resources"] = kept
    if finished:
        notes.append("You've already finished " + ", ".join(sorted(set(finished))) + ", so it isn't suggested again.")

    hours = goal.get("hours_per_week") or 0
    total_min = sum(t["est_min"] for m in plan for t in m["tasks"])
    if not plan:
        notes.insert(0, f"Every step of the built-in roadmap for {topic} is already in this goal. "
                        "Add your own steps, or add a free Gemini key in Settings for suggestions that build on your history.")
    elif hours > 0 and total_min:
        weeks = total_min / (hours * 60)
        notes.insert(0, f"Built-in roadmap for {topic}: about {round(total_min / 60)} h of work, "
                        f"roughly {weeks:.0f} weeks at {hours:g} h/week.")
    else:
        notes.insert(0, f"Built-in roadmap for {topic}.")
    for m in plan:
        m.pop("tier", None)
    return {"source": "template", "notes": " ".join(notes), "milestones": plan}
