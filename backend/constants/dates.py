"""Calendar bounds shared by the request schemas and the services."""

# Years outside this window are typos, not budgets or savings plans, and used
# to reach the service layer as real rows (or, for auto-fill and the goal
# timeline, hundreds of months of them).
MIN_YEAR = 2000
MAX_YEAR = 2100
