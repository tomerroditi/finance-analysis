"""
Investments service package.

Modules:

- ``snapshots`` — balance-snapshot CRUD + fixed-rate snapshot generation.
- ``valuation`` — balance resolution, balance-over-time, profit/loss,
  portfolio aggregations, and shared transaction-fetch helpers.
- ``insurance_sync`` — Keren Hishtalmut sync from insurance accounts.
- ``core`` — the public ``InvestmentsService`` class (lifecycle +
  prior-wealth recalc) assembling the mixins.
"""

from backend.services.investments.core import InvestmentsService

__all__ = ["InvestmentsService"]
