"""File storage for the Web Push (VAPID) signing key."""

import contextlib
import os
import threading
from collections.abc import Callable

_lock = threading.Lock()


class VapidKeyRepository:
    """Read, or create once, the PEM-encoded VAPID private key.

    Parameters
    ----------
    path : str
        Where the key file lives.
    """

    def __init__(self, path: str) -> None:
        self.path = path

    def load_or_create(self, generate: Callable[[], bytes]) -> bytes:
        """Return the stored key, writing ``generate()``'s on first use.

        The file is created owner-only (0600), like the API token: anyone
        holding it can sign pushes to every subscribed browser.

        Parameters
        ----------
        generate : Callable[[], bytes]
            Produces a new PEM private key.

        Returns
        -------
        bytes
            The PEM private key.
        """
        with _lock:
            try:
                with open(self.path, "rb") as f:
                    existing = f.read()
                if existing.strip():
                    return existing
            except OSError:
                pass
            pem = generate()
            os.makedirs(os.path.dirname(self.path), mode=0o700, exist_ok=True)
            fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(pem)
            with contextlib.suppress(OSError):
                os.chmod(self.path, 0o600)
            return pem
