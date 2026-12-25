"""Tests for linking card purchases to the bank charges that paid them."""

from datetime import date

import pytest

from backend.models.transaction import BankTransaction, CreditCardTransaction
from backend.services.card_bill_linking_service import CardBillLinkingService
from backend.services.card_bill_links import (
    BankRow,
    CardRow,
    broken_links,
    match_history,
    match_reported,
)
from backend.services.card_billing import BillingSchedule

CARD = ("isracard", "Card", "1111")
OTHER_CARD = ("isracard", "Card", "2222")
STREAM = ("onezero", "Main", "issuer")


def _card(uid: int, day: str, amount: int, billed: str | None = None, card=CARD) -> CardRow:
    """One card row, amounts in agorot."""
    return CardRow(
        uid, card, date.fromisoformat(day), amount,
        date.fromisoformat(billed) if billed else None,
    )


def _bank(uid: int, day: str, amount: int, account: str = "Main") -> BankRow:
    """One bank-side card row, amounts in agorot."""
    return BankRow(uid, "onezero", account, "issuer", date.fromisoformat(day), amount)


@pytest.fixture
def schedule() -> BillingSchedule:
    """Both cards are paid from one account, on the 10th."""
    return BillingSchedule(
        paid_from={CARD: STREAM, OTHER_CARD: STREAM}, stream_days={STREAM: 10}
    )


class TestMatchReported:
    """Rows reporting a billing date are matched as whole bills."""

    def test_a_bill_adding_up_exactly_is_linked(self, schedule):
        """Every row of the date is linked, though the bank posted a day later."""
        cards = [
            _card(1, "2026-05-01", -1000, "2026-05-10"),
            _card(2, "2026-05-03", -2550, "2026-05-10"),
            _card(3, "2026-05-12", -700, "2026-06-10"),
        ]

        links = match_reported(cards, [_bank(9, "2026-05-11", -3550)], schedule)

        assert links == {1: 9, 2: 9}

    def test_a_bill_off_by_an_agora_is_not(self, schedule):
        """Nothing is linked to a charge the rows do not add up to."""
        cards = [_card(1, "2026-05-01", -1000, "2026-05-10")]

        assert match_reported(cards, [_bank(9, "2026-05-10", -1001)], schedule) == {}

    def test_two_charges_that_fit_leave_it_unlinked(self, schedule):
        """Two equal bank charges in reach are two answers, so none is taken."""
        cards = [_card(1, "2026-05-01", -1000, "2026-05-10")]
        bank = [_bank(8, "2026-05-10", -1000), _bank(9, "2026-05-11", -1000)]

        assert match_reported(cards, bank, schedule) == {}

    def test_two_cards_with_the_same_total_are_not_told_apart(self, schedule):
        """One charge two cards both explain is linked to neither."""
        cards = [
            _card(1, "2026-05-01", -1000, "2026-05-10"),
            _card(2, "2026-05-01", -1000, "2026-05-10", OTHER_CARD),
        ]

        assert match_reported(cards, [_bank(9, "2026-05-10", -1000)], schedule) == {}

    def test_another_accounts_charge_is_not_the_cards(self, schedule):
        """A charge in an account that does not pay the card is ignored."""
        cards = [_card(1, "2026-05-01", -1000, "2026-05-10")]
        bank = [_bank(9, "2026-05-10", -1000, account="Joint")]

        assert match_reported(cards, bank, schedule) == {}

    def test_a_charge_taken_on_its_own_leaves_the_rest_of_the_bill(self, schedule):
        """One purchase the bank took separately is linked to its own row."""
        cards = [
            _card(1, "2026-05-08", -2190, "2026-05-10"),
            _card(2, "2026-05-03", -5000, "2026-05-10"),
            _card(3, "2026-05-04", -400, "2026-05-10"),
        ]
        bank = [_bank(8, "2026-05-11", -2190), _bank(9, "2026-05-10", -5400)]

        assert match_reported(cards, bank, schedule) == {1: 8, 2: 9, 3: 9}


class TestMatchHistory:
    """Rows with no reported date are matched by their cycle, to the agora."""

    def test_a_plain_cycle_is_linked(self, schedule):
        """Purchases after last month's cutoff and up to this one make the bill."""
        cards = [
            _card(1, "2026-04-08", -100),
            _card(2, "2026-04-09", -1000),
            _card(3, "2026-05-08", -500),
            _card(4, "2026-05-09", -70),
        ]

        links = match_history(cards, [_bank(9, "2026-05-10", -1500)], schedule)

        assert links == {2: 9, 3: 9}

    def test_a_late_purchase_moves_to_the_next_bill(self, schedule):
        """A purchase near the cutoff left off one bill is found on the next."""
        cards = [
            _card(1, "2026-04-20", -1000),
            _card(2, "2026-05-07", -333),
            _card(3, "2026-05-20", -2000),
        ]
        bank = [_bank(8, "2026-05-10", -1000), _bank(9, "2026-06-10", -2333)]

        assert match_history(cards, bank, schedule) == {1: 8, 2: 9, 3: 9}

    def test_two_answers_are_no_answer(self, schedule):
        """When either of two purchases could have moved, nothing is linked."""
        cards = [
            _card(1, "2026-04-20", -1000),
            _card(2, "2026-05-06", -300),
            _card(3, "2026-05-07", -300),
        ]

        assert match_history(cards, [_bank(9, "2026-05-10", -1300)], schedule) == {}

    def test_a_bill_needing_three_moves_stays_unlinked(self, schedule):
        """More than two moved purchases would explain almost any amount."""
        cards = [_card(1, "2026-04-20", -1000)] + [
            _card(uid, f"2026-05-0{uid}", -(10**uid)) for uid in (2, 3, 4)
        ]

        assert match_history(cards, [_bank(9, "2026-05-10", -1000)], schedule) == {}

    def test_an_immediate_charge_is_linked_to_its_purchase(self, schedule):
        """A charge off the billing day takes the purchase of its amount."""
        cards = [_card(1, "2026-05-20", -2190), _card(2, "2026-05-21", -900)]

        assert match_history(cards, [_bank(9, "2026-05-23", -2190)], schedule) == {1: 9}

    def test_a_refund_paid_to_the_account_is_several_rows(self, schedule):
        """Two refunds sent as one transfer are both linked to it."""
        cards = [_card(1, "2026-08-13", 26102), _card(2, "2026-08-13", 47331)]

        links = match_history(cards, [_bank(9, "2026-08-16", 73433)], schedule)

        assert links == {1: 9, 2: 9}


class TestBrokenLinks:
    """A set that stopped adding up is dropped whole."""

    def test_only_the_set_that_no_longer_adds_up_is_dropped(self):
        """A lost row breaks its own set and leaves the other alone."""
        cards = [_card(1, "2026-05-01", -1000), _card(3, "2026-05-02", -70)]
        bank = [_bank(8, "2026-05-10", -1500), _bank(9, "2026-05-10", -70)]

        assert broken_links({1: 8, 3: 9}, cards, bank) == {1}

    def test_a_missing_bank_row_breaks_its_links(self):
        """A link to a deleted bank row is dropped."""
        assert broken_links({1: 8}, [_card(1, "2026-05-01", -1000)], []) == {1}


class TestCardBillLinkingService:
    """Links are stored on the card rows and kept true."""

    @pytest.fixture
    def bill(self, db_session) -> BankTransaction:
        """Two purchases reported on one bill, a third pending, and the bill."""
        for uid, amount, status in ((1, -10.1, "completed"), (2, -20.2, "completed"), (3, -5.0, "pending")):
            db_session.add(CreditCardTransaction(
                unique_id=uid, id=f"p{uid}", date="2026-05-01", provider="isracard",
                account_name="Card", account_number="1111", description="shop",
                amount=amount, status=status, billing_date="2026-05-10",
                source="credit_card_transactions",
            ))
        row = BankTransaction(
            id="b", date="2026-05-10", provider="onezero", account_name="Main",
            description="card bill", amount=-30.3, category="Credit Cards",
            source="bank_transactions", status="completed",
        )
        db_session.add(row)
        db_session.commit()
        return row

    @staticmethod
    def _stored(db_session) -> dict[int, int | None]:
        """Every card row's stored link."""
        db_session.expire_all()
        return {
            row.unique_id: row.paid_by_bank_id
            for row in db_session.query(CreditCardTransaction)
        }

    def test_a_sync_links_the_bill_once(self, db_session, bill):
        """Settled rows are linked, the pending one is not, and a rerun adds nothing."""
        service = CardBillLinkingService(db_session)

        assert service.link_new() == 2
        assert self._stored(db_session) == {1: bill.unique_id, 2: bill.unique_id, 3: None}
        assert service.link_new() == 0

    def test_a_changed_bill_drops_its_links(self, db_session, bill):
        """Links to a bank row that no longer adds up are cleared."""
        CardBillLinkingService(db_session).link_new()
        bill.amount = -40.0
        db_session.commit()

        CardBillLinkingService(db_session).link_new()

        assert self._stored(db_session) == {1: None, 2: None, 3: None}

    def test_an_untagged_bank_row_is_not_a_bill(self, db_session, bill):
        """Only bank rows tagged as card charges are candidates."""
        bill.category = None
        db_session.commit()

        assert CardBillLinkingService(db_session).link_new() == 0

    def test_a_past_purchase_waits_for_the_one_time_pass(self, db_session):
        """A row with no billing date is linked by the history pass only."""
        db_session.add(CreditCardTransaction(
            unique_id=1, id="p", date="2026-05-20", provider="isracard",
            account_name="Card", account_number="1111", description="shop",
            amount=-21.9, status="completed", source="credit_card_transactions",
        ))
        for uid, day, amount in ((7, "2026-05-10", -500.0), (8, "2026-06-10", -600.0), (9, "2026-05-23", -21.9)):
            db_session.add(BankTransaction(
                unique_id=uid, id=f"b{uid}", date=day, provider="onezero",
                account_name="Main", description="card bill", amount=amount,
                category="Credit Cards", source="bank_transactions", status="completed",
            ))
        db_session.commit()
        service = CardBillLinkingService(db_session)

        assert service.link_new() == 0
        assert service.link_history() == 1
        assert self._stored(db_session) == {1: 9}
