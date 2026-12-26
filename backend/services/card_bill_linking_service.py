"""Keep each card row linked to the bank charge that paid it.

The matching itself is in ``backend.services.card_bill_links``; this service
reads the rows, drops links that no longer add up, and stores the new ones.
"""

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.categories import CREDIT_CARDS
from backend.repositories.transactions.service_repositories import (
    BankRepository,
    CreditCardRepository,
)
from backend.services.card_bill_links import (
    BankRow,
    CardRow,
    Links,
    broken_links,
    match_history,
    match_reported,
)
from backend.services.card_billing import BillingSchedule, card_key, issuer_key


def _agorot(amount: float) -> int:
    """Return a shekel amount in whole agorot."""
    return round(float(amount) * 100)


class CardBillLinkingService:
    """Links card purchases and refunds to the bank rows that settled them."""

    def __init__(self, db: Session) -> None:
        """Initialize the service with a database session.

        Parameters
        ----------
        db : Session
            SQLAlchemy session.
        """
        self.card_repo = CreditCardRepository(db)
        self.bank_repo = BankRepository(db)

    def link_new(self) -> int:
        """Link rows whose card reported a billing date. Run after every sync.

        Returns
        -------
        int
            Card rows newly linked.
        """
        return self._link(include_history=False)

    def link_history(self) -> int:
        """Link past rows too, by their dates and amounts. Run once.

        Returns
        -------
        int
            Card rows newly linked.
        """
        return self._link(include_history=True)

    def _link(self, *, include_history: bool) -> int:
        """Drop links that no longer add up, then store the ones found."""
        cards_df = self.card_repo.get_table()
        bank_df = self.bank_repo.get_table()
        bank_df = bank_df[bank_df["category"] == CREDIT_CARDS]
        if cards_df.empty:
            return 0
        cards, stored = self._card_rows(cards_df)
        bank = self._bank_rows(bank_df)

        broken = broken_links(stored, cards, bank)
        links: Links = {u: b for u, b in stored.items() if u not in broken}
        new: Links = {}

        def unlinked() -> tuple[list[CardRow], list[BankRow]]:
            paid = {**links, **new}
            used = set(paid.values())
            return (
                [row for row in cards if row.uid not in paid],
                [row for row in bank if row.uid not in used],
            )

        if bank:
            schedule = BillingSchedule.from_frame(
                pd.concat([cards_df, bank_df], ignore_index=True)
            )
            new.update(match_reported(*unlinked(), schedule))
            if include_history:
                new.update(match_history(*unlinked(), schedule))
        self.card_repo.set_paying_bank_rows(
            {**dict.fromkeys(broken - new.keys()), **new}
        )
        return len(new)

    @staticmethod
    def _card_rows(df: pd.DataFrame) -> tuple[list[CardRow], Links]:
        """Read the settled card rows, and the links stored on any row."""
        rows = []
        days = pd.to_datetime(df["date"], errors="coerce")
        billed = pd.to_datetime(df["billing_date"], errors="coerce")
        for row, day, bill_day in zip(df.to_dict("records"), days, billed, strict=True):
            if row["status"] == "pending" or pd.isna(day) or pd.isna(row["amount"]):
                continue
            rows.append(
                CardRow(
                    uid=int(row["unique_id"]),
                    card=card_key(
                        row["provider"], row["account_name"], row["account_number"]
                    ),
                    day=day.date(),
                    amount=_agorot(row["amount"]),
                    billed=None if pd.isna(bill_day) else bill_day.date(),
                )
            )
        linked = df[df["paid_by_bank_id"].notna()]
        links = {
            int(uid): int(bank_uid)
            for uid, bank_uid in zip(
                linked["unique_id"], linked["paid_by_bank_id"], strict=True
            )
        }
        return rows, links

    @staticmethod
    def _bank_rows(df: pd.DataFrame) -> list[BankRow]:
        """Read the bank-side card charges and refunds."""
        days = pd.to_datetime(df["date"], errors="coerce")
        return [
            BankRow(
                uid=int(row["unique_id"]),
                provider=str(row["provider"]),
                account_name=str(row["account_name"]),
                issuer=issuer_key(row["description"]),
                day=day.date(),
                amount=_agorot(row["amount"]),
            )
            for row, day in zip(df.to_dict("records"), days, strict=True)
            if row["status"] != "pending"
            and not pd.isna(day)
            and not pd.isna(row["amount"])
        ]
