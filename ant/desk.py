"""The ant on your desktop. When a reminder is due it walks in from the right edge of the screen, above the
taskbar, says it in a bubble, and walks off again. Click its button to open Ant; right-click the ant for more.

Windows only and standard library only: the ant is a Tk window made see-through with per-pixel alpha
(UpdateLayeredWindow), showing frames rendered from web/buddy.js by tools/buddy_frames.mjs. It reads the same
database as the app (never tidying photos, which only the app does) and shares the record of what was said today.
"""
import ctypes
import ctypes.wintypes as wt
import hashlib
import logging
import os
import random
import re
import struct
import subprocess
import sys
import zlib
from datetime import datetime, timedelta

from . import api, buddy, push
from .db import DB

ROOT = buddy.ROOT
FRAMES_DIR = os.path.join(ROOT, "web", "buddy")
FRAME_NAMES = ("stand", "blink", "talk", "walk0", "walk1", "walk2", "walk3", "cheer")
FEET = 99            # where the feet are in a frame (the drawing's ground line, at the frames' scale)
CHECK_EVERY = 30     # seconds between looks at the reminders
STAY = 45            # seconds the ant waits for you before walking off
MARGIN = 28          # how far in from the screen edge it stops

user32 = ctypes.WinDLL("user32", use_last_error=True) if os.name == "nt" else None
gdi32 = ctypes.WinDLL("gdi32") if os.name == "nt" else None
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True) if os.name == "nt" else None


class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class SIZE(ctypes.Structure):
    _fields_ = [("cx", ctypes.c_long), ("cy", ctypes.c_long)]


class BLENDFUNCTION(ctypes.Structure):
    _fields_ = [("BlendOp", ctypes.c_ubyte), ("BlendFlags", ctypes.c_ubyte),
                ("SourceConstantAlpha", ctypes.c_ubyte), ("AlphaFormat", ctypes.c_ubyte)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wt.DWORD), ("biWidth", ctypes.c_long), ("biHeight", ctypes.c_long),
                ("biPlanes", wt.WORD), ("biBitCount", wt.WORD), ("biCompression", wt.DWORD),
                ("biSizeImage", wt.DWORD), ("biXPelsPerMeter", ctypes.c_long), ("biYPelsPerMeter", ctypes.c_long),
                ("biClrUsed", wt.DWORD), ("biClrImportant", wt.DWORD)]


def _bind():
    """Declare the Win32 calls with their real types (handles are 64-bit)."""
    P = ctypes.POINTER
    user32.UpdateLayeredWindow.argtypes = [wt.HWND, wt.HDC, P(POINT), P(SIZE), wt.HDC, P(POINT), wt.COLORREF,
                                           P(BLENDFUNCTION), wt.DWORD]
    user32.UpdateLayeredWindow.restype = wt.BOOL
    user32.GetAncestor.argtypes = [wt.HWND, wt.UINT]
    user32.GetAncestor.restype = wt.HWND
    user32.GetWindowLongPtrW.argtypes = [wt.HWND, ctypes.c_int]
    user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SetWindowLongPtrW.argtypes = [wt.HWND, ctypes.c_int, ctypes.c_ssize_t]
    user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SystemParametersInfoW.argtypes = [wt.UINT, wt.UINT, ctypes.c_void_p, wt.UINT]
    user32.GetForegroundWindow.restype = wt.HWND
    user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.GetClassNameW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.IsWindowVisible.argtypes = [wt.HWND]
    user32.IsIconic.argtypes = [wt.HWND]
    user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
    user32.SetForegroundWindow.argtypes = [wt.HWND]
    gdi32.CreateCompatibleDC.argtypes = [wt.HDC]
    gdi32.CreateCompatibleDC.restype = wt.HDC
    gdi32.CreateDIBSection.argtypes = [wt.HDC, ctypes.c_void_p, wt.UINT, P(ctypes.c_void_p), wt.HANDLE, wt.DWORD]
    gdi32.CreateDIBSection.restype = wt.HBITMAP
    gdi32.SelectObject.argtypes = [wt.HDC, wt.HGDIOBJ]
    gdi32.SelectObject.restype = wt.HGDIOBJ
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, wt.BOOL, wt.LPCWSTR]
    kernel32.CreateMutexW.restype = wt.HANDLE


# ------------------------------------------------------------------ frames

def read_png(path):
    """Decode an 8-bit RGBA, non-interlaced PNG (what tools/buddy_frames.mjs writes)."""
    with open(path, "rb") as fh:
        data = fh.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"not a PNG: {path}")
    pos, idat, w, h = 8, [], 0, 0
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        chunk = data[pos + 8:pos + 8 + n]
        pos += 12 + n
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
            if (depth, ctype, interlace) != (8, 6, 0):
                raise ValueError(f"{path}: expected 8-bit RGBA, not interlaced")
        elif kind == b"IDAT":
            idat.append(chunk)
        elif kind == b"IEND":
            break
    raw = zlib.decompress(b"".join(idat))
    stride, out, prev, i = w * 4, bytearray(w * h * 4), bytearray(w * 4), 0
    for y in range(h):
        ft, line = raw[i], bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        if ft == 1:
            for x in range(4, stride):
                line[x] = (line[x] + line[x - 4]) & 255
        elif ft == 2:
            for x in range(stride):
                line[x] = (line[x] + prev[x]) & 255
        elif ft == 3:
            for x in range(stride):
                line[x] = (line[x] + ((line[x - 4] if x >= 4 else 0) + prev[x]) // 2) & 255
        elif ft == 4:
            for x in range(stride):
                a = line[x - 4] if x >= 4 else 0
                b = prev[x]
                c = prev[x - 4] if x >= 4 else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return w, h, out


def to_bgra(w, h, rgba, mirror=False):
    """Premultiplied BGRA, as a layered window wants it; mirrored to face the other way."""
    out = bytearray(len(rgba))
    for y in range(h):
        row = y * w * 4
        for x in range(w):
            s = row + ((w - 1 - x) if mirror else x) * 4
            r, g, b, a = rgba[s], rgba[s + 1], rgba[s + 2], rgba[s + 3]
            d = row + x * 4
            out[d], out[d + 1], out[d + 2], out[d + 3] = b * a // 255, g * a // 255, r * a // 255, a
    return bytes(out)


def make_bitmap(w, h, bgra):
    bmi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
    bits = ctypes.c_void_p()
    hbmp = gdi32.CreateDIBSection(None, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
    if not hbmp:
        raise OSError("CreateDIBSection failed")
    ctypes.memmove(bits, bgra, len(bgra))
    return hbmp


# ------------------------------------------------------------------ Windows bits

def work_area():
    r = wt.RECT()
    user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0)       # SPI_GETWORKAREA: the screen minus the taskbar
    return r.left, r.top, r.right, r.bottom


def _title(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(hwnd, buf, 256)
    return buf.value


def _cls(hwnd):
    buf = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(hwnd, buf, 64)
    return buf.value


ANT_TITLE = re.compile(r"(^|\s·\s)Ant$")


def is_ant_window(hwnd):
    return bool(hwnd) and _cls(hwnd) == "Chrome_WidgetWin_1" and bool(ANT_TITLE.search(_title(hwnd)))


def find_ant_window():
    found = []
    proc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd) and is_ant_window(hwnd):
            found.append(hwnd)
            return False
        return True
    user32.EnumWindows(proc(each), 0)
    return found[0] if found else None


def quiet_time():
    """Full-screen app, presentation or Focus: don't walk on now."""
    state = ctypes.c_int(0)
    try:
        if ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(state)) != 0:
            return False
    except (AttributeError, OSError):
        return False
    return state.value in (1, 2, 3, 4, 7)      # locked, busy, full-screen game, presenting, full-screen app


def round_corners(hwnd):
    try:   # Windows 11: rounded corners and the system shadow for the bubble
        pref = ctypes.c_int(2)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(wt.HWND(hwnd), 33, ctypes.byref(pref), 4)
    except (AttributeError, OSError):
        pass


def single_instance(db_path):
    name = "Local\\AntBuddy-" + hashlib.sha1(os.path.abspath(db_path).lower().encode()).hexdigest()[:12]
    handle = kernel32.CreateMutexW(None, False, name)
    return handle if ctypes.get_last_error() != 183 else None      # ERROR_ALREADY_EXISTS


# ------------------------------------------------------------------ the ant

THEMES = {
    "light": {"bg": "#fffaf0", "fg": "#2a1f14", "muted": "#6b563c", "line": "#e2d2b4", "hover": "#f3e7d0"},
    "dark": {"bg": "#2b2620", "fg": "#f3e6cf", "muted": "#c9b89c", "line": "#4a3f33", "hover": "#3a332b"},
}
ACCENTS = {"amber": "#e8a33d", "blue": "#4f8fe0", "green": "#3e9e6a", "pink": "#d9608f", "violet": "#8b74d6", "coral": "#e0714f"}


class DeskAnt:
    def __init__(self, db_path, demo=False):
        import tkinter as tk
        import tkinter.font as tkfont
        self.tk_mod = tk
        self.db_path = db_path
        self.db = DB(db_path, sweep=False)
        self.root = tk.Tk()
        self.root.withdraw()
        fams = set(tkfont.families(self.root))
        self.family = next((f for f in ("Segoe UI Variable Text", "Segoe UI", "Arial") if f in fams), "TkDefaultFont")

        w, h, _ = read_png(os.path.join(FRAMES_DIR, "stand.png"))
        self.w, self.h = w, h
        self.frames = {}
        for name in FRAME_NAMES:
            fw, fh, rgba = read_png(os.path.join(FRAMES_DIR, name + ".png"))
            self.frames[name] = (make_bitmap(fw, fh, to_bgra(fw, fh, rgba)), make_bitmap(fw, fh, to_bgra(fw, fh, rgba, True)))
        self.memdc = gdi32.CreateCompatibleDC(None)
        self.blend = BLENDFUNCTION(0, 0, 255, 1)      # AC_SRC_OVER, per-pixel alpha

        self.win = tk.Toplevel(self.root)
        self.win.overrideredirect(True)
        self.win.attributes("-topmost", True)
        self.win.geometry(f"{w}x{h}+-3000+-3000")
        self.win.update_idletasks()
        self.hwnd = user32.GetAncestor(self.win.winfo_id(), 2)        # GA_ROOT: Tk's outer window
        self.relayer()
        self.win.withdraw()
        self.win.bind("<Button-1>", lambda e: self.done("close"))
        self.win.bind("<Button-3>", self.menu)
        self.win.configure(cursor="hand2")

        self.x = self.y = 0
        self.mode = "away"          # away | in | talking | out
        self.msg = None
        self.bubble = None
        self.jobs = []
        self.last_check = None
        self.last_poke = buddy._get(self.db, "buddy_poke")
        self.root.after(3000, self.tick)
        if demo:
            self.root.after(300, self.demo)

    # ---- drawing
    def relayer(self):
        """Make the window see-through (layered), with no taskbar button, never taking focus from what you're doing.
        The layered bit is cleared and set again: Tk may have layered the window its own way, which blocks drawing
        with per-pixel alpha until then."""
        ex = user32.GetWindowLongPtrW(self.hwnd, -20)
        ex = (ex | 0x80 | 0x08000000) & ~0x40000
        user32.SetWindowLongPtrW(self.hwnd, -20, ex & ~0x80000)
        user32.SetWindowLongPtrW(self.hwnd, -20, ex | 0x80000)

    def show(self, name, facing_left):
        hbmp = self.frames[name][1 if facing_left else 0]
        old = gdi32.SelectObject(self.memdc, hbmp)
        for attempt in (0, 1):
            ok = user32.UpdateLayeredWindow(self.hwnd, None, ctypes.byref(POINT(self.x, self.y)),
                                            ctypes.byref(SIZE(self.w, self.h)), self.memdc, ctypes.byref(POINT(0, 0)),
                                            0, ctypes.byref(self.blend), 2)      # ULW_ALPHA
            if ok or attempt:
                break
            self.relayer()
        gdi32.SelectObject(self.memdc, old)
        if not ok and not getattr(self, "_warned", False):
            self._warned = True
            logging.warning("UpdateLayeredWindow failed: error %s", ctypes.get_last_error())

    def later(self, ms, fn):
        self.jobs.append(self.root.after(ms, fn))

    def cancel(self):
        for j in self.jobs:
            try:
                self.root.after_cancel(j)
            except Exception:
                pass
        self.jobs = []

    # ---- walking on, talking, walking off
    def walk_in(self, msg):
        self.msg = msg
        left, top, right, bottom = work_area()
        self.x, self.y = right, bottom - FEET - 2
        stop_at = right - self.w - MARGIN
        self.mode = "in"
        self.win.deiconify()
        self.show("walk0", True)
        step = [0]

        def move():
            step[0] += 1
            self.x = max(stop_at, self.x - 6)
            self.show(f"walk{(step[0] // 2) % 4}", True)
            if self.x > stop_at:
                self.later(55, move)
            else:
                self.arrive()
        self.later(55, move)

    def arrive(self):
        self.mode = "talking"
        self.show("stand", True)
        self.open_bubble()
        n = [0]

        def talk():
            n[0] += 1
            self.show("talk" if n[0] % 2 else "stand", True)
            if n[0] < 8:
                self.later(150, talk)
            else:
                self.show("stand", True)
                self.blink()
        self.later(150, talk)
        self.later(STAY * 1000, lambda: self.done("timeout"))

    def blink(self):
        def shut():
            if self.mode != "talking":
                return
            self.show("blink", True)
            self.later(140, lambda: (self.mode == "talking" and self.show("stand", True), self.blink()))
        self.later(2600 + int(random.random() * 3200), shut)

    def walk_out(self):
        self.cancel()
        self.close_bubble()
        self.mode = "out"
        right = work_area()[2]
        step = [0]

        def move():
            step[0] += 1
            self.x += 6
            self.show(f"walk{(step[0] // 2) % 4}", False)
            if self.x < right + 4:
                self.later(55, move)
            else:
                self.win.withdraw()
                self.mode = "away"
        self.later(55, move)

    def done(self, how):
        """The bubble was answered (or ignored): remember it, then walk off."""
        if self.mode not in ("talking", "in"):
            return
        msg, now = self.msg, datetime.now()
        try:
            if msg and msg.get("kind"):
                if how in ("later", "quiet"):
                    buddy.snooze(self.db, now, 45 if how == "later" else 60)
                else:
                    buddy.mark_seen(self.db, now.date().isoformat(), msg["kind"])
                self.db.commit()
        except Exception:
            logging.exception("saving what was said")
        if how == "act" and msg:
            self.open_ant(msg.get("do") or "")
        self.walk_out()

    # ---- the bubble
    def open_bubble(self):
        tk = self.tk_mod
        look = self.look()
        th = THEMES.get(look["theme"], THEMES["light"])
        accent = ACCENTS.get(look["accent"], ACCENTS["amber"])
        b = tk.Toplevel(self.root)
        b.overrideredirect(True)
        b.attributes("-topmost", True)
        b.configure(bg=th["line"])
        box = tk.Frame(b, bg=th["bg"], padx=16, pady=13)
        box.pack(padx=1, pady=1)
        top = tk.Frame(box, bg=th["bg"])
        top.pack(fill="x")
        tk.Label(top, text=self.msg["text"], bg=th["bg"], fg=th["fg"], font=(self.family, 11), wraplength=270,
                 justify="left", anchor="w").pack(side="left", anchor="n")
        x = tk.Label(top, text="✕", bg=th["bg"], fg=th["muted"], font=(self.family, 10), cursor="hand2", padx=4)
        x.pack(side="right", anchor="n", padx=(10, 0))
        x.bind("<Button-1>", lambda e: self.done("close"))
        row = tk.Frame(box, bg=th["bg"])
        row.pack(anchor="w", pady=(11, 0))

        def button(text, primary, how):
            bg = accent if primary else th["bg"]
            lab = tk.Label(row, text=text, bg=bg, fg="#24170a" if primary else th["muted"], cursor="hand2",
                           font=(self.family, 10, "bold" if primary else "normal"), padx=13, pady=5)
            lab.pack(side="left", padx=(0, 6))
            lab.bind("<Button-1>", lambda e: self.done(how))
            lab.bind("<Enter>", lambda e: lab.configure(bg=self._mix(accent, "#ffffff", .18) if primary else th["hover"]))
            lab.bind("<Leave>", lambda e: lab.configure(bg=bg))
        if self.msg.get("label"):
            button(self.msg["label"], True, "act")
        if self.msg.get("kind"):
            button("Later", False, "later")
        b.update_idletasks()
        bw, bh = b.winfo_reqwidth(), b.winfo_reqheight()
        left, top_, right, bottom = work_area()
        bx = max(left + 8, min(self.x + 64 - bw, right - bw - 8))
        by = max(top_ + 8, self.y + 6 - bh)
        b.geometry(f"+{bx}+{by}")
        b.update_idletasks()
        hwnd = user32.GetAncestor(b.winfo_id(), 2)
        ex = user32.GetWindowLongPtrW(hwnd, -20)
        user32.SetWindowLongPtrW(hwnd, -20, (ex | 0x80 | 0x08000000) & ~0x40000)
        round_corners(hwnd)
        self.bubble = b

    @staticmethod
    def _mix(a, b, t):
        pa, pb = [int(a[i:i + 2], 16) for i in (1, 3, 5)], [int(b[i:i + 2], 16) for i in (1, 3, 5)]
        return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(pa, pb))

    def close_bubble(self):
        if self.bubble is not None:
            self.bubble.destroy()
            self.bubble = None

    def menu(self, event):
        tk = self.tk_mod
        m = tk.Menu(self.root, tearoff=False)
        m.add_command(label="Open Ant", command=lambda: (self.open_ant(""), self.done("close")))
        m.add_command(label="Quiet for an hour", command=self.quiet_hour)
        m.add_separator()
        m.add_command(label="Quit until next login", command=self.quit)
        m.tk_popup(event.x_root, event.y_root)

    def quiet_hour(self):
        if self.mode == "away" or not (self.msg or {}).get("kind"):
            buddy.snooze(self.db, datetime.now(), 60)
            self.db.commit()
        self.done("quiet")

    # ---- opening Ant
    def open_ant(self, do):
        now = datetime.now()
        if do:
            buddy.hand_to_window(self.db, do, now)
            self.db.commit()
        hwnd = find_ant_window()
        if hwnd:
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)        # SW_RESTORE
            user32.SetForegroundWindow(hwnd)
            return
        args = [buddy.pythonw(), os.path.join(ROOT, "main.py")]
        if os.path.abspath(self.db_path) != os.path.abspath(os.path.join(ROOT, "data", "ant.db")):
            args += ["--db", self.db_path]
        subprocess.Popen(args, cwd=ROOT, creationflags=0x00000008 | 0x00000200, close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # ---- deciding when to come out
    def look(self):
        return {k: api._setting(self.db, "look_" + k, d) for k, (d, _) in api.LOOK.items()}

    def tick(self):
        try:
            self.check()
        except Exception:
            logging.exception("checking reminders")
        self.root.after(2000, self.tick)

    def check(self):
        look = self.look()
        if look["desk"] != "on":
            return self.quit()
        poke = buddy._get(self.db, "buddy_poke")
        if poke != self.last_poke:
            self.last_poke = poke
            if self.mode == "away":
                return self.demo()
        now = datetime.now()
        if self.mode != "away" or (self.last_check and now - self.last_check < timedelta(seconds=CHECK_EVERY)):
            return
        self.last_check = now
        if buddy.snoozed(self.db, now) or quiet_time() or is_ant_window(user32.GetForegroundWindow()):
            return            # busy, or Ant is in front of you: the ant in the page will say it
        if push.away(self.db):
            return            # nobody at the PC, and the phone gets reminders: it is told there
        st = api.build_state(self.db)
        msg, skip = buddy.due(st, buddy.seen_today(self.db, st["today"]), now, desktop=True)
        if skip:
            buddy.mark_seen(self.db, st["today"], *skip)
            self.db.commit()
        if msg:
            self.walk_in(msg)

    def demo(self):
        self.walk_in({"kind": "", "text": "Hi! I'll walk in here when there's something to remind you about.",
                      "label": "Open Ant", "do": ""})

    def quit(self):
        self.cancel()
        self.close_bubble()
        self.root.destroy()

    def run(self):
        self.root.mainloop()


def main(db_path, demo=False):
    if os.name != "nt":
        sys.exit("The desktop ant is Windows-only.")
    logging.basicConfig(filename=os.path.join(os.path.dirname(os.path.abspath(db_path)), "buddy.log"),
                        level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    _bind()
    lock = single_instance(db_path)
    if not lock:
        if demo:      # one is already running: ask it to say hello instead
            db = DB(db_path, sweep=False)
            buddy._put(db, "buddy_poke", datetime.now().isoformat(timespec="seconds"))
            db.commit()
        return
    try:
        DeskAnt(db_path, demo).run()
    except Exception:
        logging.exception("the desktop ant stopped")
        raise
