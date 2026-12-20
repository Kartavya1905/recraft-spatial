"""Serialise write requests to the same project (QA D-12).

Every write route loads the whole project, changes it and saves it back. Two writes to one project at the same time
(a quick double tap on a phone) could both load the old state, and the second save erased the first. This pure ASGI
middleware lets only one write per project run at a time; reads, and writes to other projects, are not delayed.
The lock lives in this process, which is enough for the single-process deployments in docs/DEPLOYMENT.md.
"""
from __future__ import annotations

import asyncio
import re

_PROJECT_WRITE = re.compile(r"^/api/v1/projects/([A-Za-z0-9\-]{1,64})(?:/|$)")
_READ_METHODS = {"GET", "HEAD", "OPTIONS"}


class ProjectLockMiddleware:
    def __init__(self, app) -> None:
        self.app = app
        self._locks: dict[str, asyncio.Lock] = {}
        self._users: dict[str, int] = {}

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in _READ_METHODS:
            return await self.app(scope, receive, send)
        m = _PROJECT_WRITE.match(scope["path"])
        if not m:
            return await self.app(scope, receive, send)
        pid = m.group(1)
        lock = self._locks.setdefault(pid, asyncio.Lock())
        self._users[pid] = self._users.get(pid, 0) + 1
        try:
            async with lock:
                await self.app(scope, receive, send)
        finally:
            self._users[pid] -= 1
            if self._users[pid] == 0:  # nobody waiting: free the entry so memory stays bounded
                del self._users[pid]
                del self._locks[pid]
