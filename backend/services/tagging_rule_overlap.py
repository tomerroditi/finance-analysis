"""Whether two tagging rules' filters can match the same transaction.

Decided from the condition trees alone — no transaction is consulted — so the
answer holds for charges that have not happened yet. ``TaggingRulesService``
uses it two ways: rules proven apart here can never conflict, and rules that
*can* overlap but share no transaction today are reported as possible future
overlaps rather than refused.

The test is sound and deliberately incomplete: ``False`` means no transaction
can satisfy both trees; ``True`` means none of the contradictions below was
found. Two ``description contains`` conditions always can overlap (some
description holds both words), which is why overlap alone is not a conflict.

The frontend mirrors this module in
``frontend/src/components/transactions/ruleOverlap.ts``; both are checked
against the cases in ``ruleOverlapCases.json`` beside that file.
"""

from itertools import product
from typing import Any

# Text columns a condition can constrain; ``service`` selects the table.
_TEXT_FIELDS = ("description", "account_name", "provider")

# Past this many AND-branches a tree is not expanded and is assumed to overlap.
_MAX_BRANCHES = 512


def can_overlap(first: dict[str, Any], second: dict[str, Any]) -> bool:
    """Tell whether some transaction could match both condition trees.

    Parameters
    ----------
    first : dict
        One rule's condition tree (``AND`` / ``OR`` groups of ``CONDITION``
        leaves).
    second : dict
        The other rule's condition tree.

    Returns
    -------
    bool
        ``False`` only when the filters contradict each other on some field
        in every combination of their branches; ``True`` otherwise, including
        for trees too large to expand.
    """
    first_branches = _branches(first)
    second_branches = _branches(second)
    if first_branches is None or second_branches is None:
        return True
    return any(
        _satisfiable(mine + theirs)
        for mine in first_branches
        for theirs in second_branches
    )


def _branches(node: dict[str, Any]) -> list[list[dict[str, Any]]] | None:
    """Expand a tree into its alternatives, each a list of leaves that must all hold.

    Parameters
    ----------
    node : dict
        A condition tree node.

    Returns
    -------
    list of list of dict, or None
        One list of leaves per way the tree can match; ``None`` when there
        are more than ``_MAX_BRANCHES`` of them.
    """
    kind = node.get("type")
    if kind == "CONDITION":
        return [[node]]
    children = [_branches(child) for child in node.get("subconditions") or []]
    if any(child is None for child in children):
        return None
    if kind == "OR":
        merged = [branch for child in children for branch in child or []]
        return merged if len(merged) <= _MAX_BRANCHES else None
    if kind == "AND":
        total = 1
        for child in children:
            total *= len(child or [])
            if total > _MAX_BRANCHES:
                return None
        return [
            [leaf for part in combination for leaf in part]
            for combination in product(*[child or [] for child in children])
        ]
    # An unrecognised node matches nothing.
    return []


def _satisfiable(leaves: list[dict[str, Any]]) -> bool:
    """Tell whether one transaction could meet every leaf at once.

    Parameters
    ----------
    leaves : list of dict
        ``CONDITION`` leaves, all of which must hold.

    Returns
    -------
    bool
        ``False`` when two of them contradict each other on a field.
    """
    by_field: dict[str, list[dict[str, Any]]] = {}
    for leaf in leaves:
        by_field.setdefault(str(leaf.get("field")), []).append(leaf)

    for field, conditions in by_field.items():
        if field == "amount":
            possible = _amounts_possible(conditions)
        elif field == "service":
            possible = _services_possible(conditions)
        elif field in _TEXT_FIELDS:
            possible = _text_possible(conditions)
        else:
            # An unknown field matches nothing (see ``build_single_filter``).
            possible = False
        if not possible:
            return False
    return True


def _amounts_possible(conditions: list[dict[str, Any]]) -> bool:
    """Tell whether one amount could meet every numeric condition.

    Parameters
    ----------
    conditions : list of dict
        Leaves on ``amount``.

    Returns
    -------
    bool
        Whether the conditions' ranges share at least one value.
    """
    low, low_open = float("-inf"), False
    high, high_open = float("inf"), False
    for condition in conditions:
        operator, value = condition.get("operator"), condition.get("value")
        try:
            if operator == "between":
                bounds = [
                    (float(value[0]), False, "low"),
                    (float(value[1]), False, "high"),
                ]
            elif operator == "equals":
                bounds = [(float(value), False, "low"), (float(value), False, "high")]
            elif operator in ("gt", "gte"):
                bounds = [(float(value), operator == "gt", "low")]
            elif operator in ("lt", "lte"):
                bounds = [(float(value), operator == "lt", "high")]
            else:
                return False
        except (TypeError, ValueError, IndexError):
            return False
        for bound, is_open, side in bounds:
            if side == "low" and (bound > low or (bound == low and is_open)):
                low, low_open = bound, is_open
            if side == "high" and (bound < high or (bound == high and is_open)):
                high, high_open = bound, is_open
    if low > high:
        return False
    return not (low == high and (low_open or high_open))


def _services_possible(conditions: list[dict[str, Any]]) -> bool:
    """Tell whether one transaction table could meet every service condition.

    Parameters
    ----------
    conditions : list of dict
        Leaves on ``service``.

    Returns
    -------
    bool
        ``False`` when two of them name different services.
    """
    named = set()
    for condition in conditions:
        if condition.get("operator") != "equals":
            return False
        named.add(str(condition.get("value")).lower().replace(" ", "_"))
    return len(named) <= 1


def _text_possible(conditions: list[dict[str, Any]]) -> bool:
    """Tell whether one text value could meet every condition on a text field.

    ``contains`` / ``starts_with`` / ``ends_with`` and ``not_contains``
    compare case-insensitively (SQL ``LIKE``); ``equals`` and ``not_equals``
    are exact.

    Parameters
    ----------
    conditions : list of dict
        Leaves on one text field.

    Returns
    -------
    bool
        ``False`` when the conditions contradict each other.
    """
    grouped: dict[str, list[str]] = {}
    for condition in conditions:
        grouped.setdefault(str(condition.get("operator")), []).append(
            str(condition.get("value") if condition.get("value") is not None else "")
        )
    known = {
        "equals",
        "not_equals",
        "contains",
        "not_contains",
        "starts_with",
        "ends_with",
    }
    if set(grouped) - known:
        return False

    contains = [value.lower() for value in grouped.get("contains", [])]
    excluded = [value.lower() for value in grouped.get("not_contains", [])]
    starts = [value.lower() for value in grouped.get("starts_with", [])]
    ends = [value.lower() for value in grouped.get("ends_with", [])]

    exact = set(grouped.get("equals", []))
    if len(exact) > 1:
        return False
    if exact:
        value = next(iter(exact))
        lowered = value.lower()
        return (
            value not in grouped.get("not_equals", [])
            and all(part in lowered for part in contains)
            and not any(part in lowered for part in excluded)
            and all(lowered.startswith(part) for part in starts)
            and all(lowered.endswith(part) for part in ends)
        )

    # Two prefixes (or suffixes) fit one value only if one extends the other.
    for one, other in product(starts, starts):
        if not (one.startswith(other) or other.startswith(one)):
            return False
    for one, other in product(ends, ends):
        if not (one.endswith(other) or other.endswith(one)):
            return False
    # A required fragment that itself holds an excluded one can never appear.
    # (An empty exclusion excludes every value.)
    required = contains + starts + ends
    for banned in excluded:
        if banned == "" or any(banned in fragment for fragment in required):
            return False
    return True
