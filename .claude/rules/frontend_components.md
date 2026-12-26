---
paths:
  - "frontend/src/components/**/*.{ts,tsx}"
---

# Frontend Components - UI Implementation

## Purpose
Components contain **ALL UI implementation logic** for the React application. They render HTML/JSX, handle user interactions, manage local state, and display data fetched via hooks.

**Golden Rule:** Components focus on "how it looks and feels" — Hooks/Services handle "data fetching and business logic".

## Directory Structure

```
frontend/src/components/
├── common/              # Reusable generic UI primitives (Modal, MultiSelect, SelectDropdown, Skeleton, etc.)
├── dashboard/           # Dashboard-specific sections (BudgetSection, RecentTransactionsSection)
├── transactions/        # Transaction page sub-components (FilterPanel, Pagination, BulkActionsBar, RuleBuilder, etc.)
├── budget/              # Budget page sub-components (MonthlyBudgetView, ProjectBudgetView, TransactionCollapsibleList)
├── investments/         # Investment page sub-components
├── fire/                # Early-retirement calculator: form schema, sections, results, tracked-data links
├── layout/              # App layout shell (Layout, Sidebar, TopBar)
├── modals/              # Shared modals used across multiple features (LinkRefundModal, SplitTransactionModal, etc.)
├── ErrorBoundary.tsx          # Error boundary wrapper
└── TransactionsTable.tsx      # Core transaction table (used by Transactions page + budget views)
```

### Where to Place New Components
- **Used by one page only?** → In that page's feature directory (e.g., `components/dashboard/`)
- **Used across multiple features?** → In `components/common/` (generic UI) or `components/modals/` (shared modals)
- **Top-level `components/` root** — only for widely shared feature components like `TransactionsTable.tsx`

## Core Principles

### What Components DO:
- Render UI (JSX) with Tailwind CSS 4 utility classes
- Handle user interactions (onClick, onChange, onSubmit)
- Manage local state (useState, useReducer)
- Display data from props or React Query hooks
- Simple form validation before submission

### What Components DO NOT DO:
- Direct API calls — use custom hooks or `services/api.ts`
- Business logic — complex calculations belong in backend or hooks
- Global state management — use Zustand stores, not prop drilling

## Key Patterns

### Modal Component
Always use the shared `Modal` component from `components/common/Modal.tsx`:
```tsx
import { Modal } from "../common/Modal";

<Modal isOpen={isOpen} onClose={onClose} title={t("modals.editTitle")} maxWidth="2xl">
  {/* Modal body content here — Modal handles overlay, header, scroll lock, accessibility */}
</Modal>
```
- `maxWidth` options: `"sm"` | `"md"` | `"lg"` | `"xl"` | `"2xl"` | `"3xl"` | `"4xl"`
- Use `zIndex="z-[60]"` for modals that open on top of other modals
- Modal handles: backdrop, close button, `aria-modal`, `aria-labelledby`, `useScrollLock`, `useBackToClose` (Back closes it), Escape (`useEscapeToClose`), focus in and back out (`useDialogFocus`), unique `useId()`
- A hand-rolled overlay must call `useBackToClose(open, close)`, `useEscapeToClose(dialogRef, close)` and `useDialogFocus(dialogRef, open)` itself, and carry `role="dialog"`, `aria-modal` and a name — see `frontend_navigation.md`

### Data Fetching with Custom Hooks
Use shared hooks instead of inline `useQuery` calls for commonly fetched data:
```tsx
import { useCategories } from "../../hooks/useCategories";
import { useCashBalances } from "../../hooks/useCashBalances";
import { useTaggingRules } from "../../hooks/useTaggingRules";

const { data: categories } = useCategories();
const { data: cashBalances } = useCashBalances();
const { data: rules } = useTaggingRules();
```
**When to create a new shared hook:** If the same `useQuery` pattern appears in 3+ components.

### Mutations
Every write is a `useMutation`, and how it gives feedback — answer on click
with a `restore`, or a `PendingButton` while it waits; a toast either way when
it fails — is in **`frontend_writes.md`**. Don't invalidate from the
component: the app-wide mutation cache refreshes after every write along the
`RefreshPlan` its `onMutate` returns (CLAUDE.md → PWA / Offline Cache).

#### Don't fan out invalidation in mutation hot paths

`queryClient.invalidateQueries()` with no args marks every cached
query stale and refetches every active observer. The dashboard alone
has ~12 active queries; firing that on every keystroke or every
dropdown change saturates the mobile HTTP/1.1 connection pool, makes
the next user interaction feel frozen, and can leave subsequent
mutations queued behind in-flight refetches (we hit this exact bug
in the dashboard inline tag editor — a tap on the tag dropdown after
a category change couldn't reach the backend until the previous
invalidation cascade drained).

When a mutation's effect on the UI is local and predictable, prefer:

1. A narrow `setQueryData` / `setQueriesData` patch keyed by the
   same identifier the row uses for its React key. The visible row
   updates synchronously, no refetch needed.
2. `invalidateQueries({ queryKey: [<specific key>] })` for the
   handful of derived queries that genuinely changed (analytics,
   aggregates, etc.).
3. Reserve `invalidateQueries()` (no args) for explicit "I just
   imported a backup, refresh everything" flows.

The shared mutation cache (`queryInvalidation.ts`, installed by
`queryClient.ts`) already runs a debounced full invalidation after
every mutation settles. **You do not need to add another one.**
Anything you add on top is pure overhead on the hot path.

It also cancels, on every write, any query that is already fetching
*and* already holds data — so a read computed before your write
cannot land on top of your patch and revert it. Your component
should still call `cancelQueries` in its own `onMutate` if it
patches there: the global guard is the safety net for sites that
forget, and a component that depends on it alone is wrong when
tested against a bare `QueryClient`.

### A list shares one mutation — gate each row on its own write

A list renders one `useMutation` and every row calls it, so `isPending` is
true for the **whole list** while any single row is in flight. Wiring a row's
button to it disables every sibling:

```tsx
// WRONG — one row's write disables the button on all of them
<button onClick={() => markPending.mutate(tx)} disabled={markPending.isPending} />
```

On a slow write that locks the list for seconds, and clicks on the other rows
land on dead buttons and are dropped with no feedback — which reads as the
action not having registered, so the user clicks again. Removing `disabled`
outright is not the fix either: without an optimistic update, nothing stops a
double-submit on the row actually being written.

Gate per row with `usePendingRows`:

```tsx
const writing = usePendingRows();
const markPending = useMutation({
  mutationFn: (tx: Transaction) => api.mark(tx),
  onMutate: (tx) => { writing.begin(rowKey(tx)); },
  onSettled: (_data, _error, tx) => writing.end(rowKey(tx)),
});
// …
<button onClick={() => markPending.mutate(tx)}
        disabled={writing.isPending(rowKey(tx))} />
```

Use the same key the row's React key uses — for transactions that is
`(source, unique_id)`, never bare `unique_id` (see
`backend_repositories.md` → "unique_id Is Per-Table").

Not every `disabled={mutation.isPending}` is wrong. A modal's Save, a form
submit, "Apply rules", closing the selected project — a single control firing
a single write — is exactly what it is for. The rule is about **one mutation
serving many rows**.

### Multi-field inline editors: stage locally, commit on Done

Inline editors with two or more correlated fields (e.g. category +
tag, where the tag's options depend on the chosen category) **must
not** fire a mutation per dropdown change. Treat each editing
session as one atomic edit:

- Hold the in-flight selections in local `useState`
  (`stagedCategory`, `stagedTag`, …) initialised from the row's
  current values when the editor opens.
- Bind each `SelectDropdown`'s `value` and `onChange` to the staged
  state, not to the underlying row data. Dependent dropdowns
  (e.g. tag options) derive from the staged value, not the row.
- The row underneath stays visually unchanged during the session —
  no icon flips, no label rewrites, no progress bars jumping.
- A primary "Done" / "Save" button fires a single mutation with
  the staged values and closes the editor. If nothing changed,
  skip the mutation entirely.
- Re-opening the editor on a different row, or tapping the toggle
  again, discards the staged values.

`RecentTransactionsSection.tsx` is the canonical reference. The
prior per-selection-mutation design was responsible for: the icon
flipping mid-edit, the editor feeling laggy on mobile, the Done
button occasionally eating taps, and the second mutation in a
chained edit failing to reach the backend on HTTP/1.1.

Per-field auto-commit is acceptable **only** for genuinely
single-field controls — a toggle, a debounced search input, a
standalone slider — where there's no dependent state and no
"halfway through" intermediate state for the user to be in.

### Currency Formatting
Always use the shared utility:
```tsx
import { formatCurrency, formatCompactCurrency } from "../../utils/numberFormatting";
```
Never inline `new Intl.NumberFormat("he-IL", ...)` in components.

### TypeScript
- Always define `interface Props` for component props
- Import `Transaction` type from `../../types/transaction` (canonical location)
- Use strict mode — no unused locals or parameters

## Styling

### Design System (CSS Custom Properties)
All colors use CSS custom properties defined in `index.css` (an undefined one
fails silently; `designRules.test.ts` catches it, see `frontend_design.md`):
```
--background, --surface, --surface-light    (backgrounds)
--text, --text-muted                        (text)
--primary, --primary-dark                   (blue text, icons, borders, bars)
--primary-solid, --primary-solid-hover      (blue behind white text)
--success, --danger, --warning              (semantic colors)
```
Use as: `bg-[var(--surface)]`, `text-[var(--text-muted)]`, `border-[var(--surface-light)]`

### Blue Has Three Jobs
No single blue is readable at all of them, so each has its own variable:

| Variable | Job |
|---|---|
| `--primary` | Marks: bars, dots, borders, focus rings, `/10`–`/20` tints |
| `--primary-solid` (+ `-hover`) | A solid fill under white text: buttons, the active nav item |
| `--primary-text` (+ `-hover`) | Blue text and icons on a surface or a tint: links, active tabs |

White text on a fill that is a *separate* element (a sliding toggle pill) is
`text-[var(--on-solid)]`: the light theme turns `text-white` dark unless the
same element carries one of the solid backgrounds listed in `index.css`.
Coloured text is a `-400` shade, never `-500` — only the `-400`s are remapped
for the light theme. Muted text is `--text-muted` at full strength.
`src/colorContrast.test.ts` holds the palette to WCAG AA (4.5:1) in both themes.

### Column Alignment
Table text starts at the start edge. A cell's inner `dir="auto"` element that is
block-level needs `text-left [html[dir=rtl]_&]:text-right` (`rtl:` would follow the
text's own direction), or an English description in the Hebrew UI sits at the far side from its header. Amounts are right-aligned in both
directions (`text-right` with `dir="ltr"`, header `justify-end
rtl:justify-start`), `tabular-nums`, with fixed decimals
(`formatCurrency(x, 2, 2)`), so digits line up. Only income is coloured: a
column where every expense is red says nothing.

### Type Scale
Pick text by its **role**, never by a size that looks right in the one card.
The roles are utilities in `index.css`, each carrying size, weight and line
height, and never colour:

| Class | Use |
|---|---|
| `type-page-title` | The page's `<h1>` |
| `type-section-title` | A group of cards ("Active investments"), a dialog's heading |
| `type-card-title` | Every card's name: a dashboard widget, a chart, an account, a loan |
| `type-item-title` | A named thing among several inside a card (a savings goal, a rule, a pension fund) |
| `type-label` | The small uppercase line naming a figure, column, form field or badge. Never a card's title |
| `type-hero` | The one figure a page or card opens on |
| `type-figure` | A card's main figure |
| `type-stat` | A supporting figure in a row of them |

Everything else is `text-sm` (body, buttons, list rows), `text-xs` (captions,
hints, segmented toggles) or `text-2xs` (11px: badges, dense metadata — nothing
is smaller). Text drawn in a chart is `CHART_FONT_SIZE` (`utils/chartStyle.ts`).
Bold stops at `font-bold`. A role takes a variant when a card needs a smaller
one while narrow: `type-figure @min-[350px]:type-hero`. `src/typeScale.test.ts`
rejects arbitrary sizes, heavier weights, headings without a role, hand-rolled
uppercase, and a size or weight written beside a role.

### Tailwind CSS 4
- Mobile-first responsive: base styles for mobile, `sm:`, `md:`, `lg:` for larger
- Use logical properties for RTL (see `frontend_i18n.md`)
- Use `clsx` for conditional class joining

## System-Specific Rules

### Transaction Lists
Two components render transaction rows:
- `TransactionsTable.tsx` — the Transactions page only (sortable, paginated, bulk selection).
- `dashboard/RecentTransactionsSection.tsx` → `RecentTransactionsFeed` — the dashboard card, and (with `embedded`) every budget pool's list via `budget/TransactionCollapsibleList.tsx`. Date-grouped rows that mount in batches as the list scrolls, so a long pool never renders all its rows up front. Moving a row to another budget month is offered only where the host passes `monthMoves` (the Monthly tab). The dashboard card and the budget lists have a search box (`dashboard/FeedSearchBox.tsx`; the `fullPage` feed leaves it to its host, the phone's Transactions page): it rests at the end of the filters row and spreads over the chips and the source picker while focused, matching through `utils/transactionSearch.ts` like the Transactions page.
- Both fetch what decorates their rows themselves: refund state and its actions through `useRowRefunds()`, drawn by `transactions/refunds/RefundState.tsx`. A host never builds a refund map or passes one down.
- A row's actions go through `utils/rowAddress.ts`, so a split part is written by its split id. A part offers "Edit split" and "Undo split", and no Delete (`split_transactions.md`).
- A **closed** refund shows a plain, non-interactive mark: its record is settled, and removing it from a row would rewrite the budget (the Refunds view's History can still edit, reopen or remove it). Any other can be dropped from the row, after a confirm.

### SQLite Boolean Fields in JSX
SQLite stores booleans as `0`/`1` integers. In JSX, `{0 && <Component />}` renders the string "0".
**Always use:** `{!!value && <Component />}` or `{value > 0 && <Component />}`
