"""Request hardening: body-size limits, rate limiting, security headers, uniform errors."""
from __future__ import annotations

import os
import threading
import time
import uuid
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

TRUST_PROXY = os.getenv("TRUST_PROXY", "false").lower() in ("1", "true", "yes")

RATE_LIMITS = {  # bucket -> (requests, window seconds)
    "vision": (12, 60),
    "compute": (60, 60),
    "default": (240, 60),
    "create": (20, 60),
}


def error(status: int, code: str, message: str, request_id: str | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message,
                                                               "request_id": request_id}})


def client_ip(request: Request) -> str:
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()[:64]
    return request.client.host if request.client else "unknown"


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, bucket: str) -> bool:
        limit, window = RATE_LIMITS[bucket]
        now = time.monotonic()
        with self._lock:
            q = self._hits[(key, bucket)]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            if len(self._hits) > 50_000:  # bound memory
                self._hits.clear()
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def bucket_for(path: str, method: str) -> str:
    if path.endswith("/analyze") or path.endswith("/analyze-sample"):
        return "vision"
    if method == "POST" and path.rstrip("/").endswith("/api/v1/projects"):
        return "create"
    if any(path.endswith(s) for s in ("/generate", "/redesign", "/evaluate-fit", "/waste-plan", "/summary")):
        return "compute"
    return "default"


class HardeningMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        rid = uuid.uuid4().hex[:12]
        request.state.request_id = rid
        path = request.url.path
        if path.startswith("/api/"):
            ctype = request.headers.get("content-type", "")
            limit = settings.max_upload_bytes + 64 * 1024 if ctype.startswith("multipart/") else settings.max_json_bytes
            length = request.headers.get("content-length")
            if length is not None:
                try:
                    if int(length) > limit:
                        return error(413, "PAYLOAD_TOO_LARGE", "Request body is too large.", rid)
                except ValueError:
                    return error(400, "BAD_CONTENT_LENGTH", "Invalid Content-Length.", rid)
            elif request.method in ("POST", "PUT", "PATCH") and "chunked" in request.headers.get("transfer-encoding", ""):
                return error(411, "LENGTH_REQUIRED", "Content-Length is required.", rid)
            if request.method != "OPTIONS" and not limiter.allow(client_ip(request), bucket_for(path, request.method)):
                return error(429, "RATE_LIMITED", "Too many requests. Please slow down.", rid)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-ID"] = rid
        return response
