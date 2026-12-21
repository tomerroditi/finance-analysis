import asyncio
import random
from typing import Awaitable, Callable, TypeVar

from scraper.exceptions import TimeoutError

T = TypeVar("T")


async def wait_until(
    async_test: Callable[[], Awaitable[T]],
    description: str = "",
    timeout: float = 10.0,
    interval: float = 0.1,
) -> T:
    """Poll an async function until it returns a truthy value or timeout.

    The timeout is measured against wall-clock time, so it accounts for time
    spent inside ``async_test`` itself (e.g. a slow page evaluation or network
    probe), not just the sleeps between polls.
    """
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while loop.time() < deadline:
        result = await async_test()
        if result:
            return result
        await asyncio.sleep(interval)
    raise TimeoutError(f"Timeout: {description}" if description else "Timeout")


async def sleep(seconds: float) -> None:
    """Async sleep wrapper."""
    await asyncio.sleep(seconds)


async def random_delay(minimum: float = 0.5, maximum: float = 2.0) -> None:
    """Sleep for a random duration in ``[minimum, maximum]`` seconds.

    A fixed inter-request delay is itself a bot signal — providers that
    fingerprint automation look for metronomic timing. Jittering the pause
    makes the request cadence look human.

    Parameters
    ----------
    minimum : float
        Lower bound of the delay, in seconds.
    maximum : float
        Upper bound of the delay, in seconds.
    """
    await asyncio.sleep(random.uniform(minimum, maximum))


async def wait_for_first(*coros: Awaitable) -> None:
    """Run awaitables concurrently and return once the first one finishes.

    The remaining awaitables are cancelled. Exceptions raised by completed
    awaitables (e.g. a timed-out element wait) are consumed, not re-raised —
    this helper exists for "wait until any of these signals appears" races
    where the caller inspects the page state afterwards.

    Parameters
    ----------
    *coros : Awaitable
        The awaitables to race against each other.
    """
    tasks = [asyncio.create_task(coro) for coro in coros]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        # Also when the race itself is cancelled: ``asyncio.wait`` leaves its
        # tasks running, and a poller would go on for good.
        for task in tasks:
            task.cancel()
    for task in done:
        task.exception()  # consume so asyncio doesn't warn about unretrieved errors
