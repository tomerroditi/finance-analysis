"""Capital-gains tax on portfolio withdrawals.

Israeli CGT is 25% on real gains, and the reference applies it by grossing the
withdrawal up: to spend `need` net you must sell enough that what remains after
tax equals `need`. The 25% is withheld at every age; what the seller really
owed on the year's gains is settled the following January (settlement.py).

The `flat` lot method — the reference's default — treats every shekel of the
balance as the same blend of principal and gain:

```
g = (balance - basis) / balance          # unrealised gain fraction
W = need / (1 - rate * g)                # gross sale, capped at the balance
tax = W * rate * g
basis -= W * (1 - g)                     # basis is consumed proportionally
balance -= W
```

Verified to 0.1 against `fixtures/cf_credit_0`, across 26 consecutive months
including the final partial withdrawal that leaves a shortfall.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from backend.services.fire import israeli_tax
from backend.services.fire import lots as lot_math
from backend.services.fire.models import LotMethod, Portfolio

CAPITAL_GAINS_RATE = israeli_tax.CAPITAL_GAINS_FLAT_RATE
"""Israeli CGT on securities. Confirmed by fitting `cf_credit_0` exactly."""


@dataclass
class TaxableAccount:
    """A portfolio balance together with its cost basis.

    Under the `flat` method the basis is a single pooled number. Under FIFO or
    LIFO the account also carries an explicit lot list, since which lots a sale
    consumes decides how much of it is taxable (lots.py).
    """

    balance: float
    basis: float
    method: LotMethod = LotMethod.FLAT
    lots: list[lot_math.Lot] = field(default_factory=list)
    _unsettled: float = 1.0
    """Growth not yet applied to the lots.

    Every lot grows by the same factor, and a pool can hold ~900 of them, so
    growth accumulates here and is applied only when a sale reads the pool.
    A lot bought meanwhile is stored net of it, so settling cannot credit it
    with growth from before it was bought."""

    @classmethod
    def from_portfolio(cls, portfolio: Portfolio) -> TaxableAccount:
        """Build the opening state — `profit_fraction_pct` sets how much is already gain."""
        gain = portfolio.balance * portfolio.profit_fraction_pct / 100
        return cls(
            balance=portfolio.balance,
            basis=portfolio.balance - gain,
            method=portfolio.lot_method,
            lots=(
                lot_math.opening_lots(
                    portfolio.balance,
                    portfolio.profit_fraction_pct / 100,
                    portfolio.monthly_factor,
                )
                if portfolio.lot_method is not LotMethod.FLAT
                else []
            ),
        )

    @property
    def gain_fraction(self) -> float:
        """Share of the balance that is unrealised gain."""
        if self.balance <= 0:
            return 0.0
        return max(self.balance - self.basis, 0.0) / self.balance

    def deposit(self, amount: float) -> None:
        """Deposit into both balance and basis, buying a lot at par."""
        if amount <= 0:
            return
        self.balance += amount
        self.basis += amount
        if self.method is not LotMethod.FLAT:
            if self._unsettled == 0.0:
                self._settle()  # a fee of 100% zeroed the pool; nothing to scale by
            self.lots.append(lot_math.Lot(basis=amount, value=amount / self._unsettled))

    def grow(self, factor: float) -> None:
        """Growth lifts values only — the extra is unrealised gain."""
        self.balance *= factor
        if self.lots:
            self._unsettled *= factor

    def _settle(self) -> None:
        if self._unsettled != 1.0:
            for lot in self.lots:
                lot.value *= self._unsettled
            self._unsettled = 1.0

    def withdraw_net(self, need: float) -> tuple[float, float]:
        """Sell enough to net `need`. Returns `(net_received, tax_withheld)`.

        25% of the realised gain is withheld at source whatever the seller's
        age, so the gross-up is closed form: pooled under `flat`, and a walk
        down the lot ladder under FIFO or LIFO (lots.py). What the gain really
        costs is worked out once a year (settlement.py).
        """
        if self.balance <= 0 or need <= 0:
            return 0.0, 0.0
        self._settle()

        if self.method is LotMethod.FLAT:
            gain_share = self.gain_fraction
            gross = min(
                need / max(1 - CAPITAL_GAINS_RATE * gain_share, 1e-9), self.balance
            )
            gain = gross * gain_share
            self.basis -= gross - gain
        else:
            gross = min(
                lot_math.gross_for_net(
                    self.lots, self.method, need, CAPITAL_GAINS_RATE
                ),
                self.balance,
            )
            gain = lot_math.realised_gain(self.lots, self.method, gross)
            self.basis = sum(lot.basis for lot in self.lots)
        self.balance -= gross
        tax = CAPITAL_GAINS_RATE * gain
        return gross - tax, tax
