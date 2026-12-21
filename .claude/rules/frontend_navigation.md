---
paths:
  - "frontend/src/**/*.{ts,tsx}"
  - "frontend/e2e/**/*.ts"
---

# Frontend Navigation — the Back Button Walks the App

The phone's back gesture and the browser's Back button must take the user one
step back through what *they* did — not skip a dialog, not ignore a tab
change, not reopen something they closed. Every rule below comes from a bug
that shipped:

- Back on a phone with a dialog open (the add-account wizard, a rule editor,
  the command palette) left the page under it, and the half-filled form went
  with it — no overlay registered with history at all.
- The command palette's "Budget · Yearly" while the Budget page was open, and
  "Categorize untagged" while Transactions was open, changed the URL and
  nothing else: both pages copied the query string into `useState` at mount.
- The budget Overview's rows open a month in the Monthly tab with `replace`,
  so Back from the drill-down left the Budget page instead of returning to
  the row.
- Back to `/transactions?review=1` from another page reopened the tagging
  queue the user had already finished with.
- Finishing or skipping onboarding *pushed* `/`, so Back from the dashboard
  walked into the wizard again.

## 1. Every overlay closes on Back — `useBackToClose`

```tsx
useScrollLock(isOpen);
useBackToClose(isOpen, onClose);   // beside it, before any early return
```

`hooks/useBackToClose.ts`. While the overlay is open it owns one history
entry (same URL; the router's `key`/`idx` copied, so React Router sees the
same location and nothing remounts). Back pops that entry and calls
`onClose`; closing in the app (✕, Escape, Save) rewinds it, so the next Back
is not a dead press. Nested overlays stack: each Back closes the topmost.

- **`<Modal>` already does it**, and so do `SelectDropdown` and `MultiSelect`
  (their panels are most of a phone screen). Use them and you are done.
- **A hand-rolled overlay** — anything with `useScrollLock`, a full-width
  bottom sheet, a full-screen panel — calls it itself. `onClose` must fully
  close it (reset a wizard, not just hide it); the latest `onClose` is used,
  so an inline arrow is fine.
- **One flag per overlay, not per step.** A wizard whose steps live in one
  dialog passes the dialog's open flag; switching steps must not push.
- **Small anchored popovers** (an info tooltip, a row's actions menu) are
  optional: they are not screens and Escape/click-outside already close them.
- **Navigating from inside an overlay** (a palette result, a link in a dialog)
  needs nothing special: close it and `navigate` as usual. The hook sees the
  router's new entry on top and leaves it alone; Back later skips the
  overlay's orphaned entry.
- **History moves are asynchronous, and a browser fixes a traversal's target
  when it is called.** Closing one overlay and opening the next in the same
  breath (a dialog giving way to another, or React StrictMode's
  mount → unmount → mount in dev) used to push the new entry while the old
  one's rewind was still in flight, and the rewind then closed the new
  overlay. The hook holds every push until its own rewind lands. Any history
  code must assume the same.
- **Escape closes a hand-rolled dialog too:** `useEscapeToClose(dialogRef,
  onClose)` (`hooks/useEscapeToClose.ts`), where the ref is the element that
  carries `role="dialog"` and `aria-modal`. `<Modal>` calls it already. It
  closes only the topmost dialog, so a confirm over the panel does not take
  the panel with it. Topmost means painted on top — the highest `z-index`,
  then document order — because the layout's own dialogs (the command palette,
  the code prompt) come first in the document. An open `SelectDropdown` or
  `MultiSelect` panel takes the first Escape for itself. A control
  inside that uses Escape itself (an inline rename) must `preventDefault`.
- **Never `history.pushState` / `history.back()` by hand** for UI state. The
  hook keeps a positional stack that a stray push or pop would desynchronise;
  use it, or the router.

## 2. URL state is derived, never read once

The query string is state the user can reach by a link *or by Back*, and
neither remounts the page. So:

```tsx
// WRONG — frozen at mount; a same-page link or Back changes only the URL
const [tab, setTab] = useState(() => searchParams.get("tab") ?? "overview");

// CORRECT — read on every render; the setter writes the URL
const tab = parseBudgetEntry(searchParams).tab;
const selectTab = (next: BudgetTabId) => setSearchParams({ tab: next }, { replace: true });
```

- A child that reads its starting value **once, at mount** (a month stepper's
  `initialMonth`) is keyed by the history entry — `key={location.key}` — so a
  new entry mounts it afresh (`pages/Budget.tsx`).
- Where local state must stay (it is edited in place), re-apply the URL when
  the entry changes: an effect on `location.key` (`pages/Transactions.tsx`).

## 3. A one-shot link action runs once per entry

A param that names a **place or a filter** (`?tab=`, `?untagged=1`, `?q=`,
`?card=`) is state: re-apply it on every visit to its entry, so Back restores
it. A param that **does** something — opens a dialog (`?review=1`) — runs once
per history entry: `consumeNavigationIntent(location.key, "review")`
(`utils/navigationIntents.ts`). Returning to that entry from another page
must not redo it; a reload is a fresh visit and does.

## 4. Push for a step, replace for a swap

| Move | History |
|---|---|
| A link to another page, a drill-down (Overview row → its month, "view projects", a card's "open in Budget") | **push** — Back returns to where the user tapped |
| Switching between the tabs of one tab strip | **replace** — Back leaves the page rather than replaying every tab glanced at (Material's guidance for tabs) |
| A redirect, finishing a flow the user must not re-enter (onboarding, `/fire-calculator` → `/early-retirement`) | **replace** |
| Typing into a filter or search box | **replace** (or no URL at all) — one keystroke is not a step |
| A `Link` to the location already shown | nothing to do: React Router replaces it itself |

`navigate(-1)` as an in-app "back" control is wrong: the previous entry may
be another site or nothing. Link to the parent page instead.

## 5. Back, Forward and a refresh land where the user was

Every history entry has one snapshot (`utils/entryState.ts`, sessionStorage,
keyed by the router's `location.key`): the scroll position and the view state
it depends on.

- **Scroll** is `useScrollRestoration`, mounted once in `Layout`. A refresh,
  Back or Forward returns to the entry's position and holds it while the data
  loads, until the page settles or the user touches it; a link opens at the
  top (also one to the page already open); a tab switch leaves the scroll
  alone. On the dashboard it holds the *card* that was at the top, since the
  cards above load lazily. Never `window.scrollTo` around a `navigate`: it is
  recorded as the old entry's position, and Back then lands there.
- **View state** the URL does not carry and the page's length depends on —
  filters, a table's page, the expanded rule — uses `useEntryState(name,
  initial)` instead of `useState`. Not open dialogs, not half-typed forms.
  Names are unique on the page; a component that can be mounted several times
  passes `null`. The budget month goes through `useEntryPeriod`, which stores
  only a month the user stepped to, so a refresh next month opens on that one.
- **A link's filter is applied when it changes, not on every mount**
  (`table.applied` in `TransactionsTable`), or a refresh undoes what the user
  filtered by since.
- **Opening Transactions on a service tab from anywhere it may already be
  open:** router state (`TransactionsLinkState`), not the app store.
- **An overlay's entry outlives a reload, the overlay does not:**
  `initBackToClose` (`main.tsx`) rewinds it at boot, or the next Back is dead.
- Not restored: scroll inside a card or list that scrolls in place.

## Guards

- `src/hooks/useEntryState.test.tsx`, `e2e/scroll-restoration.spec.ts` —
  section 5.

- `src/backButton.test.ts` — source scan: a file that calls `useScrollLock`
  calls `useBackToClose` as many times; no `useState` is seeded from
  `searchParams`.
- `src/hooks/useBackToClose.test.tsx` — the history model against a fake
  session history whose traversals land asynchronously, as a browser's do.
- `e2e/back-button.spec.ts` — Back closes the palette and leaves the page;
  a palette link moves the open Budget page and Back moves it back; a tab
  click replaces; the tagging queue closes on Back and stays closed when
  returned to; on a phone, Back closes a dropdown before the page. Drive Back
  with `page.goBack()`.
