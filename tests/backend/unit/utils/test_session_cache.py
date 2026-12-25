"""Tests for the session-scoped DataFrame cache."""

import pandas as pd
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from backend.utils import data_cache
from backend.utils.session_cache import session_cache_get, session_cache_set


class TestSessionCache:
    """Behavioral tests for session_cache_get / session_cache_set."""

    def test_get_returns_none_on_miss(self, db_session):
        """A key that was never set returns None."""
        assert session_cache_get(db_session, ("missing",)) is None

    def test_set_then_get_returns_equal_frame(self, db_session):
        """A cached frame round-trips with identical contents."""
        df = pd.DataFrame({"a": [1, 2], "b": ["x", "y"]})
        session_cache_set(db_session, ("k",), df)
        out = session_cache_get(db_session, ("k",))
        pd.testing.assert_frame_equal(out, df)

    def test_get_returns_a_copy_not_the_stored_object(self, db_session):
        """Mutating the returned frame must not corrupt the cached copy."""
        df = pd.DataFrame({"a": [1, 2]})
        session_cache_set(db_session, ("k",), df)
        first = session_cache_get(db_session, ("k",))
        first["a"] = 999
        second = session_cache_get(db_session, ("k",))
        assert list(second["a"]) == [1, 2]

    def test_set_stores_a_copy_of_the_input(self, db_session):
        """Mutating the input frame after set must not affect the cache."""
        df = pd.DataFrame({"a": [1, 2]})
        session_cache_set(db_session, ("k",), df)
        df["a"] = 999
        out = session_cache_get(db_session, ("k",))
        assert list(out["a"]) == [1, 2]

    def test_commit_clears_cache(self, db_session):
        """Any commit on the session invalidates every cached entry."""
        session_cache_set(db_session, ("k",), pd.DataFrame({"a": [1]}))
        db_session.commit()
        assert session_cache_get(db_session, ("k",)) is None

    def test_rollback_clears_cache(self, db_session):
        """A rollback with an active transaction invalidates every cached entry. In production a rollback always follows failed DB work (transaction active), so the after_rollback event is guaranteed to fire; this test mirrors that by touching the DB before rolling back."""
        session_cache_set(db_session, ("k",), pd.DataFrame({"a": [1]}))
        db_session.execute(text("SELECT 1"))
        db_session.rollback()
        assert session_cache_get(db_session, ("k",)) is None

    def test_distinct_keys_are_independent(self, db_session):
        """Two keys hold two independent frames."""
        session_cache_set(db_session, ("a",), pd.DataFrame({"x": [1]}))
        session_cache_set(db_session, ("b",), pd.DataFrame({"x": [2]}))
        assert session_cache_get(db_session, ("a",))["x"].iloc[0] == 1
        assert session_cache_get(db_session, ("b",))["x"].iloc[0] == 2


class TestWritesFromOtherSessions:
    """A frame read before another session's commit is not served after it."""

    @pytest.fixture
    def sessions(self, tmp_path):
        """Two sessions on one database file, as two overlapping requests have."""
        engine = create_engine(f"sqlite:///{tmp_path / 'frames.db'}")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE rows (amount INTEGER)"))
            connection.execute(text("INSERT INTO rows VALUES (1)"))
        factory = sessionmaker(bind=engine)
        reader, writer = factory(), factory()
        data_cache.clear()
        try:
            yield reader, writer
        finally:
            reader.close()
            writer.close()
            engine.dispose()
            data_cache.clear()

    @staticmethod
    def _add_row(session):
        """Insert a row and commit, as another request's write would."""
        session.execute(text("INSERT INTO rows VALUES (10)"))
        session.commit()

    @staticmethod
    def _total(session):
        """Sum the table through the per-session frame cache."""
        frame = session_cache_get(session, ("rows",))
        if frame is None:
            result = session.execute(text("SELECT amount FROM rows"))
            frame = pd.DataFrame(result.fetchall(), columns=["amount"])
            session_cache_set(session, ("rows",), frame)
        return int(frame["amount"].sum())

    def test_frame_is_a_miss_after_another_session_commits(self, sessions):
        """The reader re-reads instead of answering from before the write."""
        reader, writer = sessions
        assert self._total(reader) == 1
        self._add_row(writer)
        assert self._total(reader) == 11

    def test_frame_read_during_a_write_is_stored_outdated(self, sessions):
        """A write landing between the miss and the store voids the frame."""
        reader, writer = sessions
        assert session_cache_get(reader, ("rows",)) is None
        self._add_row(writer)
        session_cache_set(reader, ("rows",), pd.DataFrame({"amount": [1]}))
        assert session_cache_get(reader, ("rows",)) is None

    def test_old_frame_is_never_published_to_the_shared_cache(self, sessions):
        """A request older than a write cannot hand its figures to later ones."""
        reader, writer = sessions
        self._total(reader)
        self._add_row(writer)
        data_cache.cached(reader, ("total",), lambda: self._total(reader))
        assert data_cache.cached(writer, ("total",), lambda: self._total(writer)) == 11
