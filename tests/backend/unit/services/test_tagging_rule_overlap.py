"""Tests for the filter-only overlap test between two tagging rules."""

import json
from pathlib import Path

import pytest

from backend.services.tagging_rule_overlap import can_overlap

# Shared with the frontend's mirror of this module, so the two cannot drift.
CASES = json.loads(
    (
        Path(__file__).resolve().parents[4]
        / "frontend/src/components/transactions/ruleOverlapCases.json"
    ).read_text(encoding="utf-8")
)


def _leaf(field: str, operator: str, value) -> dict:
    """Build one CONDITION leaf."""
    return {"type": "CONDITION", "field": field, "operator": operator, "value": value}


class TestCanOverlap:
    """``can_overlap`` judges two condition trees by their filters alone."""

    @pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
    def test_shared_cases(self, case):
        """Every shared case answers as recorded, whichever rule comes first."""
        assert can_overlap(case["a"], case["b"]) is case["overlap"]
        assert can_overlap(case["b"], case["a"]) is case["overlap"]

    def test_a_tree_too_large_to_expand_is_assumed_to_overlap(self):
        """Past the branch cap the answer is the cautious one, not a crash."""
        wide = {
            "type": "AND",
            "subconditions": [
                {
                    "type": "OR",
                    "subconditions": [
                        _leaf("description", "contains", f"{group}-{i}")
                        for i in range(8)
                    ],
                }
                for group in range(4)
            ],
        }
        assert can_overlap(wide, _leaf("amount", "lt", 0)) is True

    def test_a_malformed_amount_matches_nothing(self):
        """A non-numeric amount bound cannot be met, so nothing overlaps it."""
        assert can_overlap(_leaf("amount", "lt", "abc"), _leaf("amount", "lt", 0)) is False
