"""
Liabilities service with amortization calculation and payment tracking.

This module provides business logic for liability (loan/debt) tracking
and analysis, including amortization schedule generation for the
supported Israeli loan types (fixed, prime-linked, variable) and
payment structures (Shpitzer, equal principal, balloon), and payment
comparison against actual transactions.
"""

import calendar
import json
from datetime import date
from typing import Any

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.categories import LIABILITIES_CATEGORY
from backend.constants.loans import (
    PRIME_BASED_LOAN_TYPES,
    AmortizationMethod,
    LoanType,
)
from backend.constants.tables import LiabilityTransactionsTableFields as LTF
from backend.constants.tables import Tables
from backend.errors import ValidationException
from backend.models.liability import Liability, LiabilityTransaction
from backend.repositories.insurance_account_repository import (
    InsuranceAccountRepository,
)
from backend.repositories.liabilities_repository import LiabilitiesRepository
from backend.repositories.transactions import TransactionsRepository
from backend.services.liability_payments import pair_by_date, superseded_payments
from backend.services.rates_service import RatesService
from backend.utils.policy_ids import policy_id_key
from backend.utils.text_utils import to_title_case

#: 100 years. Beyond roughly 96,000 months a payment date passes year 9999,
#: and every later read of the liabilities list would fail on it.
MAX_TERM_MONTHS = 1200


def _optional_number(value: Any) -> float | None:
    """Normalize a possibly-NaN DataFrame value to ``float`` or ``None``."""
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    return float(value)


def _months_between(start: str, end: str | None) -> int:
    """Whole months from ``start`` to ``end`` (``YYYY-MM-DD``), at least 1."""
    if not end:
        return 1
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    return max((last.year - first.year) * 12 + last.month - first.month, 1)


class LiabilitiesService:
    """
    Manage liabilities: amortization, payment tracking and loan lifecycle.

    Parameters
    ----------
    db : Session
        SQLAlchemy session for database operations.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.liabilities_repo = LiabilitiesRepository(db)
        self.transactions_repo = TransactionsRepository(db)
        self.rates_service = RatesService(db)

    def _get_liability_category_transactions(self) -> pd.DataFrame:
        """
        Fetch all transactions in the Liabilities category.

        Returns
        -------
        pd.DataFrame
            Filtered transactions, or an empty DataFrame if none exist.
        """
        all_txns = self.transactions_repo.get_table()
        if all_txns.empty:
            return pd.DataFrame()
        return all_txns[all_txns["category"] == LIABILITIES_CATEGORY].copy()

    def get_all_liabilities(
        self, include_paid_off: bool = False
    ) -> list[dict[str, Any]]:
        """
        Get all liabilities as a list of dicts with calculated fields.

        Fetches all liability transactions once and enriches each liability
        record with amortization-based calculations.

        Parameters
        ----------
        include_paid_off : bool, optional
            When ``True``, paid-off liabilities are included. Default is ``False``.

        Returns
        -------
        list[dict]
            Liability records enriched with ``monthly_payment``,
            ``total_interest``, ``remaining_balance``, ``total_paid``,
            ``percent_paid``, and ``current_rate``. A loan its own payments
            have cleared reads as paid off, marked or not.
        """
        df = self.liabilities_repo.get_all_liabilities(
            include_paid_off=include_paid_off
        )
        if df.empty:
            return []

        liab_txns = self._get_liability_category_transactions()

        records = df.to_dict(orient="records")
        for record in records:
            self._enrich_with_calculations(record, liab_txns)

        if not include_paid_off:
            records = [r for r in records if not r["is_paid_off"]]
        return records

    def get_liability(self, liability_id: int) -> dict[str, Any]:
        """
        Get a single liability by ID with calculated fields.

        Parameters
        ----------
        liability_id : int
            ID of the liability to retrieve.

        Returns
        -------
        dict
            Liability record enriched with amortization-based calculations.
        """
        df = self.liabilities_repo.get_by_id(liability_id)
        liab_txns = self._get_liability_category_transactions()

        record = df.iloc[0].to_dict()
        self._enrich_with_calculations(record, liab_txns)
        return record

    def create_liability(
        self,
        name: str,
        tag: str,
        principal_amount: float,
        term_months: int,
        start_date: str,
        interest_rate: float | None = None,
        loan_type: str = LoanType.FIXED_UNLINKED.value,
        amortization_method: str = AmortizationMethod.SHPITZER.value,
        rate_spread: float | None = None,
        rate_reset_months: int | None = None,
        lender: str | None = None,
        notes: str | None = None,
        insurance_loan_key: str | None = None,
    ) -> None:
        """
        Create a new liability record.

        The tag must already exist in the Liabilities category (selected
        by the user from existing tags that represent loans).

        Parameters
        ----------
        name : str
            Human-readable name for the liability.
        tag : str
            Tag identifying this specific liability.
        principal_amount : float
            Original loan amount.
        term_months : int
            Loan duration in months.
        start_date : str
            Date the loan was taken, in ``YYYY-MM-DD`` format.
        interest_rate : float, optional
            Annual interest rate as a percentage. Required for fixed-rate
            loans; for prime-based loans it is derived from the current
            prime rate plus ``rate_spread`` when omitted.
        loan_type : str, optional
            One of :class:`backend.constants.loans.LoanType` values.
        amortization_method : str, optional
            One of :class:`backend.constants.loans.AmortizationMethod` values.
        rate_spread : float, optional
            Spread over prime in percentage points — required for
            prime-based loan types, may be negative.
        rate_reset_months : int, optional
            Months between rate resets — required for variable loans.
        lender : str, optional
            Name of the lending institution.
        notes : str, optional
            Free-text notes about the liability.

        Raises
        ------
        ValidationException
            When the loan-type combination is invalid, ``principal_amount``
            or ``term_months`` is not positive, or the (given or derived)
            annual rate is negative.
        EntityAlreadyExistsException
            When a liability already uses ``tag`` (raised by the repository).
        """
        valid_methods = {m.value for m in AmortizationMethod}
        if amortization_method not in valid_methods:
            raise ValidationException(
                f"Unknown amortization method: {amortization_method}"
            )
        if principal_amount <= 0:
            raise ValidationException("principal_amount must be positive")
        if term_months <= 0:
            raise ValidationException("term_months must be positive")
        if term_months > MAX_TERM_MONTHS:
            raise ValidationException(
                f"term_months cannot exceed {MAX_TERM_MONTHS} (100 years)"
            )

        self._check_rate_terms(loan_type, rate_spread, rate_reset_months)
        if loan_type in PRIME_BASED_LOAN_TYPES:
            if interest_rate is None:
                interest_rate = self._rate_at_start(start_date, rate_spread)
        elif interest_rate is None:
            raise ValidationException("interest_rate is required for fixed-rate loans")
        if interest_rate < 0:
            raise ValidationException("interest_rate must not be negative")

        self.liabilities_repo.create_liability(
            name=name,
            tag=tag,
            principal_amount=principal_amount,
            interest_rate=interest_rate,
            term_months=term_months,
            start_date=start_date,
            loan_type=loan_type,
            amortization_method=amortization_method,
            rate_spread=rate_spread,
            rate_reset_months=rate_reset_months,
            lender=lender,
            notes=notes,
            insurance_loan_key=insurance_loan_key,
        )

    @staticmethod
    def _check_rate_terms(
        loan_type: str, rate_spread: float | None, rate_reset_months: float | None
    ) -> None:
        """Refuse a loan type that lacks the terms its rate is worked out from.

        Parameters
        ----------
        loan_type : str
            A :class:`backend.constants.loans.LoanType` value.
        rate_spread : float, optional
            Percentage points over prime.
        rate_reset_months : float, optional
            Months between the resets of a variable loan.

        Raises
        ------
        ValidationException
            When the type is unknown, a prime-based loan has no spread, or a
            variable loan has no reset period.
        """
        if loan_type not in {t.value for t in LoanType}:
            raise ValidationException(f"Unknown loan type: {loan_type}")
        if loan_type not in PRIME_BASED_LOAN_TYPES:
            return
        if rate_spread is None:
            raise ValidationException(
                "rate_spread is required for prime-based loan types"
            )
        if loan_type == LoanType.VARIABLE_UNLINKED.value and (
            rate_reset_months is None or rate_reset_months < 1
        ):
            raise ValidationException(
                "rate_reset_months (>= 1) is required for variable loans"
            )

    def _rate_at_start(self, start_date: str, rate_spread: float) -> float:
        """Prime plus the spread on the day a loan started.

        Anchored like the schedule itself: a loan predating the rate series
        prices off the earliest known prime, not 0.
        """
        prime_steps = self.rates_service.get_prime_steps(start_date)
        prime = prime_steps[0]["value"] if prime_steps else 0.0
        return round(prime + rate_spread, 4)

    def update_liability(self, liability_id: int, **fields: Any) -> None:
        """
        Update a liability record.

        The loan type can change too — a loan entered at a fixed rate that in
        fact follows prime is re-priced over its whole history on the next
        read, since the schedule is never stored.

        Parameters
        ----------
        liability_id : int
            ID of the liability to update.
        **fields
            Field names and new values forwarded to the repository.

        Raises
        ------
        ValidationException
            When ``name``, ``interest_rate`` or ``loan_type`` is cleared, the
            rate is negative, or the loan type lacks its rate terms.
        """
        for required in ("name", "interest_rate", "loan_type"):
            if required in fields and fields[required] is None:
                raise ValidationException(f"{required} cannot be cleared")
        if fields.get("interest_rate", 0) < 0:
            raise ValidationException("interest_rate must not be negative")
        if fields.keys() & {"loan_type", "rate_spread", "rate_reset_months"}:
            stored = self.liabilities_repo.get_by_id(liability_id).iloc[0].to_dict()
            terms = {**stored, **fields}
            loan_type = terms.get("loan_type") or LoanType.FIXED_UNLINKED.value
            spread = _optional_number(terms.get("rate_spread"))
            self._check_rate_terms(
                loan_type, spread, _optional_number(terms.get("rate_reset_months"))
            )
            if (
                loan_type in PRIME_BASED_LOAN_TYPES
                and spread is not None
                and self._rate_at_start(str(terms["start_date"]), spread) < 0
            ):
                raise ValidationException("interest_rate must not be negative")

        self.liabilities_repo.update_liability(liability_id, **fields)

    def sync_insurance_loans(
        self,
        policy_id: str,
        account_name: str,
        lender: str | None,
        loans: list[dict[str, Any]],
        as_of: str | None = None,
    ) -> int:
        """Mirror loans taken against a pension/KH policy as liabilities.

        Each loan becomes a liability tagged ``Pension Loan <policy>`` (the
        tag is created under Liabilities when missing), keyed by policy and
        start date so a re-scrape updates it rather than adding another. A tag
        names one liability, paid off or not, so the start date joins it when
        the policy has, or has had, more than one loan. A loan the provider
        reports as fully repaid is marked paid off. Only the rate and the
        reported balance are refreshed on an existing row, so a user's own name
        or notes survive.

        Parameters
        ----------
        policy_id : str
            The policy the loans were taken against.
        account_name : str
            The policy's display name, for the liability's name.
        lender : str, optional
            The fund manager lending the money.
        loans : list[dict]
            Scraped loans: ``amount``, ``balance``, ``interest_pct``,
            ``payments_months``, ``received``, ``ends``.
        as_of : str, optional
            The date (``YYYY-MM-DD``) the balances are as of. Today when the
            provider gave none.

        Returns
        -------
        int
            Number of liabilities created.
        """
        from backend.services.tagging_service import CategoriesTagsService

        created = 0
        for loan in loans:
            received = loan.get("received")
            if not loan.get("amount") or not received:
                continue
            key = self._insurance_loan_key(policy_id, received)
            existing = self.liabilities_repo.get_by_insurance_loan_key(key)
            if existing is None:
                tag = to_title_case(f"Pension Loan {policy_id}")
                if len(loans) > 1 or self.liabilities_repo.get_names_by_category_tag(
                    LIABILITIES_CATEGORY, tag
                ):
                    tag = f"{tag} {received}"
                tags_service = CategoriesTagsService(self.db)
                existing_tags = tags_service.categories_and_tags.get(
                    LIABILITIES_CATEGORY
                )
                if existing_tags is None:
                    tags_service.add_category(LIABILITIES_CATEGORY, [tag])
                elif tag not in existing_tags:
                    tags_service.add_tag(LIABILITIES_CATEGORY, tag)
                self.create_liability(
                    name=f"{account_name} — loan",
                    tag=tag,
                    principal_amount=loan["amount"],
                    term_months=loan.get("payments_months")
                    or _months_between(received, loan.get("ends")),
                    start_date=received,
                    interest_rate=loan.get("interest_pct") or 0.0,
                    lender=lender,
                    notes="Synced from the Pension Clearing House",
                    insurance_loan_key=key,
                )
                existing = self.liabilities_repo.get_by_insurance_loan_key(key)
                created += 1
            elif loan.get("interest_pct") is not None:
                self.update_liability(existing.id, interest_rate=loan["interest_pct"])
            balance_date = as_of or date.today().isoformat()
            self._record_reported_balance(existing, loan.get("balance"), balance_date)
            if loan.get("balance") == 0 and not existing.is_paid_off:
                # A loan repaid early still carries its scheduled end.
                self.mark_paid_off(
                    existing.id, min(loan.get("ends") or balance_date, balance_date)
                )
        return created

    def apply_stored_loan_balances(self) -> None:
        """Copy the loan balances stored with each policy onto their liabilities.

        For liabilities synced before the balance was kept on them; creates
        and closes nothing.
        """
        for account in InsuranceAccountRepository(self.db).get_all():
            details = json.loads(account.details or "{}")
            as_of = details.get("source_date")
            if not as_of:
                continue
            for loan in details.get("loans") or []:
                liability = self.liabilities_repo.get_by_insurance_loan_key(
                    self._insurance_loan_key(account.policy_id, loan.get("received"))
                )
                if liability is not None:
                    self._record_reported_balance(liability, loan.get("balance"), as_of)

    @staticmethod
    def _insurance_loan_key(policy_id: str, received: str | None) -> str:
        """Key a loan by its policy and start date, however the ID is printed."""
        return f"{policy_id_key(policy_id)}:{received}"

    def _record_reported_balance(
        self, liability: Liability, balance: float | None, as_of: str
    ) -> None:
        """Keep the newest balance the provider gave for a loan.

        Parameters
        ----------
        liability : Liability
            The loan's row.
        balance : float, optional
            What is still owed; nothing is stored without one.
        as_of : str
            The date (``YYYY-MM-DD``) of the figure. One older than the stored
            figure is ignored.
        """
        stored_date = liability.reported_balance_date
        if balance is None or (stored_date and as_of < stored_date):
            return
        self.liabilities_repo.update_liability(
            liability.id, reported_balance=balance, reported_balance_date=as_of
        )

    def mark_paid_off(self, liability_id: int, paid_off_date: str) -> None:
        """
        Mark a liability as paid off.

        Parameters
        ----------
        liability_id : int
            ID of the liability to mark as paid off.
        paid_off_date : str
            Date the liability was paid off, in ``YYYY-MM-DD`` format.
        """
        self.liabilities_repo.mark_paid_off(liability_id, paid_off_date)

    def reopen(self, liability_id: int) -> None:
        """
        Reopen a paid-off liability.

        Parameters
        ----------
        liability_id : int
            ID of the liability to reopen.
        """
        self.liabilities_repo.reopen(liability_id)

    def delete_liability(self, liability_id: int) -> None:
        """
        Delete a liability record.

        Parameters
        ----------
        liability_id : int
            ID of the liability to delete.
        """
        self.liabilities_repo.delete_liability(liability_id)

    def get_liability_analysis(self, liability_id: int) -> dict[str, Any]:
        """
        Get detailed analysis for a liability.

        Returns an amortization schedule, transaction history, actual-vs-expected
        payment comparison, and summary totals.

        Parameters
        ----------
        liability_id : int
            ID of the liability to analyse.

        Returns
        -------
        dict
            Dictionary with keys:

            - ``schedule`` – list of amortization schedule entries.
            - ``transactions`` – list of matched transaction dicts.
            - ``actual_vs_expected`` – list of monthly payment comparison dicts.
            - ``summary`` – dict with payment/interest totals and progress.
            - ``recorded_payments`` – payments the user recorded on the loan
              (``id``, ``date``, positive ``amount``, and ``superseded`` for one
              whose real transaction is on file, which is not counted).
            - ``missing_payments`` – scheduled payments due by today with none
              on file (``payment_number``, ``date``, ``amount``); none once the
              loan is paid off.
        """
        record = self.get_liability(liability_id)
        transactions = self.get_liability_transactions(liability_id)

        schedule = self._schedule_for_record(record)
        actual_vs_expected = self._compare_actual_vs_expected(schedule, transactions)

        receipts = [t for t in transactions if t["amount"] > 0]
        payments = [t for t in transactions if t["amount"] < 0]
        total_receipts = sum(t["amount"] for t in receipts)
        total_payments = sum(abs(t["amount"]) for t in payments)

        num_payments = record["schedule_position"]
        interest_paid = sum(e["interest_portion"] for e in schedule[:num_payments])
        interest_remaining = sum(e["interest_portion"] for e in schedule[num_payments:])
        total_interest_cost = interest_paid + interest_remaining

        # Next due payment (varies over the schedule for non-fixed loans)
        monthly_payment = (
            schedule[min(num_payments, len(schedule) - 1)]["payment"]
            if schedule
            else 0.0
        )

        summary = {
            "total_receipts": total_receipts,
            "total_payments": total_payments,
            "total_interest_cost": total_interest_cost,
            "interest_paid": interest_paid,
            "interest_remaining": interest_remaining,
            "monthly_payment": monthly_payment,
            "remaining_balance": record["remaining_balance"],
            "percent_paid": record["percent_paid"],
            "payments_made": len(payments),
            "schedule_position": num_payments,
        }

        return {
            "schedule": schedule,
            "transactions": transactions,
            "actual_vs_expected": actual_vs_expected,
            "summary": summary,
            "recorded_payments": self._recorded_payments(liability_id, record["tag"]),
            "missing_payments": [
                {
                    "payment_number": entry["payment_number"],
                    "date": entry["date"],
                    "amount": entry["payment"],
                }
                for entry in (
                    []
                    if record["is_paid_off"]
                    else self._unpaid_schedule(schedule, transactions)
                )
            ],
        }

    def _recorded_payments(self, liability_id: int, tag: str) -> list[dict[str, Any]]:
        """List the payments the user recorded on a loan, newest first.

        Parameters
        ----------
        liability_id : int
            ID of the liability.
        tag : str
            Tag matching the loan's real transactions.

        Returns
        -------
        list[dict]
            ``id``, ``date``, positive ``amount`` and ``superseded``.
        """
        recorded = self.liabilities_repo.get_liability_transactions(liability_id)
        replaced = self._replaced_by_real(
            recorded,
            self._real_transactions(tag, self._get_liability_category_transactions()),
        )
        return [
            {
                "id": payment.id,
                "date": payment.date,
                "amount": abs(payment.amount),
                "superseded": payment.id in replaced,
            }
            for payment in reversed(recorded)
        ]

    def detect_tag_transactions(self, tag: str) -> dict[str, Any]:
        """
        Detect existing transactions for a liability tag.

        Looks for transactions with ``category == LIABILITIES_CATEGORY``
        and the given tag. Returns the receipt (first positive transaction)
        info and a list of all payment transactions.

        Parameters
        ----------
        tag : str
            The liability tag to search for.

        Returns
        -------
        dict
            Dictionary with keys:

            - ``receipt`` – dict with ``date`` and ``amount`` of the first
              positive transaction, or ``None`` if not found.
            - ``payments`` – list of payment dicts (negative transactions)
              with ``date`` and ``amount``.
            - ``has_receipt`` – bool indicating if a receipt was found.
        """
        liab_txns = self._get_liability_category_transactions()
        if liab_txns.empty:
            return {"receipt": None, "payments": [], "has_receipt": False}

        matched = liab_txns[liab_txns["tag"] == tag].copy()

        if matched.empty:
            return {"receipt": None, "payments": [], "has_receipt": False}

        matched["amount"] = pd.to_numeric(matched["amount"], errors="coerce").fillna(
            0.0
        )
        matched = matched.sort_values("date")

        positive = matched[matched["amount"] > 0]
        negative = matched[matched["amount"] < 0]

        receipt = None
        if not positive.empty:
            first = positive.iloc[0]
            receipt = {"date": str(first["date"]), "amount": float(first["amount"])}

        payments = [
            {"date": str(row["date"]), "amount": float(row["amount"])}
            for _, row in negative.iterrows()
        ]

        return {
            "receipt": receipt,
            "payments": payments,
            "has_receipt": receipt is not None,
        }

    def get_liability_transactions(
        self, liability_id: int, tag: str | None = None
    ) -> list[dict[str, Any]]:
        """
        Get all transactions associated with a liability.

        Fetches the liability's tag (unless provided), then filters all
        transactions by ``category == LIABILITIES_CATEGORY`` and matching tag,
        and also includes the payments recorded on the loan. Sorted by date.

        Parameters
        ----------
        liability_id : int
            ID of the liability.
        tag : str, optional
            Tag to filter by. If not provided, fetched from the liability record.

        Returns
        -------
        list[dict]
            Matching transactions sorted by date ascending.
        """
        if tag is None:
            record_df = self.liabilities_repo.get_by_id(liability_id)
            tag = record_df.iloc[0]["tag"]

        combined = self._merged_transactions(
            liability_id, tag, self._get_liability_category_transactions()
        )
        if combined.empty:
            return []
        # A numeric column keeps its NaN through ``where(..., None)``, and the
        # recorded rows leave several without a value.
        combined = combined.astype(object).where(combined.notna(), None)
        return combined.to_dict(orient="records")

    def _merged_transactions(
        self, liability_id: int, tag: str, liab_txns: pd.DataFrame
    ) -> pd.DataFrame:
        """Merge a liability's real transactions with the recorded payments.

        Single source of truth for "what has been paid": the list view,
        the analysis summary and the debt-over-time chart all count
        payments off this frame, so recording a payment moves every view
        together. A recorded payment whose real transaction is on file is
        left out.

        Parameters
        ----------
        liability_id : int
            ID of the liability (owner of the recorded payments).
        tag : str
            Tag matching the real bank/CC/cash transactions.
        liab_txns : pd.DataFrame
            All transactions with ``category == LIABILITIES_CATEGORY``.

        Returns
        -------
        pd.DataFrame
            Matching rows sorted by date with numeric ``amount``; empty
            when there are none.
        """
        real = self._real_transactions(tag, liab_txns)
        frames = [] if real.empty else [real]

        recorded = self.liabilities_repo.get_liability_transactions(liability_id)
        replaced = self._replaced_by_real(recorded, real)
        counted = [
            {
                LTF.DATE.value: t.date,
                LTF.AMOUNT.value: t.amount,
                LTF.DESCRIPTION.value: t.description,
                "source": Tables.LIABILITY_TRANSACTIONS.value,
                "category": LIABILITIES_CATEGORY,
                "tag": tag,
                LTF.PAYMENT_NUMBER.value: t.payment_number,
                "payment_id": t.id,
            }
            for t in recorded
            if t.id not in replaced
        ]
        if counted:
            frames.append(pd.DataFrame(counted))

        if not frames:
            return pd.DataFrame()
        return pd.concat(frames, ignore_index=True).sort_values("date")

    @staticmethod
    def _real_transactions(tag: str, liab_txns: pd.DataFrame) -> pd.DataFrame:
        """Return the bank, card and cash rows carrying a loan's tag.

        Parameters
        ----------
        tag : str
            The loan's tag.
        liab_txns : pd.DataFrame
            All transactions with ``category == LIABILITIES_CATEGORY``.

        Returns
        -------
        pd.DataFrame
            A copy of the matching rows, with a numeric ``amount``.
        """
        if liab_txns.empty:
            return liab_txns
        matched = liab_txns[liab_txns["tag"] == tag].copy()
        matched["amount"] = pd.to_numeric(matched["amount"], errors="coerce").fillna(
            0.0
        )
        return matched

    @staticmethod
    def _replaced_by_real(
        recorded: list[LiabilityTransaction], real: pd.DataFrame
    ) -> set[int]:
        """Return the ids of recorded payments whose real transaction is on file.

        Parameters
        ----------
        recorded : list[LiabilityTransaction]
            The payments the user recorded on the loan.
        real : pd.DataFrame
            The loan's real transactions.

        Returns
        -------
        set[int]
            Ids of the payments not to count.
        """
        if not recorded or real.empty:
            return set()
        paid = real[real["amount"] < 0]
        replaced = superseded_payments(
            [(p.date, p.amount, p.payment_number) for p in recorded],
            [(str(d), a) for d, a in zip(paid["date"], paid["amount"], strict=True)],
        )
        return {recorded[i].id for i in replaced}

    @staticmethod
    def _payment_date(start_date: date, months_ahead: int) -> date:
        """Get the payment date ``months_ahead`` months after ``start_date``.

        Day-of-month is clamped to the target month's last day, so a loan
        taken on the 31st pays on the 30th/28th/29th in shorter months.

        Parameters
        ----------
        start_date : date
            Loan start date.
        months_ahead : int
            Number of months to advance.

        Returns
        -------
        date
            The resulting payment date.
        """
        month = start_date.month + months_ahead
        year = start_date.year + (month - 1) // 12
        month = ((month - 1) % 12) + 1
        safe_day = min(start_date.day, calendar.monthrange(year, month)[1])
        return date(year, month, safe_day)

    @staticmethod
    def _annuity_payment(balance: float, monthly_rate: float, months: int) -> float:
        """Compute the constant annuity payment for the remaining loan.

        Parameters
        ----------
        balance : float
            Outstanding principal.
        monthly_rate : float
            Monthly interest rate as a fraction (annual% / 100 / 12).
        months : int
            Remaining number of payments.

        Returns
        -------
        float
            The per-period payment amount.
        """
        if months <= 0:
            return balance
        if monthly_rate == 0:
            return balance / months
        factor = (1 + monthly_rate) ** months
        return balance * monthly_rate * factor / (factor - 1)

    @staticmethod
    def calculate_amortization_schedule(
        principal: float,
        annual_rate: float,
        term_months: int,
        start_date: date,
        amortization_method: str = AmortizationMethod.SHPITZER.value,
        rate_steps: list[dict[str, Any]] | None = None,
    ) -> list[dict[str, Any]]:
        """
        Calculate an amortization schedule.

        Supports the three Israeli payment structures and, through
        ``rate_steps``, loans whose rate changes over time (prime-linked
        and variable loans). When the rate changes mid-loan, Shpitzer
        payments are re-amortized over the remaining term at the new
        rate — the standard Israeli bank behavior.

        Parameters
        ----------
        principal : float
            Original loan amount.
        annual_rate : float
            Annual interest rate as a percentage (e.g. ``6.0`` for 6%).
            Used for the whole term when ``rate_steps`` is not given.
        term_months : int
            Total number of monthly payments.
        start_date : date
            Loan start date (first payment lands one month later).
        amortization_method : str, optional
            One of :class:`backend.constants.loans.AmortizationMethod`
            values. Defaults to Shpitzer (annuity).
        rate_steps : list[dict], optional
            Piecewise-constant annual rate curve — dicts with ``date``
            (YYYY-MM-DD) and ``value`` (percent), ascending. Each payment
            uses the rate in effect at the start of its interest period
            (the previous payment date), so a reset dated exactly N
            months after origination first affects payment N+1.

        Returns
        -------
        list[dict]
            List of ``term_months`` dicts with keys:

            - ``payment_number`` – 1-indexed payment number.
            - ``date`` – payment date string in ``YYYY-MM-DD`` format.
            - ``payment`` – total payment amount.
            - ``principal_portion`` – portion reducing the principal.
            - ``interest_portion`` – interest component.
            - ``remaining_balance`` – outstanding balance after this payment.
            - ``annual_rate`` – annual rate applied to this payment (%).
        """
        schedule: list[dict[str, Any]] = []
        balance = principal
        current_rate: float | None = None
        payment = 0.0
        fixed_principal_portion = principal / term_months if term_months else 0.0

        for i in range(1, term_months + 1):
            payment_date = LiabilitiesService._payment_date(start_date, i)
            date_str = payment_date.strftime("%Y-%m-%d")
            period_start_str = LiabilitiesService._payment_date(
                start_date, i - 1
            ).strftime("%Y-%m-%d")

            rate = annual_rate
            if rate_steps:
                for step in rate_steps:
                    if step["date"] <= period_start_str:
                        rate = step["value"]
                    else:
                        break
            monthly_rate = rate / 100.0 / 12.0

            interest_portion = balance * monthly_rate

            if amortization_method == AmortizationMethod.EQUAL_PRINCIPAL.value:
                principal_portion = min(fixed_principal_portion, balance)
                payment = principal_portion + interest_portion
            elif amortization_method == AmortizationMethod.BALLOON.value:
                principal_portion = balance if i == term_months else 0.0
                payment = interest_portion + principal_portion
            else:  # Shpitzer — re-amortize whenever the rate changes
                if current_rate is None or rate != current_rate:
                    remaining_months = term_months - i + 1
                    payment = LiabilitiesService._annuity_payment(
                        balance, monthly_rate, remaining_months
                    )
                    current_rate = rate
                principal_portion = payment - interest_portion
                if i == term_months or principal_portion > balance:
                    principal_portion = balance
                    payment = principal_portion + interest_portion

            balance = max(balance - principal_portion, 0.0)

            schedule.append(
                {
                    "payment_number": i,
                    "date": date_str,
                    "payment": round(payment, 2),
                    "principal_portion": round(principal_portion, 2),
                    "interest_portion": round(interest_portion, 2),
                    "remaining_balance": round(balance, 2),
                    "annual_rate": round(rate, 4),
                }
            )

        return schedule

    def _get_rate_steps(self, record: dict[str, Any]) -> list[dict[str, Any]] | None:
        """Build the piecewise annual-rate curve for a liability record.

        Fixed-rate loans return ``None`` (flat ``interest_rate`` applies).
        Prime-linked loans track every prime change plus their spread.
        Variable loans sample prime + spread only at their reset dates.
        When the rate series is empty, returns ``None`` so callers fall
        back to the stored flat rate.

        Parameters
        ----------
        record : dict
            Liability record (raw DB fields).

        Returns
        -------
        list[dict] or None
            Rate steps with ``date`` and ``value``, or ``None`` for a
            flat-rate schedule.
        """
        loan_type = record.get("loan_type") or LoanType.FIXED_UNLINKED.value
        if loan_type not in PRIME_BASED_LOAN_TYPES:
            return None

        start_date_str = str(record["start_date"])
        spread = _optional_number(record.get("rate_spread")) or 0.0
        prime_steps = self.rates_service.get_prime_steps(start_date_str)
        if not prime_steps:
            return None

        if loan_type == LoanType.PRIME_LINKED.value:
            return [
                {"date": s["date"], "value": round(s["value"] + spread, 4)}
                for s in prime_steps
            ]

        # Variable: rate locks at each reset date until the next reset.
        reset_months = int(_optional_number(record.get("rate_reset_months")) or 12)
        start = date.fromisoformat(start_date_str)
        term_months = int(record["term_months"])
        steps = []
        for offset in range(0, term_months, reset_months):
            reset_date = self._payment_date(start, offset).strftime("%Y-%m-%d")
            prime = None
            for s in prime_steps:
                if s["date"] <= reset_date:
                    prime = s["value"]
                else:
                    break
            if prime is None:
                prime = prime_steps[0]["value"]
            steps.append({"date": reset_date, "value": round(prime + spread, 4)})
        return steps

    def _schedule_for_record(self, record: dict[str, Any]) -> list[dict[str, Any]]:
        """Build the amortization schedule for a liability record.

        Parameters
        ----------
        record : dict
            Liability record (raw DB fields).

        Returns
        -------
        list[dict]
            Schedule entries from :meth:`calculate_amortization_schedule`.
        """
        return self.calculate_amortization_schedule(
            principal=record["principal_amount"],
            annual_rate=_optional_number(record.get("interest_rate")) or 0.0,
            term_months=int(record["term_months"]),
            start_date=date.fromisoformat(str(record["start_date"])),
            amortization_method=record.get("amortization_method")
            or AmortizationMethod.SHPITZER.value,
            rate_steps=self._get_rate_steps(record),
        )

    def _enrich_with_calculations(
        self, record: dict[str, Any], liab_txns: pd.DataFrame
    ) -> None:
        """
        Enrich a liability record with amortization-based calculated fields.

        Modifies ``record`` in-place to add ``monthly_payment``,
        ``total_interest``, ``remaining_balance``, ``total_paid``,
        ``percent_paid``, ``payments_made``, ``schedule_position``,
        ``last_payment_date``, ``fully_repaid`` and ``current_rate``.

        A loan whose payments cleared its balance reads as paid off on its
        last payment's date, unless the user already closed it. That is worked
        out here and never stored, so removing a payment that was tagged to it
        by mistake opens the loan again.

        The remaining balance is read off the amortization schedule at
        the position of the last payment made, so interest portions are
        not counted as principal reduction. Payments are counted from the
        same merged real + recorded transactions the analysis
        summary uses, so both views report the same progress.

        A loan whose provider reports its balance reads that instead (see
        :meth:`_reported_points`), and its progress is the share of the plan
        that balance stands for: payments the provider collected need not be
        among the user's transactions at all.

        Parameters
        ----------
        record : dict
            Liability record dict to enrich (modified in-place).
        liab_txns : pd.DataFrame
            All transactions with ``category == LIABILITIES_CATEGORY``.
        """
        record["loan_type"] = record.get("loan_type") or LoanType.FIXED_UNLINKED.value
        record["amortization_method"] = (
            record.get("amortization_method") or AmortizationMethod.SHPITZER.value
        )
        record["rate_spread"] = _optional_number(record.get("rate_spread"))
        reset_months = _optional_number(record.get("rate_reset_months"))
        record["rate_reset_months"] = int(reset_months) if reset_months else None

        principal = record["principal_amount"]
        schedule = self._schedule_for_record(record)

        total_interest = round(sum(e["interest_portion"] for e in schedule), 2)
        total_cost = sum(e["payment"] for e in schedule)

        tag = record.get("tag", "")
        merged = self._merged_transactions(int(record["id"]), tag, liab_txns)
        if not merged.empty:
            payments = merged[merged["amount"] < 0]
            total_paid = float(abs(payments["amount"].sum()))
            payment_count = len(payments)
            last_payment = str(payments["date"].max())[:10] if payment_count else None
        else:
            payments = merged
            total_paid = 0.0
            payment_count = 0
            last_payment = None

        reported = self._reported_points(record, payments)
        if reported:
            remaining_balance = reported[-1]["balance"]
            schedule_pos = self._position_of_balance(
                remaining_balance, principal, schedule
            )
            repaid = sum(e["payment"] for e in schedule[:schedule_pos])
        else:
            schedule_pos = min(payment_count, len(schedule))
            remaining_balance = (
                schedule[schedule_pos - 1]["remaining_balance"]
                if schedule_pos > 0
                else principal
            )
            repaid = total_paid

        # Next due payment (varies over the schedule for non-fixed loans)
        monthly_payment = (
            schedule[min(schedule_pos, len(schedule) - 1)]["payment"]
            if schedule
            else 0.0
        )

        # The rate in force today, which a payment only reflects a month later.
        today_str = date.today().strftime("%Y-%m-%d")
        current_rate = _optional_number(record.get("interest_rate")) or 0.0
        for step in self._get_rate_steps(record) or []:
            if step["date"] > today_str:
                break
            current_rate = step["value"]

        percent_paid = (repaid / total_cost * 100) if total_cost > 0 else 0.0

        record["monthly_payment"] = round(monthly_payment, 2)
        record["total_interest"] = total_interest
        record["remaining_balance"] = round(remaining_balance, 2)
        record["total_paid"] = round(total_paid, 2)
        record["percent_paid"] = round(percent_paid, 2)
        record["payments_made"] = payment_count
        record["schedule_position"] = schedule_pos
        record["last_payment_date"] = last_payment
        record["fully_repaid"] = self._is_fully_repaid(record, payment_count, schedule)
        if record["fully_repaid"] and not record["is_paid_off"]:
            record["is_paid_off"] = 1
            record["paid_off_date"] = last_payment
        record["current_rate"] = round(current_rate, 4)

    @staticmethod
    def _reported_points(
        record: dict[str, Any], payments: pd.DataFrame
    ) -> list[dict[str, Any]]:
        """Trace a loan's balance from the provider's figure to its last payment.

        The figure already includes every payment up to its date; each one
        after it takes off its amount less a month's interest, so the balance
        keeps moving between reports.

        Parameters
        ----------
        record : dict
            Liability record.
        payments : pd.DataFrame
            The loan's payments, sorted by date.

        Returns
        -------
        list[dict]
            ``{"date", "balance"}`` from the reported figure on; empty when no
            provider reports this loan.
        """
        balance = _optional_number(record.get("reported_balance"))
        if balance is None:
            return []
        as_of = str(record["reported_balance_date"])
        monthly_rate = (_optional_number(record.get("interest_rate")) or 0.0) / 1200
        points = [{"date": as_of, "balance": balance}]
        if payments.empty:
            return points
        for paid_on, amount in zip(payments["date"], payments["amount"], strict=True):
            day = str(paid_on)[:10]
            if day > as_of:
                balance = max(balance * (1 + monthly_rate) - abs(float(amount)), 0.0)
                points.append({"date": day, "balance": round(balance, 2)})
        return points

    @staticmethod
    def _position_of_balance(
        balance: float, principal: float, schedule: list[dict[str, Any]]
    ) -> int:
        """Return how many scheduled payments a balance stands for.

        Parameters
        ----------
        balance : float
            What is still owed.
        principal : float
            The original loan amount.
        schedule : list[dict]
            The loan's amortization schedule.

        Returns
        -------
        int
            Payments whose planned balance is no lower than ``balance``.
        """
        rounding = 0.5
        if balance >= principal - rounding:
            return 0
        return sum(e["remaining_balance"] >= balance - rounding for e in schedule)

    @staticmethod
    def _is_fully_repaid(
        record: dict[str, Any], payment_count: int, schedule: list[dict[str, Any]]
    ) -> bool:
        """Whether a loan's payments have brought its balance to zero.

        A loan against a pension policy is never judged here: its provider
        reports the balance, and ``sync_insurance_loans`` closes it.

        Parameters
        ----------
        record : dict
            Liability record.
        payment_count : int
            Payments made so far, real and recorded.
        schedule : list[dict]
            The loan's amortization schedule.

        Returns
        -------
        bool
            ``True`` once every scheduled payment has been made.
        """
        if isinstance(record.get("insurance_loan_key"), str):
            return False
        return bool(schedule) and payment_count >= len(schedule)

    def get_debt_over_time(self) -> dict[str, Any]:
        """Get debt-over-time data for all active liabilities using actual transactions.

        Returns a time series per liability showing the remaining balance after
        each actual payment (real or recorded), plus a total line across
        all liabilities. The balance after the k-th payment is read off the
        amortization schedule, so interest portions are not counted as
        principal reduction. A payment dated before the loan's recorded start
        date moves the start point back to it, so each series stays in date
        order and the total never reads the loan as absent once it is paid on.
        A loan its payments have cleared is paid off, and left out like one.
        From the date its provider reported a balance, a loan follows that
        figure (:meth:`_reported_points`).

        Returns
        -------
        dict
            Dictionary with ``series`` (per-liability) and ``total`` keys.
        """
        df = self.liabilities_repo.get_all_liabilities(include_paid_off=False)
        if df.empty:
            return {"series": [], "total": []}

        liab_txns = self._get_liability_category_transactions()

        series = []
        for _, row in df.iterrows():
            record = row.to_dict()
            tag = record["tag"]
            principal = float(record["principal_amount"])
            schedule = self._schedule_for_record(record)
            points = [{"date": record["start_date"], "balance": principal}]

            merged = self._merged_transactions(int(record["id"]), tag, liab_txns)
            payments = merged
            if not merged.empty:
                payments = merged[merged["amount"] < 0]
                if self._is_fully_repaid(record, len(payments), schedule):
                    continue
                if not payments.empty:
                    first_payment = str(payments["date"].min())[:10]
                    points[0]["date"] = min(points[0]["date"], first_payment)

                for k, (_, txn) in enumerate(payments.iterrows(), start=1):
                    pos = min(k, len(schedule))
                    balance = (
                        schedule[pos - 1]["remaining_balance"] if pos > 0 else principal
                    )
                    points.append(
                        {
                            "date": str(txn["date"])[:10],
                            "balance": balance,
                        }
                    )

            reported = self._reported_points(record, payments)
            if reported:
                points = [
                    p for p in points if p["date"] <= reported[0]["date"]
                ] + reported

            series.append({"name": record["name"], "points": points})

        # Build total line using last-known balance per liability at each date
        all_dates = sorted({p["date"] for s in series for p in s["points"]})
        total = []
        for d in all_dates:
            total_balance = 0.0
            for s in series:
                last_balance = 0.0
                for p in s["points"]:
                    if p["date"] <= d:
                        last_balance = p["balance"]
                    else:
                        break
                total_balance += last_balance
            total.append({"date": d, "balance": round(total_balance, 2)})

        return {"series": series, "total": total}

    def add_payments(self, liability_id: int, payments: list[dict[str, Any]]) -> int:
        """Record payments the app has no transaction for, all or none of them.

        They are records on the loan only: no account, budget or cash-flow
        figure reads them. A payment given without a ``payment_number`` takes
        the scheduled payment near its date that nothing on file covers, or
        counts as one on top of the plan.

        Parameters
        ----------
        liability_id : int
            The loan the payments were made on.
        payments : list[dict]
            ``date`` (``YYYY-MM-DD``), positive ``amount`` and, for a payment
            filled in from the plan, its ``payment_number``.

        Returns
        -------
        int
            Number of payments recorded.

        Raises
        ------
        EntityNotFoundException
            If the loan does not exist.
        ValidationException
            When there is nothing to record, an amount is not positive, a date
            is before the loan or in the future, or a scheduled payment already
            has one on file.
        """
        if not payments:
            raise ValidationException("No payments to record")
        record = self.get_liability(liability_id)
        open_slots = {
            entry["payment_number"]: entry
            for entry in self._unpaid_schedule(
                self._schedule_for_record(record),
                self.get_liability_transactions(liability_id, tag=record["tag"]),
            )
        }
        numbers = []
        for payment in payments:
            self._check_payment(record, payment["date"], payment["amount"])
            number = payment.get("payment_number")
            if number is None:
                number = self._slot_near(payment["date"], list(open_slots.values()))
            elif number not in open_slots:
                raise ValidationException(
                    f"Payment {number} is already on file, or is not due yet"
                )
            open_slots.pop(number, None)
            numbers.append(number)

        for payment, number in zip(payments, numbers, strict=True):
            self.liabilities_repo.add_liability_transaction(
                liability_id=liability_id,
                date=payment["date"],
                amount=-payment["amount"],
                payment_number=number,
                description=f"{record['name']} - Payment",
            )
        self.liabilities_repo.commit()
        return len(payments)

    def update_payment(
        self, liability_id: int, payment_id: int, paid_on: str, amount: float
    ) -> None:
        """Change a recorded payment's date and amount.

        A new date is matched to the plan afresh.

        Parameters
        ----------
        liability_id : int
            The loan the payment belongs to.
        payment_id : int
            The recorded payment.
        paid_on : str
            Its date (``YYYY-MM-DD``).
        amount : float
            Its amount, positive.

        Raises
        ------
        EntityNotFoundException
            If the loan has no such recorded payment.
        ValidationException
            When the amount is not positive, or the date is before the loan or
            in the future.
        """
        record = self.get_liability(liability_id)
        stored = self.liabilities_repo.get_liability_transaction(
            liability_id, payment_id
        )
        self._check_payment(record, paid_on, amount)
        number = stored.payment_number
        if paid_on != stored.date:
            others = [
                txn
                for txn in self.get_liability_transactions(
                    liability_id, tag=record["tag"]
                )
                if txn.get("payment_id") != payment_id
            ]
            number = self._slot_near(
                paid_on,
                self._unpaid_schedule(self._schedule_for_record(record), others),
            )
        self.liabilities_repo.update_liability_transaction(
            liability_id,
            payment_id,
            date=paid_on,
            amount=-amount,
            payment_number=number,
        )

    def delete_payment(self, liability_id: int, payment_id: int) -> None:
        """Remove a recorded payment.

        Parameters
        ----------
        liability_id : int
            The loan the payment belongs to.
        payment_id : int
            The recorded payment.

        Raises
        ------
        EntityNotFoundException
            If the loan has no such recorded payment.
        """
        self.liabilities_repo.delete_liability_transaction(liability_id, payment_id)

    @staticmethod
    def _check_payment(record: dict[str, Any], paid_on: str, amount: float) -> None:
        """Refuse a payment that cannot have been made on the loan.

        Parameters
        ----------
        record : dict
            Liability record.
        paid_on : str
            The payment's date (``YYYY-MM-DD``).
        amount : float
            The payment's amount.

        Raises
        ------
        ValidationException
            When the amount is not positive, or the date is before the loan
            started or in the future.
        """
        if amount <= 0:
            raise ValidationException("A payment's amount must be positive")
        if paid_on < str(record["start_date"]):
            raise ValidationException("A payment cannot be dated before the loan")
        if paid_on > date.today().isoformat():
            raise ValidationException("A payment cannot be dated in the future")

    @staticmethod
    def _slot_near(paid_on: str, slots: list[dict[str, Any]]) -> int:
        """Return the unpaid scheduled payment a date stands for, 0 for none.

        Parameters
        ----------
        paid_on : str
            The payment's date (``YYYY-MM-DD``).
        slots : list[dict]
            Scheduled payments without one on file.

        Returns
        -------
        int
            The scheduled payment's number.
        """
        pair = pair_by_date([paid_on], [slot["date"] for slot in slots])
        return slots[pair[0]]["payment_number"] if pair else 0

    @staticmethod
    def _unpaid_schedule(
        schedule: list[dict[str, Any]], transactions: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Return the scheduled payments due by today with none on file.

        Parameters
        ----------
        schedule : list[dict]
            The loan's amortization schedule.
        transactions : list[dict]
            The loan's transactions, real and recorded.

        Returns
        -------
        list[dict]
            The schedule entries no payment covers, in order.
        """
        paid_on = [str(t["date"]) for t in transactions if (t["amount"] or 0) < 0]
        covered = pair_by_date([entry["date"] for entry in schedule], paid_on)
        today = date.today().isoformat()
        return [
            entry
            for i, entry in enumerate(schedule)
            if i not in covered and entry["date"] <= today and entry["payment"] > 0
        ]

    @staticmethod
    def _compare_actual_vs_expected(
        schedule: list[dict[str, Any]],
        transactions: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        """
        Compare actual payments against the amortization schedule by month.

        Each payment counts towards the scheduled payment it was made for, so
        one that slipped into the next month does not leave a gap behind it; a
        further one counts towards its own month's.

        Parameters
        ----------
        schedule : list[dict]
            Amortization schedule entries from ``calculate_amortization_schedule``.
        transactions : list[dict]
            Transaction dicts for this liability (from ``get_liability_transactions``).

        Returns
        -------
        list[dict]
            List of dicts with keys: ``date``, ``expected_payment``,
            ``actual_payment``, ``difference`` and ``recorded_payment``, the
            part of the actual one the user recorded by hand.
        """
        paid = [
            (
                str(txn["date"]),
                abs(txn["amount"]),
                txn.get("source") == Tables.LIABILITY_TRANSACTIONS.value,
            )
            for txn in transactions
            if (txn.get("amount") or 0) < 0
        ]
        made_for = {
            payment: entry
            for entry, payment in pair_by_date(
                [entry["date"] for entry in schedule], [day for day, _, _ in paid]
            ).items()
        }
        actual_by_month: dict[str, float] = {}
        recorded_by_month: dict[str, float] = {}
        for i, (day, amount, is_recorded) in enumerate(paid):
            month_key = (schedule[made_for[i]]["date"] if i in made_for else day)[:7]
            actual_by_month[month_key] = actual_by_month.get(month_key, 0.0) + amount
            if is_recorded:
                recorded_by_month[month_key] = (
                    recorded_by_month.get(month_key, 0.0) + amount
                )

        current_month = date.today().strftime("%Y-%m")

        result = []
        for entry in schedule:
            month_key = entry["date"][:7]
            if month_key > current_month:
                break
            expected = entry["payment"]
            actual = actual_by_month.get(month_key, 0.0)
            result.append(
                {
                    "date": entry["date"],
                    "expected_payment": round(expected, 2),
                    "actual_payment": round(actual, 2),
                    "difference": round(actual - expected, 2),
                    "recorded_payment": round(recorded_by_month.get(month_key, 0.0), 2),
                }
            )

        return result
