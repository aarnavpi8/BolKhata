"""Shared route helpers."""

import threading
from collections.abc import Iterator
from datetime import UTC, date, datetime, time
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException, Path, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.config import settings
from app.db import get_db
from app.identity import request_owner


def current_owner(request: Request) -> str | None:
    return request_owner(request)


def shop_of(db: Session, owner: str | None) -> models.Shop | None:
    """The caller's shop. Every account / browser only ever sees its own."""
    where = models.Shop.owner == owner if owner is not None else models.Shop.owner.is_(None)
    return db.scalar(select(models.Shop).where(where).order_by(models.Shop.id).limit(1))


def current_shop(db: Session = Depends(get_db), owner: str | None = Depends(current_owner)) -> models.Shop:
    shop = shop_of(db, owner)
    if shop is None:
        raise HTTPException(404, "No shop set up yet.")
    return shop


# Ids are 32-bit INTEGER columns in Postgres: anything bigger is refused (422), not a crash.
MAX_ID = 2_147_483_647
RowId = Annotated[int, Path(ge=1, le=MAX_ID)]

_write_locks: dict[int, threading.Lock] = {}
_write_locks_guard = threading.Lock()


def shop_for_write(db: Session = Depends(get_db), shop: models.Shop = Depends(current_shop)) -> Iterator[models.Shop]:
    """The caller's shop, with its books held for this one request.

    Saving reads first (stock on the shelf, what is owed, "was this just saved?") and writes
    after. Two requests at once (a double tap, two phones) could both pass the checks: stock
    sold twice over, one entry undone twice, the same entry saved twice. So changes to one
    shop run one at a time: a lock per shop in this process, and a row lock on the shop for
    databases shared by several API processes (Postgres; SQLite ignores FOR UPDATE).
    """
    with _write_locks_guard:
        lock = _write_locks.setdefault(shop.id, threading.Lock())
    if not lock.acquire(timeout=15):
        raise HTTPException(503, "Shop is busy. Try again.")
    try:
        db.execute(select(models.Shop.id).where(models.Shop.id == shop.id).with_for_update())
        yield shop
    finally:
        db.rollback()  # no-op after a commit; frees the row lock if the request was refused
        lock.release()


def entries_of(
    db: Session, shop_id: int, since: date | None = None, with_party: bool = False
) -> list[models.Entry]:
    """A shop's entries, narrowed in the database to what the caller adds up.

    `since`: only entries from that day (shop time) on, for day totals. An undo is always later
    than the entry it cancels, so a pair is never split in a way that changes a total.
    `with_party`: only entries with a person on them, for khata balances (which need all of a
    person's history, but none of the cash sales and expenses).
    Reading every entry on every screen made a shop with a year of history take seconds.
    """
    q = select(models.Entry).where(models.Entry.shop_id == shop_id)
    if since is not None:
        # Stored in UTC (SQLite keeps no timezone), so compare with a UTC moment.
        q = q.where(models.Entry.created_at >= datetime.combine(since, time.min, tzinfo=settings.tz).astimezone(UTC))
    if with_party:
        q = q.where(models.Entry.party_id.is_not(None))
    return list(db.scalars(q))


def iso(dt: datetime | None) -> str | None:
    """ISO string in shop time. SQLite drops tzinfo; we always store UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo("UTC"))
    return dt.astimezone(settings.tz).isoformat()
