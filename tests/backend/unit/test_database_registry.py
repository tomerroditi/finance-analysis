"""Tests for the path-keyed SQLAlchemy engine registry."""

import sys
import threading

import backend.database as database


class TestEngineRegistry:
    """Tests that engines are cached per database path, not globally."""

    def teardown_method(self):
        """Drop every registry entry so tests do not leak engines."""
        database.reset_engines()

    def test_same_path_returns_same_engine(self, tmp_path):
        """Verify repeated calls for one path reuse a single engine."""
        db = str(tmp_path / "a.db")
        assert database.get_engine(db) is database.get_engine(db)

    def test_different_paths_return_different_engines(self, tmp_path):
        """Verify two paths get independent engines simultaneously."""
        a = database.get_engine(str(tmp_path / "a.db"))
        b = database.get_engine(str(tmp_path / "b.db"))
        assert a is not b

    def test_reset_engine_for_drops_only_that_path(self, tmp_path):
        """Verify targeted disposal leaves sibling engines intact."""
        path_a = str(tmp_path / "a.db")
        path_b = str(tmp_path / "b.db")
        a1 = database.get_engine(path_a)
        b1 = database.get_engine(path_b)

        database.reset_engine_for(path_a)

        assert database.get_engine(path_a) is not a1
        assert database.get_engine(path_b) is b1

    def test_reset_engines_drops_all(self, tmp_path):
        """Verify reset_engines invalidates every cached engine."""
        path_a = str(tmp_path / "a.db")
        a1 = database.get_engine(path_a)

        database.reset_engines()

        assert database.get_engine(path_a) is not a1

    def test_session_factory_bound_to_matching_engine(self, tmp_path):
        """Verify the factory for a path binds to that path's engine."""
        path = str(tmp_path / "a.db")
        factory = database.get_session_factory(path)
        assert factory.kw["bind"] is database.get_engine(path)

    def test_demo_and_real_resolve_to_different_engines(self, tmp_path):
        """Verify a demo context and a real context get separate engines."""
        from backend.config import AppConfig

        config = AppConfig()
        config._base_user_dir = str(tmp_path)
        real_engine = database.get_engine()
        token = config.set_demo_mode(True)
        try:
            demo_engine = database.get_engine()
        finally:
            config.reset_demo_mode(token)
        assert real_engine is not demo_engine

    def test_registry_engine_and_factory_never_disagree_under_concurrency(
        self, tmp_path
    ):
        """An engine and the factory for the same path are never out of step.

        ``get_session_factory`` writes both under one ``_registry_lock``
        acquisition, so a checker holding that lock must always find the
        factory bound to the registered engine, while other threads fetch and
        reset them. Only the registry is checked: a factory returned earlier
        may rightly belong to an engine a reset has since replaced.

        The gap this guards (two separate acquisitions) is a few bytecodes
        wide, so the interpreter's switch interval is shortened to make a
        thread likely to be preempted inside it.
        """
        paths = [str(tmp_path / "a.db"), str(tmp_path / "b.db")]
        iterations = 300
        checker_max_iterations = 20000
        violations = []
        stop = threading.Event()

        def hammer_session_factory(path):
            for _ in range(iterations):
                database.get_session_factory(path)

        def hammer_get_engine(path):
            for _ in range(iterations):
                database.get_engine(path)

        def hammer_reset():
            for i in range(iterations):
                if i % 2 == 0:
                    database.reset_engine_for(paths[i % len(paths)])
                else:
                    database.reset_engines()

        def checker():
            for _ in range(checker_max_iterations):
                if stop.is_set():
                    return
                with database._registry_lock:
                    for path, engine in database._engines.items():
                        factory = database._session_factories.get(path)
                        if factory is not None and factory.kw["bind"] is not engine:
                            violations.append(
                                {
                                    "path": path,
                                    "factory_bound_engine": factory.kw["bind"],
                                    "registered_engine": engine,
                                }
                            )

        checker_thread = threading.Thread(target=checker)
        worker_threads = [
            threading.Thread(target=hammer_session_factory, args=(paths[0],)),
            threading.Thread(target=hammer_session_factory, args=(paths[1],)),
            threading.Thread(target=hammer_get_engine, args=(paths[0],)),
            threading.Thread(target=hammer_get_engine, args=(paths[1],)),
            threading.Thread(target=hammer_reset),
        ]

        original_switch_interval = sys.getswitchinterval()
        sys.setswitchinterval(1e-6)
        try:
            checker_thread.start()
            for thread in worker_threads:
                thread.start()
            for thread in worker_threads:
                thread.join()
            stop.set()
            checker_thread.join()
        finally:
            sys.setswitchinterval(original_switch_interval)

        assert violations == []
