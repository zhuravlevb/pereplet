"""In-memory handoff to one configured browser. The browser never opens a port."""

from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass, field

from fastapi import Request, Response

from .paths import MAX_FILE, Problem, require

WAIT = 4
LIFETIME = 100


@dataclass
class Work:
    payload: dict
    id: str = field(default_factory=lambda: secrets.token_hex(16))
    completed: threading.Event = field(default_factory=threading.Event)
    claimed: bool = False
    result: bytes | None = None


class Runner:
    """One bounded job, claimed once. Never replay a website visit on disconnect."""

    def __init__(self, mode: str | None):
        self.mode = mode
        self.client = ""
        self.valid_until = 0.0
        self.current: Work | None = None
        self.changed = threading.Condition()

    def available(self):
        return bool(self.mode) and self.valid_until > time.monotonic()

    def call(self, kind, **data) -> bytes:
        with self.changed:
            require(self.available(), "Запустите модуль браузера", "browser", 503)
            require(self.current is None, "Браузер занят. Дождитесь конца проверки.", "busy", 409)
            work = Work(dict(kind=kind, **data))
            self.current = work
            self.changed.notify_all()
        try:
            if not work.completed.wait(LIFETIME) or not work.result:
                raise Problem(
                    "Браузер не выполнил задачу. Проверьте подключение, адрес и разрешённые сайты.",
                    "browser",
                )
            return work.result
        finally:
            with self.changed:
                self.current = None
                if not work.completed.is_set():
                    self.valid_until = 0.0

    def mount(self, app):
        if not self.mode:
            return

        @app.get("/runner/next")
        def claim(request: Request):
            client = request.headers.get("pereplet-worker", "")
            if len(client) != 32 or request.headers.get("pereplet-mode") != self.mode:
                return Response(status_code=403)
            with self.changed:
                if client != self.client and self.available():
                    return Response(status_code=409)
                self.client = client
                self.valid_until = time.monotonic() + 3 * WAIT
                # The local launcher waits for registration before exiting.
                # Leave any pending work for the first normal poll.
                if request.headers.get("pereplet-connect") == "1":
                    return Response(status_code=204)
                self.changed.wait_for(
                    lambda: self.client != client or (self.current and not self.current.claimed),
                    timeout=WAIT,
                )
                if self.client != client:
                    return Response(status_code=409)
                work = self.current
                if not work or work.claimed:
                    return Response(status_code=204)
                work.claimed = True
                self.valid_until = time.monotonic() + LIFETIME
                return dict(id=work.id, **work.payload)

        @app.post("/runner/result")
        async def finish(request: Request):
            body = await request.body()
            with self.changed:
                work = self.current
                if (
                    not work
                    or not work.claimed
                    or work.completed.is_set()
                    or request.headers.get("pereplet-worker") != self.client
                    or request.headers.get("pereplet-job") != work.id
                    or len(body) > MAX_FILE
                ):
                    return Response(status_code=409)
                work.result = body
                self.valid_until = time.monotonic() + 3 * WAIT
                work.completed.set()
            return Response(status_code=204)

        @app.post("/runner/leave")
        def leave(request: Request):
            with self.changed:
                if request.headers.get("pereplet-worker") == self.client:
                    self.valid_until = 0.0
                    self.client = ""
                    if self.current:
                        self.current.completed.set()
                    self.changed.notify_all()
            return Response(status_code=204)
