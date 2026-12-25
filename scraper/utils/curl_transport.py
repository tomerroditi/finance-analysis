"""httpx transport that sends requests through ``curl_cffi``.

Some provider edges (Cloudflare bot management) accept or reject a client by
its TLS/HTTP2 handshake fingerprint, which httpx's Python TLS stack cannot
change. ``curl_cffi`` sends the handshake of a real browser build instead.
Plugging it in as an httpx *transport* keeps every caller (``fetch_post``,
``HTTPStatusError`` handling, WAF detection) working on ordinary
``httpx.Response`` objects.
"""

from __future__ import annotations

import httpx
from curl_cffi import requests as curl_requests

# Headers describing the wire encoding of the body curl_cffi already decoded.
_STALE_HEADERS = {"content-encoding", "content-length", "transfer-encoding"}


class CurlCffiTransport(httpx.AsyncBaseTransport):
    """Async httpx transport backed by a ``curl_cffi`` impersonating session.

    Parameters
    ----------
    impersonate : str
        ``curl_cffi`` browser profile whose TLS fingerprint is presented.
    cert : tuple[str, str] | None
        Client certificate and key PEM paths for mutual TLS.
    timeout : float
        Per-request timeout in seconds.
    """

    def __init__(
        self,
        impersonate: str,
        cert: tuple[str, str] | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._session = curl_requests.AsyncSession(
            impersonate=impersonate, cert=cert, timeout=timeout
        )

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        """Send ``request`` via curl_cffi and wrap the answer as an httpx response.

        Parameters
        ----------
        request : httpx.Request
            The request httpx built.

        Returns
        -------
        httpx.Response
            Response with the body already decoded.

        Raises
        ------
        httpx.TransportError
            When curl_cffi fails to complete the exchange.
        """
        try:
            resp = await self._session.request(
                request.method,
                str(request.url),
                headers=[
                    (k, v)
                    for k, v in request.headers.items()
                    if k.lower() not in ("accept-encoding", "host")
                ],
                data=await request.aread(),
                allow_redirects=False,
            )
        except curl_requests.RequestsError as error:
            raise httpx.TransportError(str(error), request=request) from error

        headers = [
            (k, v) for k, v in resp.headers.items() if k.lower() not in _STALE_HEADERS
        ]
        return httpx.Response(
            resp.status_code, headers=headers, content=resp.content, request=request
        )

    async def aclose(self) -> None:
        """Close the underlying curl_cffi session."""
        await self._session.close()
