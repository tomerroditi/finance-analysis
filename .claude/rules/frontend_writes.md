---
paths:
  - "frontend/src/components/**/*.tsx"
  - "frontend/src/pages/**/*.tsx"
  - "frontend/src/hooks/**/*.ts"
  - "frontend/src/queryInvalidation.ts"
  - "frontend/src/writePlans.ts"
  - "frontend/src/components/budget/budgetOptimistic.ts"
  - "frontend/src/components/common/PendingButton.tsx"
---

# Frontend Writes — Feedback on Every Click

Every write the user makes gets feedback the moment they click, and every
failure is said out loud. A write is one of two kinds, and which one decides
everything else:

| | **Answers on click** | **Waits for the server** |
|---|---|---|
| When | The result is predictable from what the cache already holds: a retag, a split, a refund mark/cancel/close/reopen/link, a month move, a delete, a toggle, a rename, a reorder | Only the server knows the answer: a create that needs a server id, a calculation, a backup, a scrape, a write whose effect the client can't place (a new date or amount) |
| On click | The screen changes before the request goes out | The control that fired it spins (`PendingButton`) and stays disabled; a dialog stays open |
| On success | The refetch confirms (or corrects) the patch | The new state lands; the dialog closes in `onSuccess` |
| On failure | The patch is put back **and** a toast says so | The control stops spinning **and** a message says so |

Prefer answering on click whenever the result is predictable. A spinner is
the fallback, not the default.

## Writes that answer on click

The mechanics live in `onMutate`:

1. **Patch the cache** with `setQueryData` / `setQueriesData` — every cached
   copy the user can see (the list, every budget month, the refund list
   behind a badge…). Reuse the shared patchers rather than writing your own:
   `budgetOptimistic.ts` (`applyRowChanges` and its wrappers
   `patchBudgetForRetag` / `ForDelete` / `ForSplit` / `ForMonthMove` /
   `patchBudgetNets`, which re-run the backend's claim order) and
   `writePlans.ts` (transaction lists, refund caches, month moves).
2. **Return `{ restore, refresh }`.** `restore` puts every patched cache back;
   `refresh` is the write's `RefreshPlan` (`queryInvalidation.ts`). The key is
   **`restore`**, always — not `previous`, `snapshot` or a hand-rolled
   rollback in `onError`. The mutation cache reads that key to know the write
   changed the screen ahead of the server.
3. **`onError: (_e, _v, context) => context?.restore()`** — nothing else.
   The toast is the mutation cache's job (below).

You do **not** need to cancel in-flight reads (the mutation cache drops any
read older than the write, `dropReadsOlderThanTheWrite`) or invalidate
anything (the plan does). A dialog for such a write may close in `onMutate`
(`SplitTransactionModal` does): the mutation's options-level callbacks belong
to the mutation, not the component, so `onError` still restores and the
toast still shows after the dialog unmounted.

A button for an answer-on-click write keeps a plain double-submit guard
(`disabled={x.isPending}` or a `usePendingRows` key) and **no spinner** — the
change is already on screen, and a spinner on something done is noise.
Often the button is gone anyway (the refund button gives way to its badge).

## Failures are never silent

The app-wide mutation cache (`createMutationCache` → `onError`) dispatches
`write-failed`, and `useWriteFailedToast` (mounted once in `App.tsx`) turns
it into one toast per 2 s burst:

- a write whose `onMutate` returned `restore` → **"Couldn't save that
  change, so it was undone."** (`common.writeReverted`);
- a write with **no `onError` of its own** → **"Couldn't save that change.
  Please try again."** (`common.writeFailed`).

So most writes need nothing. A write that already tells the user itself —
its own toast, an error inside its dialog, a caller's `try/catch` around
`mutateAsync` — sets **`meta: { reportsOwnError: true }`** so the user is not
told twice (`SplitTransactionModal`, `TransactionEditorModal`, the delete in
`TransactionsTable` / `RecentTransactionsFeed`, `BudgetRuleModal`'s callers,
`useYearlyRuleMutations`, `LinkRefundModal`, …). A waiting write with an
`onError` that shows nothing is a bug: either show something or drop the
`onError` and let the cache speak.

**Why it was refused.** A refusal the user can act on (a category still used
by a rule, a duplicate name) comes back as a sentence in `detail`.
`serverMessage(error)` (`utils/serverMessage.ts`) returns it, or `undefined`
when the server said nothing readable, so the pattern is
`serverMessage(error) ?? t("…failed")`. The sentence is in English; put it
under a translated title.

## Writes that wait

The control that fires the write is a **`PendingButton`**
(`components/common/PendingButton.tsx`):

```tsx
<PendingButton
  pending={save.isPending}
  onClick={() => save.mutate(payload)}
  disabled={!canSave}            // the other reasons it is disabled, not the pending flag
  icon={<Save size={16} />}      // the spinner takes the icon's place while pending
  spinnerSize={16}               // match the icon it replaces
  className="…"
>
  {t("common.save")}            {/* the label stays, so the button keeps its size */}
</PendingButton>
```

It is disabled, `aria-busy` and spinning while `pending`; without `icon` the
spinner goes ahead of the label; icon-only buttons pass `icon` and no
children. Rules:

- **One row's write spins one row.** A list shares one mutation, so derive
  the row's flag from the write's variables
  (`del.isPending && del.variables === row.id`) or a `usePendingRows` key —
  never the bare `isPending`, which would spin every row (`frontend_components.md`
  → "A list shares one mutation"). Several writes on one row each spin their
  own control (`GoalsSection`'s `GOAL_WRITES`).
- **A dialog stays open until the write lands**, and its host closes it in
  `onSuccess` — never close it in the submit handler (`ProjectModal` used to,
  and a failure then had nowhere to show). A form likewise clears itself only
  on success (the add-envelope form on the Transactions page).
- **The cancel button may disable while the write is out**; it is not the
  trigger and stays a plain `<button>`.
- **A layout the wrapper would break** (a `justify-between` row whose right
  badge should become the spinner) passes `ownSpinner` and draws
  `<SavingSpinner />` itself.
- **Not a button** (Enter in an inline rename): make the input `readOnly`
  while pending, guard the key handler against a second submit, and show
  `<SavingSpinner />` beside it (`CategoryDetailPanel`).
- **A read the user waits on** (Calculate) gets the same treatment.

## Checklist for a new write

1. Can the client predict the result from the cache? → answer on click:
   patch in `onMutate`, return `{ restore, refresh }`, `onError` restores.
2. Otherwise → `PendingButton` on its trigger; dialog closes in `onSuccess`.
3. Does it already show its own error? → `meta: { reportsOwnError: true }`.
   Otherwise leave error reporting to the mutation cache.
4. Give it a `RefreshPlan` ("What a write cancels, patches and refetches" below) — never
   invalidate from the component.
5. e2e: hold the write with `page.route` and assert what the user sees while
   it is out (the patched screen, or the busy button), then that the server's
   answer agrees.

## Guards

- `src/pendingButtons.test.ts` — source scan: a plain `<button>` whose
  `disabled` reads the pending flag of a write that waits (a mutation in the
  file with no `restore`, a row tracker it begins, or a pending prop) fails
  unless it is a dialog's cancel.
- `src/queryInvalidation.test.ts` → "a failed write" — which failures toast,
  with which wording, and the opt-out.
- `e2e/budget-instant-actions.spec.ts` — refund mark / month move / split
  answer while the write is held; a refused mark undoes itself and toasts; a
  rule delete spins its button until the server answers.
- `budgetOptimistic.test.ts`, `writePlans.test.ts` — the shared patchers.

## What a write cancels, patches and refetches

- **Every write cancels the reads that predate it.** The mutation cache's `onMutate` drops any query already fetching *and already holding data*, then sweeps 200 ms after the write settles. A read in flight when a write starts was computed against the pre-write state, and React Query only supersedes an older fetch with a newer *fetch* — a `setQueryData` patch is not a fetch, so without this the older response lands on top and restores what the user just changed. A query with no data yet is left alone (nothing to overwrite, and cancelling it would restart a page's first load). The sweep is on `onSettled`, not `onSuccess`, so a failed write still re-issues what it cancelled. The cancel runs again on success (a read started mid-write may predate the commit), which is what lets every later refetch pass `cancelRefetch: false` and *join* one already under way rather than restarting it; restarting sent every budget read three times per retag. Every read a write cancelled is asked again by the sweep whatever the write's plan skips or limits — the cancel put its old data back. A call that writes nothing a read shows (2FA submit, the idempotent cash-balance migration) is a plain call, not a mutation. Guard: `frontend/src/queryInvalidation.test.ts`.
- **A write refreshes what it changed, what's on screen first.** A mutation's `onMutate` may return `{ refresh: RefreshPlan }` (`queryInvalidation.ts`): `first` — mounted queries refetched the moment the write succeeds, before anything else — and `skip` — reads the write cannot have changed, neither refetched nor marked stale. The sweep (`refreshInOrder`) invalidates the rest only once `first` is back; a failed write ignores its plan and refreshes everything; a burst skips only what every write in it skips. The browser runs six requests at a time, so without ordering the ~25 post-write refetches queued the month the user just retagged in behind the trend, the alerts and every dashboard card. Every tagging write — the table's bulk tag/clear, `RecentTransactionsFeed`'s inline tag/clear (the dashboard card and every budget pool), `TransactionEditorModal` — takes its plan from `patchBudgetForRetag`: the months whose cached analysis listed the row go first, every other cached month and `UNCHANGED_BY_RETAG` (rules, categories, accounts, app status) are skipped, and a row no cached month listed (tagged from the Transactions page) widens `first` to every month. `widenForCascade` drops the month scoping when the reply's `refunds_retagged` says linked refunds moved too; cash balances are skipped unless a cash row was retagged. Tagging writes (table and feed) also patch every cached transaction list in `onMutate` (`writePlans.ts` → `patchTransactionLists`; whole rows only, never split parts) and restore it on error; deletes take their rows off the lists the same way. The other shared plans live in `writePlans.ts`: `REFUND_WRITE_PLAN` (mark/cancel/close/reopen/unlink a refund, or edit its amount: refunds and budget months first; never static reads, holdings, cash, the retirement plan), `REFUND_LINK_PLAN` (link / fix tag mismatches), `UNCHANGED_BY_ROW_WRITE` (create/edit/delete a row). Narrower ones sit with their write: a month override refreshes only budget reads plus insights and the forecast, a recurring verdict the Overview and forecast first and never rows/goals/balances, an insight dismissal and a refund note only their own list (`only`). Every write in `TransactionsTable`, `RecentTransactionsFeed` and on the Transactions page is a mutation (the feed's month move and refund actions, `SplitTransactionModal` and `TransactionFormModal` included), so no host passes `onTransactionUpdated` / `onSuccess` refetches — invalidating there as well would refetch exactly what the plan skips. The Transactions page's service filters `select` over the one merged list rather than fetching their own.
- **A retag moves the budget row on click.** `components/budget/budgetOptimistic.ts` re-runs the backend's claim order (`ledger.assign_claims`: project category, then a yearly rule, then the most specific monthly rule, else Other Expenses; non-expense categories leave every pool) for each retagged row against every cached monthly analysis, moving the row and its net cost before the request is sent, and restores them if the write fails. It knows projects from `projects-status` (the Monthly view loads it for this) and yearly rules only from a cached Yearly tab; split parts and date/amount edits are left to the server. Guard: `budgetOptimistic.test.ts` and `e2e/budget-retag-refresh.spec.ts` (holds every analysis response, asserts the row has already moved, then that only its month was fetched again). **Every other row action answers on click the same way**, through the one engine behind it (`applyRowChanges`: each listed row a write reaches becomes zero or more rows, each claimed afresh, plus rows arriving from another month): a delete takes the row out (`patchBudgetForDelete`), a split puts its parts in its place in the budget and every transaction list and closes the dialog as the request goes out (`patchBudgetForSplit`, `splitInTransactionLists`), a month move takes the row out of one month and into the other's claiming rule (`patchBudgetForMonthMove`, inside `planMonthMove`), and a refund write (`writePlans.ts`: `markPendingRefund`, `cancelPendingRefund`, `closePendingRefund`, `reopenPendingRefund`, `patchRefundLink`) patches the refund list behind every row's badge, each month's awaiting-refunds section, and what the purchase nets to — marked: less the expected amount; cancelled: gross again; closed: less what came back; reopened: less the expected amount again; a link made or removed moves only the refund's totals and status (an open refund already counts what it expects back). A refund's own netting and split parts' refunds are left to the server. Guard: `writePlans.test.ts`, `budgetOptimistic.test.ts`, `e2e/budget-instant-actions.spec.ts` (holds the write itself and asserts the list and figures already changed). **Every write gives feedback on click, and no failure is silent** — full rules in `.claude/rules/frontend_writes.md`. A write whose result the cache can predict answers on click: its `onMutate` patches and returns `restore` (that key, not `previous`/`snapshot`), its `onError` calls it. A write only the server can answer puts a `PendingButton` (`components/common/PendingButton.tsx`: disabled, `aria-busy`, spinning in place of its icon) on its trigger, and its dialog closes in `onSuccess`, never on submit. The mutation cache's `onError` dispatches `write-failed`, which `useWriteFailedToast` turns into one toast per burst — "…so it was undone" for a write that returned `restore`, "couldn't save" for one with no `onError` of its own; a write that reports its own failure sets `meta: { reportsOwnError: true }`. Guards: `src/pendingButtons.test.ts` (a plain `<button>` disabled on a waiting write's pending flag fails), `queryInvalidation.test.ts`, `e2e/budget-instant-actions.spec.ts`.
- **The Monthly tab loads the viewed month first.** Its neighbours (−1, +1, −2, +2) are prefetched only once the viewed month has arrived, one at a time (`components/budget/prefetchNeighbourMonths.ts`, shared with the dashboard card's Monthly tab, which used to prefetch eleven months at once): requests that run together share the server's CPU, and fired with it they made the viewed month arrive third (6.5 s cold, vs 1.4 s). **Never a month after the current one** — the first read of an empty current/future month auto-fills it, a write that discards the server cache and would copy rules mid-edit; navigating there still fetches it. An auto-fill (`copied_from`) marks the other cached months stale with `refetchType: "active"` rather than refetching every one. Pending refunds and month overrides only decorate the rule lists, so the budget views fetch them once a list is expanded. Server-side, `BudgetService.get_claims` — the whole-history claim ledger every budget read aggregates from — is shared through `data_cache`, so the first read after a write builds it and the month, its neighbours, the trend and the alerts reuse it (~0.5 s → ~0.15 s a month). The same goes for the other whole-history reads: `TransactionsService.get_data_for_analysis` (a copy per caller), the savings-goal context (`savings_goals.context`, read-only — every `/budget/analysis` month carries it), every investment's valuation inputs (`investments.valuation_inputs`, one bulk pass behind the investments, net-worth and retirement reads) and the cash-flow forecast (keyed by the day, so the insights strip reuses the route's). The trend and the alerts sum rule spend through `_month_totals` without listing transactions. Auto-fill returns before its `rollback()` when there is no earlier month/year to copy, because any rollback discards the whole cache.
- **Budget, goal, category and account writes carry plans too, and never invalidate on their own.** Monthly/yearly/project rule writes take `monthlyRulePlan` / `yearlyRulePlan` / `projectPlan`, savings-goal writes `savingsGoalPlan` (`components/budget/budgetPlans.ts`): the edited month / year / project (or free cash) first, and the families the write cannot reach skipped — rules never touch the ledger, investments, cash or goals, and only insights and the forecast among analytics; a project create/delete reaches every analytics read that excludes projects. Investments use `investmentPlan`; liabilities, tagging rules, categories, data sources, Early Retirement and settings name theirs inline (`only: []` for a write that changes nothing else, e.g. "Check now"; a disconnect that wipes data names no plan and refreshes everything). Nothing returns a promise from `onSuccess`/`onSettled` (TanStack awaits it, holding a row's pending state and the sweep until the refetch lands). Reads are never mutations: `POST /fire/calculate` is a plain call and a provider's login fields a `fetchQuery`. Answer-on-click patches: yearly close/delete, goal links, snapshot edits, insurance renames, icon changes, tagging-rule deletes, and inline category/tag creation (`useCategoryTagCreate` puts the name in the cached map before the request and no longer awaits the map's refetch). `GoalLinkAction` reads the goal list from the cache and fetches it only when its popover opens. Guards: `budgetPlans.test.ts`, `investmentPlans.test.ts`, `e2e/budget-requests.spec.ts`.
