"""SQLite storage for Ant. One file, one connection, guarded by a lock."""
import os
import re
import shutil
import sqlite3
import threading
from datetime import datetime

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goals (
    id                 INTEGER PRIMARY KEY,
    parent_id          INTEGER REFERENCES goals(id) ON DELETE CASCADE,
    fork_milestone_id  INTEGER,              -- parent's chamber this side tunnel branched from
    merge_milestone_id INTEGER,              -- parent's chamber it merged back into
    title              TEXT NOT NULL,
    kind               TEXT NOT NULL DEFAULT 'field',   -- field | course | project | habit
    why                TEXT NOT NULL DEFAULT '',
    level              TEXT NOT NULL DEFAULT '',        -- new | beginner | intermediate | advanced
    brief              TEXT NOT NULL DEFAULT '',        -- syllabus, context, constraints
    target_date        TEXT,
    hours_per_week     REAL NOT NULL DEFAULT 5,
    color              TEXT NOT NULL DEFAULT '#338ced',
    status             TEXT NOT NULL DEFAULT 'active',  -- active | paused | done | merged | archived
    merge_note         TEXT NOT NULL DEFAULT '',
    created_at         TEXT NOT NULL,
    finished_at        TEXT
);

CREATE TABLE IF NOT EXISTS milestones (
    id         INTEGER PRIMARY KEY,
    goal_id    INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    detail     TEXT NOT NULL DEFAULT '',
    position   REAL NOT NULL DEFAULT 0,
    status     TEXT NOT NULL DEFAULT 'todo',            -- todo | done
    created_at TEXT NOT NULL,
    done_at    TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
    id           INTEGER PRIMARY KEY,
    goal_id      INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL,
    title        TEXT NOT NULL,
    est_min      INTEGER NOT NULL DEFAULT 60,
    due          TEXT,
    status       TEXT NOT NULL DEFAULT 'todo',          -- todo | done | dropped
    position     REAL NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    done_at      TEXT
);

CREATE TABLE IF NOT EXISTS resources (
    id           INTEGER PRIMARY KEY,
    goal_id      INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL,
    kind         TEXT NOT NULL DEFAULT 'book',          -- book | course | video | article | tool | other
    title        TEXT NOT NULL,
    author       TEXT NOT NULL DEFAULT '',
    url          TEXT NOT NULL DEFAULT '',
    unit         TEXT NOT NULL DEFAULT 'chapters',
    total        INTEGER NOT NULL DEFAULT 0,
    progress     INTEGER NOT NULL DEFAULT 0,
    status       TEXT NOT NULL DEFAULT 'queued',        -- queued | active | done
    created_at   TEXT NOT NULL,
    done_at      TEXT
);

CREATE TABLE IF NOT EXISTS commits (
    id           INTEGER PRIMARY KEY,
    goal_id      INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL,
    task_id      INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    resource_id  INTEGER REFERENCES resources(id) ON DELETE SET NULL,
    kind         TEXT NOT NULL DEFAULT 'study',
    message      TEXT NOT NULL,
    minutes      INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
    id         INTEGER PRIMARY KEY,
    commit_id  INTEGER NOT NULL REFERENCES commits(id) ON DELETE CASCADE,
    goal_id    INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    file       TEXT NOT NULL,                           -- name inside the photos folder
    caption    TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_ms_goal   ON milestones(goal_id, position);
CREATE INDEX IF NOT EXISTS ix_task_goal ON tasks(goal_id, position);
CREATE INDEX IF NOT EXISTS ix_res_goal  ON resources(goal_id);
CREATE INDEX IF NOT EXISTS ix_commit_g  ON commits(goal_id, created_at);
CREATE INDEX IF NOT EXISTS ix_commit_t  ON commits(created_at);
CREATE INDEX IF NOT EXISTS ix_photo_c   ON photos(commit_id);
"""


PHOTO_FILE = re.compile(r"^[0-9a-f]{16,40}\.(?:jpg|png|webp)$")
PAGE_TOKEN = re.compile(r"^[0-9a-f]{24}$")


def now_iso():
    return datetime.now().replace(microsecond=0).isoformat()


class DB:
    def __init__(self, path, sweep=True):
        folder = os.path.dirname(os.path.abspath(path))
        os.makedirs(folder, exist_ok=True)
        self.path = path
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.execute("PRAGMA journal_mode = WAL")
        self.conn.executescript(SCHEMA)
        self._add_columns()
        self.conn.commit()
        self.lock = threading.RLock()
        if sweep:   # the desktop ant opens the same file alongside the app: only the app tidies photos
            self.sweep_photos()
            self.sweep_pages()

    # columns added after the first release: added in place so existing databases keep their data
    NEW_COLUMNS = (
        ("goals", "icon", "icon TEXT NOT NULL DEFAULT ''"),                # an emoji shown beside the goal
        ("goals", "trackers", "trackers TEXT NOT NULL DEFAULT '[]'"),      # [{"name": "pages", "target": 300}]
        ("commits", "amounts", "amounts TEXT NOT NULL DEFAULT '{}'"),      # {"pages": 20}
        ("commits", "raw", "raw TEXT NOT NULL DEFAULT ''"),                # journal: your rough notes
        ("commits", "body", "body TEXT NOT NULL DEFAULT ''"),              # journal: the cleaned-up write-up
        ("goals", "story", "story TEXT NOT NULL DEFAULT ''"),              # the compiled write-up (markdown)
        ("goals", "story_at", "story_at TEXT"),                            # when the story was last compiled or edited
        ("tasks", "planned_for", "planned_for TEXT"),                      # the day it went on Today; still open after = carried over
        ("goals", "scene", "scene TEXT NOT NULL DEFAULT ''"),              # the 3D model of the project (JSON, see ant/scene.py)
        ("goals", "scene_at", "scene_at TEXT"),                            # when the model was last saved
        ("goals", "page", "page TEXT NOT NULL DEFAULT ''"),                # the project's page: its folder in pages/ (ant/page.py)
        ("goals", "page_title", "page_title TEXT NOT NULL DEFAULT ''"),
        ("goals", "page_at", "page_at TEXT"),
    )

    @property
    def photo_dir(self):
        """Photos live in a folder next to the database file."""
        return os.path.join(os.path.dirname(os.path.abspath(self.path)), "photos")

    def sweep_photos(self):
        """Delete photo files no entry points to any more (an entry or goal was deleted).
        Only touches files named the way Ant names them."""
        folder = self.photo_dir
        if not os.path.isdir(folder):
            return
        keep = {r[0] for r in self.conn.execute("SELECT file FROM photos")}
        for name in os.listdir(folder):
            if PHOTO_FILE.match(name) and name not in keep:
                try:
                    os.remove(os.path.join(folder, name))
                except OSError:
                    pass

    @property
    def page_dir(self):
        """Projects' pages, one folder each, next to the database file."""
        return os.path.join(os.path.dirname(os.path.abspath(self.path)), "pages")

    def sweep_pages(self):
        """Delete page folders no goal points to any more (replaced, removed, or the goal deleted)."""
        folder = self.page_dir
        if not os.path.isdir(folder):
            return
        keep = {r[0] for r in self.conn.execute("SELECT page FROM goals WHERE page != ''")}
        for name in os.listdir(folder):
            if PAGE_TOKEN.match(name) and name not in keep:
                shutil.rmtree(os.path.join(folder, name), ignore_errors=True)

    def _add_columns(self):
        for table, col, ddl in self.NEW_COLUMNS:
            have = {r[1] for r in self.conn.execute(f"PRAGMA table_info({table})")}
            if col not in have:
                self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {ddl}")

    def q(self, sql, args=()):
        return [dict(r) for r in self.conn.execute(sql, args)]

    def one(self, sql, args=()):
        row = self.conn.execute(sql, args).fetchone()
        return dict(row) if row else None

    def val(self, sql, args=()):
        row = self.conn.execute(sql, args).fetchone()
        return row[0] if row else None

    def run(self, sql, args=()):
        return self.conn.execute(sql, args).lastrowid

    def commit(self):
        self.conn.commit()

    def rollback(self):
        self.conn.rollback()
