"""A project's page: a web page Claude made, like an artifact on claude.ai, kept with the goal and shown on
its 3D tab exactly as it is.

A page is index.html and the files beside it (scripts, styles, pictures, sounds, models), linked by relative
paths. It arrives as files, a .zip of them, or pasted HTML, and is kept in data/pages/<token>/, a new random
token each time it's saved. main.py serves it at /p/<token>/ walled off from Ant (see PAGE_HEADERS there).
"""
import base64
import binascii
import html
import io
import os
import re
import secrets
import shutil
import zipfile

MAX_FILES = 400
MAX_BYTES = 17 * 1024 * 1024        # the files together; base64 in JSON has to fit main.py's MAX_BODY
TOKEN = re.compile(r"^[0-9a-f]{24}$")
_PART = re.compile(r"^[\w\-. ()@+,~]+$")
_JUNK = re.compile(r"(^|/)(__MACOSX|\.git|\.DS_Store|Thumbs\.db|desktop\.ini)(/|$)", re.I)


class PageError(Exception):
    pass


def clean_path(p):
    """'./js\\scene.js' -> 'js/scene.js'. Only plain relative paths inside the page's folder."""
    p = str(p or "").replace("\\", "/").strip()
    parts = [s for s in p.split("/") if s not in ("", ".")]
    if (not parts or len(parts) > 8 or p.startswith("/")
            or any(s == ".." or len(s) > 120 or not _PART.match(s) for s in parts)):
        raise PageError(f"can't keep a file called “{p[:80]}”: use plain names inside the page's folder")
    return "/".join(parts)


def _unzip(data):
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise PageError("that .zip couldn't be opened") from None
    infos = [i for i in z.infolist() if not i.is_dir() and not _JUNK.search(i.filename)]
    if len(infos) > MAX_FILES:
        raise PageError(f"the .zip has {len(infos)} files: a page can have at most {MAX_FILES}")
    if sum(i.file_size for i in infos) > MAX_BYTES:
        raise PageError("the .zip unpacks to more than 17 MB")
    return {clean_path(i.filename): z.read(i) for i in infos}


def _strip_top(files):
    """A folder that was zipped or chosen whole: 'player/index.html' -> 'index.html'."""
    while files and "index.html" not in files:
        tops = {p.split("/", 1)[0] for p in files}
        if len(tops) != 1 or not all("/" in p for p in files):
            break
        files = {p.split("/", 1)[1]: b for p, b in files.items()}
    return files


def collect(body):
    """The request's page as {path: bytes}, with index.html at the top. Accepts {"html": "<!DOCTYPE...>"},
    or {"files": [{"path": "index.html", "b64": "..."} or {"path": ..., "text": ...}]}; one .zip among the
    files is unpacked."""
    files = {}
    if body.get("html"):
        files["index.html"] = str(body["html"]).encode("utf-8")
    for f in body.get("files") or []:
        if not isinstance(f, dict):
            continue
        path = clean_path(f.get("path"))
        if _JUNK.search(path):
            continue
        if "b64" in f:
            try:
                data = base64.b64decode(str(f["b64"]), validate=True)
            except (binascii.Error, ValueError):
                raise PageError(f"“{path}” didn't arrive whole: try again") from None
        else:
            data = str(f.get("text") or "").encode("utf-8")
        files[path] = data
    if len(files) == 1 and next(iter(files)).lower().endswith(".zip"):
        files = _unzip(next(iter(files.values())))
    files = _strip_top(files)
    if not files:
        raise PageError("there's no page here: choose its files, or paste its HTML")
    if "index.html" not in files:
        pages = [p for p in files if "/" not in p and p.lower().endswith((".html", ".htm"))]
        if len(pages) != 1:
            raise PageError("the page needs an index.html (the file that opens first)")
        files["index.html"] = files.pop(pages[0])
    if len(files) > MAX_FILES:
        raise PageError(f"{len(files)} files: a page can have at most {MAX_FILES}")
    if sum(len(b) for b in files.values()) > MAX_BYTES:
        raise PageError("the page is more than 17 MB")
    if b"<" not in files["index.html"][:4096]:
        raise PageError("index.html doesn't look like a web page")
    return files


def title_of(index_html):
    m = re.search(rb"<title[^>]*>(.*?)</title>", index_html[:65536], re.I | re.S)
    if not m:
        return ""
    return re.sub(r"\s+", " ", html.unescape(m.group(1).decode("utf-8", "replace"))).strip()[:80]


def save(root, files):
    """Write the files into a new folder; returns its token."""
    token = secrets.token_hex(12)
    folder = os.path.join(root, token)
    for path, data in files.items():
        full = os.path.join(folder, *path.split("/"))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "wb") as fh:
            fh.write(data)
    return token


def remove(root, token):
    if token and TOKEN.match(token):
        shutil.rmtree(os.path.join(root, token), ignore_errors=True)


def size_of(files):
    return sum(len(b) for b in files.values())
