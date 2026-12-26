"""Pure detection math behind recurring charges and recurring income.

No database access: every function here works on values and frames it is
handed, so the heuristic can be reasoned about (and tested) without a
session. :class:`~backend.services.recurring_service.RecurringService` loads
the transactions, applies the user's verdicts and caches the result; this
module decides what *is* a repeating money stream.

A stream is a normalized merchant label seen at least
:data:`MIN_OCCURRENCES` times on one of the :data:`CADENCES`, with regular
gaps (:func:`interval_spread`), and amounts that back up the schedule
(:func:`qualifies_on_amount`). Each one carries a :func:`confidence` score, what
it costs now (:func:`current_amount`) and the amount worth planning around
(:func:`expected_amount`).

One merchant can bill several subscriptions under one description: Apple Music
and iCloud are both ``APPLE COM BILL``. Their days interleave into no cadence at
all, so such a merchant's charges are followed as separate tracks
(:func:`_follow_tracks`) and read one stream per track. What tells a second
subscription from a first one that got dearer is time: a new price that takes the
old one's place on the same day of the month is the same subscription. A stream
read this way does not own every charge of its merchant, which is why matching a
transaction to a recurring item goes through :func:`charge_matcher` and never
through the label alone.
"""

import re
from bisect import bisect_left, bisect_right
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

#: Which side of zero counts as an occurrence, for :func:`detect_streams`.
OUTFLOW = "outflow"
INFLOW = "inflow"

#: The user's two answers to a changed price, for :func:`apply_price_ruling`.
NEW_PRICE = "new_price"
ONE_OFF = "one_off"

# Cadences we recognise, as ``(name, period_days, tolerance)``. Tolerance is
# per-cadence and tight enough that the bands never touch: a gap that falls
# between two cadences (45 days, say) is not a cadence at all and is
# rejected rather than rounded to the nearer one. The old single ±35% band
# made "monthly" mean anything from 19.5 to 40.5 days, which is where most
# of the false positives lived. ``period_days`` stays an integer — it is
# also the step for the next-expected date and the new/ended windows.
# Nothing below a month is a billing cadence. Weekly and fortnightly bands
# only ever matched habits — the Monday coffee, the Friday supermarket run
# — which is the pattern most easily mistaken for a subscription, so a gap
# shorter than about 25 days is now no cadence at all.
CADENCES: list[tuple[str, int, float]] = [
    ("monthly", 30, 0.18),
    # Israeli utilities (water, electricity, arnona) bill every two months.
    # With no band of their own they landed inside the old quarterly band,
    # which reported their monthly cost a third of what it really is.
    ("bimonthly", 61, 0.15),
    ("quarterly", 91, 0.15),
    ("semiannual", 182, 0.12),
    ("annual", 365, 0.10),
]
# Minimum sightings before a cadence is believable. Three is a full period
# observed twice over — and for the longest bands it is already three years
# of history.
MIN_OCCURRENCES = 3
# Gaps must be regular, measured with a *robust* spread — median absolute
# deviation over the median — rather than the standard deviation. One
# skipped period (a subscription paused for a month) no longer rejects an
# otherwise metronomic charge, while genuinely scattered gaps still do.
#
# This is the gate that does the real work, and the threshold is measured
# rather than guessed: across the demo history every genuine commitment
# (streaming, gym, childcare, internet, electricity, water, arnona,
# national insurance, quarterly home insurance) scores at most 0.133, while
# the tightest piece of ordinary shopping scores 0.208. 0.15 sits in that
# gap.
MAX_INTERVAL_MAD_CV = 0.15
# How near the same day of the month a charge has to land to count as
# anchored. This only scores a candidate, it never rejects one: real bills
# slip by five or six days around weekends and month ends, and a tolerance
# wide enough to allow that covers a third of the month, which
# discriminates nothing.
ANCHOR_TOLERANCE_DAYS = 3
# Acceptance path 1 — a fixed-price subscription: nearly every charge sits
# on the same amount.
AMOUNT_BAND = 0.15
MIN_AMOUNT_CONSISTENCY = 0.75
# Acceptance path 2 — a metered bill (electricity, water): the amount swings
# with consumption, so it gets a much wider band, paid for with a stricter
# cadence. Without this path, tightening path 1 enough to drop the false
# positives would have dropped every utility bill with them.
VARIABLE_AMOUNT_BAND = 0.50
MIN_VARIABLE_AMOUNT_CONSISTENCY = 0.75
VARIABLE_MAX_INTERVAL_MAD_CV = 0.12
# When the amount carries no evidence, the schedule has to be demonstrated
# more times. Three evenly spaced charges are trivially "regular" whatever
# they cost — that is how an annual back-to-school run and a yearly hotel
# booking got in as subscriptions. Six sightings on an exact schedule are
# a commitment; the fixed-price path keeps the lower floor because there
# the repeated amount is evidence in its own right.
MIN_METERED_OCCURRENCES = 6
# A charge that skips most of the periods its history spans is not really on
# that cadence, however evenly spaced the few sightings were.
MIN_COVERAGE = 0.5
# Relative amount change that counts as a price change.
PRICE_CHANGE_THRESHOLD = 0.10
# What a stream whose amount moves is worth planning around: a low
# quantile of its recent occurrences rather than their middle. Half the
# months coming in under the projection is the wrong failure mode for a
# number the user spends against, and the quarter-point costs little —
# across the demo history it reads a varying allowance about 15% under its
# median. The window is six occurrences: long enough to see the spread,
# short enough that a stream which has since grown is not held to what it
# paid two years ago.
EXPECTED_AMOUNT_QUANTILE = 0.25
EXPECTED_AMOUNT_WINDOW = 6
# Spread of the middle half of the gaps. A robust median absolute deviation
# reads a strictly alternating rhythm (26, 34, 26, 34 days) as *perfectly*
# regular, because most gaps sit exactly on the median — this notices the
# split. It is scored rather than gated: a genuine bimonthly payment can
# alternate too, so the candidate is ranked down, not thrown away.
INTERVAL_SHAPE_REFERENCE = 0.60
# How many of the latest charges say what a stream costs *now*. The median of
# the whole history lags a price rise by as long as the old price ran — a
# charge that went from 200 to 280 a year ago was still reported at 200.
RECENT_AMOUNT_WINDOW = 6
# The latest few charges, for an amount that is moving: enough to smooth one
# odd bill, few enough that a new price shows after its second charge.
LATEST_AMOUNT_WINDOW = 3
# A flat price that moved: charges within 2% of each other are one price, each
# price but the latest was charged at least twice, and no move more than
# doubled or halved it. That tells a rent that went up from shopping that
# happens to fall a month apart.
STEP_PRICE_BAND = 0.02
STEP_MIN_CHARGES = 2
STEP_MAX_RATIO = 2.0
# When a changed price counts as the next bill of a monthly charge: about a
# month later, on its day of the month (:data:`ANCHOR_TOLERANCE_DAYS`).
STEP_GAP_DAYS = (24, 37)
# How long a charge at the old price may still turn up before a different
# amount is taken for the price that replaced it.
TRACK_GRACE_DAYS = 6
# A charge this soon after a stream's last one, or this close before its next,
# is not that stream's own bill (as shares of its period).
STRAY_AFTER_SHARE = 0.75
STRAY_BEFORE_SHARE = 0.5
# Gates for a stream found by splitting a merchant into tracks. Looking at
# subsets gives chance more ways to look regular, so each one has to hold the
# metered path's schedule, stay near one day of the month, miss few periods,
# and together they have to explain most of what the merchant charged — which
# a supermarket's few same-priced baskets never do.
SPLIT_MAX_INTERVAL_MAD_CV = VARIABLE_MAX_INTERVAL_MAD_CV
SPLIT_MIN_ANCHOR = 0.75
SPLIT_MIN_COVERAGE = 0.75
SPLIT_MIN_SHARE = 0.75
# Two charges are enough to *suggest* a monthly one when they are the same
# amount on the same day of the month and all the merchant ever charged: a new
# rent should not wait for its third month. The score stays low, because two
# sightings are still thin evidence.
PAIR_OCCURRENCES = 2
PAIR_AMOUNT_BAND = STEP_PRICE_BAND
PAIR_CONFIDENCE = 0.6
# How the confidence score weighs the five kinds of evidence. Sums to 1.
CONFIDENCE_WEIGHTS: dict[str, float] = {
    "regularity": 0.25,
    "shape": 0.15,
    "anchor": 0.20,
    "amount": 0.25,
    "evidence": 0.15,
}
#: Days in an average month, the cycle day-of-month anchoring wraps around.
MONTH_CYCLE_DAYS = 30.44


def normalize(desc: object) -> str:
    """Normalize a transaction description into a merchant grouping key.

    Strips digits, punctuation and collapses whitespace so that
    ``"NETFLIX 1234"`` and ``"NETFLIX.COM 9981"`` group together. Hebrew
    and other unicode word characters are preserved.

    Parameters
    ----------
    desc : object
        Raw transaction description (any pandas cell value).

    Returns
    -------
    str
        Normalized lowercase label, or empty string for non-strings.
    """
    if not isinstance(desc, str):
        return ""
    s = desc.lower()
    s = re.sub(r"\d+", " ", s)
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    return re.sub(r"\s+", " ", s).strip()


def match_cadence(interval_days: float) -> tuple[str, int] | None:
    """Match a median interval to a known cadence, or reject it.

    Each cadence carries its own tolerance and the bands do not overlap, so
    an interval either falls inside one of them or is not a cadence. When
    two bands could both claim it, the closer one wins.

    Parameters
    ----------
    interval_days : float
        Median number of days between occurrences.

    Returns
    -------
    tuple[str, int] or None
        ``(cadence_name, period_days)`` or None if no cadence fits.
    """
    best = None
    best_rel = None
    for name, days, tolerance in CADENCES:
        rel = abs(interval_days - days) / days
        if rel > tolerance:
            continue
        if best_rel is None or rel < best_rel:
            best_rel = rel
            best = (name, days)
    return best


def interval_spread(diffs: np.ndarray, median_interval: float) -> float:
    """Return the robust coefficient of variation of the gaps between charges.

    Median absolute deviation over the median, rather than std over the
    median: a single outlying gap — one skipped billing period — leaves
    this near zero, while gaps that are scattered throughout push it up.

    Parameters
    ----------
    diffs : np.ndarray
        Gaps between consecutive charges, in days.
    median_interval : float
        Median of those gaps.

    Returns
    -------
    float
        Robust spread, 0 for perfectly even gaps.
    """
    mad = float(np.median(np.abs(diffs - median_interval)))
    return mad / median_interval


def interval_shape(diffs: pd.Series, median_interval: float) -> float:
    """Return the interquartile spread of the gaps, over their median.

    Complements :func:`interval_spread`, which a strictly alternating
    rhythm fools: with half the gaps long and half short, most still sit on
    the median and the absolute deviation reads zero. The quartiles pull
    apart instead.

    Parameters
    ----------
    diffs : pd.Series
        Gaps between consecutive charges, in days.
    median_interval : float
        Median of those gaps.

    Returns
    -------
    float
        Interquartile range over the median, 0 for identical gaps.
    """
    iqr = float(diffs.quantile(0.75) - diffs.quantile(0.25))
    return iqr / median_interval


def anchor_score(dates: pd.Series) -> float:
    """Score the fraction of charges landing on one day of the month.

    Distance is circular — the 1st and the 30th are two days apart, not
    twenty-nine — so a bill that slips over a month boundary still reads as
    anchored. Every observed day is tried as the anchor and the
    best-supported one wins, because the median day is the wrong reference
    when the charges straddle the wrap point.

    Parameters
    ----------
    dates : pd.Series
        Charge dates, ascending.

    Returns
    -------
    float
        Share of charges within the anchor tolerance, 0..1.
    """
    positions = dates.dt.day.to_numpy(dtype=float)
    # One row per candidate anchor, one column per charge.
    deviation = np.abs(positions - np.unique(positions)[:, np.newaxis])
    deviation = np.minimum(deviation, MONTH_CYCLE_DAYS - deviation)
    return float((deviation <= ANCHOR_TOLERANCE_DAYS).mean(axis=1).max())


def amount_consistency(amounts: pd.Series, median_amount: float, band: float) -> float:
    """Return the share of charges sitting within ``band`` of the median amount.

    Parameters
    ----------
    amounts : pd.Series
        Net charge magnitudes (positive).
    median_amount : float
        Median of those magnitudes.
    band : float
        Relative half-width of the accepted band.

    Returns
    -------
    float
        Share within the band, 0..1.
    """
    return float((amounts.sub(median_amount).abs() <= median_amount * band).mean())


def price_steps(amounts: pd.Series) -> int | None:
    """Count the moves of a flat price, or reject amounts that hold no price.

    Parameters
    ----------
    amounts : pd.Series
        Net charge magnitudes (positive), in date order.

    Returns
    -------
    int or None
        How many times the price moved (0: never), or None when the amounts are
        not a run of flat prices one after another (see the ``STEP_*``
        constants).
    """
    levels: list[tuple[float, int]] = []
    for amount in amounts:
        if levels and abs(amount - levels[-1][0]) <= levels[-1][0] * STEP_PRICE_BAND:
            levels[-1] = (levels[-1][0], levels[-1][1] + 1)
            continue
        if levels:
            price, count = levels[-1]
            ratio = max(amount, price) / min(amount, price)
            if count < STEP_MIN_CHARGES or ratio > STEP_MAX_RATIO:
                return None
        levels.append((float(amount), 1))
    return len(levels) - 1


def qualifies_on_amount(
    amounts: pd.Series,
    median_amount: float,
    spread: float,
    occurrences: int,
    direction: str,
) -> tuple[str, float] | None:
    """Decide whether a candidate's amounts back up its schedule.

    Outflows have two ways in — a flat subscription price, held over the
    whole history, over the recent charges or in steps
    (:func:`price_steps`), the last two on an exact schedule only, or a
    metered bill whose amount swings but whose schedule is exact (see the
    constants). Inflows get a third: a **variable** income. A salary with
    overtime, a reserve-duty allowance, a benefit recomputed every month —
    these arrive on a metronome and vary by a multiple, so no amount band
    admits them. Demanding one only ever *dropped* income, and income the
    forecast drops is income it quietly assumes will never arrive.

    Losing that gate is safe here because nothing is inferred from a
    variable stream's amount: it is projected at :func:`expected_amount`'s
    conservative low quantile rather than its median, so the schedule is
    what earns the stream its place and the amount can only understate it.
    The schedule in exchange has to be exact — the metered path's tighter
    spread and higher evidence bar, with no amount evidence to trade
    against them.

    Parameters
    ----------
    amounts : pd.Series
        Net magnitudes (positive), in date order.
    median_amount : float
        Median of those magnitudes.
    spread : float
        Robust spread of the gaps, from :func:`interval_spread`.
    occurrences : int
        How many times the stream was seen.
    direction : str
        ``OUTFLOW`` or ``INFLOW``.

    Returns
    -------
    tuple[str, float] or None
        ``(amount_kind, amount_score)`` where ``amount_kind`` is one of
        ``fixed`` / ``metered`` / ``variable``, or None when the candidate
        does not qualify on any path.
    """
    fixed_consistency = amount_consistency(amounts, median_amount, AMOUNT_BAND)
    if fixed_consistency >= MIN_AMOUNT_CONSISTENCY:
        return "fixed", fixed_consistency

    exact_schedule = (
        spread <= VARIABLE_MAX_INTERVAL_MAD_CV
        and occurrences >= MIN_METERED_OCCURRENCES
    )
    # A flat price that has since moved is still a flat price: years at 40
    # must not disqualify the 65 it charges now.
    if direction == OUTFLOW and exact_schedule:
        recent = amounts.tail(RECENT_AMOUNT_WINDOW)
        recent_consistency = amount_consistency(
            recent, float(recent.median()), AMOUNT_BAND
        )
        if recent_consistency >= MIN_AMOUNT_CONSISTENCY:
            return "fixed", recent_consistency
    if direction == OUTFLOW and spread <= VARIABLE_MAX_INTERVAL_MAD_CV:
        steps = price_steps(amounts)
        if steps is not None:
            return "fixed", 1.0 - steps / occurrences

    metered_consistency = amount_consistency(
        amounts, median_amount, VARIABLE_AMOUNT_BAND
    )
    if metered_consistency >= MIN_VARIABLE_AMOUNT_CONSISTENCY and exact_schedule:
        return "metered", metered_consistency
    if direction == INFLOW and exact_schedule:
        return "variable", metered_consistency
    return None


def expected_amount(
    amounts: pd.Series, median_amount: float, amount_kind: str
) -> float:
    """Return the amount one more occurrence of a stream is worth planning around.

    A stream whose amount holds still is worth its median. One that swings
    is worth its **low** end: a forecast spends this number, and guessing
    an inflow too high (a safe-to-spend figure built on money that never
    arrives) costs far more than guessing it too low. Only the recent
    window counts — a stream that has grown should not be planned around
    what it paid two years ago.

    Parameters
    ----------
    amounts : pd.Series
        Net magnitudes (positive), in date order.
    median_amount : float
        Median of those magnitudes.
    amount_kind : str
        ``fixed`` / ``metered`` / ``variable``.

    Returns
    -------
    float
        Amount to expect from the next occurrence.
    """
    if amount_kind == "fixed":
        return median_amount
    recent = amounts.tail(EXPECTED_AMOUNT_WINDOW)
    return float(recent.quantile(EXPECTED_AMOUNT_QUANTILE))


def current_amount(amounts: pd.Series) -> float:
    """Return what one charge of an outflow costs now.

    While the recent charges hold one price, the latest charge *is* the price,
    so a rise shows on the first bill that carries it. A latest charge far off
    that price is a one-off (a double bill, a partial refund) until a second
    one agrees, and an amount that swings with consumption has no single
    price; both read the median of the last few charges.

    Parameters
    ----------
    amounts : pd.Series
        Net charge magnitudes (positive), in date order.

    Returns
    -------
    float
        The current amount.
    """
    recent = amounts.tail(RECENT_AMOUNT_WINDOW)
    middle = float(recent.median())
    last = float(amounts.iloc[-1])
    steady = (
        amount_consistency(recent, middle, AMOUNT_BAND) >= MIN_AMOUNT_CONSISTENCY
        or price_steps(amounts) is not None
    )
    if steady and abs(last - middle) <= middle * VARIABLE_AMOUNT_BAND:
        return last
    return float(amounts.tail(LATEST_AMOUNT_WINDOW).median())


def apply_price_ruling(
    stream: dict[str, Any],
    decision: str,
    charge_date: str,
    amount: float,
    previous_amount: float,
) -> dict[str, Any]:
    """Read a stream in the light of what the user said about its price.

    Either answer names the price that stands: the charge's own amount
    (``NEW_PRICE``) or the one before it (``ONE_OFF``). The charge ruled on
    settles on it, and the ones after are compared with it until the recent
    charges carry it by themselves, so the same rise is not asked about twice
    and a move away from the standing price is.

    Parameters
    ----------
    stream : dict
        A stream from :func:`detect_streams`. Not modified.
    decision : str
        ``NEW_PRICE`` or ``ONE_OFF``.
    charge_date : str
        Date (YYYY-MM-DD) of the charge that was ruled on.
    amount : float
        Amount of that charge.
    previous_amount : float
        The price before it, as shown when the user answered.

    Returns
    -------
    dict
        The stream with ``amount``, ``monthly_equivalent``,
        ``previous_amount``, ``price_change`` and ``status`` settled.
    """
    since = (pd.Timestamp(stream["last_date"]) - pd.Timestamp(charge_date)).days
    last = stream["last_amount"]
    status = stream["status"]
    sign = -1 if stream.get("is_payback") else 1
    standing = amount if decision == NEW_PRICE else previous_amount

    def settled(price: float) -> dict[str, Any]:
        """Return the stream at a price that is no longer in question."""
        return {
            **stream,
            "amount": price,
            "monthly_equivalent": round(sign * price * 30.0 / stream["period_days"], 2),
            "price_change": 0.0,
            "status": "active" if status == "price_changed" else status,
        }

    if not 0 <= since <= stream["period_days"] * (LATEST_AMOUNT_WINDOW + 0.5):
        return stream
    if since == 0:
        return settled(standing)
    if abs(last - standing) <= standing * PRICE_CHANGE_THRESHOLD:
        return settled(last)
    return {
        **stream,
        "previous_amount": standing,
        "price_change": round(last - standing, 2),
        "status": "price_changed" if status == "active" else status,
    }


def charge_matcher(
    items: Iterable[dict[str, Any]],
) -> Callable[[object, object], str | None]:
    """Build a lookup from a transaction to the recurring item it belongs to.

    Most items own every charge of their merchant. One split off from it
    (``amount_range`` set) owns only the charges in its range, so a one-off
    app purchase is not taken for the subscription beside it; where two ranges
    overlap, the item whose price is nearer wins. A payback owns
    only money coming in, and is asked before the charge it may share a
    merchant with.

    Parameters
    ----------
    items : iterable of dict
        Recurring items, as ``RecurringService`` returns them.

    Returns
    -------
    callable
        ``(description, amount) -> normalized`` of the matching item, or None.
        The amount is signed as transactions are: negative is money out.
    """
    by_merchant: dict[tuple[str, bool], list[dict[str, Any]]] = {}
    for item in items:
        merchant = item.get("merchant") or item.get("normalized")
        if merchant:
            by_merchant.setdefault((merchant, bool(item.get("is_payback"))), []).append(
                item
            )

    def match(description: object, amount: object) -> str | None:
        """Return the key of the item a transaction belongs to, if any."""
        value = float(amount or 0.0)
        size = round(abs(value), 2)
        merchant = normalize(description)
        for payback in (True, False) if value > 0 else (False,):
            owners = []
            for item in by_merchant.get((merchant, payback), ()):
                bounds = item.get("amount_range")
                if bounds is None:
                    return item["normalized"]
                if bounds[0] <= size <= bounds[1]:
                    owners.append(item)
            if owners:
                nearest = min(owners, key=lambda i: abs(i["amount"] - size))
                return nearest["normalized"]
        return None

    return match


def confidence(
    spread: float,
    shape: float,
    anchor: float,
    amount_score: float,
    occurrences: int,
) -> float:
    """Score how much evidence backs a detected stream.

    A weighted sum (:data:`CONFIDENCE_WEIGHTS`) of five kinds of evidence:
    gap regularity, gap shape, day-of-month anchoring, amount stability and
    how many times the stream was seen.

    Parameters
    ----------
    spread : float
        Robust spread of the gaps, from :func:`interval_spread`.
    shape : float
        Interquartile spread of the gaps, from :func:`interval_shape`.
    anchor : float
        Day-of-month anchoring, from :func:`anchor_score`.
    amount_score : float
        Amount consistency from :func:`qualifies_on_amount`.
    occurrences : int
        How many times the stream was seen.

    Returns
    -------
    float
        Confidence in ``0..1``, rounded to two decimals.
    """
    weights = CONFIDENCE_WEIGHTS
    return round(
        weights["regularity"] * max(0.0, 1.0 - spread / MAX_INTERVAL_MAD_CV)
        + weights["shape"] * max(0.0, 1.0 - shape / INTERVAL_SHAPE_REFERENCE)
        + weights["anchor"] * anchor
        + weights["amount"] * amount_score
        + weights["evidence"] * min(1.0, occurrences / (2 * MIN_OCCURRENCES)),
        2,
    )


def detect_streams(
    df: pd.DataFrame, today: pd.Timestamp, direction: str
) -> list[dict[str, Any]]:
    """Find the repeating money streams in a transactions frame.

    The cadence machinery both recurring *charges* and recurring *income*
    are built on. ``direction`` picks which side of zero counts as an
    occurrence and how a candidate qualifies on its amount — see
    :func:`qualifies_on_amount`.

    Parameters
    ----------
    df : pd.DataFrame
        Rows already narrowed to the side being detected (expense rows for
        ``OUTFLOW``, income rows for ``INFLOW``), carrying ``date``,
        ``description``, ``amount`` and ``category`` columns.
    today : pd.Timestamp
        Normalized reference day, for the ``new`` / ``ended`` verdict.
    direction : str
        ``OUTFLOW`` or ``INFLOW``.

    Returns
    -------
    list[dict]
        Stream dicts as documented on ``RecurringService.get_recurring``'s
        ``items``, minus ``confirmation`` — a verdict is the caller's
        business — sorted by ``monthly_equivalent`` descending.
    """
    df = df.copy()
    df["date_parsed"] = pd.to_datetime(df["date"]).dt.normalize()
    # The same few merchants repeat through a long history, so each distinct
    # description is normalized once.
    codes, descriptions = pd.factorize(df["description"], use_na_sentinel=False)
    df["norm"] = np.array([normalize(d) for d in descriptions], dtype=object)[codes]
    df = df[df["norm"] != ""]
    if df.empty:
        return []

    inflow = direction == INFLOW
    streams: list[dict[str, Any]] = []

    # Net same-day charges and refunds: sum signed amounts per merchant-day,
    # then keep only net-outflow days as charge occurrences. A same-day (or
    # same-statement-day) refund shrinks the charge; a fully-refunded day
    # drops out entirely instead of masquerading as a recurring hit. The
    # same netting on the income side makes a same-day reversal cancel the
    # deposit it undoes.
    #
    # One grouping over both keys, whose sorted index leaves every merchant's
    # days together and in date order. The merchants are then slices of plain
    # arrays: nearly all of them are ruled out on their schedule, and one
    # pandas object per merchant to do it cost more than the rest of the pass.
    daily = df.groupby(["norm", "date_parsed"])["amount"].sum().sort_index()
    daily = daily[daily > 0] if inflow else daily[daily < 0]
    if daily.empty:
        return []
    norms = daily.index.levels[0]
    norm_codes = daily.index.codes[0]
    days = daily.index.get_level_values(1).to_numpy()
    day_numbers = days.astype("datetime64[D]").astype(np.int64)
    # Net magnitudes (positive).
    net = daily.to_numpy() if inflow else -daily.to_numpy()
    starts = np.flatnonzero(np.diff(norm_codes, prepend=-1))
    ends = np.append(starts[1:], len(norm_codes))
    # Positional row indices per merchant, for the few candidates that
    # survive far enough to need their description and category.
    rows_by_norm = df.groupby("norm").indices

    for start, end in zip(starts, ends, strict=True):
        if end - start < PAIR_OCCURRENCES:
            continue
        norm = norms[norm_codes[start]]
        if end - start < MIN_OCCURRENCES:
            # Income is acted on without a verdict, so it needs the evidence.
            pair = (
                None
                if inflow
                else _read_pair(
                    days[start:end], day_numbers[start:end], net[start:end], today
                )
            )
            if pair is not None:
                streams.append({**_describe(df.take(rows_by_norm[norm]), norm), **pair})
            continue
        stream = _read_stream(
            days[start:end], day_numbers[start:end], net[start:end], today, direction
        )
        # Charges that all sit near one price are one subscription or none.
        prices = net[start:end]
        if not inflow and prices.max() > prices.min() * (1 + AMOUNT_BAND):
            split = _streams_by_track(
                df.take(rows_by_norm[norm]), norm, today, only_if_beside=bool(stream)
            )
            if split:
                streams.extend(split)
                continue
        if stream is not None:
            streams.append({**_describe(df.take(rows_by_norm[norm]), norm), **stream})

    streams.sort(key=lambda i: i["monthly_equivalent"], reverse=True)
    return streams


def detect_paybacks(df: pd.DataFrame, today: pd.Timestamp) -> list[dict[str, Any]]:
    """Find money that comes back on a schedule against an expense.

    A flatmate's half of the rent is tagged as rent, so it is a refund inside
    the expenses rather than income. It is found exactly as a charge is, and
    only at a steady amount. Untagged money in is left out: it is more likely
    income nobody has tagged yet than somebody's share of a bill.

    Parameters
    ----------
    df : pd.DataFrame
        The expense rows :func:`detect_streams` reads for ``OUTFLOW``.
    today : pd.Timestamp
        Normalized reference day.

    Returns
    -------
    list[dict]
        Stream dicts with ``is_payback`` set, a key of their own (the same
        merchant may also charge) and a negative ``monthly_equivalent``, so
        that summing items nets them out.
    """
    tagged = df[df["category"].fillna("") != ""]
    if tagged.empty:
        return []
    flipped = tagged.assign(amount=-tagged["amount"])
    return [
        {
            **stream,
            "normalized": f"{stream['normalized']} @back",
            "is_payback": True,
            "monthly_equivalent": -stream["monthly_equivalent"],
        }
        for stream in detect_streams(flipped, today, OUTFLOW)
        if stream["amount_kind"] == "fixed"
        and stream["normalized"] == stream["merchant"]
    ]


def _read_pair(
    days: np.ndarray, day_numbers: np.ndarray, net: np.ndarray, today: pd.Timestamp
) -> dict[str, Any] | None:
    """Read a merchant's only two charges as a monthly one, if they look it.

    Parameters
    ----------
    days : np.ndarray
        The two days, ascending.
    day_numbers : np.ndarray
        The same days as integers.
    net : np.ndarray
        The two net magnitudes (positive).
    today : pd.Timestamp
        Normalized reference day.

    Returns
    -------
    dict or None
        The stream, or None unless they are a month apart, on the same day of
        the month and for the same amount.
    """
    cadence = match_cadence(float(day_numbers[1] - day_numbers[0]))
    if cadence is None or cadence[0] != "monthly":
        return None
    if abs(net[1] - net[0]) > net[0] * PAIR_AMOUNT_BAND:
        return None
    if anchor_score(pd.Series(days)) < 1.0:
        return None
    stream = _read_stream(days, day_numbers, net, today, OUTFLOW)
    return None if stream is None else {**stream, "confidence": PAIR_CONFIDENCE}


def _describe(rows: pd.DataFrame, norm: str) -> dict[str, Any]:
    """Name a stream after the transactions behind it.

    Parameters
    ----------
    rows : pd.DataFrame
        The stream's transactions.
    norm : str
        Their normalized merchant label.

    Returns
    -------
    dict
        ``label``, ``normalized``, ``merchant``, ``amount_range`` (None: the
        stream owns every charge of its merchant), ``is_payback`` (False; see
        :func:`detect_paybacks`) and ``category``.
    """
    labels = rows["description"].mode()
    categories = rows["category"].dropna().mode()
    return {
        "label": labels.iloc[0] if not labels.empty else norm,
        "normalized": norm,
        "merchant": norm,
        "amount_range": None,
        "is_payback": False,
        "category": categories.iloc[0] if not categories.empty else None,
    }


@dataclass
class _Charge:
    """One price a merchant charged on one day.

    Attributes
    ----------
    day : int
        Days since the epoch.
    day_of_month : int
        Calendar day, for anchoring.
    price : float
        The size of one charge.
    total : float
        What the day came to at that price, same-day refunds of it netted.
    """

    day: int
    day_of_month: int
    price: float
    total: float


@dataclass
class _Track:
    """The charges believed to be one subscription, oldest first."""

    charges: list[_Charge] = field(default_factory=list)

    def price_distance(self, price: float) -> float:
        """Return how far a price is from the nearest recent one, relatively."""
        recent = self.charges[-LATEST_AMOUNT_WINDOW:]
        return min(abs(price - c.price) / c.price for c in recent)

    def is_next_bill(self, charge: _Charge) -> bool:
        """Whether a charge falls when this track's next monthly bill would."""
        last = self.charges[-1]
        apart = abs(charge.day_of_month - last.day_of_month)
        return (
            STEP_GAP_DAYS[0] <= charge.day - last.day <= STEP_GAP_DAYS[1]
            and min(apart, MONTH_CYCLE_DAYS - apart) <= ANCHOR_TOLERANCE_DAYS
        )


def _follow_tracks(charges: list[_Charge]) -> list[_Track]:
    """Follow one merchant's charges as separate subscriptions.

    Day by day, a charge continues the track whose price it is near, the one
    whose bill is due first. A charge near no track's price replaces the price
    of the track whose bill is due that day; otherwise it starts a track. A
    track never takes a different price while a charge at its own is about to
    land (:data:`TRACK_GRACE_DAYS`).

    Parameters
    ----------
    charges : list of _Charge
        The merchant's charges, by day.

    Returns
    -------
    list of _Track
        Every charge, on exactly one track.
    """
    days = [c.day for c in charges]
    tracks: list[_Track] = []

    def is_awaited(track: _Track, charge: _Charge) -> bool:
        """Whether the track's own price is still to land around this charge."""
        price = track.charges[-1].price
        band = price * STEP_PRICE_BAND
        if abs(charge.price - price) <= band:
            return False
        soon = charges[
            bisect_left(days, charge.day) : bisect_right(
                days, charge.day + TRACK_GRACE_DAYS
            )
        ]
        return any(abs(c.price - price) <= band for c in soon)

    start = 0
    while start < len(charges):
        end = bisect_right(days, days[start])
        waiting = charges[start:end]
        start = end
        for replacing in (False, True):
            fits = []
            for c, charge in enumerate(waiting):
                for t, track in enumerate(tracks):
                    distance = track.price_distance(charge.price)
                    due = track.is_next_bill(charge)
                    if replacing:
                        last = track.charges[-1].price
                        ratio = max(charge.price, last) / min(charge.price, last)
                        fit = (
                            due
                            and len(track.charges) >= STEP_MIN_CHARGES
                            and ratio <= STEP_MAX_RATIO
                        )
                    else:
                        fit = distance <= AMOUNT_BAND
                    if fit and not is_awaited(track, charge):
                        fits.append((not due, distance, c, t))
            taken_charges: set[int] = set()
            taken_tracks: set[int] = set()
            for _, _, c, t in sorted(fits):
                if (
                    c in taken_charges
                    or t in taken_tracks
                    or tracks[t].charges[-1].day == waiting[c].day
                ):
                    continue
                tracks[t].charges.append(waiting[c])
                taken_charges.add(c)
                taken_tracks.add(t)
            waiting = [
                charge for c, charge in enumerate(waiting) if c not in taken_charges
            ]
        tracks.extend(_Track([charge]) for charge in waiting)
    return tracks


def _runs_beside(track: _Track, period_days: int, others: list[_Charge]) -> bool:
    """Whether other charges land between a track's bills rather than as them.

    Parameters
    ----------
    track : _Track
        A track that reads as a stream.
    period_days : int
        That stream's period.
    others : list of _Charge
        The merchant's charges on other tracks.

    Returns
    -------
    bool
        True when at least one of them cannot be this track's own bill.
    """
    own = [c.day for c in track.charges]
    for charge in others:
        at = bisect_left(own, charge.day)
        if at < len(own) and own[at] == charge.day:
            continue
        if at and charge.day - own[at - 1] < period_days * STRAY_AFTER_SHARE:
            return True
        if (
            0 < at < len(own)
            and own[at] - charge.day <= period_days * STRAY_BEFORE_SHARE
        ):
            return True
    return False


def _streams_by_track(
    rows: pd.DataFrame, norm: str, today: pd.Timestamp, only_if_beside: bool
) -> list[dict[str, Any]]:
    """Read one merchant's charges as several subscriptions side by side.

    The subscription that was recognisable first keeps the merchant's own key,
    so the user's verdict on it survives a second one starting or stopping.
    Any other is keyed by the merchant and the first price it charged, which
    later price moves do not change.

    Parameters
    ----------
    rows : pd.DataFrame
        All of the merchant's transactions.
    norm : str
        Its normalized label.
    today : pd.Timestamp
        Normalized reference day.
    only_if_beside : bool
        Set when the merchant already reads as one stream: split it only if
        some charges cannot be that stream's bills (:func:`_runs_beside`).

    Returns
    -------
    list[dict]
        The subscriptions found, or nothing when they do not account for most
        of the merchant's charges.
    """
    sizes = rows["amount"].abs().round(2)
    totals = -rows.groupby([rows["date_parsed"], sizes])["amount"].sum().sort_index()
    totals = totals[totals > 0]
    charges = [
        _Charge(
            int(day.to_datetime64().astype("datetime64[D]").astype(int)),
            day.day,
            price,
            float(total),
        )
        for (day, price), total in totals.items()
    ]
    tracks = _follow_tracks(charges)

    found: list[tuple[_Track, dict[str, Any]]] = []
    explained = 0
    beside = False
    for track in tracks:
        day_numbers = np.array([c.day for c in track.charges], dtype=np.int64)
        days = day_numbers.astype("datetime64[D]").astype("datetime64[ns]")
        net = np.array([c.total for c in track.charges])
        if len(days) < MIN_OCCURRENCES:
            # Not enough to list, but a second subscription's first two bills
            # are no reason to doubt the first one.
            if len(days) == PAIR_OCCURRENCES and _read_pair(
                days, day_numbers, net, today
            ):
                explained += len(days)
            continue
        stream = _read_stream(days, day_numbers, net, today, OUTFLOW, split=True)
        if stream is None:
            continue
        explained += len(days)
        found.append((track, stream))
        beside = beside or _runs_beside(
            track,
            stream["period_days"],
            [c for other in tracks if other is not track for c in other.charges],
        )
    if not found or explained < len(charges) * SPLIT_MIN_SHARE:
        return []
    if only_if_beside and not beside:
        return []

    found.sort(key=lambda pair: pair[0].charges[MIN_OCCURRENCES - 1].day)
    streams: dict[str, dict[str, Any]] = {}
    for track, stream in found:
        prices = [c.price for c in track.charges]
        key = f"{norm} @{prices[0]:.2f}" if streams else norm
        if key in streams:
            continue
        members = rows[
            pd.MultiIndex.from_arrays([rows["date_parsed"], sizes]).isin(
                [(pd.Timestamp(c.day, unit="D"), c.price) for c in track.charges]
            )
        ]
        described = _describe(members, norm)
        # Siblings share their description, so the tag is what names them.
        tags = members["tag"].dropna().mode() if "tag" in members else pd.Series()
        if len(found) > 1 and not tags.empty and tags.iloc[0]:
            described["label"] = f"{described['label']} · {tags.iloc[0]}"
        described["normalized"] = key
        described["amount_range"] = [float(min(prices)), float(max(prices))]
        streams[key] = {**described, **stream}
    return list(streams.values())


def _read_stream(
    days: np.ndarray,
    day_numbers: np.ndarray,
    net: np.ndarray,
    today: pd.Timestamp,
    direction: str,
    split: bool = False,
) -> dict[str, Any] | None:
    """Decide whether a run of occurrences is a repeating stream, and size it.

    Parameters
    ----------
    days : np.ndarray
        Occurrence days, ascending.
    day_numbers : np.ndarray
        The same days as integers.
    net : np.ndarray
        Net magnitudes (positive), in the same order.
    today : pd.Timestamp
        Normalized reference day.
    direction : str
        ``OUTFLOW`` or ``INFLOW``.
    split : bool, optional
        Whether the run is one track of a merchant that has several, which
        holds it to the ``SPLIT_*`` gates. Default False.

    Returns
    -------
    dict or None
        The stream's schedule, amounts and status, or None if it is no stream.
    """
    occurrences = len(days)
    gaps = np.diff(day_numbers)
    median_interval = float(np.median(gaps))
    if median_interval <= 0:
        return None

    cadence = match_cadence(median_interval)
    if cadence is None:
        return None
    cadence_name, period_days = cadence

    # Regular gaps: the intervals themselves must be consistent, not just
    # their median. A merchant visited at scattered intervals (groceries,
    # cafés) is rejected here.
    spread = interval_spread(gaps, median_interval)
    if spread > (SPLIT_MAX_INTERVAL_MAD_CV if split else MAX_INTERVAL_MAD_CV):
        return None

    dates = pd.Series(days)
    amounts = pd.Series(net)

    # How tightly the charges hold one day of the month. Scored, and gated
    # only for a stream split off its merchant; see the constants.
    anchor = anchor_score(dates)
    if split and anchor < SPLIT_MIN_ANCHOR:
        return None

    median_amount = float(amounts.median())
    if median_amount <= 0:
        return None

    qualified = qualifies_on_amount(
        amounts, median_amount, spread, occurrences, direction
    )
    if qualified is None:
        return None
    amount_kind, amount_score = qualified
    # A price is what told this stream from its siblings, so it must hold one.
    if split and amount_kind != "fixed":
        return None

    # Coverage: how many of the periods this history spans actually carry a
    # charge. Three sightings across two years are not monthly, however evenly
    # spaced those three happened to be.
    span_days = float((dates.iloc[-1] - dates.iloc[0]).days)
    expected_periods = span_days / period_days + 1
    if occurrences / expected_periods < (SPLIT_MIN_COVERAGE if split else MIN_COVERAGE):
        return None

    score = confidence(
        spread,
        interval_shape(pd.Series(gaps), median_interval),
        anchor,
        amount_score,
        occurrences,
    )

    last_amount = float(amounts.iloc[-1])
    first_date = dates.iloc[0]
    last_date = dates.iloc[-1]
    next_expected = last_date + pd.Timedelta(days=period_days)

    # Status: ended if overdue past 1.5 periods, new if it only started within
    # the last 3 periods.
    status = "active"
    if (today - last_date).days > period_days * 1.5:
        status = "ended"
    elif (today - first_date).days <= period_days * 3:
        status = "new"

    # Price change: the latest amount against the few before it, so a rise
    # stops being news once it has been charged a couple of times.
    price_change = 0.0
    prior = float(amounts.iloc[:-1].tail(LATEST_AMOUNT_WINDOW).median())
    if abs(last_amount - prior) / prior > PRICE_CHANGE_THRESHOLD:
        price_change = round(last_amount - prior, 2)
        if status == "active":
            status = "price_changed"

    # Income keeps its median: the forecast must never plan on a raise that
    # one deposit suggested.
    amount = current_amount(amounts) if direction == OUTFLOW else median_amount

    return {
        "amount": round(amount, 2),
        "expected_amount": round(
            expected_amount(amounts, median_amount, amount_kind), 2
        ),
        "last_amount": round(last_amount, 2),
        "previous_amount": round(prior, 2),
        "cadence": cadence_name,
        "period_days": period_days,
        "monthly_equivalent": round(amount * 30.0 / period_days, 2),
        "occurrences": occurrences,
        "first_date": first_date.strftime("%Y-%m-%d"),
        "last_date": last_date.strftime("%Y-%m-%d"),
        "next_expected_date": next_expected.strftime("%Y-%m-%d"),
        "status": status,
        "price_change": price_change,
        "confidence": score,
        "amount_kind": amount_kind,
    }
