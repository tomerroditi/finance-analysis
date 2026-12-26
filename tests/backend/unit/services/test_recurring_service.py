"""Tests for RecurringService subscription detection."""

import pandas as pd
import pytest

from backend.constants.tables import Tables
from backend.errors import ValidationException
from backend.models.transaction import BankTransaction, CreditCardTransaction
from backend.services import recurring_detection
from backend.services.pending_refunds_service import PendingRefundsService
from backend.services.recurring_service import RecurringService


def _add_charge(
    db_session, description, amount, date, category="Streaming",
    account_name="card-1",
):
    """Insert one itemized credit-card charge."""
    db_session.add(
        CreditCardTransaction(
            id=f"{description}-{account_name}-{date}-{amount}",
            date=date,
            provider="visa",
            account_name=account_name,
            description=description,
            amount=amount,
            category=category,
            source=Tables.CREDIT_CARD.value,
        )
    )


def _months_ago(n: int) -> str:
    """Return a YYYY-MM-DD string n months before today, on a fixed day.

    The day is capped at today's day-of-month so that ``_months_ago(0)`` can
    never land in the future — a charge dated ahead of "today" makes the
    ``new`` / ``ended`` verdicts nonsense for the first nine days of every
    month.
    """
    today = pd.Timestamp.today().normalize()
    day = min(10, today.day)
    d = (today - pd.DateOffset(months=n)).replace(day=day)
    return d.strftime("%Y-%m-%d")


def _days_ago(n: int) -> str:
    """Return a YYYY-MM-DD string exactly n days before today."""
    return (pd.Timestamp.today().normalize() - pd.Timedelta(days=n)).strftime(
        "%Y-%m-%d"
    )


def _day_after_last_charge() -> pd.Timestamp:
    """Pin "today" one day past the newest ``_months_ago(0)`` charge.

    Every status verdict is measured against a reference day, and the
    ``new`` cut-off (age of the first charge vs. three periods) lands exactly
    on a month boundary for a four-month history. Pinning the reference makes
    the verdict independent of which month the suite happens to run in.
    """
    return pd.Timestamp(_months_ago(0)) + pd.Timedelta(days=1)


class TestRecurringDetection:
    """Tests for RecurringService.get_recurring."""

    def test_empty_db(self, db_session):
        """No transactions yields an empty, well-shaped result."""
        result = RecurringService(db_session).get_recurring()
        assert result == {
            "items": [],
            "total_monthly": 0.0,
            "pending_monthly": 0.0,
            "pending_count": 0,
            "confirmed_count": 0,
            "dismissed_count": 0,
        }

    def test_detects_monthly_subscription(self, db_session):
        """A charge repeating monthly across 5 months is detected as monthly."""
        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
        db_session.commit()

        result = RecurringService(db_session).get_recurring()
        assert len(result["items"]) == 1
        item = result["items"][0]
        assert item["cadence"] == "monthly"
        assert item["amount"] == 45.0
        assert item["occurrences"] == 5
        assert item["monthly_equivalent"] == 45.0
        # Undecided candidates are not in the confirmed total.
        assert item["confirmation"] == "pending"
        assert result["total_monthly"] == 0.0
        assert result["pending_monthly"] == 45.0
        assert result["pending_count"] == 1
        assert result["confirmed_count"] == 0

    def test_ignores_one_off_charges(self, db_session):
        """Charges that appear fewer than three times are not recurring."""
        _add_charge(db_session, "RANDOM SHOP", -120.0, _months_ago(1))
        _add_charge(db_session, "ANOTHER SHOP", -80.0, _months_ago(2))
        db_session.commit()

        result = RecurringService(db_session).get_recurring()
        assert result["items"] == []

    def test_flags_new_subscription(self, db_session):
        """A subscription that only started recently is flagged ``new``."""
        for n in range(3):  # months 0,1,2 → first occurrence ~2 months ago
            _add_charge(db_session, "SPOTIFY AB", -20.0, _months_ago(n))
        db_session.commit()

        item = RecurringService(db_session).get_recurring()["items"][0]
        assert item["status"] == "new"

    def test_flags_price_increase(self, db_session):
        """A latest charge well above the prior median is flagged price_changed."""
        # Four contiguous months at 30 put the first charge well past the
        # "new" window (three periods), so the verdict is about the price.
        for n in range(4, 0, -1):
            _add_charge(db_session, "GYM CLUB", -30.0, _months_ago(n))
        _add_charge(db_session, "GYM CLUB", -45.0, _months_ago(0))  # latest hiked
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )["items"][0]
        assert item["status"] == "price_changed"
        assert item["price_change"] == 15.0
        assert item["occurrences"] == 5

    def test_flags_price_decrease(self, db_session):
        """A latest charge well below the prior median is flagged too, signed down.

        A cheaper renewal is still a change the insights engine surfaces, and
        the signed ``price_change`` is what tells the two apart.
        """
        for n in range(4, 0, -1):
            _add_charge(db_session, "GYM CLUB", -30.0, _months_ago(n))
        _add_charge(db_session, "GYM CLUB", -20.0, _months_ago(0))
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )["items"][0]
        assert item["status"] == "price_changed"
        assert item["price_change"] == -10.0
        assert item["last_amount"] == 20.0

    def test_detects_quarterly_subscription(self, db_session):
        """Charges ~91 days apart are quarterly, and prorated to a monthly cost."""
        for n in range(4):
            _add_charge(db_session, "CLOUD BACKUP", -300.0, _days_ago(n * 91))
        db_session.commit()

        result = RecurringService(db_session).get_recurring(
            today=pd.Timestamp.today().normalize()
        )
        item = result["items"][0]
        assert item["cadence"] == "quarterly"
        assert item["period_days"] == 91
        assert item["occurrences"] == 4
        assert item["monthly_equivalent"] == round(300.0 * 30 / 91, 2)
        assert item["next_expected_date"] == _days_ago(-91)

    def test_detects_annual_subscription(self, db_session):
        """Charges a year apart are annual, and count as a twelfth of a month each.

        ``new`` is relative to the cadence — three periods of an annual
        charge is three years — so a two-year-old annual renewal is still
        reported as new rather than active.
        """
        for n in range(3):
            _add_charge(db_session, "DOMAIN RENEWAL", -120.0, _days_ago(n * 365))
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=pd.Timestamp.today().normalize()
        )["items"][0]
        assert item["cadence"] == "annual"
        assert item["period_days"] == 365
        assert item["monthly_equivalent"] == round(120.0 * 30 / 365, 2)
        assert item["status"] == "new"
        assert item["next_expected_date"] == _days_ago(-365)

    def test_flags_ended_subscription_and_drops_it_from_the_total(self, db_session):
        """A monthly charge overdue by more than 1.5 periods is ``ended``.

        An ended subscription is still reported (the user may want to know it
        stopped) but must not inflate the committed monthly spend.
        """
        for n in range(6, 2, -1):
            _add_charge(db_session, "OLD MAGAZINE", -25.0, _months_ago(n))
        db_session.commit()

        result = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )
        item = result["items"][0]
        assert item["status"] == "ended"
        assert item["cadence"] == "monthly"
        assert result["total_monthly"] == 0.0

    def test_same_merchant_on_two_accounts_is_one_item(self, db_session):
        """Grouping is by merchant, not by card: both cards' charges net per day.

        The same subscription billed to two cards on the same day is one
        commitment costing the sum of the two charges; splitting it per
        account would report two half-price subscriptions instead.
        """
        for n in range(5):
            date = _months_ago(n)
            _add_charge(db_session, "NEWS DAILY", -20.0, date, account_name="card-1")
            _add_charge(db_session, "NEWS DAILY", -30.0, date, account_name="card-2")
        db_session.commit()

        result = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )
        assert len(result["items"]) == 1
        item = result["items"][0]
        assert item["amount"] == 50.0
        assert item["occurrences"] == 5
        assert item["cadence"] == "monthly"

    def test_ignores_variable_amount_merchant(self, db_session):
        """A merchant billed monthly but with wildly varying amounts (a grocery
        store, not a subscription) is rejected by the amount-stability gate."""
        amounts = [-50.0, -400.0, -80.0, -350.0, -120.0, -300.0]
        for n, amt in enumerate(amounts):
            _add_charge(db_session, "MEGA MARKET", amt, _months_ago(n), category="Food")
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_ignores_irregular_cadence_merchant(self, db_session):
        """A merchant with a stable amount but irregular gaps (whose median
        still lands near a cadence) is rejected by the interval-regularity gate."""
        base = pd.Timestamp.today().normalize() - pd.DateOffset(months=8)
        # Gaps of 5, 55, 5, 55 days → median 30 (looks monthly) but very spread.
        for off in [0, 5, 60, 65, 120]:
            d = (base + pd.Timedelta(days=off)).strftime("%Y-%m-%d")
            _add_charge(db_session, "CORNER SHOP", -100.0, d, category="Food")
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_same_day_refund_nets_the_charge(self, db_session):
        """A same-day partial refund reduces the detected charge magnitude."""
        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM", -50.0, _months_ago(n))
        # Latest month also gets a same-day, same-merchant +15 refund → nets to -35.
        _add_charge(db_session, "NETFLIX.COM", 15.0, _months_ago(0))
        db_session.commit()

        item = RecurringService(db_session).get_recurring()["items"][0]
        assert item["last_amount"] == 35.0  # 50 charge − 15 same-day refund

    def test_fully_refunded_day_drops_occurrence(self, db_session):
        """A fully-refunded charge day is not counted as a recurring hit."""
        for n in range(3):
            _add_charge(db_session, "GYM CLUB", -30.0, _months_ago(n))
        # Fully refund the middle month on the same day, same merchant → nets to 0.
        _add_charge(db_session, "GYM CLUB", 30.0, _months_ago(1))
        db_session.commit()

        # Only 2 net-charge days remain → below the 3-occurrence threshold.
        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_excludes_project_budget_categories(self, db_session):
        """Transactions in a project-budget category are not treated as recurring."""
        from backend.constants.budget import PERIOD_PROJECT
        from backend.models.budget import BudgetRule

        db_session.add(
            BudgetRule(
                name="Home Renovation",
                category="Home Renovation",
                amount=50000,
                period_type=PERIOD_PROJECT,
            )
        )
        for n in range(4):
            _add_charge(db_session, "PAINTER", -2500.0, _months_ago(n), category="Home Renovation")
        db_session.commit()

        labels = [i["label"] for i in RecurringService(db_session).get_recurring()["items"]]
        assert "PAINTER" not in labels

    def test_excludes_non_expense_categories(self, db_session):
        """Recurring salary/income-style rows are never treated as subscriptions."""
        for n in range(5):
            _add_charge(db_session, "MONTHLY SALARY", -100.0, _months_ago(n), category="Salary")
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []


class TestRecurringConfirmation:
    """Tests for the confirm / dismiss gate in front of detection."""

    @staticmethod
    def _seed_netflix(db_session):
        """Seed a clean five-month monthly subscription and return its key."""
        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
        db_session.commit()
        return RecurringService(db_session).get_recurring()["items"][0]["normalized"]

    def test_confirming_moves_it_into_the_total(self, db_session):
        """Confirming flips the verdict and adds the item to the monthly total."""
        norm = self._seed_netflix(db_session)
        service = RecurringService(db_session)

        service.set_decisions([{"normalized": norm, "decision": "confirmed"}])

        result = RecurringService(db_session).get_recurring()
        assert result["items"][0]["confirmation"] == "confirmed"
        assert result["total_monthly"] == 45.0
        assert result["pending_monthly"] == 0.0

    def test_confirmed_items_are_what_downstream_reads(self, db_session):
        """``get_confirmed_items`` is empty until the user confirms."""
        norm = self._seed_netflix(db_session)
        service = RecurringService(db_session)
        assert service.get_confirmed_items() == []

        service.set_decisions([{"normalized": norm, "decision": "confirmed"}])
        confirmed = RecurringService(db_session).get_confirmed_items()
        assert [item["normalized"] for item in confirmed] == [norm]

    def test_dismissed_candidate_is_hidden_by_default(self, db_session):
        """A dismissed charge drops out of the list but is still counted."""
        norm = self._seed_netflix(db_session)
        RecurringService(db_session).set_decisions(
            [{"normalized": norm, "decision": "dismissed"}]
        )

        result = RecurringService(db_session).get_recurring()
        assert result["items"] == []
        assert result["dismissed_count"] == 1

        with_dismissed = RecurringService(db_session).get_recurring(
            include_dismissed=True
        )
        assert with_dismissed["items"][0]["confirmation"] == "dismissed"

    def test_verdict_survives_new_charges(self, db_session):
        """A later charge on a confirmed merchant does not reopen the question."""
        norm = self._seed_netflix(db_session)
        RecurringService(db_session).set_decisions(
            [{"normalized": norm, "decision": "confirmed"}]
        )

        _add_charge(db_session, "NETFLIX.COM 9981", -45.0, _days_ago(1))
        db_session.commit()

        result = RecurringService(db_session).get_recurring()
        assert result["items"][0]["confirmation"] == "confirmed"
        assert result["pending_count"] == 0

    def test_pending_undoes_a_verdict(self, db_session):
        """Setting ``pending`` puts a decided candidate back up for review."""
        norm = self._seed_netflix(db_session)
        service = RecurringService(db_session)
        service.set_decisions([{"normalized": norm, "decision": "dismissed"}])
        service.set_decisions([{"normalized": norm, "decision": "pending"}])

        result = RecurringService(db_session).get_recurring()
        assert result["items"][0]["confirmation"] == "pending"
        assert result["dismissed_count"] == 0

    def test_bulk_decisions_confirm_everything_at_once(self, db_session):
        """``set_decisions`` stores a whole batch — the "confirm all" path."""
        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
            _add_charge(db_session, "SPOTIFY AB", -20.0, _months_ago(n))
        db_session.commit()

        service = RecurringService(db_session)
        keys = [item["normalized"] for item in service.get_recurring()["items"]]
        service.set_decisions(
            [{"normalized": key, "decision": "confirmed"} for key in keys]
        )

        result = RecurringService(db_session).get_recurring()
        assert result["confirmed_count"] == 2
        assert result["total_monthly"] == 65.0

    def test_a_rejected_batch_stores_nothing(self, db_session):
        """One bad key voids the whole batch — verdicts are all or nothing.

        A partially applied batch is worse than a rejected one: the card would
        report the failure while half its rows had silently moved.
        """
        norm = self._seed_netflix(db_session)
        service = RecurringService(db_session)

        with pytest.raises(ValidationException):
            service.set_decisions([
                {"normalized": norm, "decision": "confirmed"},
                {"normalized": norm, "decision": "maybe"},
            ])

        result = RecurringService(db_session).get_recurring()
        assert result["items"][0]["confirmation"] == "pending"

    def test_a_batch_can_mix_verdicts(self, db_session):
        """Confirm, dismiss and undo travel together in one call."""
        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
            _add_charge(db_session, "SPOTIFY AB", -20.0, _months_ago(n))
            _add_charge(db_session, "GYM MEMBERSHIP", -199.0, _months_ago(n))
        db_session.commit()

        service = RecurringService(db_session)
        keys = {
            item["label"]: item["normalized"]
            for item in service.get_recurring()["items"]
        }
        service.set_decisions(
            [{"normalized": keys["GYM MEMBERSHIP"], "decision": "dismissed"}]
        )

        service.set_decisions([
            {"normalized": keys["NETFLIX.COM 1234"], "decision": "confirmed"},
            {"normalized": keys["SPOTIFY AB"], "decision": "dismissed"},
            {"normalized": keys["GYM MEMBERSHIP"], "decision": "pending"},
        ])

        result = RecurringService(db_session).get_recurring(include_dismissed=True)
        verdicts = {i["label"]: i["confirmation"] for i in result["items"]}
        assert verdicts == {
            "NETFLIX.COM 1234": "confirmed",
            "SPOTIFY AB": "dismissed",
            "GYM MEMBERSHIP": "pending",
        }

    def test_a_verdict_outlives_the_detection_that_suggested_it(self, db_session):
        """A key detection does not produce *yet* is stored, not rejected.

        This is what keying a verdict by the normalized label is for. The
        browser's list can be minutes old, and detection shifts as charges
        land; rejecting a key that is momentarily absent turned that into a
        404, which the card showed as the verdict springing back to "needs
        review". The row simply waits until detection produces the key.
        """
        service = RecurringService(db_session)
        service.set_decisions([{"normalized": "netflix com", "decision": "confirmed"}])

        # Nothing to act on yet — the charges have not been seen.
        assert service.get_recurring()["items"] == []

        for n in range(5):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
        db_session.commit()

        result = RecurringService(db_session).get_recurring()
        assert result["items"][0]["confirmation"] == "confirmed"

    def test_a_blank_key_is_rejected(self, db_session):
        """A verdict still has to say what it applies to."""
        with pytest.raises(ValidationException):
            RecurringService(db_session).set_decisions(
                [{"normalized": "   ", "decision": "confirmed"}]
            )


def _from(base: str, offsets: list[int]) -> list[str]:
    """Return ``base`` shifted by each offset in days, as YYYY-MM-DD strings."""
    start = pd.Timestamp(base)
    return [(start + pd.Timedelta(days=o)).strftime("%Y-%m-%d") for o in offsets]


class TestCadenceMatching:
    """The cadence bands are tight and do not overlap."""

    def test_each_cadence_claims_its_own_period(self):
        """A gap at the centre of a band is matched to that band."""
        for name, days, _tolerance in recurring_detection.CADENCES:
            assert recurring_detection.match_cadence(days) == (name, days)

    def test_a_gap_between_two_bands_is_not_a_cadence(self):
        """38 and 45 days belong to nothing — they are not rounded to monthly.

        The old single ±35% tolerance stretched "monthly" from 19.5 to 40.5
        days, which is where most of the false positives lived.
        """
        assert recurring_detection.match_cadence(38) is None
        assert recurring_detection.match_cadence(45) is None
        assert recurring_detection.match_cadence(20) is None

    def test_sub_monthly_gaps_belong_to_no_band(self):
        """Nothing below a month is a billing cadence."""
        assert recurring_detection.match_cadence(7) is None
        assert recurring_detection.match_cadence(14) is None
        assert recurring_detection.match_cadence(24) is None

    def test_bimonthly_is_no_longer_swallowed_by_quarterly(self):
        """A two-month gap matches bimonthly, not quarterly."""
        assert recurring_detection.match_cadence(61) == ("bimonthly", 61)


class TestAnchorScore:
    """Charges are scored on how tightly they land on one billing day."""

    def test_a_fixed_day_of_month_scores_perfectly(self):
        """Every charge on the 12th anchors completely."""
        dates = pd.Series(pd.to_datetime(["2026-01-12", "2026-02-12", "2026-03-12"]))
        assert recurring_detection.anchor_score(dates) == 1.0

    def test_the_month_wrap_is_measured_circularly(self):
        """The 1st and the 30th are two days apart, not twenty-nine."""
        dates = pd.Series(pd.to_datetime(["2026-01-30", "2026-03-01", "2026-03-31"]))
        assert recurring_detection.anchor_score(dates) == 1.0

    def test_scattered_days_score_low(self):
        """Days spread across the month do not anchor."""
        dates = pd.Series(pd.to_datetime(["2026-01-03", "2026-02-14", "2026-03-27"]))
        assert recurring_detection.anchor_score(dates) < 0.7



class TestDetectStreams:
    """The pass over every merchant, on hand-built frames."""

    TODAY = pd.Timestamp("2026-06-20")

    @staticmethod
    def _frame(rows: list[tuple]) -> pd.DataFrame:
        """Build a frame from ``(date, description, amount)`` tuples."""
        frame = pd.DataFrame(rows, columns=["date", "description", "amount"])
        return frame.assign(category="Bills")

    def test_a_stream_is_found_among_merchants_that_are_not(self):
        """Neighbours with too few, irregular or refunded charges change nothing."""
        months = [f"2026-{month:02d}-05" for month in range(1, 7)]
        rows = [(day, "Aaa Cafe", -20.0) for day in ("2026-01-02", "2026-01-03")]
        rows += [
            (day, "Market", -80.0)
            for day in ("2026-01-02", "2026-01-04", "2026-03-20", "2026-04-02")
        ]
        rows += [(day, f"Netflix {i}", -50.0) for i, day in enumerate(months)]
        rows += [(day, "Netflixer", -30.0) for day in months]
        rows += [(day, "Netflixer", 30.0) for day in months]
        rows += [("2026-02-05", None, -50.0), ("2026-03-05", "1234", -50.0)]

        streams = recurring_detection.detect_streams(
            self._frame(rows), self.TODAY, recurring_detection.OUTFLOW
        )

        assert [(s["normalized"], s["occurrences"]) for s in streams] == [("netflix", 6)]
        assert streams[0]["first_date"] == "2026-01-05"
        assert streams[0]["last_date"] == "2026-06-05"
        assert streams[0]["amount"] == 50.0

    def test_rows_that_all_cancel_out_give_no_streams(self):
        """A history whose every charge was refunded the same day is empty."""
        rows = [("2026-01-05", "Gym", -99.0), ("2026-01-05", "Gym", 99.0)]
        for direction in (recurring_detection.OUTFLOW, recurring_detection.INFLOW):
            assert (
                recurring_detection.detect_streams(
                    self._frame(rows), self.TODAY, direction
                )
                == []
            )


class TestFalsePositivesRejected:
    """Patterns the loosened old criteria accepted and the new ones do not."""

    def test_scattered_gaps_around_a_monthly_median_are_rejected(self, db_session):
        """Gaps of 24 and 36 days around a monthly median are not a cadence.

        The old gate measured spread with a standard deviation and allowed
        anything under 0.5, which this clears comfortably at 0.18. The measured
        threshold — every real commitment in the demo history scores at most
        0.133 — rejects it.
        """
        for date in _from("2026-01-06", [0, 30, 54, 90, 114, 150]):
            _add_charge(db_session, "CORNER BAKERY", -60.0, date, category="Food")
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_a_38_day_rhythm_is_not_monthly(self, db_session):
        """A perfectly even 38-day gap matches no cadence at all."""
        for date in _from("2026-01-05", [0, 38, 76, 114, 152]):
            _add_charge(db_session, "HAIR SALON", -180.0, date)
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_a_sub_monthly_rhythm_is_not_a_cadence(self, db_session):
        """Nothing is genuinely billed weekly or fortnightly.

        Both sets of charges hold one weekday at one price and would satisfy
        every other gate; they are rejected because no cadence claims a gap
        that short.
        """
        for date in _from("2026-01-05", [0, 7, 14, 21, 28, 35, 42, 49]):
            _add_charge(db_session, "MONDAY COFFEE", -15.0, date, category="Food")
        for date in _from("2026-01-06", [0, 14, 28, 42, 56, 70]):
            _add_charge(db_session, "TUESDAY LUNCH", -60.0, date, category="Food")
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []

    def test_a_variable_amount_needs_more_sightings_than_a_fixed_one(self, db_session):
        """Three evenly spaced annual charges qualify only at a steady price.

        Three points are trivially "regular" whatever they cost, so a candidate
        whose amount carries no evidence has to show the schedule more times.
        A yearly back-to-school run and a yearly hotel booking got in as
        subscriptions exactly this way.
        """
        for n, amount in enumerate([-180.0, -260.0, -210.0]):
            _add_charge(db_session, "BACK TO SCHOOL", amount, _from("2024-08-20", [n * 365])[0])
        for date in _from("2024-09-04", [0, 365, 730]):
            _add_charge(db_session, "DOMAIN RENEWAL", -120.0, date)
        db_session.commit()

        labels = [
            item["label"]
            for item in RecurringService(db_session).get_recurring(
                today=pd.Timestamp("2026-09-10")
            )["items"]
        ]
        assert labels == ["DOMAIN RENEWAL"]

    def test_the_shortest_surviving_band_still_detects_a_commitment(self, db_session):
        """Monthly is now the floor, and three sightings of it are enough.

        Guards the removal of the sub-monthly bands against being read as
        "short histories are never recurring".
        """
        for date in _from("2026-01-05", [0, 30, 61]):
            _add_charge(db_session, "CLEANER", -800.0, date)
        db_session.commit()

        items = RecurringService(db_session).get_recurring(
            today=pd.Timestamp("2026-03-10")
        )["items"]
        assert [i["cadence"] for i in items] == ["monthly"]


class TestTruePositivesGained:
    """Real commitments the old criteria threw away."""

    def test_a_metered_utility_bill_is_detected(self, db_session):
        """A bill on the same day each month qualifies even as the amount swings.

        Electricity and water move with consumption, so they could never clear
        a fixed-price amount band. They earn their place with an exact schedule
        instead, and are reported as ``metered`` so the reviewer knows why.
        """
        amounts = [-300.0, -480.0, -250.0, -420.0, -310.0, -450.0]
        for n, amount in enumerate(amounts):
            _add_charge(
                db_session, "ELECTRIC CO", amount, _months_ago(5 - n), category="Home"
            )
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )["items"][0]
        assert item["cadence"] == "monthly"
        assert item["amount_kind"] == "metered"

    def test_a_bimonthly_bill_is_priced_per_two_months(self, db_session):
        """A 61-day bill is bimonthly, so its monthly cost is halved, not thirded.

        It used to land in the quarterly band, which understated what it costs
        per month by a third.
        """
        for date in _from("2026-01-08", [0, 61, 122, 183]):
            _add_charge(db_session, "WATER CORP", -240.0, date, category="Home")
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=pd.Timestamp("2026-07-10")
        )["items"][0]
        assert item["cadence"] == "bimonthly"
        assert item["period_days"] == 61
        assert item["monthly_equivalent"] == round(240.0 * 30 / 61, 2)

    def test_a_semiannual_charge_is_detected(self, db_session):
        """A half-yearly premium used to fall between the quarterly and annual bands."""
        for date in _from("2026-01-15", [0, 182, 364]):
            _add_charge(db_session, "CAR INSURANCE", -1800.0, date)
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=pd.Timestamp("2027-01-20")
        )["items"][0]
        assert item["cadence"] == "semiannual"
        assert item["period_days"] == 182

    def test_a_skipped_period_does_not_reject_the_charge(self, db_session):
        """One missed month is an outlying gap, and the spread measure is robust."""
        for date in _from("2026-01-09", [0, 30, 61, 122, 152, 183]):
            _add_charge(db_session, "MUSIC STREAM", -40.0, date)
        db_session.commit()

        item = RecurringService(db_session).get_recurring(
            today=pd.Timestamp("2026-07-15")
        )["items"][0]
        assert item["cadence"] == "monthly"
        assert item["occurrences"] == 6


class TestConfidence:
    """Every candidate carries how much evidence backs it."""

    def test_an_alternating_rhythm_is_ranked_down_not_dropped(self, db_session):
        """A strictly alternating 26/34-day rhythm scores below a steady one.

        The robust spread reads an alternating rhythm as *perfectly* regular —
        most gaps sit exactly on the median — so the interquartile term is what
        notices the split. A genuine payment can alternate, so this ranks the
        candidate down for the reviewer rather than discarding it.
        """
        for date in _from("2026-01-01", [0, 26, 60, 86, 120, 146]):
            _add_charge(db_session, "CORNER BAKERY", -60.0, date, category="Food")
        for date in _from("2026-01-03", [0, 30, 61, 91, 122, 152]):
            _add_charge(db_session, "STEADY CLUB", -60.0, date)
        db_session.commit()

        items = RecurringService(db_session).get_recurring(
            today=pd.Timestamp("2026-06-10")
        )["items"]
        scores = {item["label"]: item["confidence"] for item in items}
        assert scores["CORNER BAKERY"] < scores["STEADY CLUB"]

    def test_a_textbook_subscription_scores_high(self, db_session):
        """Same day, same amount, eight times over: near-total confidence."""
        for n in range(8):
            _add_charge(db_session, "NETFLIX.COM 1234", -45.0, _months_ago(n))
        db_session.commit()

        item = RecurringService(db_session).get_recurring()["items"][0]
        assert item["confidence"] >= 0.9
        assert item["amount_kind"] == "fixed"

    def test_thin_evidence_scores_lower_than_a_long_history(self, db_session):
        """Two identical patterns rank by how many times each has been seen.

        Confidence is what lets the review list put the obvious cases first
        instead of hiding the marginal ones outright.
        """
        for n in range(12):
            _add_charge(db_session, "LONG RUNNING", -45.0, _months_ago(n))
        for n in range(3):
            _add_charge(db_session, "JUST STARTED", -45.0, _months_ago(n))
        db_session.commit()

        items = RecurringService(db_session).get_recurring(
            today=_day_after_last_charge()
        )["items"]
        scores = {item["label"]: item["confidence"] for item in items}
        assert scores["JUST STARTED"] < scores["LONG RUNNING"]


@pytest.fixture(scope="module")
def recurring_template_db(tmp_path_factory):
    """Build the schema and seed one monthly subscription, once per module."""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from backend.models.base import Base

    path = tmp_path_factory.mktemp("recurring") / "template.db"
    engine = create_engine(f"sqlite:///{path}")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    for months in range(6):
        _add_charge(session, "NETFLIX", -49.9, _months_ago(months))
    session.commit()
    session.close()
    engine.dispose()
    return path


class TestDetectionIsCachedAcrossRequests:
    """Detection is the most expensive read in the app — it must run once.

    A dashboard load asks for it five times over four endpoints
    (`/analytics/recurring`, the forecast, the insights strip twice, the
    budget overview), each in its own request and its own session. The
    cross-request cache in ``backend/utils/data_cache.py`` collapses those
    into one pass; these pin the key it is stored under, because a key that
    ignored an argument would serve the wrong answer rather than merely a
    slow one.

    A file-backed database is required: in-memory ones are deliberately never
    cached (they have no file identity to version against).
    """

    @pytest.fixture
    def file_session(self, tmp_path, recurring_template_db):
        """A session on a private copy of the seeded template file."""
        import shutil

        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker

        from backend.utils import data_cache

        db_path = tmp_path / "recurring.db"
        shutil.copyfile(recurring_template_db, db_path)
        engine = create_engine(f"sqlite:///{db_path}")
        session = sessionmaker(bind=engine)()
        data_cache.clear()
        try:
            yield session
        finally:
            session.close()
            engine.dispose()
            data_cache.clear()

    @staticmethod
    def _counting_service(session, monkeypatch):
        """A service whose detection pass records each invocation."""
        service = RecurringService(session)
        calls: list[int] = []
        original = service._detect_recurring

        def spy(*args, **kwargs):
            calls.append(1)
            return original(*args, **kwargs)

        monkeypatch.setattr(service, "_detect_recurring", spy)
        return service, calls

    def test_repeat_calls_detect_once(self, file_session, monkeypatch):
        """The second and third asks are served from the cache."""
        service, calls = self._counting_service(file_session, monkeypatch)
        today = pd.Timestamp("2026-09-20")

        first = service.get_recurring(today)
        second = service.get_recurring(today)

        assert len(calls) == 1
        assert first == second

    def test_a_different_day_is_a_different_answer(self, file_session, monkeypatch):
        """`today` drives new/ended status, so it must be part of the key."""
        service, calls = self._counting_service(file_session, monkeypatch)

        service.get_recurring(pd.Timestamp("2026-09-20"))
        service.get_recurring(pd.Timestamp("2026-11-20"))

        assert len(calls) == 2

    def test_include_dismissed_is_part_of_the_key(self, file_session, monkeypatch):
        """Asking for dismissed candidates must not reuse the filtered list."""
        service, calls = self._counting_service(file_session, monkeypatch)
        today = pd.Timestamp("2026-09-20")

        service.get_recurring(today, include_dismissed=False)
        service.get_recurring(today, include_dismissed=True)

        assert len(calls) == 2

    def test_a_new_charge_invalidates_the_cache(self, file_session, monkeypatch):
        """A committed write must not leave a stale summary behind."""
        service, calls = self._counting_service(file_session, monkeypatch)
        today = pd.Timestamp("2026-09-20")
        service.get_recurring(today)

        _add_charge(file_session, "SPOTIFY", -21.9, _months_ago(0))
        file_session.commit()
        service.get_recurring(today)

        assert len(calls) == 2

    def test_storing_verdicts_runs_no_detection_at_all(self, file_session, monkeypatch):
        """Writing a verdict must not cost a detection pass.

        Verdicts used to be validated against a fresh detection, on a cache
        the previous verdict's own commit had just discarded — so every
        click paid for a full pass, seconds of it on a real database, purely
        to fill audit columns nothing reads and to reject keys the design
        exists to tolerate.
        """
        service, calls = self._counting_service(file_session, monkeypatch)
        today = pd.Timestamp("2026-09-20")
        for months in range(6):
            _add_charge(file_session, "SPOTIFY", -21.9, _months_ago(months))
            _add_charge(file_session, "GYM", -199.0, _months_ago(months))
        file_session.commit()
        keys = [i["normalized"] for i in service.get_recurring(today)["items"]]
        assert len(keys) == 3
        calls.clear()

        service.set_decisions(
            [{"normalized": key, "decision": "confirmed"} for key in keys]
        )

        assert calls == []
        assert service.get_recurring(today)["confirmed_count"] == 3

    def test_callers_cannot_corrupt_the_cached_summary(
        self, file_session, monkeypatch
    ):
        """One caller mutating its result must not poison the next one's."""
        service, _ = self._counting_service(file_session, monkeypatch)
        today = pd.Timestamp("2026-09-20")

        first = service.get_recurring(today)
        first["items"].clear()
        first["total_monthly"] = 999.0

        second = service.get_recurring(today)
        assert second["items"]
        assert second["total_monthly"] != 999.0


def _add_income(
    db_session, description, amount, date, category="Salary", tag=None,
):
    """Insert one bank deposit."""
    db_session.add(
        BankTransaction(
            id=f"{description}-{date}-{amount}",
            date=date,
            provider="leumi",
            account_name="Checking",
            description=description,
            amount=amount,
            category=category,
            tag=tag,
            source=Tables.BANK.value,
        )
    )


class TestRecurringIncomeDetection:
    """Tests for RecurringService.get_recurring_income."""

    def test_empty_db(self, db_session):
        """No transactions yields an empty, well-shaped result."""
        assert RecurringService(db_session).get_recurring_income() == {
            "items": [],
            "total_monthly": 0.0,
        }

    def test_a_steady_salary_is_a_stream(self, db_session):
        """A salary landing every month is detected with its median amount."""
        for n in range(6):
            _add_income(db_session, "MONTHLY SALARY", 12000.0, _months_ago(n))
        db_session.commit()

        items = RecurringService(db_session).get_recurring_income()["items"]

        assert len(items) == 1
        assert items[0]["cadence"] == "monthly"
        assert items[0]["amount"] == 12000.0
        assert items[0]["amount_kind"] == "fixed"

    def test_a_salary_that_swings_still_counts_at_its_low_end(self, db_session):
        """An income that varies past every amount band qualifies on schedule
        alone, and is planned around a low quantile rather than its median."""
        amounts = [4000.0, 6000.0, 18000.0, 9000.0, 5000.0, 21000.0, 7000.0]
        for n, amount in enumerate(reversed(amounts)):
            _add_income(
                db_session, "RESERVE DUTY ALLOWANCE", amount,
                _months_ago(len(amounts) - 1 - n),
            )
        db_session.commit()

        items = RecurringService(db_session).get_recurring_income()["items"]

        assert len(items) == 1
        assert items[0]["amount_kind"] == "variable"
        assert items[0]["expected_amount"] < items[0]["amount"]

    def test_a_reimbursement_linked_to_its_bill_is_not_a_stream(self, links_predating_tag_alignment, db_session):
        """Money back for a bill, linked as its refund, is not earnings.

        An employer repaying the monthly phone bill nets against the bill on
        every view, so the forecast must not plan it as income either.
        """
        refunds = PendingRefundsService(db_session)
        for n in range(6):
            bill = BankTransaction(
                id=f"phone-{n}", date=_months_ago(n), provider="leumi",
                account_name="Checking", description="PHONE BILL", amount=-150.0,
                category="Utilities", source=Tables.BANK.value,
            )
            repaid = BankTransaction(
                id=f"phone-back-{n}", date=_months_ago(n), provider="leumi",
                account_name="Checking", description="EMPLOYER PHONE REFUND",
                amount=150.0, category="Other Income", source=Tables.BANK.value,
            )
            db_session.add_all([bill, repaid])
            db_session.commit()
            pending = refunds.mark_as_pending_refund(
                source_type="transaction", source_id=bill.unique_id,
                source_table="banks", expected_amount=150.0,
            )
            refunds.link_refund(
                pending_refund_id=pending["id"],
                refund_transaction_id=repaid.unique_id,
                refund_source="banks", amount=150.0,
            )

        assert RecurringService(db_session).get_recurring_income()["items"] == []

    def test_a_windfall_is_not_a_stream(self, db_session):
        """Gifts banked on one day are one event, however many deposits it took."""
        for n in range(30):
            _add_income(
                db_session, f"WEDDING GIFT {n}", 5000.0, _months_ago(3),
                category="Other Income", tag="Wedding",
            )
        db_session.commit()

        assert RecurringService(db_session).get_recurring_income()["items"] == []

    def test_scattered_deposits_are_not_a_stream(self, db_session):
        """Money arriving at no particular rhythm has no cadence to project."""
        for days in (0, 9, 51, 58, 140, 155, 310):
            _add_income(
                db_session, "FREELANCE CLIENT", 3000.0, _days_ago(days),
                category="Other Income",
            )
        db_session.commit()

        assert RecurringService(db_session).get_recurring_income()["items"] == []

    def test_transfers_between_own_accounts_are_not_income(self, db_session):
        """``Ignore`` marks a move between the user's own accounts — the most
        metronomic thing in most histories, and no income at all."""
        for n in range(6):
            _add_income(
                db_session, "STANDING TRANSFER", 4000.0, _months_ago(n),
                category="Ignore",
            )
        db_session.commit()

        assert RecurringService(db_session).get_recurring_income()["items"] == []

    def test_expense_detection_ignores_income_streams(self, db_session):
        """A salary must never surface as a recurring charge."""
        for n in range(6):
            _add_income(db_session, "MONTHLY SALARY", 12000.0, _months_ago(n))
        db_session.commit()

        assert RecurringService(db_session).get_recurring()["items"] == []


class TestIncomeDueRemaining:
    """Tests for RecurringService.get_income_due_remaining."""

    def _seed_monthly_salary(self, db_session, day, amount=12000.0, months=6):
        """A salary paid on ``day`` of each of the last ``months`` months."""
        anchor = pd.Timestamp.today().normalize().replace(day=day)
        for n in range(1, months + 1):
            date = (anchor - pd.DateOffset(months=n)).strftime("%Y-%m-%d")
            _add_income(db_session, "MONTHLY SALARY", amount, date)
        db_session.commit()

    def test_a_salary_not_yet_paid_this_month_is_still_due(self, db_session):
        """Nothing banked from the stream yet means its whole amount is owed."""
        today = pd.Timestamp.today().normalize().replace(day=1) + pd.Timedelta(days=4)
        self._seed_monthly_salary(db_session, day=10)

        due = RecurringService(db_session).get_income_due_remaining(today=today)

        assert due["amount"] == 12000.0
        assert [i["label"] for i in due["items"]] == ["MONTHLY SALARY"]

    def test_a_salary_already_paid_this_month_owes_nothing(self, db_session):
        """Money in hand is in ``actual_income`` — counting it again doubles it."""
        today = pd.Timestamp.today().normalize().replace(day=1) + pd.Timedelta(days=20)
        self._seed_monthly_salary(db_session, day=10)
        _add_income(
            db_session, "MONTHLY SALARY", 12000.0,
            today.replace(day=10).strftime("%Y-%m-%d"),
        )
        db_session.commit()

        due = RecurringService(db_session).get_income_due_remaining(today=today)

        assert due["amount"] == 0.0
        assert due["items"] == []

    def test_a_part_paid_salary_owes_the_rest(self, db_session):
        """A stream that has paid half of what it usually does still owes half."""
        today = pd.Timestamp.today().normalize().replace(day=1) + pd.Timedelta(days=20)
        self._seed_monthly_salary(db_session, day=10)
        _add_income(
            db_session, "MONTHLY SALARY", 5000.0,
            today.replace(day=10).strftime("%Y-%m-%d"),
        )
        db_session.commit()

        assert RecurringService(db_session).get_income_due_remaining(
            today=today
        )["amount"] == 7000.0

    def test_a_stream_that_has_stopped_owes_nothing(self, db_session):
        """Past its cadence and gone quiet, an income is history, not a promise."""
        today = pd.Timestamp.today().normalize()
        for n in range(6, 12):
            date = (today - pd.DateOffset(months=n)).replace(day=10)
            _add_income(
                db_session, "OLD SALARY", 12000.0, date.strftime("%Y-%m-%d")
            )
        db_session.commit()

        assert RecurringService(db_session).get_income_due_remaining(
            today=today
        ) == {"amount": 0.0, "items": [], "has_streams": False}

    @pytest.mark.parametrize(
        ("days_since_last", "owed"),
        [(85, 5000.0), (45, 0.0)],
        ids=["due-later-this-month", "due-in-a-later-month"],
    )
    def test_a_quarterly_stream_only_counts_in_the_month_it_falls(
        self, db_session, days_since_last, owed
    ):
        """A longer cadence is read off its next expected date, not the calendar."""
        today = pd.Timestamp("2026-03-15")
        for n in range(4):
            date = today - pd.Timedelta(days=91 * n + days_since_last)
            _add_income(
                db_session, "QUARTERLY DIVIDEND", 5000.0,
                date.strftime("%Y-%m-%d"), category="Other Income",
            )
        db_session.commit()

        assert RecurringService(db_session).get_income_due_remaining(
            today=today
        )["amount"] == owed


class TestCurrentAmount:
    """The reported amount follows the price instead of the all-time median."""

    TODAY = pd.Timestamp("2026-12-26")

    def _seed(self, db_session, amounts):
        """Charge one merchant monthly on the 5th, ending December 2026."""
        months = pd.date_range(end="2026-12-05", periods=len(amounts), freq="MS")
        for month, amount in zip(months, amounts, strict=True):
            _add_charge(
                db_session, "PARKING APP", -amount, month.strftime("%Y-%m-05")
            )
        db_session.commit()

    def _item(self, db_session):
        """Return the single detected item."""
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        assert len(items) == 1
        return items[0]

    def test_an_old_price_does_not_outvote_the_current_one(self, db_session):
        """Two years at 200 then half a year at 280 reads as 280, and is no news."""
        self._seed(db_session, [200.0] * 24 + [280.0] * 6)
        item = self._item(db_session)
        assert item["amount"] == 280.0
        assert item["monthly_equivalent"] == 280.0
        assert item["status"] == "active"
        assert item["price_change"] == 0.0

    def test_a_rise_shows_on_its_first_charge(self, db_session):
        """The first bill at a new price moves the amount and flags the change."""
        self._seed(db_session, [100.0] * 10 + [120.0])
        item = self._item(db_session)
        assert item["amount"] == 120.0
        assert item["price_change"] == 20.0

    def test_a_double_bill_is_not_a_new_price(self, db_session):
        """One charge at twice the price leaves the reported amount alone."""
        self._seed(db_session, [230.0] * 10 + [460.0])
        assert self._item(db_session)["amount"] == 230.0

    def test_a_metered_bill_reads_its_latest_charges(self, db_session):
        """A swinging bill reports the median of its last three charges."""
        self._seed(db_session, [300.0, 480.0, 250.0, 420.0, 310.0, 450.0])
        item = self._item(db_session)
        assert item["amount_kind"] == "metered"
        assert item["amount"] == 420.0

    def test_a_charge_that_changed_price_is_still_detected(self, db_session):
        """A long run at 40 does not hide the same charge now steady at 65."""
        self._seed(db_session, [40.0] * 12 + [90.0] * 6 + [65.0] * 6)
        item = self._item(db_session)
        assert item["amount_kind"] == "fixed"
        assert item["amount"] == 65.0


class TestSeveralSubscriptionsUnderOneMerchant:
    """A merchant billing several subscriptions is split by price."""

    TODAY = pd.Timestamp("2026-12-26")

    def _charge(self, db_session, amount, date, tag=None):
        """Insert one charge of the shared merchant."""
        db_session.add(
            CreditCardTransaction(
                id=f"apple-{date}-{amount}",
                date=date,
                provider="isracard",
                account_name="card-1",
                description="APPLE COM BILL",
                amount=-amount,
                category="Subscriptions",
                tag=tag,
                source=Tables.CREDIT_CARD.value,
            )
        )

    def _seed(self, db_session, last_music=21.9):
        """Seed a year of music on the 13th and storage on the 22nd."""
        for month in range(1, 13):
            music = last_music if month == 12 else 21.9
            self._charge(db_session, music, f"2026-{month:02d}-13", "Apple Music")
            self._charge(db_session, 39.9, f"2026-{month:02d}-22", "Icloud Storage")
        db_session.commit()

    def test_each_subscription_is_its_own_item(self, db_session):
        """Interleaved charges come back as two monthly items named by tag."""
        self._seed(db_session)
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        assert [(i["label"], i["amount"], i["cadence"]) for i in items] == [
            ("APPLE COM BILL · Icloud Storage", 39.9, "monthly"),
            ("APPLE COM BILL · Apple Music", 21.9, "monthly"),
        ]

    def test_a_verdict_survives_a_price_rise(self, db_session):
        """The key does not follow the price, so a dearer charge keeps it."""
        self._seed(db_session, last_music=23.9)
        service = RecurringService(db_session)
        service.set_decisions(
            [{"normalized": "apple com bill", "decision": "confirmed"}]
        )
        confirmed = service.get_confirmed_items(today=self.TODAY)
        assert [i["amount"] for i in confirmed] == [23.9]

    def test_a_few_one_off_purchases_do_not_hide_them(self, db_session):
        """Two app purchases beside the subscriptions leave both detected."""
        self._seed(db_session)
        self._charge(db_session, 9.9, "2026-03-02")
        self._charge(db_session, 120.0, "2026-08-19")
        db_session.commit()
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        assert len(items) == 2

    def test_shopping_with_one_repeated_price_is_not_split(self, db_session):
        """A monthly-looking price among many baskets explains too little."""
        for month in range(1, 13):
            self._charge(db_session, 50.0, f"2026-{month:02d}-10")
            self._charge(db_session, 80.0 + month * 20, f"2026-{month:02d}-03")
            self._charge(db_session, 400.0 + month * 70, f"2026-{month:02d}-19")
        db_session.commit()
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        assert items == []

    def test_matcher_tells_the_charges_apart(self, db_session):
        """Each charge finds its own item, and a one-off purchase finds none."""
        self._seed(db_session)
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        match = recurring_detection.charge_matcher(items)
        assert match("APPLE COM BILL", -21.9) == "apple com bill"
        assert match("APPLE COM BILL", -39.9) == "apple com bill @39.90"
        assert match("APPLE COM BILL", -120.0) is None
        assert match("NETFLIX", -39.9) is None

    def _confirmed(self, db_session, today):
        """Return ``{key: item}`` of what is confirmed on a day."""
        items = RecurringService(db_session).get_confirmed_items(
            today=pd.Timestamp(today)
        )
        return {i["normalized"]: i for i in items}

    def test_a_rise_past_the_price_band_is_asked_about(self, db_session):
        """A sibling's jump of over 15% stays on its item, bill after bill."""
        self._seed(db_session, last_music=27.9)
        service = RecurringService(db_session)
        service.set_decisions(
            [{"normalized": "apple com bill", "decision": "confirmed"}]
        )
        item = self._confirmed(db_session, "2026-12-26")["apple com bill"]
        assert item["needs_price_answer"] is True
        assert (item["previous_amount"], item["amount"]) == (21.9, 27.9)
        for month in (1, 2, 3):
            self._charge(db_session, 27.9, f"2027-{month:02d}-13", "Apple Music")
            self._charge(db_session, 39.9, f"2027-{month:02d}-22", "Icloud Storage")
            db_session.commit()
            item = self._confirmed(db_session, f"2027-{month:02d}-26")["apple com bill"]
            assert item["amount"] == 27.9
            assert item["status"] != "ended"

    def test_a_price_landing_between_two_siblings_merges_neither(self, db_session):
        """A new price near both old ones belongs to the one it replaced."""
        for month in range(1, 13):
            self._charge(
                db_session, 21.9 if month < 9 else 24.9, f"2026-{month:02d}-05"
            )
            self._charge(db_session, 27.9, f"2026-{month:02d}-18")
        db_session.commit()
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        assert {i["normalized"]: i["amount"] for i in items} == {
            "apple com bill": 24.9,
            "apple com bill @27.90": 27.9,
        }

    def test_a_second_subscription_leaves_the_first_confirmed(self, db_session):
        """Another one starting is neither a price rise nor a lost verdict."""
        for month in range(1, 13):
            self._charge(db_session, 21.9, f"2026-{month:02d}-05")
        db_session.commit()
        service = RecurringService(db_session)
        service.set_decisions(
            [{"normalized": "apple com bill", "decision": "confirmed"}]
        )
        for month in range(1, 9):
            self._charge(db_session, 21.9, f"2027-{month:02d}-05")
            self._charge(db_session, 39.9, f"2027-{month:02d}-20")
            db_session.commit()
            today = pd.Timestamp(f"2027-{month:02d}-21")
            item = self._confirmed(db_session, today)["apple com bill"]
            assert item["amount"] == 21.9
            assert item["needs_price_answer"] is False
            keys = {i["normalized"] for i in service.get_recurring(today)["items"]}
            assert ("apple com bill @39.90" in keys) == (month >= 3)

    def test_whole_merchant_items_match_any_amount(self):
        """An item without an amount range owns every charge of its merchant."""
        match = recurring_detection.charge_matcher([{"normalized": "gym club"}])
        assert match("GYM CLUB 12", -30.0) == "gym club"
        assert match("GYM CLUB 12", -300.0) == "gym club"


class TestPriceDecisions:
    """The user says whether a changed price is there to stay."""

    KEY = "phone plan"

    def _seed(self, db_session, amounts):
        """Charge a confirmed plan monthly on the 5th from January 2026."""
        for month, amount in enumerate(amounts, start=1):
            _add_charge(db_session, "PHONE PLAN", -amount, f"2026-{month:02d}-05")
        db_session.commit()
        RecurringService(db_session).set_decisions(
            [{"normalized": self.KEY, "decision": "confirmed"}]
        )

    def _item(self, db_session, month):
        """Return the item as it reads on the 6th of a month."""
        summary = RecurringService(db_session).get_recurring(
            today=pd.Timestamp(f"2026-{month:02d}-06")
        )
        return summary["items"][0]

    def _answer(self, db_session, item, decision):
        """Answer the question an item is asking."""
        RecurringService(db_session).set_price_decision(
            item["normalized"],
            decision,
            pd.Timestamp(item["last_date"]).date(),
            item["last_amount"],
            item["previous_amount"],
        )

    def test_the_first_changed_bill_asks(self, db_session):
        """One bill at a new price is enough to raise the question."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        item = self._item(db_session, 8)
        assert item["needs_price_answer"] is True
        assert (item["previous_amount"], item["last_amount"]) == (40.0, 70.0)

    def test_an_unconfirmed_charge_never_asks(self, db_session):
        """A candidate still in review has a different question open."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        RecurringService(db_session).set_decisions(
            [{"normalized": self.KEY, "decision": "pending"}]
        )
        assert self._item(db_session, 8)["needs_price_answer"] is False

    def test_a_new_price_applies_at_once_and_is_asked_once(self, db_session):
        """Accepting moves the amount now, and the next bill at it is no news."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        self._answer(db_session, self._item(db_session, 8), "new_price")
        item = self._item(db_session, 8)
        assert item["amount"] == item["monthly_equivalent"] == 70.0
        assert item["needs_price_answer"] is False

        _add_charge(db_session, "PHONE PLAN", -70.0, "2026-09-05")
        db_session.commit()
        item = self._item(db_session, 9)
        assert item["amount"] == 70.0
        assert item["needs_price_answer"] is False

    def test_falling_back_from_an_accepted_price_asks_again(self, db_session):
        """An accepted price is what later bills are compared with."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        self._answer(db_session, self._item(db_session, 8), "new_price")
        _add_charge(db_session, "PHONE PLAN", -40.0, "2026-09-05")
        db_session.commit()
        item = self._item(db_session, 9)
        assert item["needs_price_answer"] is True
        assert item["previous_amount"] == 70.0

    def test_a_one_off_keeps_the_previous_price(self, db_session):
        """A one-time amount changes nothing, and a second one asks again."""
        self._seed(db_session, [40.0] * 7 + [50.0])
        self._answer(db_session, self._item(db_session, 8), "one_off")
        item = self._item(db_session, 8)
        assert item["amount"] == 40.0
        assert item["needs_price_answer"] is False

        _add_charge(db_session, "PHONE PLAN", -50.0, "2026-09-05")
        db_session.commit()
        assert self._item(db_session, 9)["needs_price_answer"] is True

    def test_a_one_off_after_an_accepted_price_goes_back_to_it(self, db_session):
        """The price shown when answering stands, not detection's own median."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        self._answer(db_session, self._item(db_session, 8), "new_price")
        _add_charge(db_session, "PHONE PLAN", -50.0, "2026-09-05")
        db_session.commit()
        item = self._item(db_session, 9)
        assert (item["previous_amount"], item["last_amount"]) == (70.0, 50.0)
        self._answer(db_session, item, "one_off")
        assert self._item(db_session, 9)["amount"] == 70.0

        _add_charge(db_session, "PHONE PLAN", -70.0, "2026-10-05")
        db_session.commit()
        item = self._item(db_session, 10)
        assert item["amount"] == 70.0
        assert item["needs_price_answer"] is False

    @pytest.mark.parametrize("before", [2, 3, 4, 7])
    @pytest.mark.parametrize("price", [60.0, 65.0, 70.0])
    def test_an_accepted_rise_keeps_the_verdict(self, db_session, before, price):
        """Whatever the history, no later bill splits or drops the charge."""
        self._seed(db_session, [40.0] * before)
        for month in range(before + 1, before + 6):
            _add_charge(db_session, "PHONE PLAN", -price, f"2026-{month:02d}-05")
            db_session.commit()
            summary = RecurringService(db_session).get_recurring(
                today=pd.Timestamp(f"2026-{month:02d}-06")
            )
            (item,) = summary["items"]
            assert item["normalized"] == self.KEY
            assert item["confirmation"] == "confirmed"
            if month == before + 1:
                assert item["needs_price_answer"] is True
                self._answer(db_session, item, "new_price")
            else:
                assert item["needs_price_answer"] is False
                assert summary["total_monthly"] == price

    def test_a_small_rise_on_a_new_charge_asks_too(self, db_session):
        """A charge still counted as new is asked about like any other."""
        self._seed(db_session, [5000.0, 5000.0, 5600.0])
        item = self._item(db_session, 3)
        assert item["status"] == "new"
        assert item["needs_price_answer"] is True

    def test_a_bad_answer_is_refused(self, db_session):
        """An unknown answer is a validation error."""
        self._seed(db_session, [40.0] * 7 + [70.0])
        with pytest.raises(ValidationException):
            self._answer(db_session, self._item(db_session, 8), "maybe")


class TestTwoInARow:
    """Two matching charges a month apart are suggested, not waited out."""

    TODAY = pd.Timestamp("2026-12-26")

    def _items(self, db_session, today=TODAY):
        """Return the detected items."""
        return RecurringService(db_session).get_recurring(today=today)["items"]

    def test_a_new_rent_is_suggested_on_its_second_month(self, db_session):
        """Same amount and day, two months running, is up for review."""
        _add_charge(db_session, "NEW LANDLORD", -5000.0, "2026-11-05")
        _add_charge(db_session, "NEW LANDLORD", -5000.0, "2026-12-05")
        db_session.commit()
        (item,) = self._items(db_session)
        assert item["confirmation"] == "pending"
        assert (item["amount"], item["cadence"]) == (5000.0, "monthly")
        assert item["confidence"] == recurring_detection.PAIR_CONFIDENCE

    @pytest.mark.parametrize(
        ("amount", "date"),
        [(-4700.0, "2026-12-05"), (-5000.0, "2026-12-10"), (-5000.0, "2026-11-25")],
    )
    def test_a_loose_match_is_not_suggested(self, db_session, amount, date):
        """Another amount or another day of the month is no evidence."""
        _add_charge(db_session, "NEW LANDLORD", -5000.0, "2026-11-05")
        _add_charge(db_session, "NEW LANDLORD", amount, date)
        db_session.commit()
        assert self._items(db_session) == []

    def test_a_pair_that_never_came_again_is_dropped(self, db_session):
        """An old coincidence is not listed as a charge that ended."""
        _add_charge(db_session, "SHOP", -100.0, "2026-05-10")
        _add_charge(db_session, "SHOP", -100.0, "2026-06-10")
        db_session.commit()
        assert self._items(db_session) == []


class TestPaybacks:
    """Money that comes back every month against an expense."""

    TODAY = pd.Timestamp("2026-12-26")

    def _seed(self, db_session):
        """Seed two months of rent and the flatmate's half of it."""
        for day in ("2026-11-05", "2026-12-05"):
            _add_charge(db_session, "LANDLORD", -5000.0, day, category="Household")
            _add_charge(db_session, "FLATMATE", 2000.0, day, category="Household")
        db_session.commit()

    def test_a_payback_is_an_item_that_nets_the_total(self, db_session):
        """Confirming both leaves only the user's own share as monthly cost."""
        self._seed(db_session)
        service = RecurringService(db_session)
        items = service.get_recurring(today=self.TODAY)["items"]
        assert {i["label"]: i["is_payback"] for i in items} == {
            "LANDLORD": False,
            "FLATMATE": True,
        }
        service.set_decisions(
            [{"normalized": i["normalized"], "decision": "confirmed"} for i in items]
        )
        assert service.get_recurring(today=self.TODAY)["total_monthly"] == 3000.0

    def test_untagged_income_is_not_a_payback(self, db_session):
        """Two equal deposits nobody tagged are not somebody's share."""
        for day in ("2026-11-01", "2026-12-01"):
            _add_charge(db_session, "NEW JOB", 9000.0, day, category=None)
        db_session.commit()
        assert (
            RecurringService(db_session).get_recurring(today=self.TODAY)["items"] == []
        )

    def test_an_awaited_refund_is_summed_by_category(self, db_session):
        """What a payback must not count twice is read off the open refunds."""
        self._seed(db_session)
        rent = (
            db_session.query(CreditCardTransaction)
            .filter_by(description="LANDLORD", date="2026-12-05")
            .one()
        )
        refunds = PendingRefundsService(db_session)
        refunds.mark_as_pending_refund(
            source_type="transaction",
            source_id=rent.unique_id,
            source_table=Tables.CREDIT_CARD.value,
            expected_amount=2000.0,
        )
        assert refunds.awaited_by_category("2026-12-01") == {"Household": 2000.0}
        assert refunds.awaited_by_category("2027-01-01") == {}

    def test_what_waits_for_review_is_a_cost(self, db_session):
        """A pending payback does not lower the cost of what is pending."""
        self._seed(db_session)
        summary = RecurringService(db_session).get_recurring(today=self.TODAY)
        assert summary["pending_monthly"] == 5000.0

    def test_matcher_reads_the_sign(self, db_session):
        """A payback owns money in, and leaves money out alone."""
        self._seed(db_session)
        items = RecurringService(db_session).get_recurring(today=self.TODAY)["items"]
        match = recurring_detection.charge_matcher(items)
        assert match("FLATMATE", 2000.0) == "flatmate @back"
        assert match("FLATMATE", -50.0) is None
        assert match("LANDLORD", -5000.0) == "landlord"
