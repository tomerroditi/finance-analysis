"""
Matching a loan's payments to its plan, and recorded ones to real ones.

A payment the user records on a loan by hand stands in for a transaction the
app has not seen. These functions decide which scheduled payment it stands
for, and when a real transaction has turned up in its place, so the same
payment is never counted twice.
"""

from collections.abc import Callable
from datetime import date

#: Half a month: a payment that slipped past a weekend or a month end is still
#: nearer its own due date than the next one.
MAX_DAYS_APART = 15

#: How far a payment on top of the plan may differ from a real one and still be
#: the same payment.
SAME_AMOUNT_SHARE = 0.1


def pair_by_date(
    wanted: list[str],
    found: list[str],
    accepts: Callable[[int, int], bool] | None = None,
) -> dict[int, int]:
    """Pair two lists of dates one to one, the closest dates first.

    Two dates can pair when they fall in the same calendar month or are no
    more than :data:`MAX_DAYS_APART` days apart.

    Parameters
    ----------
    wanted : list[str]
        Dates (``YYYY-MM-DD``) looking for a partner.
    found : list[str]
        Dates they can be paired with, each used once.
    accepts : callable, optional
        Further condition on a ``(wanted index, found index)`` pair.

    Returns
    -------
    dict[int, int]
        Index in ``wanted`` -> index in ``found``, for the paired ones.
    """
    found_days = [(date.fromisoformat(day[:10]).toordinal(), day[:7]) for day in found]
    candidates = []
    for i, day in enumerate(wanted):
        ordinal, month = date.fromisoformat(day[:10]).toordinal(), day[:7]
        for j, (other, other_month) in enumerate(found_days):
            apart = abs(ordinal - other)
            if (apart <= MAX_DAYS_APART or month == other_month) and (
                accepts is None or accepts(i, j)
            ):
                candidates.append((apart, i, j))

    pairs: dict[int, int] = {}
    taken: set[int] = set()
    for _, i, j in sorted(candidates):
        if i not in pairs and j not in taken:
            pairs[i] = j
            taken.add(j)
    return pairs


def superseded_payments(
    recorded: list[tuple[str, float, int]], real: list[tuple[str, float]]
) -> set[int]:
    """Return the recorded payments whose real transaction is on file.

    Each real payment replaces at most one recorded payment near its date. A
    recorded payment standing for a scheduled one gives way whatever the real
    amount is, since the plan's amount was only a guess; one on top of the
    plan gives way only to about the same amount
    (:data:`SAME_AMOUNT_SHARE`), so an early repayment is not mistaken for the
    month's regular payment.

    Parameters
    ----------
    recorded : list[tuple[str, float, int]]
        ``(date, amount, payment_number)`` per recorded payment; number 0 is a
        payment on top of the plan.
    real : list[tuple[str, float]]
        ``(date, amount)`` per real payment.

    Returns
    -------
    set[int]
        Indexes into ``recorded``.
    """

    def same_payment(i: int, j: int) -> bool:
        """Whether the real amount can be the recorded payment's."""
        _, amount, number = recorded[i]
        gap = abs(abs(amount) - abs(real[j][1]))
        return number > 0 or gap <= SAME_AMOUNT_SHARE * abs(amount)

    return set(
        pair_by_date([r[0] for r in recorded], [r[0] for r in real], same_payment)
    )
