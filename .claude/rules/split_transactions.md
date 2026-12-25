---
paths:
  - "backend/services/transactions_service.py"
  - "backend/repositories/transactions/**/*.py"
  - "backend/repositories/split_transactions_repository.py"
  - "backend/routes/transactions.py"
  - "frontend/src/components/modals/SplitTransactionModal.tsx"
  - "frontend/src/utils/rowAddress.ts"
  - "frontend/src/utils/splitParts.ts"
  - "frontend/src/hooks/useUndoSplit.ts"
---

# Split Transactions — Architecture & Lifecycle

A single bank/credit-card/cash transaction can be split across multiple
categories or tags (e.g. one supermarket charge that's part Food, part
Household). This file documents the data shape and the layering rules so
the split lifecycle stays consistent across services, repos, and routes.

## Data model

| Table                | Role                                                       |
|----------------------|------------------------------------------------------------|
| Source table         | Original row stays put; `type` column flips to `split_parent` |
|                      | (sources: `bank_transactions`, `credit_card_transactions`, |
|                      | `cash_transactions`, `manual_investment_transactions`)     |
| `split_transactions` | One row per slice, FK `transaction_id` + `source` table    |

The original transaction is **never** deleted when split. It stays in its
source table flagged `type = "split_parent"` so the audit trail is
preserved. Reverting a split flips `type` back to `"normal"` and drops all
`split_transactions` rows for that parent.

## Layering — who calls what

```
route -> TransactionsService.split_transaction()  -> TransactionsRepository.split_transaction()
                                                         -> source repo: update_transaction_by_unique_id()
                                                         -> SplitTransactionsRepository.add_split() per slice

route -> TransactionsService.revert_split()       -> TransactionsRepository.revert_split()
                                                         -> source repo: update_transaction_by_unique_id()
                                                         -> deletes the parent's slices

route -> TransactionsService.update_split_tagging() -> SplitTransactionsRepository.update_tagging()
```

**Rules:**

- Routes call **service** methods only (`TransactionsService.split_transaction`,
  `TransactionsService.revert_split`). They never instantiate
  `TransactionsRepository` for split operations.
- Service methods raise the `AppException` subclasses from `backend/errors.py`
  on failure (`ValidationException` → 400, `EntityNotFoundException` → 404);
  the global handler maps them, so routes carry no try/except. They never
  raise generic `Exception`.
- The repository is the only layer that touches the DB and is responsible for
  committing or rolling back the multi-step split write.

## Read-side: merging splits with originals

Use `TransactionsService.get_table_for_analysis(service, include_split_parents=False)`
to read transactions for analysis. It:

1. Fetches the source table.
2. Drops any row marked `split_parent`.
3. Concatenates the matching rows from `split_transactions` (which carry the
   per-slice `amount`, `category`, `tag`).

`include_split_parents=True` keeps the parents (with `type = "split_parent"`)
so the caller can choose to exclude them — this is occasionally useful for
audit views but is **not** the default. KPIs always use the merged view.

## Editing a split transaction

A part's category and tag are written on their own
(`PUT /transactions/splits/{split_id}`, or `split_ids` in a bulk tag), and the
refund money linked to the part follows it. The parent's `amount` is refused
while the split stands — the parts add up to it.

## What hangs off the parent

- **Refunds.** A pending refund can attach to a slice, not just to the original
  transaction. That's why `pending_refunds` records `source_type`
  (`"transaction"` or `"split"`) and `source_id` separately. Always honor
  `source_type` — a refund linked to a split must not reduce the parent's
  balance again. One attached to the whole transaction is netted out of its
  parts by size (`PendingRefundsService._share_over_parts`), since the parent
  is not in the merged view. Splitting the *incoming* refund pins each link to
  the part it covers (`pin_links_to_parts`).
- **Budget month.** A move made on the whole transaction applies to every part
  without one of its own (`BudgetMonthOverrideService.get_override_map`). The
  first part moved by itself hands the parent's move down to all of them, so
  one can be sent back alone.
- **Holdings.** Splitting and reverting run inside `TransactionWriteEffects`,
  because a part can name another investment than its parent did.

## Notes

A transaction's `note` is on the whole transaction, not on a slice: the merged
view copies the parent's `note` onto every part, and `split_transactions` has
no note of its own. A write addressed to a part goes to its parent — the
frontend resolves that with `noteTarget` (`frontend/src/utils/transactionNote.ts`),
which reads the part's `parent_unique_id`. Splitting, re-splitting and
reverting never touch the note.

## Frontend invariants

- The `SplitTransactionModal` UI must constrain the sum of slice amounts to
  equal the parent amount before allowing save.
- The dialog works in sizes, not signed amounts: every part of an expense is
  spending and every part of an income is money in, so the user never types
  a minus sign. The summary, the amount boxes and "left to split" / "over by"
  are all positive; a typed minus is dropped, and the parent's sign is put
  back only when the request is built (`components/modals/splitAmounts.ts`).
  The API still stores signed slices and still accepts mixed signs.
- Each part has a "Fill leftover" button that sets it to the total less every
  other part (`leftoverFor`), disabled once the split balances or the other
  parts already cover the total. The amount boxes are `<NumberInput>`s, so an
  added part starts as an empty box rather than a "0" to type around.
- **A part is addressed, never by its `unique_id`.** The merged lists give it
  `unique_id: "split_<id>"`, which names no stored row. `utils/rowAddress.ts`
  decides where a write goes: the part's tag to `/transactions/splits/{id}`
  (`split_ids` in a bulk tag), its refund and month move to
  `source_type: "split"`, a goal link likewise, and the split itself to
  `parent_unique_id`. Lookups key on `rowKey` / `sourceRowKey` / `linkRowKey`,
  so transaction #7 and part #7 of one table never answer for each other.
- **What is on the whole transaction shows on every part** that has none of
  its own: a refund awaited on it, a goal link, a month move, the note.
- Any part opens "Edit split" on the whole transaction, filled with every part
  on file (read from the unfiltered merged list, since the row's own list may
  hold only some of them), and "Undo split" (`useUndoSplit`), which asks first
  because refunds and month moves on the parts go with them. Delete is not
  offered on a part, and its amount is locked.
- A split, a re-split and an undo answer on click: `splitInTransactionLists` /
  `unsplitInTransactionLists` patch every cached list, `patchBudgetForSplit` /
  `patchBudgetForUnsplit` every cached month. The whole row is rebuilt from
  the `parent_*` fields any one part carries (`wholeOf`); new parts get
  negative stand-in ids, which `writableAddress` refuses, until the refetch.

## Anti-patterns (do NOT)

- Don't delete the source row when splitting; you'll lose the audit trail
  and break refund linking.
- Don't write splits without flipping the parent's `type` to `split_parent`;
  the read-side dedup logic relies on that flag.
- Don't call `TransactionsRepository.split_transaction` directly from a
  route — go through the service.
- Don't catch anything in the route layer for split errors. The service
  raises an `AppException` subclass for failure; let everything propagate to
  the global handlers.
