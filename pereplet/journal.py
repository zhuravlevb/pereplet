"""Local checkpoints, extension receipts and common bases. No site credentials."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from .history import no_secrets
from .paths import ID, MIB, as_json, require


class Journal:
    def __init__(self, path: Path):
        self.path = path
        with self.db() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS checkpoints (
                    library TEXT, project TEXT, revision TEXT, head TEXT, paths TEXT,
                    PRIMARY KEY(library,project,revision));
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY, library TEXT, project TEXT, target TEXT, head TEXT,
                    kind TEXT, state TEXT, version INTEGER, updated INTEGER, body TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS pending_target ON jobs(target)
                    WHERE state IN ('running','paused','unknown');
                CREATE TABLE IF NOT EXISTS receipts (
                    id TEXT, version INTEGER, time INTEGER, event TEXT, PRIMARY KEY(id, version));
                CREATE TABLE IF NOT EXISTS links (
                    library TEXT, project TEXT, target TEXT, common TEXT, updated INTEGER,
                    PRIMARY KEY(library,project,target));
            """)

    @contextmanager
    def db(self):
        conn = sqlite3.connect(self.path, timeout=4)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def checkpoint(self, lib, pid, snapshot):
        with self.db() as db:
            db.execute(
                "INSERT OR IGNORE INTO checkpoints VALUES(?,?,?,?,?)",
                (lib, pid, snapshot.revision, snapshot.head, json.dumps(snapshot.changed)),
            )

    def check_paths(self, lib, pid, head, revision, paths):
        with self.db() as db:
            row = db.execute(
                "SELECT head,paths FROM checkpoints WHERE library=? AND project=? AND revision=?",
                (lib, pid, revision),
            ).fetchone()
        require(
            row and row["head"] == head,
            "Сначала получите текущее состояние через get_status",
            "baseline",
            409,
        )
        require(
            not set(json.loads(row["paths"])) & set(paths),
            "В этих файлах уже были правки до начала задачи. Сохраните их отдельно.",
            "dirty",
            409,
        )

    def linked_projects(self, lib):
        # Cards need only membership, not each draft's complete merge base.
        with self.db() as db:
            return {
                row[0] for row in db.execute("SELECT DISTINCT project FROM links WHERE library=?", (lib,))
            }

    def links(self, lib, pid):
        with self.db() as db:
            rows = db.execute(
                "SELECT * FROM links WHERE library=? AND project=? ORDER BY updated DESC", (lib, pid)
            ).fetchall()
        return [
            dict(target=r["target"], common=json.loads(r["common"]), updated=r["updated"]) for r in rows
        ]

    def jobs(self, job_id=None):
        with self.db() as db:
            if job_id:
                row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
                require(row, "Операция не найдена", "missing", 404)
                events = db.execute(
                    "SELECT time,event FROM receipts WHERE id=? ORDER BY version", (job_id,)
                )
                return {
                    **dict(row),
                    "body": json.loads(row["body"]),
                    "events": [dict(time=r["time"], **json.loads(r["event"])) for r in events],
                }
            return [
                dict(r)
                for r in db.execute(
                    "SELECT id,library,project,target,head,kind,state,version,updated FROM jobs ORDER BY updated DESC"
                )
            ]

    def record(self, job_id: str, data: dict):
        """Optimistic CAS. A receipt records an extension action, never triggers one."""
        require(
            ID.fullmatch(job_id) and ID.fullmatch(data["library"]) and ID.fullmatch(data["project"]),
            "Проверьте ID операции",
        )
        target = data["target"]
        require(re.fullmatch(r"(?:model|hse):[a-f0-9]{32}", target), "Недопустимый ID черновика")
        version, stamp = data["version"], int(time.time() * 1000)
        fixed = (data["library"], data["project"], target, data["head"], data["kind"])
        require(data["state"] == "done" or data.get("common") is None, "Нет подтверждённого результата")
        require(len(as_json(data)) <= 6 * MIB, "Журнал слишком большой")
        no_secrets("Журнал", as_json(data))
        try:
            with self.db() as db:
                db.execute("BEGIN IMMEDIATE")
                previous = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
                if previous:
                    require(
                        version == previous["version"]
                        and previous["state"] not in ("done", "stopped")
                        and fixed
                        == tuple(previous[k] for k in ("library", "project", "target", "head", "kind")),
                        "Операция изменилась. Откройте её из журнала.",
                        "stale",
                        409,
                    )
                else:
                    require(version == 0 and data["state"] == "running", "Сначала зарегистрируйте операцию")
                db.execute(
                    "INSERT OR REPLACE INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?)"
                    if previous
                    else "INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (job_id, *fixed, data["state"], version + 1, stamp, json.dumps(data["body"])),
                )
                db.execute(
                    "INSERT INTO receipts VALUES(?,?,?,?)",
                    (job_id, version + 1, stamp, json.dumps(data["event"])),
                )
                if data.get("common"):
                    db.execute(
                        "INSERT OR REPLACE INTO links VALUES(?,?,?,?,?)",
                        (*fixed[:3], json.dumps(data["common"]), stamp),
                    )
        except sqlite3.IntegrityError:
            require(
                False, "Этот черновик уже есть в журнале. Проверьте незавершённый перенос.", "busy", 409
            )
        return {"version": version + 1, "id": job_id}
