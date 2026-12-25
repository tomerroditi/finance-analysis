"""Conditional reads: answer an unchanged GET without computing it again.

Every page re-asks for its data on each visit, and most of the time nothing
was written in between. The reply to a read that depends only on the database
and today's date is tagged with a token of exactly those two
(:func:`_entity_tag`). A browser sends the tag back by itself, and while it
still matches the reply is an empty 304: no query, no serialization, no body.

The database half of the token is ``data_cache``'s own version, so a reply is
revalidated under the same rule that decides whether a derived read may be
reused: any commit, in this process or another, retires every tag.

Which routes qualify is declared where they are mounted
(``RouterMount.revalidates`` in :mod:`backend.router_registry`) and defaults
to no.
"""

import datetime as dt
import hashlib
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend import demo_sessions
from backend.config import AppConfig
from backend.router_registry import REVALIDATED_PREFIXES
from backend.utils import data_cache

# A new process may be new code, whose reply to the same data can differ. It
# also restarts the write counter inside the database version.
_PROCESS_ID = uuid.uuid4().hex

# What picks the database or the caller besides the URL.
_VARY = "X-FAD-Demo, X-FAD-Demo-Session, Authorization"


def _entity_tag() -> str | None:
    """Tag of every revalidated read of the request's database right now.

    Returns
    -------
    str or None
        A weak entity tag (compression changes the bytes, not the meaning),
        or ``None`` when there is no database file to version.
    """
    path = AppConfig().get_db_path()
    version = data_cache.file_version(path)
    if version is None:
        return None
    parts = (_PROCESS_ID, path, version, dt.date.today().isoformat())
    return f'W/"{hashlib.sha256(repr(parts).encode()).hexdigest()[:32]}"'


def _is_revalidated(scope: Scope) -> bool:
    """Whether the request is a read that may be answered with a 304.

    Parameters
    ----------
    scope : Scope
        ASGI connection scope.

    Returns
    -------
    bool
        False for writes, for routes that did not opt in, and under
        per-visitor demo sandboxes, whose files are swapped per request.
    """
    return (
        scope["type"] == "http"
        and scope["method"] == "GET"
        and scope["path"].startswith(REVALIDATED_PREFIXES)
        and not demo_sessions.sessions_enabled()
    )


def _describe(headers: MutableHeaders, tag: str) -> None:
    """Set the caching headers a tagged reply and its 304 share.

    Parameters
    ----------
    headers : MutableHeaders
        Headers to change in place.
    tag : str
        The entity tag.
    """
    headers["ETag"] = tag
    # no-cache: keep the body, but ask before every use of it.
    headers["Cache-Control"] = "private, no-cache"
    headers.add_vary_header(_VARY)


class RevalidationMiddleware:
    """Tag qualifying reads and answer a matching ``If-None-Match`` with 304.

    Must sit inside the demo-mode middleware, which decides whose database a
    request reads, and inside the access checks, so a 304 tells nothing to a
    caller the API would have refused.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Serve one request, revalidating it when it qualifies.

        Parameters
        ----------
        scope : Scope
            ASGI connection scope.
        receive : Receive
            ASGI receive channel.
        send : Send
            ASGI send channel.
        """
        tag = _entity_tag() if _is_revalidated(scope) else None
        if tag is None:
            await self.app(scope, receive, send)
            return

        sent_tags = Headers(scope=scope).get("if-none-match", "")
        if tag in (sent.strip() for sent in sent_tags.split(",")):
            headers = MutableHeaders()
            _describe(headers, tag)
            await send(
                {"type": "http.response.start", "status": 304, "headers": headers.raw}
            )
            await send({"type": "http.response.body", "body": b""})
            return

        async def send_tagged(message: Message) -> None:
            # The body is already computed here. A write that landed meanwhile
            # leaves it unknown which side of it the body is on, so it goes out
            # untagged and the next read computes afresh.
            if (
                message["type"] == "http.response.start"
                and message["status"] == 200
                and _entity_tag() == tag
            ):
                _describe(MutableHeaders(scope=message), tag)
            await send(message)

        await self.app(scope, receive, send_tagged)
