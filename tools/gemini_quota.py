"""Local, cross-process Gemini generation quota. Stores only time and estimates."""
import pathlib
import sqlite3
import sys
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def pacific_midnight(now):
    try:
        local = datetime.fromtimestamp(now, ZoneInfo("America/Los_Angeles"))
        return local.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    except ZoneInfoNotFoundError:
        # Windows virtual environments may lack IANA tzdata. US rules since 2007.
        utc = datetime.fromtimestamp(now, timezone.utc)
        march = datetime(utc.year, 3, 8, 10, tzinfo=timezone.utc)
        november = datetime(utc.year, 11, 1, 9, tzinfo=timezone.utc)
        start = march + timedelta(days=(6 - march.weekday()) % 7)
        end = november + timedelta(days=(6 - november.weekday()) % 7)
        local = utc - timedelta(hours=7 if start <= utc < end else 8)
        dst_at_midnight = start.date() < local.date() <= end.date()
        midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
        return (midnight + timedelta(hours=7 if dst_at_midnight else 8)).timestamp()


def reserve(size, path=None, now=None):
    # UTF-8 JSON size conservatively bounds most text inputs; allow for framing.
    estimate = size + 1024
    if size < 0 or estimate > 250_000:
        return False
    now = time.time() if now is None else now
    midnight = pacific_midnight(now)
    path = path or pathlib.Path(__file__).resolve().parents[1] / "data" / "health-reference" / "gemini-quota.sqlite3"
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=3)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS generation(at REAL, tokens INTEGER)")
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM generation WHERE at < ?", (min(midnight, now - 60),))
        minute, tokens = db.execute(
            "SELECT count(*), coalesce(sum(tokens),0) FROM generation WHERE at > ?", (now - 60,)
        ).fetchone()
        day = db.execute("SELECT count(*) FROM generation WHERE at >= ?", (midnight,)).fetchone()[0]
        if minute >= 15 or tokens + estimate > 250_000 or day >= 500:
            return False
        db.execute("INSERT INTO generation VALUES (?,?)", (now, estimate))
        return True


if __name__ == "__main__":
    try:
        sys.exit(0 if reserve(int(sys.argv[1])) else 2)
    except (OSError, ValueError, sqlite3.Error, KeyError):
        sys.exit(3)
