"""ReCraft Spatial API entrypoint."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import ApiError, router
from app.core.config import settings
from app.core.db import init_db
from app.core.project_lock import ProjectLockMiddleware
from app.core.security import HardeningMiddleware, error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("recraft")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    log.info("ReCraft Spatial API %s ready (demo_mode=%s, vision_enabled=%s)", settings.app_version,
             settings.demo_mode, settings.vision_enabled)
    yield


def create_app() -> FastAPI:
    app = FastAPI(title="ReCraft Spatial API", version=settings.app_version, lifespan=lifespan,
                  docs_url="/api/docs" if settings.environment != "production" else None,
                  redoc_url=None, openapi_url="/api/openapi.json")
    app.add_middleware(ProjectLockMiddleware)  # innermost: limits and size checks run before a request waits
    app.add_middleware(HardeningMiddleware)
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "OPTIONS"],
                       allow_headers=["Content-Type", "X-Project-Token"], max_age=600)

    @app.exception_handler(ApiError)
    async def _api(request: Request, exc: ApiError):
        return error(exc.status, exc.code, exc.message, getattr(request.state, "request_id", None))

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        fields = sorted({".".join(str(p) for p in e.get("loc", ())[1:]) or "body" for e in exc.errors()})[:8]
        return error(422, "VALIDATION_ERROR", f"Invalid request: {', '.join(fields)}",
                     getattr(request.state, "request_id", None))

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException):
        code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, "HTTP_ERROR")
        return error(exc.status_code, code, "Not found." if exc.status_code == 404 else "Request failed.",
                     getattr(request.state, "request_id", None))

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.error("unhandled %s on %s", type(exc).__name__, request.url.path)
        return error(500, "INTERNAL_ERROR", "Something went wrong.", getattr(request.state, "request_id", None))

    app.include_router(router)
    return app


app = create_app()
