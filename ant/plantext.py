"""Turn a plan written anywhere (Claude, a notes app, a syllabus) into Ant steps and tasks.

Understands the shapes plans usually come in:
    ## Step title            markdown headings
    **Week 1: Basics**       bold lines
    Phase 2 - Build it       "Step / Week / Phase / Day / Module N" lines
    1. Step                  a numbered list whose items have sub-items
       - task (45m)
and bullets, numbered items and checkboxes as tasks. Times such as (45m), (1h 30m),
[2 hours] or "~20 min" become the task's estimate; tasks without one get 30 minutes.
"""
import re

DEFAULT_MIN = 30
MAX_STEPS = 16
MAX_TASKS = 12

_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_BOLD = re.compile(r"^(?:\*\*|__)(.+?)(?:\*\*|__)\s*:?\s*$")
_LABEL = re.compile(
    r"^(?:step|phase|week|weeks|day|days|stage|part|module|milestone|level|unit|chapter|sprint|section|lesson)"
    r"\s*\d+(?:\s*[-–—&]\s*\d+)?\b", re.I)
_ITEM = re.compile(r"^(\s*)(?:[-*+•▪◦‣]|\d{1,3}[.)]|[a-zA-Z][.)])\s+(?:\[[ xX✓]?\]\s*)?(.+)$")
_RULE = re.compile(r"^\s*(?:[-*_=]\s*){3,}$|^\s*\|?[\s:|-]+\|[\s:|-]*$")
_PREFIX = re.compile(
    r"^(?:step|phase|stage|part|milestone|level|module|unit|lesson|section)\s*\d+\s*[:.\-–—)]\s*(?=\S)", re.I)
_LINK = re.compile(r"\[([^\]]+)\]\((?:[^)]+)\)")

# (45m) (45 min) (1h) (1.5 hrs) (1h 30m) [2 hours] ~20 min, "– 30 minutes" at the end
_UNIT_H = r"(?:h|hr|hrs|hour|hours)"
_UNIT_M = r"(?:m|min|mins|minute|minutes)"
_DUR = (rf"(?:(\d+(?:\.\d+)?)\s*{_UNIT_H}\b\s*(?:(\d+)\s*{_UNIT_M}\b)?|(\d+)\s*{_UNIT_M}\b)")
_DUR_WRAPPED = re.compile(rf"\s*[\(\[]\s*(?:~|about|approx\.?|est\.?:?)?\s*{_DUR}\s*[\)\]]")
_DUR_TAIL = re.compile(rf"\s*(?:[-–—:,]|\bfor\b|~)\s*(?:~|about)?\s*{_DUR}\s*\.?\s*$", re.I)


def _plain(s):
    s = _LINK.sub(r"\1", s)
    s = re.sub(r"(\*\*|__|`)", "", s)
    s = re.sub(r"(?<!\w)[*_](?=\S)(.+?)(?<=\S)[*_](?!\w)", r"\1", s)
    return " ".join(s.split()).strip(" :;-–—")


def _minutes(m):
    if m.group(3):
        return int(m.group(3))
    return round(float(m.group(1)) * 60) + int(m.group(2) or 0)


def _split_time(text):
    """'Wire the LED (45m)' -> ('Wire the LED', 45)."""
    for rx in (_DUR_WRAPPED, _DUR_TAIL):
        m = rx.search(text)
        if m:
            mins = _minutes(m)
            rest = (text[:m.start()] + text[m.end():]).strip()
            if rest:
                return rest, max(5, min(2400, mins))
    return text, None


def _classify(line):
    if _RULE.match(line):
        return None
    m = _HEADING.match(line.strip())
    if m:
        return ("h", len(m.group(1)), m.group(2))
    m = _ITEM.match(line)
    if m:
        return ("li", len(m.group(1).expandtabs(4)), m.group(2))
    s = line.strip()
    m = _BOLD.match(s)
    if m:
        return ("b", 0, m.group(1))
    if _LABEL.match(_plain(s)) and len(s) <= 140:
        return ("b", 0, s)
    return ("t", 0, s)


def _json_end(text, a):
    """Where the JSON object starting at text[a] ('{') ends (just past its '}'), or -1. Strings are skipped."""
    depth, quote, esc = 0, False, False
    for i in range(a, len(text)):
        ch = text[i]
        if quote:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                quote = False
        elif ch == '"':
            quote = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if not depth:
                return i + 1
    return -1


def split_model(text):
    """A plan can come with a 3D model of what's being built: a JSON object with "parts", after the steps,
    in its own ```json block or in the plan's block. Returns (the plan without it, the model's JSON or "")."""
    text = (text or "").replace("\r\n", "\n")
    for m in re.finditer(r"^[ \t]*\{", text, re.M):
        a = m.end() - 1
        b = _json_end(text, a)
        if b < 0 or not re.search(r'"parts"\s*:', text[a:b]):
            continue
        before, after = text[:m.start()], text[b:]
        # a fence that opens just before the model and closes just after it goes with it
        fb = re.search(r"^[ \t]*```[ \t]*(?:json|JSON)?[ \t]*\n\s*\Z", before, re.M)
        fa = re.match(r"\s*```[ \t]*(?=\n|\Z)", after)
        if fb and fa and len(re.findall(r"^[ \t]*```", before[:fb.start()], re.M)) % 2 == 0:
            before, after = before[:fb.start()], after[fa.end():]
        return (before.rstrip() + "\n" + after.lstrip("\n")).strip(), text[a:b]
    return text, ""


def parse_plan(text):
    """Returns {"title", "milestones": [{title, detail, tasks: [{title, est_min}], resources: []}], "notes"}."""
    rows = (text or "").replace("\r\n", "\n").split("\n")
    # Claude often wraps the plan in a code fence between a line of chat and a sign-off: keep only the fence
    inside, fenced = [], False
    for raw in rows:
        if raw.strip().startswith("```"):
            fenced = not fenced
        elif fenced:
            inside.append(raw)
    if any(r.strip() for r in inside):
        rows = inside
    lines = []
    for raw in rows:
        if raw.strip().startswith("```"):
            continue
        raw = raw.rstrip()
        if raw.strip():
            c = _classify(raw)
            if c:
                lines.append(c)

    if not lines:
        return {"title": "", "milestones": [], "notes": "Nothing to read yet: paste a plan."}

    title = ""
    heads = [l for l in lines if l[0] == "h"]
    levels = sorted({l[1] for l in heads})
    step_level = next((lv for lv in levels if sum(1 for l in heads if l[1] == lv) >= 2), None)
    if step_level is None and len(heads) == 1 and any(l[0] == "b" for l in lines):
        step_level = 99  # one heading on top (the plan's name), bold lines below are the steps

    def is_step(l):
        if step_level is not None and step_level != 99:
            return l[0] == "h" and l[1] == step_level
        return l[0] == "b"

    steps = []
    if step_level is not None or sum(1 for l in lines if l[0] == "b") >= 2:
        for l in lines:
            if l[0] == "h" and (step_level in (None, 99) or l[1] < step_level) and not steps and not title:
                title = _plain(l[2])
                continue
            if is_step(l):
                steps.append({"title": l[2], "items": [], "text": []})
            elif steps:
                if l[0] == "li":
                    steps[-1]["items"].append(l)
                elif l[0] in ("t", "h", "b"):
                    steps[-1]["text"].append(l[2])
            elif l[0] in ("t", "h") and not title:
                title = _plain(l[2])
    else:
        # no headings: a numbered list whose items have sub-items, or a plain list
        items = [l for l in lines if l[0] == "li"]
        for l in lines:
            if l[0] == "h" and not title:
                title = _plain(l[2])
        if items:
            top = min(l[1] for l in items)
            has_kids = any(l[1] > top for l in items)
            if has_kids:
                for l in items:
                    if l[1] == top:
                        steps.append({"title": l[2], "items": [], "text": []})
                    elif steps:
                        steps[-1]["items"].append(l)
            else:
                flat = [l for l in items]
                if len(flat) <= 8:
                    steps.append({"title": title or "Plan", "items": flat, "text": []})
                else:
                    for i in range(0, len(flat), 5):
                        steps.append({"title": f"Part {i // 5 + 1}", "items": flat[i:i + 5], "text": []})
        if not title:
            first = next((l for l in lines if l[0] == "t"), None)
            title = _plain(first[2])[:120] if first and not steps else title

    out = []
    for s in steps[:MAX_STEPS]:
        stitle, _ = _split_time(_plain(s["title"]))
        stitle = _PREFIX.sub("", stitle).strip() or stitle
        items = s["items"]
        tasks = []
        if items:
            top = min(l[1] for l in items)
            deeper = []
            for l in items:
                if l[1] > top:
                    deeper.append(_plain(l[2]))
                    continue
                t, mins = _split_time(_plain(l[2]))
                if t:
                    tasks.append({"title": t[:200], "est_min": mins or DEFAULT_MIN})
            s["text"] += deeper
        detail = " ".join(_plain(t) for t in s["text"] if _plain(t))
        out.append({"title": stitle[:140] or "Step", "detail": detail[:400],
                    "tasks": tasks[:MAX_TASKS], "resources": []})

    n_tasks = sum(len(m["tasks"]) for m in out)
    if not out:
        note = "Couldn't find steps in that text. Use one line per step (a heading or bold line) and a bullet per task."
    else:
        mins = sum(t["est_min"] for m in out for t in m["tasks"])
        note = (f"Found {len(out)} step{'s' if len(out) != 1 else ''} and {n_tasks} task{'s' if n_tasks != 1 else ''}"
                + (f", about {mins / 60:.1f} h of work." if mins else "."))
        if len(steps) > MAX_STEPS:
            note += f" Only the first {MAX_STEPS} steps are kept."
    return {"source": "pasted", "title": title[:120], "notes": note, "milestones": out}
