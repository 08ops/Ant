"""A project's 3D model: the JSON Claude writes, read and tidied into the form the 3D tab draws.

Claude is told the format in the prompt the app copies (web/app.js, scenePrompt). This module is
forgiving about how the answer arrives (fenced or not, trailing commas, sizes given as one or two
numbers, colour names) and strict about what is kept: known shapes, numbers in range, ids that
exist, short strings. Sizes are millimetres; x runs right, y up, z toward the viewer.
"""
import json
import math
import re

MAX_TEXT = 300_000
MAX_PARTS = 400
MAX_STEPS = 40
MAX_HOW = 16
MAX_POINTS = 64

# shape: default size [x, y, z] in mm, default colour
SHAPES = {
    "box":        ([20, 20, 20], "#b8bcc4"),
    "plate":      ([100, 3, 60], "#d4b48a"),
    "case":       ([100, 40, 60], "#e9e5dc"),
    "cylinder":   ([20, 20, 20], "#a9b0b8"),
    "tube":       ([20, 40, 20], "#c8ccd2"),
    "sphere":     ([20, 20, 20], "#c8643c"),
    "cone":       ([20, 30, 20], "#d08a3a"),
    "wedge":      ([40, 20, 40], "#b5713d"),
    "ring":       ([30, 6, 30], "#2b2b2b"),
    "rod":        ([6, 6, 6], "#b0b6bc"),
    "wire":       ([1.4, 1.4, 1.4], "#3a8ee6"),
    "board":      ([50, 1.6, 25], "#1f6f4a"),
    "chip":       ([10, 4, 7], "#1d1d20"),
    "led":        ([5, 8.6, 5], "#ff3b30"),
    "resistor":   ([10, 5, 2.5], "#d9c7a0"),
    "capacitor":  ([6.3, 11, 6.3], "#2c4f8f"),
    "button":     ([6, 5, 6], "#222222"),
    "screen":     ([27, 4, 27], "#14181f"),
    "battery":    ([18, 65, 18], "#3a6fd8"),
    "breadboard": ([165, 9, 55], "#f4f1ea"),
    "motor":      ([24, 30, 24], "#b9bec5"),
    "wheel":      ([26, 65, 65], "#26282b"),
    "propeller":  ([127, 8, 127], "#2a2d31"),
}
ROUND = {"cylinder", "tube", "sphere", "cone", "ring", "led", "capacitor", "battery", "motor", "propeller"}
PATHED = {"wire", "rod"}

ALIASES = {
    "cube": "box", "block": "box", "beam": "box", "bar": "box", "panel": "plate", "sheet": "plate", "board_plain": "plate",
    "enclosure": "case", "housing": "case", "tray": "case", "open_box": "case", "box_open": "case",
    "cyl": "cylinder", "disc": "cylinder", "disk": "cylinder", "pipe": "tube", "hollow_cylinder": "tube",
    "ball": "sphere", "pyramid": "cone", "roof": "wedge", "prism": "wedge", "ramp": "wedge",
    "torus": "ring", "tyre": "ring", "tire": "ring", "o-ring": "ring", "dowel": "rod", "shaft": "rod", "axle": "rod", "strut": "rod",
    "cable": "wire", "jumper": "wire", "lead": "wire", "trace": "wire",
    "pcb": "board", "module": "board", "arduino": "board", "esp32": "board", "microcontroller": "board", "sensor": "board",
    "ic": "chip", "mcu": "chip", "processor": "chip",
    "diode": "led", "light": "led", "res": "resistor", "cap": "capacitor", "electrolytic": "capacitor",
    "switch": "button", "pushbutton": "button", "tactile": "button",
    "display": "screen", "lcd": "screen", "oled": "screen", "monitor": "screen",
    "cell": "battery", "battery_pack": "battery", "lipo": "battery",
    "protoboard": "breadboard", "stepper": "motor", "servo": "motor", "fan": "propeller", "prop": "propeller", "rotor": "propeller",
}

FLOWS = {"power": "#e0443a", "ground": "#2a2a2a", "data": "#f2b632", "signal": "#3a8ee6",
         "fluid": "#3fb5e8", "air": "#a8c8e8", "heat": "#f07b2a"}
FLOW_ALIASES = {"vcc": "power", "5v": "power", "3v3": "power", "3.3v": "power", "12v": "power", "positive": "power",
                "gnd": "ground", "negative": "ground", "i2c": "data", "spi": "data", "uart": "data", "serial": "data",
                "pwm": "signal", "analog": "signal", "digital": "signal", "control": "signal",
                "water": "fluid", "liquid": "fluid", "oil": "fluid", "gas": "air", "wind": "air", "airflow": "air"}

MATERIALS = {"metal", "wood", "plastic", "glass", "rubber"}

COLOURS = {
    "red": "#d9423a", "green": "#3f9b50", "blue": "#3a6fd8", "yellow": "#f2c230", "orange": "#ec8a2e",
    "purple": "#8a5bd6", "pink": "#e77fb0", "black": "#222222", "white": "#f2f2f0", "grey": "#9aa0a8",
    "gray": "#9aa0a8", "brown": "#8a5a36", "silver": "#c4c9cf", "gold": "#d4a63a", "copper": "#c87a4a",
    "brass": "#c9a24a", "wood": "#c79a62", "plywood": "#d4b48a", "pcb": "#1f6f4a", "cyan": "#35b8d0",
    "teal": "#2a9d8f", "navy": "#24376b", "beige": "#e0d2b4", "clear": "#dfe9ef", "transparent": "#dfe9ef",
}


class SceneError(ValueError):
    pass


# --- reading the text ---------------------------------------------------------

def _find_json(text):
    fence = re.search(r"```(?:json|JSON)?\s*\n(.*?)```", text, re.S)
    body = fence.group(1) if fence else text
    a = body.find("{")
    sq = body.find("[")
    if 0 <= sq < a and body[sq + 1:a].strip() == "":    # a bare list of parts
        a, b = sq, body.rfind("]")
    else:
        b = body.rfind("}")
    if a < 0 or b <= a:
        raise SceneError("couldn't find the model in that text: paste Claude's whole answer, with the { }")
    return body[a:b + 1]


def _loads(s):
    try:
        return json.loads(s)
    except json.JSONDecodeError as first:
        # the usual slips: // comments on their own lines, and a comma before } or ]
        fixed = re.sub(r"^\s*//.*$", "", s, flags=re.M)
        fixed = re.sub(r",(\s*[}\]])", r"\1", fixed)
        try:
            return json.loads(fixed)
        except json.JSONDecodeError:
            raise SceneError(f"the model's JSON has a mistake on line {first.lineno}: {first.msg.lower()}")


# --- tidying values -----------------------------------------------------------

def _str(v, n):
    if v is None:
        return ""
    if not isinstance(v, str):
        v = str(v)
    return re.sub(r"\s+", " ", v).strip()[:n]


def _num(v, default, lo, hi):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    f = round(max(lo, min(hi, f)), 3)
    return int(f) if f == int(f) else f


def _vec(v, default, lo, hi):
    if isinstance(v, (int, float, str)) and not isinstance(v, bool):
        v = [v]
    if not isinstance(v, (list, tuple)) or not v:
        return None
    out = [_num(x, d, lo, hi) for x, d in zip(list(v)[:3], default)]
    return out


def _slug(v):
    return re.sub(r"[^a-z0-9_\-]+", "-", str(v).strip().lower()).strip("-")[:40]


def _colour(v, default):
    if not isinstance(v, str):
        return default
    s = v.strip().lower()
    if re.fullmatch(r"#[0-9a-f]{6}", s):
        return s
    if re.fullmatch(r"#[0-9a-f]{3}", s):
        return "#" + "".join(c * 2 for c in s[1:])
    return COLOURS.get(s.replace(" ", ""), default)


def _size(v, shape):
    base = SHAPES[shape][0]
    if v is None:
        return list(base)
    if isinstance(v, (int, float, str)) and not isinstance(v, bool):
        v = [v]
    if not isinstance(v, (list, tuple)) or not v:
        return list(base)
    n = [_num(x, None, 0.05, 20000) for x in list(v)[:3]]
    if any(x is None for x in n):
        return list(base)
    if len(n) == 1:
        return [n[0]] * 3
    if len(n) == 2:
        if shape == "wheel":         # [diameter, width]: the axle runs along x
            return [n[1], n[0], n[0]]
        return [n[0], n[1], n[0]]    # [width or diameter, height]
    return n


def _ref(v):
    """'esp' or 'esp:GPIO4' -> ('esp', 'GPIO4')"""
    if not isinstance(v, str) or not v.strip():
        return None, ""
    pid, _, pin = v.partition(":")
    return _slug(pid), _str(pin, 24)


def _ids(v):
    if isinstance(v, str):
        v = [v]
    if not isinstance(v, list):
        return []
    return [_slug(x) for x in v if isinstance(x, (str, int)) and _slug(x)]


# --- the model ----------------------------------------------------------------

def normalise(raw, milestones=()):
    """raw: the parsed JSON. milestones: the goal's step ids in order, so "ant": 3 can point at its third step.
    Returns (scene, warnings)."""
    if isinstance(raw, list):
        raw = {"parts": raw}
    if not isinstance(raw, dict):
        raise SceneError("the model should be one JSON object with a list of parts")
    src = raw.get("parts") or raw.get("objects") or raw.get("components")
    if not isinstance(src, list) or not src:
        raise SceneError("the model has no parts")
    warn = {}

    def note(k):
        warn[k] = warn.get(k, 0) + 1

    if len(src) > MAX_PARTS:
        note(f"only the first {MAX_PARTS} parts were kept")
        src = src[:MAX_PARTS]

    parts, seen = [], set()
    for i, p in enumerate(src):
        if not isinstance(p, dict):
            note("skipped")
            continue
        shape = _slug(p.get("shape") or p.get("type") or "box").replace("-", "_")
        shape = ALIASES.get(shape, shape)
        if shape not in SHAPES:
            note("unknown shape")
            shape = "box"
        pid = _slug(p.get("id") or p.get("name") or "") or f"part-{i + 1}"
        base, k = pid, 2
        while pid in seen:
            pid = f"{base}-{k}"
            k += 1
        seen.add(pid)
        out = {
            "id": pid,
            "name": _str(p.get("name"), 60) or pid.replace("-", " ").replace("_", " ").capitalize(),
            "shape": shape,
            "size": _size(p.get("size"), shape),
        }
        at = _vec(p.get("at") if "at" in p else p.get("position"), [0, 0, 0], -50000, 50000)
        out["at"] = (at + [0, 0, 0])[:3] if at else [0, 0, 0]
        rot = _vec(p.get("rot") if "rot" in p else p.get("rotation"), [0, 0, 0], -360, 360)
        if rot and any(rot):
            out["rot"] = (rot + [0, 0, 0])[:3]
        fallback = SHAPES[shape][1]
        flow = _slug(p.get("flow") or "")
        flow = FLOW_ALIASES.get(flow, flow)
        if flow and flow not in FLOWS:
            flow = "signal"
        if flow and shape in PATHED:
            out["flow"] = flow
            if shape == "wire":
                fallback = FLOWS[flow]
        out["color"] = _colour(p.get("color") or p.get("colour"), fallback)
        about = _str(p.get("about") or p.get("description"), 600)
        if about:
            out["about"] = about
        label = _str(p.get("label"), 24)
        if label:
            out["label"] = label
        mat = _slug(p.get("material") or "")
        if mat in MATERIALS:
            out["material"] = mat
        if "opacity" in p:
            op = _num(p.get("opacity"), 1, 0.1, 1)
            if op < 1:
                out["opacity"] = op
        if p.get("glow") is True or (shape in ("led", "screen") and p.get("glow") is not False):
            out["glow"] = True
        if "spin" in p and shape not in PATHED:
            rpm = _num(p.get("spin"), 0, -600, 600)
            if rpm:
                out["spin"] = rpm
        if shape == "case" and "wall" in p:
            out["wall"] = _num(p.get("wall"), 2, 0.3, 100)
        if shape == "propeller" and "blades" in p:
            out["blades"] = int(_num(p.get("blades"), 2, 2, 6))
        if shape in PATHED:
            pts = p.get("path") or p.get("points")
            if isinstance(pts, list):
                pts = [v for v in (_vec(q, [0, 0, 0], -50000, 50000) for q in pts[:MAX_POINTS]) if v and len(v) == 3]
                if len(pts) >= 2:
                    out["path"] = pts
            for end in ("from", "to"):
                ref, pin = _ref(p.get(end))
                pin = _str(p.get(end + "_pin"), 24) or pin
                if ref:
                    out[end] = ref
                if pin:
                    out[end + "_pin"] = pin
            if "path" not in out and not ("from" in out and "to" in out):
                if shape == "rod" and isinstance(p.get("from"), list) and isinstance(p.get("to"), list):
                    a, b = _vec(p["from"], [0, 0, 0], -50000, 50000), _vec(p["to"], [0, 0, 0], -50000, 50000)
                    if a and b and len(a) == len(b) == 3:
                        out["path"] = [a, b]
                        out.pop("from", None), out.pop("to", None)
                if "path" not in out:
                    note("wire with no ends")
                    continue
        else:
            on, _ = _ref(p.get("on"))
            if on and on != pid:
                out["on"] = on
        try:
            n = int(p.get("step") or 0)
        except (TypeError, ValueError):
            n = 0
        if n > 0:
            out["_step"] = n
        parts.append(out)

    if not parts:
        raise SceneError("the model has no parts it can draw")
    ids = {p["id"] for p in parts}
    for p in parts:
        for k in ("on", "from", "to"):
            if k in p and p[k] not in ids:
                del p[k]
                p.pop(k + "_pin", None)
                note("points at a part that isn't there")
        if p["shape"] in PATHED and "path" not in p and not ("from" in p and "to" in p):
            p["_drop"] = True
    dropped = sum(1 for p in parts if p.get("_drop"))
    if dropped:
        warn["wire with no ends"] = warn.get("wire with no ends", 0) + dropped
    parts = [p for p in parts if not p.get("_drop")]
    ids = {p["id"] for p in parts}
    _break_cycles(parts, note)

    ms = list(milestones)
    steps = []
    by_step = {}
    for p in parts:
        n = p.pop("_step", 0)
        if n:
            by_step.setdefault(n, []).append(p["id"])
    for s in (raw.get("steps") or [])[:MAX_STEPS]:
        if not isinstance(s, dict):
            continue
        add = [x for x in _ids(s.get("add") or s.get("parts") or s.get("show")) if x in ids] + by_step.get(len(steps) + 1, [])
        st = {"title": _str(s.get("title"), 80) or f"Step {len(steps) + 1}", "add": list(dict.fromkeys(add))}
        say = _str(s.get("say") or s.get("text") or s.get("about"), 700)
        if say:
            st["say"] = say
        n = s.get("ant")
        try:
            n = int(n)
        except (TypeError, ValueError):
            n = 0
        if 1 <= n <= len(ms) and ms[n - 1]:
            st["ms"] = ms[n - 1]
        elif s.get("ms") and s["ms"] in ms:
            st["ms"] = s["ms"]
        steps.append(st)

    how = []
    for h in (raw.get("how") or raw.get("explain") or [])[:MAX_HOW]:
        if not isinstance(h, dict):
            continue
        focus = [x for x in _ids(h.get("focus") or h.get("parts")) if x in ids]
        item = {"title": _str(h.get("title"), 80) or f"Part {len(how) + 1}", "focus": list(dict.fromkeys(focus))}
        say = _str(h.get("say") or h.get("text"), 700)
        if say:
            item["say"] = say
        how.append(item)

    scene = {"v": 1, "title": _str(raw.get("title"), 80), "summary": _str(raw.get("summary"), 500),
             "parts": parts, "steps": steps, "how": how}
    return scene, _warnings(warn)


def _break_cycles(parts, note):
    by = {p["id"]: p for p in parts}
    for p in parts:
        seen, cur = {p["id"]}, p
        while "on" in cur:
            nxt = by.get(cur["on"])
            if nxt is None or nxt["id"] in seen:
                del cur["on"]
                note("rested on itself")
                break
            seen.add(nxt["id"])
            cur = nxt


def _warnings(w):
    words = {
        "unknown shape": lambda n: f"{_n(n, 'part')} had a shape Ant doesn't know and became {'a box' if n == 1 else 'boxes'}",
        "points at a part that isn't there": lambda n: f"{_n(n, 'link')} pointed at a part that isn't in the model and {'was' if n == 1 else 'were'} dropped",
        "wire with no ends": lambda n: f"{_n(n, 'wire')} had no path or ends and {'was' if n == 1 else 'were'} left out",
        "rested on itself": lambda n: f"{_n(n, 'part')} rested on each other in a loop; one of them now floats",
        "skipped": lambda n: f"{_n(n, 'entry')} in the parts list {'was' if n == 1 else 'were'} not a part",
    }
    return [words[k](n) if k in words else k for k, n in w.items()]


def _n(n, word):
    return f"1 {word}" if n == 1 else f"{n} {'entries' if word == 'entry' else word + 's'}"


def parse(text, milestones=()):
    """Claude's answer (or the edited JSON) -> (scene, warnings). Raises SceneError with a sentence for people."""
    text = (text or "").strip()
    if not text:
        raise SceneError("paste Claude's answer first")
    if len(text) > MAX_TEXT:
        raise SceneError("that's too long for one model")
    return normalise(_loads(_find_json(text)), milestones)
