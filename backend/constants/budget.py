"""Budget-related field name constants and special sentinel values.

Column name strings used when accessing budget rule DataFrames, and the
``TOTAL_BUDGET`` sentinel that represents an overall monthly spending cap.
"""

ID = "id"
CATEGORY = "category"
TAGS = "tags"
NAME = "name"
AMOUNT = "amount"
MONTH = "month"
YEAR = "year"
ALL_TAGS = "all_tags"
IS_CLOSED = "is_closed"
IS_INHERITED = "is_inherited"

TOTAL_BUDGET = "Total Budget"

PERIOD_TYPE = "period_type"
PERIOD_MONTHLY = "monthly"
PERIOD_YEARLY = "yearly"
PERIOD_PROJECT = "project"
