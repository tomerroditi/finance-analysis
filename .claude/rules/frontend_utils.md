---
paths:
  - "frontend/src/utils/**/*.{ts,tsx}"
  - "frontend/src/hooks/**/*.{ts,tsx}"
  - "frontend/src/types/**/*.{ts,tsx}"
  - "frontend/src/stores/**/*.{ts,tsx}"
  - "frontend/src/services/**/*.{ts,tsx}"
---

# Frontend Non-Component Layers — Utils, Hooks, Types, Stores, Services

## Directory Overview

```
frontend/src/
├── utils/          # Pure helper functions (no React, no side effects)
├── hooks/          # Custom React hooks (data fetching, shared state logic)
├── types/          # Canonical TypeScript type definitions
├── stores/         # Zustand global state stores
├── services/       # API client (axios-based)
├── context/        # React Context providers
├── locales/        # i18n translation files (en.json, he.json)
└── mocks/          # Demo mode mock data
```

## Utils (`utils/`)

Pure helper functions — stateless, no React, no side effects.

| File | Purpose | Key Exports |
|------|---------|-------------|
| `numberFormatting.ts` | Currency display — canonical `<sign><magnitude><NBSP>₪` layout, wrapped in U+2066 (LRI) / U+2069 (PDI) so output is bidi-stable under RTL | `formatCurrency(value, maxDigits?)`, `formatCompactCurrency(value)` (whole K from 10K up: axes, badges), `formatShortCurrency(value)` / `formatShortAmount(value)` (46.5K, 1.25M: balances the user watches move), `formatChange(value)`, `formatPercentChange(value)` |
| `dateFormatting.ts` | Date display (date-fns, Hebrew locale) and local calendar keys | `formatDate()`, `formatMonth()`, `formatMonthYearShort()`, `todayISO()`, `monthsAgoKey(count)`, `daysSince()` |
| `lastScrapes.ts` | Whether an account's last sync was today | `isScrapedToday()` |
| `serverMessage.ts` | The sentence a refused request came back with, if it has one | `serverMessage(error)` |
| `textFormatting.ts` | Provider/service labels (bilingual) | `humanizeProvider()`, `humanizeService()`, `PROVIDER_LABELS`, `PROVIDER_LABELS_HE` |
| `taggingRuleEval.ts` | Evaluate tagging rule conditions against transactions | `findMatchingRule()`, `evalConditionTree()` |
| `rowAddress.ts` | Which stored record a listed row is, and how a write names it — a split part's `unique_id` ("split_7") exists only in the merged lists, so nothing sends it or keys a lookup by it (`split_transactions.md`) | `rowAddress()`, `writableAddress()`, `rowKey()`, `wholeRowKey()`, `sourceAddress()`, `bulkBatches()`, `isPart()`, `isManualEntry()` |
| `uncategorized.ts` | The one meaning of "waits for a category", behind every such count, filter and the review queue; matches the backend's uncategorized count (a category without a tag is an answer) | `isUncategorized()` |
| `chartStyle.ts` | Recharts chart style constants, touch detection | `CHART_COLORS`, `AXIS_DEFAULTS`, `BAR_RADIUS`, `formatAxisNumber()`, `hexToRgba()`, `isTouchDevice` |

**Rules:**
- Always use `formatCurrency()` / `formatCompactCurrency()` / `formatChange()` from `numberFormatting.ts` — never inline `new Intl.NumberFormat()`. Inline calls skip the LRI/PDI wrapper and emit ₪ on the wrong side under RTL.
- The helpers' canonical layout is `<sign><digits><NBSP>₪` (Israeli convention: ₪ after digits). Don't append `₪` yourself or roll your own template — you'll re-introduce the inconsistent shekel-position bug.
- The helpers' output is bidi-stable; bare `<span>{formatCurrency(x)}</span>` is safe under RTL. You only need `dir="ltr"` when concatenating literals around the helper output (a leading `+`, `" / "` joiners, date+currency on one line). See `frontend_pitfalls.md` → "RTL Bidi" for the full picture.
- Never build a day or month key with `toISOString().slice(…)`: it is the UTC calendar, so from midnight to 03:00 in Israel it names yesterday, and on the 1st last month. Use `todayISO()` / `monthsAgoKey(n)`.
- When adding a new provider, add its label to BOTH `PROVIDER_LABELS` and `PROVIDER_LABELS_HE` in `textFormatting.ts`

## Hooks (`hooks/`)

Custom React hooks for shared data fetching and stateful logic.

| Hook | Replaces | Query Key |
|------|----------|-----------|
| `useCategories()` | 10+ duplicate `useQuery(["categories"])` calls | `["categories"]` |
| `useCashBalances()` | 5 duplicate cash balance queries | `["cashBalances"]` |
| `useTaggingRules()` | 4 duplicate tagging rule queries | `["taggingRules"]` |
| `useTransactionFilters()` | Complex filter state management | N/A (local state) |
| `useCategoryTagCreate()` | Category/tag creation mutation logic | N/A (mutation) |
| `useScraping()` | Scraping progress state machine | N/A (state) |
| `useScrollLock(isOpen)` | Body scroll prevention for modals; one lock shared by every open overlay, so closing the inner of two keeps the page still | N/A (side effect) |
| `useBackToClose(isOpen, onClose)` | Back closes the open overlay instead of leaving the page; call it beside `useScrollLock` (`frontend_navigation.md`) | N/A (history entry) |
| `useEntryState(name, initial)` | `useState` that Back, Forward and a refresh restore (`frontend_navigation.md` → 5) | N/A (sessionStorage) |
| `useScrollCap(capPx, contentKey?, slackPx?)` | Height cap that only becomes a scroll region once it hides about a row — an always-on cap swallows the page's scroll (`frontend_pitfalls.md`) | N/A (measurement) |
| `useEscapeToClose(dialogRef, onClose)` | Escape closes a hand-rolled dialog, only while it is the topmost one (`frontend_navigation.md`) | N/A (side effect) |
| `useDialogFocus(dialogRef, isOpen)` | Focus moves into a dialog as it opens and back to its opener as it closes; the dialog element needs `tabIndex={-1}`. `<Modal>` calls it | N/A (side effect) |
| `useRowRefunds()` | Every transaction list's refund maps and mark / stop-tracking / unlink writes | `["pendingRefunds"]` |
| `useUndoSplit()` | Asking about and undoing the split behind a row | N/A (mutation) |
| `usePendingRows()` | Per-row pending state for a list's shared mutation | N/A (local state) |
| `useAnchoredPanel(anchorRef, open, opts)` | Positions a fixed dropdown panel off its trigger against the *visible* viewport (on-screen keyboard included); picks its direction once per open and only shrinks after, so a keyboard never flips the panel away from the finger. Used by `SelectDropdown` and `MultiSelect` | N/A (measurement) |

**When to create a new shared hook:**
- The same `useQuery` pattern (same `queryKey` + `queryFn`) appears in **3+ components**
- Complex stateful logic is duplicated across components

**When NOT to create a hook:**
- A query is used in only 1–2 places — inline `useQuery` is fine
- Simple one-liner state — `useState` in the component is fine

## Types (`types/`)

Canonical type definitions shared across the frontend.

| File | Key Types |
|------|-----------|
| `transaction.ts` | `Transaction` — the universal transaction interface |

**Rules:**
- Import `Transaction` from `../../types/transaction` — this is the canonical source
- Do NOT re-export types from component files
- When multiple components need the same interface, define it in `types/`

## Stores (`stores/`)

Zustand stores for global client-side state.

| Store | Purpose |
|-------|---------|
| `appStore.ts` | App-wide UI state: sidebar collapse, mobile sidebar, language, date range |

**Use Zustand for:** UI state shared across unrelated components (sidebar, language, date range).
**Use React Query for:** All server/API data. Never duplicate API data in Zustand.

## Services (`services/`)

| File | Purpose |
|------|---------|
| `api.ts` | Centralized axios client with all API endpoint functions, organized by domain (taggingApi, budgetApi, bankApi, etc.) |

**Rules:**
- All API calls go through `services/api.ts` — never import axios directly in components
- API functions return `AxiosResponse` — callers access `.data` on the result
