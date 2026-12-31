"""Bounded read-only responses. Editing, transfer receipts and commits always use fresh state."""

from __future__ import annotations

import json
from collections import OrderedDict
from threading import Lock

from .history import STALE, object_id
from .paths import MIB, digest, inventory, read_file, require


class ReadCache:
    """Keep JSON metadata in memory, never file contents or mutable caller objects."""

    def __init__(self, budget=12 * MIB):
        self.budget = budget
        self.entries = OrderedDict()
        self.size = 0
        self.lock = Lock()

    def get(self, key):
        with self.lock:
            data = self.entries.get(key)
            if data is None:
                return None
            self.entries.move_to_end(key)
        return json.loads(data)

    def put(self, key, value):
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
        if len(data) > self.budget:
            return
        with self.lock:
            self.size -= len(self.entries.pop(key, b""))
            self.entries[key] = data
            self.size += len(data)
            while self.size > self.budget or len(self.entries) > 512:
                self.size -= len(self.entries.popitem(last=False)[1])

    def read(self, key, build):
        value = self.get(key)
        if value is None:
            value = build()
            self.put(key, value)
        return value


class WorkingView:
    """Recheck inventory and Git on every request under the project's file lock."""

    def __init__(self, history, cache):
        self.history = history
        self.cache = cache
        stamps = {}
        self.paths = inventory(history.path, stamps=stamps)
        self.modified = max((st[4] // 1_000_000 for st in stamps.values()), default=0)
        self.key = history.path, history.git_stamp, digest(repr(sorted(stamps.items())).encode())

    def snapshot(self):
        snap = self.history.snapshot(paths=self.paths)
        self.cache.put(("files", self.key), (snap.revision, snap.working))
        return snap

    def files(self, names, revision):
        # A preview must not read every other image again. Check the revision
        # and verify the actual bytes of every file we return against Git IDs.
        known = self.cache.get(("files", self.key))
        if known is None:
            snap = self.snapshot()
            if revision:
                snap.expect(revision)
            return snap.files
        current, ids = known
        require(not revision or revision == current, STALE, "stale", 409)
        result = {}
        for name in names:
            if name in self.paths:
                data = read_file(self.paths[name])
                require(object_id("blob", data) == ids.get(name), STALE, "stale", 409)
                result[name] = data
        return result
