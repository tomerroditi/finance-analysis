"""How many xdist workers ``-n auto`` means for the files a run names."""

from pathlib import PurePath

# Above this many files the workers earn back what starting them costs.
SERIAL_FILE_LIMIT = 2

# Files slow enough on their own to be worth spreading over workers.
ALWAYS_PARALLEL = frozenset({"test_corpus_parity.py"})


def runs_serially(args: list[str]) -> bool:
    """Whether a pytest run is small enough to skip starting workers.

    Every worker is a fresh process that imports the whole backend, which on
    Windows costs more than running one or two test files.

    Parameters
    ----------
    args : list[str]
        The positional arguments of the run (files, directories, node ids).

    Returns
    -------
    bool
        True when the run names only test files, at most
        ``SERIAL_FILE_LIMIT`` of them, and none in ``ALWAYS_PARALLEL``.
    """
    files = {PurePath(arg.split("::", 1)[0]) for arg in args}
    return (
        0 < len(files) <= SERIAL_FILE_LIMIT
        and all(file.suffix == ".py" for file in files)
        and not any(file.name in ALWAYS_PARALLEL for file in files)
    )
