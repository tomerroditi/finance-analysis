"""Which bank charge paid each card purchase, worked out to the agora.

A link says "this bank row settled this card row". Every rule here rests on
one identity: the card rows linked to a bank row add up to it exactly. A set
that is off by an agora is not a match, and one with a second, different
answer is not one either — both stay unlinked, and nothing downstream may
guess on their behalf.

Two ways in:

- :func:`match_reported` reads the billing date the card's site reports. One
  card's rows of one date are one bill, so there is nothing to search for.
- :func:`match_history` is for rows stored before that date was kept. A bill
  is its card's cycle, give or take up to :data:`_MAX_MOVED` purchases near
  the cutoff that landed on the bill next door. More would find an answer for
  almost any amount.

Amounts are whole agorot throughout, so sums compare exactly.
"""

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from itertools import combinations

from backend.services.card_billing import CYCLE_CLOSE_DAYS, BillingSchedule, CardKey

#: A bill reaches the bank on the card's date or up to this many days later.
_POSTING_DAYS = 3

#: Purchases that may sit on the neighbouring bill, and how near the cutoff
#: they must be.
_MAX_MOVED = 2
_CUTOFF_DAYS = 12

#: How long before the bank row an immediate charge can show on the card, and
#: a refund paid straight into the account.
_DIRECT_CHARGE_DAYS = 12
_DIRECT_REFUND_DAYS = 30
#: Several rows settled as one bank row are bought within days of it, and are
#: searched only in a pool this small, where a chance total is unlikely.
_BATCH_DAYS = 4
_BATCH_POOL = 12
_BATCH_MAX = 4


@dataclass(frozen=True)
class CardRow:
    """One settled card row: its id, card, day, agorot and reported bill day."""

    uid: int
    card: CardKey
    day: date
    amount: int
    billed: date | None = None


@dataclass(frozen=True)
class BankRow:
    """One bank-side card charge or refund, with the bill stream it belongs to."""

    uid: int
    provider: str
    account_name: str
    issuer: str
    day: date
    amount: int

    @property
    def stream(self) -> tuple[str, str, str]:
        """The row's key in :class:`BillingSchedule`."""
        return (self.provider, self.account_name, self.issuer)


#: Card row id -> bank row id.
Links = dict[int, int]


def broken_links(
    links: Links, cards: Iterable[CardRow], bank: Iterable[BankRow]
) -> set[int]:
    """Return the linked card rows whose set no longer adds up to its bank row.

    A deleted or edited row on either side, or a bank row no longer tagged as
    a card charge, breaks the whole set: which of its rows is wrong is not
    knowable.
    """
    owed = {row.uid: row.amount for row in bank}
    paid: Counter[int] = Counter()
    for row in cards:
        if row.uid in links:
            paid[links[row.uid]] += row.amount
    return {
        uid for uid, bank_uid in links.items() if paid[bank_uid] != owed.get(bank_uid)
    }


def _only_answer(
    pool: Sequence[CardRow], target: int, max_rows: int
) -> tuple[CardRow, ...] | None:
    """Return the one smallest set of rows adding up to ``target``.

    Sets that differ only in which of two same-day, same-amount rows of a card
    they take are one answer. ``None`` when nothing fits, or two answers do.
    """
    for size in range(1, max_rows + 1):
        answers = {
            tuple(sorted((row.card, row.day, row.amount) for row in rows)): rows
            for rows in reversed(list(combinations(pool, size)))
            if sum(row.amount for row in rows) == target
        }
        if answers:
            return next(iter(answers.values())) if len(answers) == 1 else None
    return None


def _payable_from(card: CardKey, bank_row: BankRow, schedule: BillingSchedule) -> bool:
    """Whether the card is paid from the row's account, or by nobody known."""
    payer = schedule.paid_from.get(card)
    return payer is None or payer[:2] == bank_row.stream[:2]


def match_reported(
    cards: Sequence[CardRow], bank: Sequence[BankRow], schedule: BillingSchedule
) -> Links:
    """Link rows by the billing date their card reported.

    Parameters
    ----------
    cards : sequence of CardRow
        Card rows with no link yet. Those reporting no date are ignored.
    bank : sequence of BankRow
        Bank-side card rows nothing is linked to yet.
    schedule : BillingSchedule
        Names the account that pays each card, where it is known.

    Returns
    -------
    dict of int to int
        The links found: whole bills first, then single charges the site
        dates like a bill but the bank took on their own.
    """
    bills: dict[tuple[CardKey, date], list[CardRow]] = {}
    for row in cards:
        if row.billed is not None:
            bills.setdefault((row.card, row.billed), []).append(row)

    def near(card: CardKey, billed: date) -> list[BankRow]:
        return [
            b
            for b in bank
            if b.uid not in taken
            and 0 <= (b.day - billed).days <= _POSTING_DAYS
            and _payable_from(card, b, schedule)
        ]

    links: Links = {}
    taken: set[int] = set()

    def whole_bills() -> None:
        wanted: dict[int, list[tuple[CardKey, date]]] = {}
        for (card, billed), rows in bills.items():
            total = sum(row.amount for row in rows)
            fits = [b for b in near(card, billed) if b.amount == total]
            if rows and len(fits) == 1:
                wanted.setdefault(fits[0].uid, []).append((card, billed))
        for bank_uid, keys in wanted.items():
            if len(keys) == 1:
                links.update({row.uid: bank_uid for row in bills[keys[0]]})
                bills[keys[0]] = []
                taken.add(bank_uid)

    def single_charges() -> None:
        fits: list[tuple[tuple[CardKey, date], CardRow, int]] = []
        for (card, billed), rows in bills.items():
            for bank_row in near(card, billed) if rows else []:
                single = _only_answer(rows, bank_row.amount, 1)
                if single:
                    fits.append(((card, billed), single[0], bank_row.uid))
        rows_wanted = Counter(row.uid for _, row, _ in fits)
        banks_wanted = Counter(bank_uid for _, _, bank_uid in fits)
        for key, row, bank_uid in fits:
            if rows_wanted[row.uid] == banks_wanted[bank_uid] == 1:
                links[row.uid] = bank_uid
                taken.add(bank_uid)
                bills[key].remove(row)

    whole_bills()
    single_charges()
    whole_bills()
    return links


def match_history(
    cards: Sequence[CardRow], bank: Sequence[BankRow], schedule: BillingSchedule
) -> Links:
    """Link rows with no reported billing date, by dates and amounts.

    Parameters
    ----------
    cards : sequence of CardRow
        Card rows with no link yet.
    bank : sequence of BankRow
        Bank-side card rows nothing is linked to yet.
    schedule : BillingSchedule
        Each card's payer, and each bill stream's usual day.

    Returns
    -------
    dict of int to int
        The links found.
    """
    monthly = [b for b in bank if schedule.is_billing_day(b.stream, b.day)]
    monthly_ids = {b.uid for b in monthly}
    links = _match_direct(
        cards, [b for b in bank if b.uid not in monthly_ids], schedule
    )
    # A solved bill settles which rows its neighbours can still claim, so go
    # round until nothing new is found.
    while True:
        found = _match_cycles(cards, monthly, schedule, links)
        if not found:
            return links
        links.update(found)


def _match_direct(
    cards: Sequence[CardRow], bank: Sequence[BankRow], schedule: BillingSchedule
) -> Links:
    """Link purchases charged immediately and refunds paid into the account."""
    links: Links = {}
    for bank_row in sorted(bank, key=lambda b: (b.day, b.uid)):
        reach = _DIRECT_REFUND_DAYS if bank_row.amount > 0 else _DIRECT_CHARGE_DAYS
        pool = [
            row
            for row in cards
            if row.uid not in links
            and 0 <= (bank_row.day - row.day).days <= reach
            and (row.amount > 0) == (bank_row.amount > 0)
            and _payable_from(row.card, bank_row, schedule)
        ]
        exact = [row for row in pool if row.amount == bank_row.amount]
        if exact:
            answer = _only_answer(exact, bank_row.amount, 1)
        else:
            recent = [r for r in pool if (bank_row.day - r.day).days <= _BATCH_DAYS]
            answer = (
                _only_answer(recent, bank_row.amount, _BATCH_MAX)
                if len(recent) <= _BATCH_POOL
                else None
            )
        links.update({row.uid: bank_row.uid for row in answer or ()})
    return links


def _match_cycles(
    cards: Sequence[CardRow],
    monthly: Sequence[BankRow],
    schedule: BillingSchedule,
    links: Links,
) -> Links:
    """Link one round of monthly bills to their cards' cycles.

    A bill only one card explains, by one answer, is linked. When the fewest
    moved purchases are needed by one card alone, that card is the answer.
    """
    solved = set(links.values())
    found: Links = {}
    by_card: dict[CardKey, list[CardRow]] = {}
    for row in cards:
        if row.uid not in links:
            by_card.setdefault(row.card, []).append(row)

    for bill in sorted(monthly, key=lambda b: (b.day, b.uid)):
        if bill.uid in solved:
            continue
        answers: list[tuple[int, tuple[CardRow, ...]]] = []
        for card, rows in by_card.items():
            if _payable_from(card, bill, schedule):
                free = [row for row in rows if row.uid not in found]
                answer = _solve_cycle(free, bill, schedule.stream_days[bill.stream])
                if answer is not None:
                    answers.append(answer)
        fewest = min((moved for moved, _ in answers), default=None)
        best = [rows for moved, rows in answers if moved == fewest]
        if len(best) == 1:
            found.update({row.uid: bill.uid for row in best[0]})
    return found


def _cutoff(billing_day: int, year: int, month: int) -> date:
    """Return the last purchase day of the bill charged in a month."""
    first = date(year, month, 1)
    return first + timedelta(days=billing_day - CYCLE_CLOSE_DAYS - 1)


def _solve_cycle(
    rows: Sequence[CardRow], bill: BankRow, billing_day: int
) -> tuple[int, tuple[CardRow, ...]] | None:
    """Return how many purchases had to move, and the rows the bill paid.

    ``rows`` are one card's unlinked rows. The cycle runs from the previous
    cutoff to this one. A row near the closing cutoff may have gone to the
    next bill, and one near either cutoff may have come from the bill beside
    it.
    """
    # The 1st and the 2nd both close with the month before.
    day = max(billing_day, CYCLE_CLOSE_DAYS)
    close = _cutoff(day, bill.day.year, bill.day.month)
    before = bill.day.replace(day=1) - timedelta(days=1)
    opened = _cutoff(day, before.year, before.month)
    near = timedelta(days=_CUTOFF_DAYS)

    cycle = [row for row in rows if opened < row.day <= close]
    if not cycle:
        return None
    gap = bill.amount - sum(row.amount for row in cycle)
    if gap == 0:
        return 0, tuple(cycle)
    # Leaving a row out is adding its opposite.
    leaving = {row.uid: row for row in cycle if row.day > close - near}
    joining = {
        row.uid: row
        for row in rows
        if opened - near < row.day <= opened or close < row.day <= bill.day
    }
    moves = [
        CardRow(uid, row.card, row.day, -row.amount) for uid, row in leaving.items()
    ] + list(joining.values())
    answer = _only_answer(moves, gap, _MAX_MOVED)
    if answer is None:
        return None
    moved = {move.uid for move in answer}
    paid = [row for row in cycle if row.uid not in moved]
    paid += [row for uid, row in joining.items() if uid in moved]
    return (len(moved), tuple(paid)) if paid else None
