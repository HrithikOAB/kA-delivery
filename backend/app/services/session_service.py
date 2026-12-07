"""Refresh-token sessions: issue, refresh (access token renewal), revoke."""
from __future__ import annotations

import hashlib
import secrets

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.auth_session import AuthSession
from app.models.base import utcnow
from app.models.enums import UserRole
from app.models.user import User


class SessionError(Exception):
    """Refresh token unknown, revoked, or the account can no longer sign in."""


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def create(db: Session, user: User, role: UserRole, user_agent: str | None = None) -> str:
    """Start a session and return the raw refresh token (shown to the client once)."""
    raw = secrets.token_urlsafe(48)
    db.add(
        AuthSession(
            user_id=user.id,
            role=role.value,
            token_hash=_hash(raw),
            last_used_at=utcnow(),
            user_agent=(user_agent or "")[:255] or None,
        )
    )
    db.flush()
    return raw


def refresh(db: Session, raw: str) -> tuple[User, UserRole]:
    """Validate a refresh token; returns the user and role to mint a new access token."""
    sess = db.execute(
        select(AuthSession).where(AuthSession.token_hash == _hash(raw.strip()))
    ).scalar_one_or_none()
    if sess is None or sess.revoked_at is not None:
        raise SessionError("Session expired. Please sign in again.")
    user = db.get(User, sess.user_id)
    if user is None or not user.is_active or sess.role not in user.role_list:
        sess.revoked_at = utcnow()
        sess.revoked_reason = "account_inactive"
        db.commit()
        raise SessionError("Your account is not active. Contact your operations team.")
    sess.last_used_at = utcnow()
    db.commit()
    return user, UserRole(sess.role)


def revoke(db: Session, raw: str, reason: str = "logout") -> None:
    sess = db.execute(
        select(AuthSession).where(AuthSession.token_hash == _hash(raw.strip()))
    ).scalar_one_or_none()
    if sess is not None and sess.revoked_at is None:
        sess.revoked_at = utcnow()
        sess.revoked_reason = reason
        db.commit()


def revoke_all_for_user(db: Session, user_id: int, reason: str) -> int:
    """Sign a user out everywhere (caller commits)."""
    result = db.execute(
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )
    return result.rowcount or 0
