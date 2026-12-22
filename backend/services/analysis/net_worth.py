"""
Net-balance / net-worth trends.

Provides the ``NetWorthMixin`` with the cumulative net-balance series, the
monthly net-worth reconstruction (bank + investments + cash) and how much net
worth grew in each calendar year. Mixed into ``AnalysisService`` (see
``core.py``).
"""

from datetime import date
from typing import Any

import pandas as pd

from backend.constants.categories import INVESTMENTS_CATEGORY
from backend.constants.tables import Tables
from backend.utils import data_cache
from backend.utils.dataframe_dates import to_month_series


class NetWorthMixin:
    """Net-balance and net-worth methods for ``AnalysisService``."""

    def get_net_balance_over_time(self) -> list[dict[str, Any]]:
        """
        Get monthly net balance and cumulative balance over time.

        Credit card transactions are excluded to avoid double-counting. The
        cumulative balance starts from the combined bank, investment and cash
        prior wealth, shown as an anchor entry one month before the earliest
        transaction.

        Returns
        -------
        list[dict[str, Any]]
            Chronologically sorted list with one entry per month containing:

            - ``month`` – period in ``YYYY-MM`` format.
            - ``net_change`` – sum of all transaction amounts for the month.
            - ``cumulative_balance`` – running total up to and including this month.
        """
        bank_prior_wealth = self.bank_balance_service.get_total_prior_wealth()
        investment_prior_wealth = self.investments_service.get_total_prior_wealth()
        cash_prior_wealth = self.cash_balance_service.get_total_prior_wealth()

        df = self.repo.get_cashflow_transactions()

        if df.empty:
            return []

        df["month"] = to_month_series(df["date"])
        cumulative = bank_prior_wealth + investment_prior_wealth + cash_prior_wealth

        trend = [
            {
                "month": (
                    pd.to_datetime(df["date"].min()) - pd.DateOffset(months=1)
                ).strftime("%Y-%m"),
                "net_change": 0.0,
                "cumulative_balance": round(cumulative, 2),
            }
        ]

        for month, group in df.groupby("month", sort=True):
            net_change = float(group["amount"].sum())
            cumulative += net_change

            trend.append(
                {
                    "month": month,
                    "net_change": round(net_change, 2),
                    "cumulative_balance": round(cumulative, 2),
                }
            )

        return trend

    def get_net_worth_over_time(self) -> list[dict[str, Any]]:
        """
        Get monthly net worth (bank balance + investment value + cash) over time.

        Bank balance is reconstructed as ``prior_wealth + cumulative bank transactions``.
        Investment value is the snapshot-resolved portfolio value at each
        month end (snapshot-first per investment, transaction-based fallback
        when no snapshot exists). This means market gains/losses recorded
        as snapshots flow through into both ``investment_value`` and ``net_worth``.
        Cash balance is reconstructed as ``cash_prior_wealth + cumulative cash transactions``.
        An anchor data point one month before the earliest transaction shows
        the pure prior-wealth baseline.

        Returns
        -------
        list[dict[str, Any]]
            List of monthly snapshots (anchor + one per month in range) with keys:

            - ``month`` – period in ``YYYY-MM`` format.
            - ``bank_balance`` – reconstructed bank balance at month end.
            - ``investment_value`` – snapshot-resolved investment value at month end.
            - ``cash`` – reconstructed cash balance at month end.
            - ``net_worth`` – ``bank_balance + investment_value + cash``.

        Notes
        -----
        A pure function of the stored rows (it reads no clock), so it is
        shared across requests through ``data_cache``: the Net Worth card and
        the yearly growth both read it on one dashboard load. Every caller
        gets its own copy of the rows. It sits above
        ``investments.valuation_inputs`` in the cache's lock order.
        """
        rows = data_cache.cached(
            self.db,
            ("analysis.net_worth_over_time",),
            self._compute_net_worth_over_time,
        )
        return [dict(row) for row in rows]

    def _compute_net_worth_over_time(self) -> list[dict[str, Any]]:
        """Do the reconstruction behind :meth:`get_net_worth_over_time`."""
        bank_prior_wealth = self.bank_balance_service.get_total_prior_wealth()
        investment_prior_wealth = self.investments_service.get_total_prior_wealth()
        cash_prior_wealth = self.cash_balance_service.get_total_prior_wealth()
        prior_wealth_total = bank_prior_wealth + investment_prior_wealth

        # --- Bank transactions (all sources except credit card and insurance) ---
        df = self.repo.get_cashflow_transactions()

        if df.empty:
            return []

        df["date_parsed"] = pd.to_datetime(df["date"])
        df["month"] = to_month_series(df["date"])
        months = sorted(df["month"].unique())

        # --- Split cash off from bank-side cashflow ---
        # bank_df: bank + manual-investment transactions. Manual investment
        # deposits/withdrawals stay here because their offset is wired into
        # investment_prior_wealth, so they correctly drain/refill bank as
        # they happen. Cash lives only in the cash line.
        cash_mask = df["source"] == Tables.CASH.value
        cash_df = df[cash_mask]
        bank_df = df[~cash_mask]

        # --- Prior-wealth anchor point (1 month before earliest data) ---
        anchor_month = (
            pd.to_datetime(months[0] + "-01") - pd.DateOffset(months=1)
        ).strftime("%Y-%m")

        result = [
            {
                "month": anchor_month,
                "bank_balance": round(prior_wealth_total, 2),
                "investment_value": 0.0,
                "cash": round(cash_prior_wealth, 2),
                "net_worth": round(prior_wealth_total + cash_prior_wealth, 2),
            }
        ]

        # Value the portfolio at every month end in a single pass rather than
        # re-fetching every investment and its snapshots once per month.
        month_ends = {
            month: (pd.to_datetime(month + "-01") + pd.offsets.MonthEnd(0))
            for month in months
        }
        inv_values = self.investments_service.get_total_values_at_dates(
            [month_end.strftime("%Y-%m-%d") for month_end in month_ends.values()]
        )

        for month in months:
            month_end = month_ends[month]
            month_end_str = month_end.strftime("%Y-%m-%d")

            bank_balance = prior_wealth_total + float(
                bank_df.loc[bank_df["date_parsed"] <= month_end, "amount"].sum()
            )

            inv_value = inv_values[month_end_str]

            cash_balance = (
                cash_prior_wealth
                + float(
                    cash_df.loc[cash_df["date_parsed"] <= month_end, "amount"].sum()
                )
                if not cash_df.empty
                else cash_prior_wealth
            )

            result.append(
                {
                    "month": month,
                    "bank_balance": round(bank_balance, 2),
                    "investment_value": round(inv_value, 2),
                    "cash": round(cash_balance, 2),
                    "net_worth": round(bank_balance + inv_value + cash_balance, 2),
                }
            )

        return result

    def get_net_worth_growth_by_year(self) -> list[dict[str, Any]]:
        """
        Get how much net worth grew in each calendar year.

        A year's growth is net worth at its end (now, for the running year)
        less net worth at the end of the year before; the first year on record
        starts from the anchor of :meth:`get_net_worth_over_time`, the money
        that was there before tracking began. Loans are not subtracted, exactly
        as on the Net Worth card.

        Growth splits into what the household put aside — the change in bank
        and cash plus the net money moved into investments — and what the
        investments themselves gained or lost on top of that money.

        Returns
        -------
        list[dict[str, Any]]
            One entry per year from the first on record through the current
            one, oldest first, each with ``year``, ``growth``, ``put_aside``
            and ``investment_growth`` (the last two sum to ``growth``). Empty
            when nothing is recorded yet.
        """
        rows = self.get_net_worth_over_time()
        today = date.today()
        current_month = today.strftime("%Y-%m")
        # Later months overwrite earlier ones, so each year keeps its last.
        closing = {
            int(row["month"][:4]): row
            for row in rows[1:]
            if row["month"] <= current_month
        }
        if not closing:
            return []

        invested = self._net_invested_by_year(current_month)
        growth_by_year = []
        previous = rows[0]
        for year in range(min(closing), today.year + 1):
            row = closing.get(year, previous)
            growth = row["net_worth"] - previous["net_worth"]
            investment_growth = (
                row["investment_value"]
                - previous["investment_value"]
                - invested.get(year, 0.0)
            )
            growth_by_year.append(
                {
                    "year": year,
                    "growth": round(growth, 2) + 0.0,
                    "put_aside": round(growth - investment_growth, 2) + 0.0,
                    "investment_growth": round(investment_growth, 2) + 0.0,
                }
            )
            previous = row
        return growth_by_year

    def _net_invested_by_year(self, last_month: str) -> dict[int, float]:
        """
        Get the net money moved into investments each year.

        Parameters
        ----------
        last_month : str
            Last month to count (inclusive), in ``YYYY-MM`` format.

        Returns
        -------
        dict[int, float]
            Deposits less withdrawals by calendar year.
        """
        df = self.repo.get_cashflow_transactions()
        if df.empty:
            return {}
        months = to_month_series(df["date"])
        counted = (df["category"] == INVESTMENTS_CATEGORY) & (months <= last_month)
        moved = df.loc[counted, "amount"].groupby(months[counted].str[:4]).sum()
        return {int(year): -float(amount) for year, amount in moved.items()}
