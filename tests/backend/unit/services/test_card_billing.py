"""Tests for card billing days, their history, and the account paying each card."""

from datetime import date

import pandas as pd
import pytest

from backend.errors import EntityNotFoundException
from backend.models.transaction import BankTransaction, CreditCardTransaction
from backend.repositories.canceled_cards_repository import CanceledCardsRepository
from backend.services.card_billing import (
    BillingSchedule,
    billing_months,
    charge_date,
    is_business_day,
    issuer_key,
    nominal_billing_day,
)
from backend.services.card_billing_service import CardBillingService

ISRACARD_BILL = "חיוב מ-ישראכרט-דיירקט"
MAX_BILL = "מקס איט פיננסים"


class TestBusinessDays:
    """Banks charge on business days only."""

    def test_weekends_and_holidays_are_closed(self):
        """Friday, Saturday and Yom Kippur are closed; a Sunday is open."""
        assert not is_business_day(date(2026, 7, 10))
        assert not is_business_day(date(2026, 7, 11))
        assert not is_business_day(date(2025, 10, 2))
        assert is_business_day(date(2026, 7, 12))

    def test_a_short_month_bills_on_its_last_day(self):
        """A 31st-of-the-month card bills on 30 April."""
        assert charge_date(31, pd.Period("2026-04", "M")) == date(2026, 4, 30)


class TestBillingMonths:
    """A purchase lands on the first bill its cycle closes into."""

    def test_the_cycle_closes_two_days_before_the_billing_day(self):
        """For a 10th card, the 8th is this month's bill and the 9th next month's."""
        purchased = pd.to_datetime(pd.Series(["2026-05-08", "2026-05-09"]))

        assert billing_months(purchased, 10).astype(str).tolist() == ["2026-05", "2026-06"]

    def test_a_card_billing_on_the_2nd_bills_the_month_after(self):
        """Every purchase of May is on June's bill."""
        purchased = pd.to_datetime(pd.Series(["2026-05-01", "2026-05-31"]))

        assert billing_months(purchased, 2).astype(str).tolist() == ["2026-06", "2026-06"]


class TestNominalBillingDay:
    """A charge date is read back to the day the card meant."""

    def test_a_usual_day_is_itself(self):
        """A bill on the 10th is a 10th card."""
        assert nominal_billing_day(date(2026, 6, 10)) == 10

    def test_a_shifted_bill_is_read_back_past_closed_days(self):
        """Sunday the 12th after a Friday 10th is a 10th card."""
        assert nominal_billing_day(date(2026, 7, 12)) == 10

    def test_an_open_day_before_it_means_its_own_day(self):
        """Thursday 3 Sept 2026 with an open 2nd is a 3rd card."""
        assert nominal_billing_day(date(2026, 9, 3)) == 3

    def test_a_bank_posting_a_day_late_is_allowed(self):
        """The bank's record of the same bill may trail it by a day."""
        assert nominal_billing_day(date(2026, 9, 3), posting_lag=1) == 2


class TestIssuerKey:
    """Every spelling of one issuer's bills lands on one key."""

    def test_spellings_agree(self):
        """Prefix, dashes, card digits and reversed Hebrew fold together."""
        spellings = [
            ISRACARD_BILL,
            ISRACARD_BILL.removeprefix("חיוב מ-"),
            ISRACARD_BILL.replace("-", ""),
            "חיוב מ-" + ISRACARD_BILL.removeprefix("חיוב מ-")[::-1],
            "130099981560 " + ISRACARD_BILL.removeprefix("חיוב מ-"),
        ]
        assert len({issuer_key(s) for s in spellings}) == 1

    def test_final_letters_fold(self):
        """A reversed final mem matches its regular form."""
        assert issuer_key(MAX_BILL) == issuer_key(MAX_BILL[::-1])


def _frame(rows: list[dict]) -> pd.DataFrame:
    """Card and bill rows with defaults."""
    base = {
        "provider": "isracard",
        "account_name": "Card",
        "account_number": "1111",
        "source": "credit_card_transactions",
        "category": "Food",
        "description": "shop",
        "billing_date": None,
    }
    return pd.DataFrame([{**base, **row} for row in rows])


class TestScheduleHistory:
    """A card's billing day is kept month by month, as it reported it."""

    def test_a_change_of_billing_day_is_kept(self):
        """A card that moved from the 10th to the 2nd shows both runs."""
        df = _frame([
            {"date": "2026-01-05", "amount": -10.0, "billing_date": "2026-02-10"},
            {"date": "2026-02-05", "amount": -10.0, "billing_date": "2026-03-10"},
            {"date": "2026-03-05", "amount": -10.0, "billing_date": "2026-04-02"},
        ])
        schedule = BillingSchedule.from_frame(df)
        key = ("isracard", "Card", "1111")

        assert schedule.changes(key) == [
            {"day": 10, "from": "2026-02", "to": "2026-03"},
            {"day": 2, "from": "2026-04", "to": "2026-04"},
        ]
        assert schedule.day_for(key, pd.Period("2026-01", "M")) == (10, "reported")
        assert schedule.day_for(key, pd.Period("2026-08", "M")) == (2, "reported")


def _bills_and_card(card_amounts: list[float], bill_amounts: list[float]) -> pd.DataFrame:
    """Months of one card's purchases and one bank stream's bills."""
    rows = []
    for i, (spent, billed) in enumerate(zip(card_amounts, bill_amounts, strict=True)):
        rows.append({"date": f"2026-0{i + 1}-15", "amount": spent})
        rows.append({
            "date": f"2026-0{i + 2}-03",
            "amount": billed,
            "source": "bank_transactions",
            "category": "Credit Cards",
            "provider": "onezero",
            "account_name": "Main",
            "description": ISRACARD_BILL,
            "account_number": None,
        })
    return _frame(rows)


class TestPaidFrom:
    """A card is paired with the bank stream its totals follow."""

    def test_matching_totals_name_the_paying_account(self):
        """Bills within a quarter of the card's totals pair them."""
        df = _bills_and_card([-1000, -2000, -1500, -800], [-1010, -1990, -1480, -805])
        schedule = BillingSchedule.from_frame(df)
        key = ("isracard", "Card", "1111")

        assert schedule.paid_from[key][:2] == ("onezero", "Main")
        assert schedule.day_for(key, pd.Period("2026-08", "M")) == (2, "bills")

    def test_unrelated_bills_name_nobody(self):
        """Totals that do not follow the card leave it unpaired."""
        df = _bills_and_card([-1000, -2000, -1500, -800], [-5000, -90, -7000, -20])

        assert BillingSchedule.from_frame(df).paid_from == {}


class TestCardBillingService:
    """The per-login view the Data Sources page shows."""

    def test_lists_each_card_with_its_day_and_payer(self, db_session):
        """A reported billing date and matching bills both surface."""
        for month in range(1, 5):
            db_session.add(CreditCardTransaction(
                id=f"p{month}", date=f"2026-0{month}-15", provider="max",
                account_name="Visa", account_number="9999", amount=-500.0 * month,
                category="Food", source="credit_card_transactions",
                billing_date=f"2026-0{month + 1}-02" if month == 4 else None,
            ))
            db_session.add(BankTransaction(
                id=f"b{month}", date=f"2026-0{month + 1}-02", provider="leumi",
                account_name="Checking", amount=-500.0 * month, category="Credit Cards",
                description=MAX_BILL, source="bank_transactions",
            ))
        db_session.commit()

        result = CardBillingService(db_session).get_all(today=date(2026, 6, 20))

        assert result == [{
            "provider": "max",
            "account_name": "Visa",
            "cards": [{
                "account_number": "9999",
                "billing_day": 2,
                "billing_day_source": "reported",
                "next_billing_date": "2026-07-02",
                "changes": [{"day": 2, "from": "2026-05", "to": "2026-05"}],
                "paid_from": {"provider": "leumi", "account_name": "Checking"},
                "canceled": False,
            }],
        }]

    def test_an_old_card_is_left_out(self, db_session):
        """A card unused for half a year is no longer listed."""
        db_session.add(CreditCardTransaction(
            id="old", date="2025-01-15", provider="max", account_name="Visa",
            account_number="1", amount=-5.0, source="credit_card_transactions",
        ))
        db_session.commit()

        assert CardBillingService(db_session).get_all(today=date(2026, 6, 20)) == []

    @staticmethod
    def _add_cards(db_session, *numbers: str) -> None:
        """Put one purchase made today on each card of one login."""
        for number in numbers:
            db_session.add(CreditCardTransaction(
                id=number, date=date.today().isoformat(), provider="isracard",
                account_name="Home", account_number=number, amount=-5.0,
                source="credit_card_transactions",
            ))
        db_session.commit()

    @staticmethod
    def _canceled(service: CardBillingService) -> dict[str, bool]:
        """Map each listed card number to its canceled mark."""
        return {
            card["account_number"]: card["canceled"]
            for login in service.get_all() for card in login["cards"]
        }

    def test_canceling_marks_only_that_card_and_can_be_undone(self, db_session):
        """The login's other cards keep their state; marking twice is harmless."""
        self._add_cards(db_session, "0710", "4126")
        service = CardBillingService(db_session)

        service.set_canceled("isracard", "Home", "4126", True)
        service.set_canceled("isracard", "Home", "4126", True)
        assert self._canceled(service) == {"0710": False, "4126": True}

        service.set_canceled("isracard", "Home", "4126", False)
        assert self._canceled(service) == {"0710": False, "4126": False}

    def test_canceling_an_unknown_card_is_refused(self, db_session):
        """Only a card the page lists can be marked."""
        self._add_cards(db_session, "0710")

        with pytest.raises(EntityNotFoundException):
            CardBillingService(db_session).set_canceled("isracard", "Home", "9", True)

    def test_deleting_the_logins_data_forgets_its_marks(self, db_session):
        """A login connected afresh does not start with canceled cards."""
        repo = CanceledCardsRepository(db_session)
        repo.add("isracard", "Home", "4126")
        repo.add("isracard", "Other", "4126")

        repo.delete_for_account("isracard", "Home")

        assert repo.get_keys() == {("isracard", "Other", "4126")}


def _refund_frame(credit_amount: float, credit_account: str = "Main") -> pd.DataFrame:
    """Two card refunds on one day and a bank credit four days later."""
    return _frame([
        {"unique_id": 1, "date": "2026-08-13", "amount": 261.02},
        {"unique_id": 2, "date": "2026-08-13", "amount": 473.31},
        {"unique_id": 3, "date": "2026-08-01", "amount": -50.0},
        {
            "unique_id": 9,
            "date": "2026-08-17",
            "amount": credit_amount,
            "source": "bank_transactions",
            "category": "Credit Cards",
            "provider": "onezero",
            "account_name": credit_account,
            "account_number": None,
        },
    ])


class TestDirectRefunds:
    """A refund the issuer paid straight into the bank counts when it landed."""

    def test_refunds_adding_up_to_a_bank_credit_are_dated_by_it(self):
        """Two refunds summing to the credit take its date."""
        schedule = BillingSchedule.from_frame(_refund_frame(734.33))

        assert {uid: day.date() for uid, day in schedule.settled_directly.items()} == {
            "1": date(2026, 8, 17),
            "2": date(2026, 8, 17),
        }

    def test_a_credit_that_matches_no_refund_claims_nothing(self):
        """Refunds that do not add up to the credit stay on the bill."""
        assert BillingSchedule.from_frame(_refund_frame(100.00)).settled_directly == {}

    def test_a_day_of_foreign_currency_refunds_matches_its_transfer(self):
        """Many refunds repaid as one shekel transfer at another rate still pair."""
        refunds = [
            {"unique_id": i, "date": "2026-06-17", "amount": amount}
            for i, amount in enumerate([415.30, 319.42, 426.80, 401.55, 228.69], 1)
        ]
        df = _frame([
            *refunds,
            {
                "unique_id": 9,
                "date": "2026-06-18",
                "amount": 1820.0,
                "source": "bank_transactions",
                "category": "Credit Cards",
                "provider": "onezero",
                "account_name": "Main",
                "account_number": None,
            },
        ])

        matched = BillingSchedule.from_frame(df).settled_directly

        assert sorted(matched) == ["1", "2", "3", "4", "5"]


class TestImmediateCharges:
    """A purchase debited on its own, off the billing day, counts on that day."""

    @staticmethod
    def _frame_with(debits: list[tuple[str, float]]) -> pd.DataFrame:
        """A 10th-of-the-month card, a few purchases, and the bank's debits."""
        rows = [
            {"unique_id": 1, "date": "2026-04-13", "amount": -21.90},
            {"unique_id": 2, "date": "2026-04-22", "amount": -1913.97},
            {"unique_id": 3, "date": "2026-04-20", "amount": -300.00},
        ]
        for i, (day, amount) in enumerate(debits, 10):
            rows.append({
                "unique_id": i, "date": day, "amount": amount,
                "source": "bank_transactions", "category": "Credit Cards",
                "provider": "hapoalim", "account_name": "Shir",
                "description": "מסטרקרד", "account_number": None,
            })
        return _frame(rows)

    def test_exact_and_converted_debits_claim_their_purchases(self):
        """₪21.90 exactly, and a foreign purchase 5% off, are each matched."""
        df = self._frame_with([
            ("2026-03-10", -5000.0),
            ("2026-04-10", -5000.0),
            ("2026-04-14", -21.90),
            ("2026-04-24", -2017.03),
            ("2026-05-10", -300.0),
        ])

        settled = BillingSchedule.from_frame(df).settled_directly

        assert {uid: day.date() for uid, day in settled.items()} == {
            "1": date(2026, 4, 14),
            "2": date(2026, 4, 24),
        }

    def test_the_monthly_bill_claims_nothing(self):
        """A debit on the billing day is the bill, not an immediate charge."""
        df = self._frame_with([("2026-03-10", -5000.0), ("2026-04-10", -21.90)])

        assert BillingSchedule.from_frame(df).settled_directly == {}
