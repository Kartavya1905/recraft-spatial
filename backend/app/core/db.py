"""SQLite persistence via SQLAlchemy. One row per project holding a validated JSON document.

Access requires a per-project secret token; only its SHA-256 hash is stored.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import Integer, String, Text, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


class ProjectRow(Base):
    __tablename__ = "projects"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[str] = mapped_column(String(40))
    updated_at: Mapped[str] = mapped_column(String(40))
    revision: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str] = mapped_column(Text)


_engine = None
_Session: sessionmaker[Session] | None = None


def init_db(url: str | None = None) -> None:
    global _engine, _Session
    url = url or settings.database_url
    if url.startswith("sqlite:///") and not url.endswith(":memory:"):
        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
    _engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {})
    Base.metadata.create_all(_engine)
    _Session = sessionmaker(_engine, expire_on_commit=False)


def session() -> Session:
    if _Session is None:
        init_db()
    assert _Session is not None
    return _Session()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_ids() -> tuple[str, str]:
    return str(uuid.uuid4()), secrets.token_urlsafe(32)


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def create_row(project_id: str, token: str, state_json: str) -> None:
    with session() as s:
        ts = utcnow()
        s.add(ProjectRow(id=project_id, token_hash=hash_token(token), created_at=ts, updated_at=ts, revision=0,
                         state=state_json))
        s.commit()


def load_row(project_id: str, token: str | None) -> ProjectRow | None:
    """Return the row only if the token matches (constant-time). Same result for missing/forbidden."""
    if not token:
        return None
    with session() as s:
        row = s.execute(select(ProjectRow).where(ProjectRow.id == project_id)).scalar_one_or_none()
        if row is None or not hmac.compare_digest(row.token_hash, hash_token(token)):
            return None
        return row


def save_row(project_id: str, state_json: str) -> None:
    with session() as s:
        row = s.get(ProjectRow, project_id)
        if row is None:
            raise KeyError(project_id)
        row.state = state_json
        row.updated_at = utcnow()
        row.revision += 1
        s.commit()


def count_projects() -> int:
    with session() as s:
        return len(s.execute(select(ProjectRow.id)).all())
