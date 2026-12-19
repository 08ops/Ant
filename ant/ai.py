"""Optional AI help through Gemini: break a goal into small tasks, write up journal entries
from rough notes and photos, and compile a goal's journal into one write-up.

Uses the free tier of the Gemini API. Get a key at https://aistudio.google.com/apikey and paste it
into Ant's Settings (or set GEMINI_API_KEY). Without a key Ant uses its built-in roadmaps.
Plain HTTPS through the standard library, so there is nothing to install.
"""
import json
import os
import socket
import urllib.error
import urllib.request

# Free-tier text models (checked against Google's pricing page, December 2026), best first.
MODELS = [
    ("gemini-4-hydrogen", "Gemini 4 Hydrogen: best plans"),
    ("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite: faster, lighter"),
]
MODEL_IDS = [m for m, _ in MODELS]
DEFAULT_MODEL = MODEL_IDS[0]
FALLBACK_MODEL = MODEL_IDS[-1]      # tried once when the chosen model is over quota or busy
ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

RESOURCE_KINDS = ["book", "course", "video", "article", "tool", "other"]

SCHEMA = {
    "type": "object",
    "properties": {
        "notes": {"type": "string"},
        "milestones": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "detail": {"type": "string"},
                    "tasks": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": {"type": "string"},
                                "est_min": {"type": "integer"},
                            },
                            "required": ["title", "est_min"],
                            "additionalProperties": False,
                        },
                    },
                    "resources": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "kind": {"type": "string", "enum": RESOURCE_KINDS},
                                "title": {"type": "string"},
                                "author": {"type": "string"},
                                "unit": {"type": "string"},
                                "total": {"type": "integer"},
                            },
                            "required": ["kind", "title", "author", "unit", "total"],
                            "additionalProperties": False,
                        },
                    },
                },
                "required": ["title", "detail", "tasks", "resources"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["notes", "milestones"],
    "additionalProperties": False,
}

SYSTEM = """You plan roadmaps inside Ant, a personal tracker for things a person has set out to learn or do. \
A goal is a list of steps (milestones); each step holds concrete tasks, and the person's daily plan \
is built by flowing those tasks across their weekly hours.

You get the goal, what the person has already done (steps, finished books and courses, recent work log), \
and their time budget. When what_they_want is given, it is their own description of what they want to do: \
build the plan from it. Propose the steps they should take next.

- Build on their history. Skip material they have clearly covered, and never recommend a resource they have finished.
- Give 4 to 10 steps in order. Each holds 3 to 7 tasks. Tasks are bite-sized: one concrete, checkable action \
that fits in one sitting, 15 to 90 minutes (most 20 to 45); put the estimate in est_min. Start each task with a verb. \
Favour hands-on work: most steps should include something to build or practise, and something worth a photo or a note.
- Size the plan to their weekly hours and target date. If the target is not realistic, say so plainly in notes.
- For a course, follow the syllabus or topics in the brief, and use notes to say what prerequisites and materials it needs.
- Only recommend real, well-known resources whose title and author you are sure of. Use total = 0 when you don't know \
how many units (chapters, lessons, videos) it has. Leave resources empty rather than guess.
- notes: plain text, at most 120 words: what they need, prerequisites, and how the plan fits their time."""


class AIError(Exception):
    pass


class _Busy(AIError):
    """Quota used up or the model is overloaded: worth trying the lighter model."""


def env_key():
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()


def _clean(data):
    out = []
    for m in data.get("milestones", [])[:12]:
        title = str(m.get("title", "")).strip()[:140]
        if not title:
            continue
        tasks = [{"title": str(t.get("title", "")).strip()[:200],
                  "est_min": max(5, min(2400, int(t.get("est_min") or 60)))}
                 for t in m.get("tasks", [])[:8] if str(t.get("title", "")).strip()]
        res = [{"kind": r.get("kind") if r.get("kind") in RESOURCE_KINDS else "other",
                "title": str(r.get("title", "")).strip()[:200],
                "author": str(r.get("author", "")).strip()[:120],
                "unit": str(r.get("unit", "") or "chapters").strip()[:20],
                "total": max(0, min(5000, int(r.get("total") or 0)))}
               for r in m.get("resources", [])[:4] if str(r.get("title", "")).strip()]
        out.append({"title": title, "detail": str(m.get("detail", "")).strip()[:400],
                    "tasks": tasks, "resources": res})
    return {"source": "gemini", "notes": str(data.get("notes", "")).strip()[:1200], "milestones": out}


def _error_message(err):
    try:
        e = json.loads(err.read().decode("utf-8", "replace")).get("error", {})
        reasons = " ".join(d.get("reason", "") for d in e.get("details", []) if isinstance(d, dict))
        return str(e.get("message") or err.reason), reasons
    except (ValueError, AttributeError):
        return str(err.reason), ""


ENTRY_SCHEMA = {
    "type": "object",
    "properties": {"title": {"type": "string"}, "body": {"type": "string"}},
    "required": ["title", "body"],
    "additionalProperties": False,
}

ENTRY_SYSTEM = """You help a person keep a journal of what they are building or learning, inside Ant. \
You get their rough notes, sometimes photos or screenshots, and context: the goal, the step they are on, \
the task they just finished, and time spent. Write the journal entry in the first person, as them.

- title: 3 to 9 words, specific about what was done or learned. No trailing period.
- body: 40 to 180 words of plain text. Short paragraphs; "- " bullets for a list of steps or findings; \
**bold** at most once. Say what they did, what worked or broke and why, and what is next if the notes say so.
- Use only facts from the notes, the photos and the context. Never invent numbers, results, names or feelings. \
Leave out anything in a photo you cannot make out.
- Mention what a photo shows only where it adds to the record (for example: the LED blinks on the breadboard).
- Keep their voice; fix spelling and order. No headings, no emoji, no hype."""

STORY_SCHEMA = {
    "type": "object",
    "properties": {"title": {"type": "string"}, "markdown": {"type": "string"}},
    "required": ["title", "markdown"],
    "additionalProperties": False,
}

STORY_SYSTEM = """You compile a person's journal from Ant into one well-made document about their project or learning \
journey, written in the first person as if they wrote it. You get the goal, its steps (done and still ahead), side \
projects, resources, totals, and every journal entry in order, some with photos (each photo has an id).

Return a title (4 to 10 words, no "My journey" cliches) and the document as markdown:
- Open with one short paragraph, no heading: what this is, why (if given), and where it stands, in 2 or 3 sentences.
- Then "## " sections that follow the journey in order, usually one per step or phase; fold small entries together \
and leave out steps with nothing in the journal. Side projects get their own section where they happened.
- In each section say what was done, what went wrong and how it was fixed, and what came out of it. Short paragraphs; \
bullet lists ("- ") only where they help. **Bold** a few key terms at most.
- Put each photo where it belongs, on its own line: ![short caption](photo:ID). Use only the photo ids given, each once.
- End with "## What I learned" (3 to 6 bullets) and "## What's next" (from the steps still ahead).
- Use only facts from the input. Never invent results, numbers, names, dates or feelings. Keep their wording where it \
is good. No emoji, no hype, no headings deeper than "###".
- Length follows the material: about 250 words for a few entries, up to 1200 for a long journal."""


def _call(model, key, system, parts, schema, what="answer"):
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"responseFormat": {"text": {"mimeType": "APPLICATION_JSON", "schema": schema}}},
    }
    req = urllib.request.Request(
        ENDPOINT.format(model=model), data=json.dumps(body).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            resp = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        msg, reasons = _error_message(err)
        if err.code == 429:
            raise _Busy("the free Gemini quota is used up for now; try again in a minute")
        if err.code in (500, 502, 503, 504):
            raise _Busy(f"Gemini is busy ({err.code}); try again shortly")
        if "API_KEY_INVALID" in reasons or "API key not valid" in msg:
            raise AIError("Gemini rejected the API key: check it in Settings")
        if err.code == 403:
            raise AIError(f"this key can't use Gemini ({msg})")
        if err.code == 404:
            raise AIError(f"the model {model} isn't available to this key: pick another in Settings")
        raise AIError(f"Gemini API error {err.code}: {msg}")
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError):
        raise AIError("couldn't reach Gemini (check your internet connection)")
    except ValueError:
        raise AIError("Gemini sent back something that isn't JSON")

    block = (resp.get("promptFeedback") or {}).get("blockReason")
    if block:
        raise AIError(f"Gemini blocked the request ({block})")
    cands = resp.get("candidates") or []
    if not cands:
        raise AIError(f"Gemini returned no {what}")
    cand = cands[0]
    parts = (cand.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought")).strip()
    finish = cand.get("finishReason", "")
    if finish == "MAX_TOKENS":
        raise AIError(f"the {what} came back cut off")
    if not text:
        raise AIError(f"Gemini returned no {what} ({finish or 'empty'})")
    if text.startswith("```"):
        text = text.strip("`").removeprefix("json").strip()
    try:
        return json.loads(text)
    except ValueError as e:
        raise AIError(f"couldn't read the {what} ({e})")


def _run(key, model, call):
    """Try the chosen model, then the lighter one if the first is over quota or busy."""
    if not key:
        raise AIError("no Gemini API key yet: add one in Settings")
    if model not in MODEL_IDS:
        model = DEFAULT_MODEL
    tried = [model] + ([FALLBACK_MODEL] if model != FALLBACK_MODEL else [])
    for i, m in enumerate(tried):
        try:
            return call(m), m
        except _Busy as e:
            if i == len(tried) - 1:
                raise AIError(str(e))
    raise AIError("no model answered")


def _json_part(context):
    return {"text": json.dumps(context, ensure_ascii=False, indent=1)}


def suggest(context, key, model=DEFAULT_MODEL):
    data, used = _run(key, model, lambda m: _call(m, key, SYSTEM, [_json_part(context)], SCHEMA, "roadmap"))
    out = _clean(data)
    out["model"] = used
    return out


def write_entry(context, images, key, model=DEFAULT_MODEL):
    """images: [(mime_type, base64_text)]. Returns {"title", "body", "model"}."""
    parts = [_json_part(context)] + [{"inlineData": {"mimeType": mt, "data": b64}} for mt, b64 in images[:6]]
    if images:
        parts.append({"text": f"{len(images[:6])} photo(s) attached above, in the order the person added them."})
    data, used = _run(key, model, lambda m: _call(m, key, ENTRY_SYSTEM, parts, ENTRY_SCHEMA, "write-up"))
    return {"title": str(data.get("title", "")).strip().rstrip(".")[:120],
            "body": str(data.get("body", "")).strip()[:4000], "model": used}


def write_story(context, key, model=DEFAULT_MODEL):
    """Compile the whole journal into one document. Returns {"title", "markdown", "model"}."""
    data, used = _run(key, model, lambda m: _call(m, key, STORY_SYSTEM, [_json_part(context)], STORY_SCHEMA, "story"))
    return {"title": str(data.get("title", "")).strip().strip('#').strip()[:140],
            "markdown": str(data.get("markdown", "")).strip()[:38000], "model": used}
