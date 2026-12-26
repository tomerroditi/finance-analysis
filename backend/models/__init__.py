"""SQLAlchemy ORM models, one module per table (or tightly coupled table group)."""

from backend.models.applied_data_fix import AppliedDataFix
from backend.models.bank_balance import BankBalance
from backend.models.base import Base, TimestampMixin
from backend.models.budget import BudgetRule
from backend.models.budget_month_override import BudgetMonthOverride
from backend.models.canceled_card import CanceledCard
from backend.models.cash_balance import CashBalance
from backend.models.category import Category
from backend.models.clearing_house_report import ClearingHouseReport
from backend.models.credential import Credential
from backend.models.fire_scenario import FireScenario
from backend.models.imported_account import ImportedAccount
from backend.models.insight_dismissal import InsightDismissal
from backend.models.insurance_account import InsuranceAccount
from backend.models.interest_rate import InterestRate
from backend.models.investment import Investment
from backend.models.investment_balance_snapshot import InvestmentBalanceSnapshot
from backend.models.liability import Liability, LiabilityTransaction
from backend.models.pending_refund import PendingRefund, RefundLink
from backend.models.push_subscription import PushSubscription
from backend.models.recurring_decision import RecurringDecision
from backend.models.retirement_goal import RetirementGoal
from backend.models.savings_goal import (
    SavingsGoal,
    SavingsGoalEntry,
    SavingsGoalLink,
    YearlySavingsTarget,
)
from backend.models.scraping import ScrapingHistory
from backend.models.sync_schedule import SyncSchedule, SyncScheduleDefault
from backend.models.tagging_rules import TaggingRule
from backend.models.transaction import (
    BankTransaction,
    CashTransaction,
    CreditCardTransaction,
    InsuranceTransaction,
    ManualInvestmentTransaction,
    SplitTransaction,
)

__all__ = [
    "AppliedDataFix",
    "BankBalance",
    "BankTransaction",
    "Base",
    "BudgetMonthOverride",
    "BudgetRule",
    "CanceledCard",
    "CashBalance",
    "CashTransaction",
    "Category",
    "ClearingHouseReport",
    "Credential",
    "CreditCardTransaction",
    "FireScenario",
    "ImportedAccount",
    "InsightDismissal",
    "InsuranceAccount",
    "InsuranceTransaction",
    "InterestRate",
    "Investment",
    "InvestmentBalanceSnapshot",
    "Liability",
    "LiabilityTransaction",
    "ManualInvestmentTransaction",
    "PendingRefund",
    "PushSubscription",
    "RecurringDecision",
    "RefundLink",
    "RetirementGoal",
    "SavingsGoal",
    "SavingsGoalEntry",
    "SavingsGoalLink",
    "ScrapingHistory",
    "SplitTransaction",
    "SyncSchedule",
    "SyncScheduleDefault",
    "TaggingRule",
    "TimestampMixin",
    "YearlySavingsTarget",
]
