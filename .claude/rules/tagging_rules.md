---
paths:
  - "backend/services/tagging_rule*.py"
  - "backend/repositories/tagging_rule*.py"
  - "backend/routes/tagging_rules.py"
  - "backend/models/tagging_rules.py"
  - "frontend/src/components/transactions/Rule*"
  - "frontend/src/components/transactions/rule*"
  - "frontend/src/components/transactions/PossibleOverlapNote.tsx"
  - "frontend/src/components/categories/Rule*"
  - "frontend/src/components/transactions/Tag*"
  - "frontend/src/components/transactions/tag*"
---
# Tagging Rules

The one-by-one review queue that writes these rules is in `CLAUDE.md` → "Untagged
transactions are reviewed one at a time".

- **The rules list** (`components/categories/RulesSection.tsx`, opened from the Categories page): one row per rule under its category — the tag, then what it matches in words (`RuleConditionSummary`). A row opens the editor; Edit, Apply and Delete sit in its "More actions" menu. The stored rule name is not shown (the editor writes it as "category - tag"), only searched; the search reads the condition values too.
- **Tagging rules:** a `service` condition holds for the rows of the table it names and narrows only the AND/OR branch it sits in. No priority column and no ranking — a transaction matched by rules that assign different pairs is *contested* and no rule tags it (`TaggingRulesService._contested`; `apply_rules`, a single rule's apply and `overwrite` all leave it as it is), so a new one stays untagged and the review queue offers each disagreeing rule's pair (`tag-review-rules-disagree`) instead of history alone. Conflict detection reads the filters first, the data second: `backend/services/tagging_rule_overlap.py` (`can_overlap`, mirrored in the browser by `components/transactions/ruleOverlap.ts` — both run the shared cases in `ruleOverlapCases.json`) decides whether any transaction, present or future, *could* match two rules (disjoint amount ranges, different services, contradicting description/account texts; `not_contains` / `not_equals` exist so a rule can step out of another's way). Rules proven apart never conflict; rules that could overlap and assign different pairs are rejected only when a current transaction matches both, and otherwise saved — `POST /rules/validate` lists them as `possible_overlaps`. `apply?overwrite=true` resets every matching transaction (hand-tagged included — the tables don't record who set a tag)
