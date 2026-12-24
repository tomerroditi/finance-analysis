---
paths:
  - "frontend/src/**/*.{ts,tsx}"
---

# Frontend Pitfalls — Common Mistakes to Avoid

Hard-won lessons from the codebase. Read before adding new code.

## React Hooks Rules

### Hooks Before Early Returns
React hooks (`useState`, `useId`, `useTranslation`, `useScrollLock`, etc.) MUST be called before any early `return`. This is a React rule — violating it causes runtime crashes.

```tsx
// WRONG — useId() after early return
function Modal({ isOpen }: Props) {
  if (!isOpen) return null;    // ← early return
  const id = useId();          // ← CRASH: hook called conditionally
}

// CORRECT — all hooks before early return
function Modal({ isOpen }: Props) {
  const id = useId();          // ← hook called unconditionally
  useScrollLock(isOpen);       // ← hook called unconditionally
  if (!isOpen) return null;    // ← early return is safe here
}
```

## i18n (Internationalization)

### Variable Shadowing with `t()`
Never name `.map()` / `.forEach()` callback parameters `t` — it shadows `useTranslation()`'s `t` function.

```tsx
// WRONG — `t` in callback shadows the translation function
const { t } = useTranslation();
tags.map((t: string) => <span>{t}</span>)  // ← `t` is now the tag string, not the translation fn

// CORRECT — use a descriptive name
tags.map((tagName: string) => <span>{tagName}</span>)
```

### Always Add Keys to Both Locale Files
When adding `t("section.newKey")`, add the key to BOTH:
- `frontend/src/locales/en.json`
- `frontend/src/locales/he.json`

Missing keys silently render the key path as text (e.g., "common.select" instead of "Select").

### Interpolation in Locale Strings
If a translated string needs a dynamic value, use `{{variable}}` interpolation:
```json
// WRONG
"daysRemaining": "days remaining"

// CORRECT
"daysRemaining": "{{count}} days remaining"
```
```tsx
t("budget.daysRemaining", { count: 15 })
```

### No Hardcoded Strings
Every user-visible string must use `t()`. This includes:
- Placeholder text in inputs and selects
- Tooltip text
- `window.confirm()` and `window.alert()` messages
- Aria labels

## Transaction Type Duality

The `Transaction` type has TWO description fields due to different backend sources:
- `desc` — from some API endpoints
- `description` — from other API endpoints

**Always handle both:**
```tsx
const description = tx.description ?? tx.desc ?? "";
```

Import the canonical `Transaction` type from `types/transaction.ts`, not from component files.

## Currency Formatting

**Always use** `formatCurrency()` from `utils/numberFormatting.ts`:
```tsx
import { formatCurrency } from "../../utils/numberFormatting";
formatCurrency(amount)          // "₪1,234"
formatCurrency(amount, 2)       // "1,234.56 ₪"
```

**Canonical layout is sign-magnitude-currency** (Israeli convention:
₪ after digits, NBSP between). Helpers emit `1,003,211 ₪`, `-25K ₪`,
`+150 ₪`. Don't roll your own `₪${x}` template — you'll get the
shekel on the wrong side and re-introduce the inconsistency we
already fixed twice.

**Never inline** `new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS" })`.
The `he-IL` locale puts ₪ after digits without bidi isolation, the default
locale puts it before, and either way you skip the LRI/PDI envelope the
shared helpers add. Result: the same dashboard renders some values as
`1,234 ₪` and others as `₪ 1,234` depending on the surrounding RTL
context.

**Don't append `₪` yourself.** `formatCurrency()` already includes the
symbol. Manual concatenation (`{formatCurrency(x)}₪`) doubles the symbol.

**Helper output is bidi-stable.** Each call returns a string wrapped in
U+2066 (LRI) ... U+2069 (PDI), so `<span>{formatCurrency(x)}</span>`
without `dir="ltr"` renders correctly under RTL. You only need
`dir="ltr"` when you concatenate something around the helper output
yourself (a literal `+`, joining two helper outputs with `" / "` text,
date + currency on the same line, etc.).

## Delta / Change Formatting

For any "change" or "delta" value (KPI card trend, period-over-period change,
chart mini-cards), pick **one** helper and use it everywhere. Don't roll
your own template:

```tsx
// CORRECT — single source of truth
formatChange(-20000)    // "-20K ₪"
formatChange(6500)      // "+6.5K ₪"
formatChange(-132)      // "-132 ₪"   (small values still get currency)
```

Bad patterns that have shipped to prod and looked broken:
- `${sign}₪${formatCompactCurrency(v)}` and `₪${formatCompactCurrency(v)}` on the
  same page → `+₪6.5K` next to `₪-20K`.
- Falling out of the abbreviator for small absolute values → one card shows
  `+₪1.1M`, the next card shows `-482` (no currency, no abbreviation).
- `Math.abs(pct).toFixed(1) + "%-"` instead of `${sign}${pct.toFixed(1)}%`
  → `1.7%-` with the minus stuck on the end.

If you spot any of these, route them through the central helper.

## RTL Bidi: Truncated User Data and Signed Numbers

Two related bugs that we keep regressing on. Both come from the same
root cause: the document direction in Hebrew is `rtl`, and CSS / bidi
algorithms apply that direction to content that should actually be LTR.

### `truncate` on user data clips the wrong end

Tailwind `truncate` is `text-overflow: ellipsis`. CSS truncates at the
**end of the line in the document direction**. Under RTL, that's the
visual left side. English content like `"Transportation / Gas"` then
shows as `"...sportation / Gas"` — leading letters chopped off.

```tsx
// WRONG
<span className="truncate">{tx.description}</span>

// CORRECT — bidi auto-detects from first strong character
<span className="truncate" dir="auto">{tx.description}</span>
```

Apply `dir="auto"` to every `truncate` / `line-clamp` element that
holds **user data**: transaction descriptions, category / tag names,
account names, rule names, project names, free-text notes. Do not
apply it to chrome strings that came from `t(...)` — those should
always match document direction.

### Signed-number spans without `dir="ltr"` get reordered

The well-known case: deltas like `(+28.2%)` flipping to `(28.2%+)`.
The less obvious case used to be a **positive** transaction amount
rendered as `"+" + formatCurrency(150)`: the helper output was
bidi-safe, but the literal `+` was outside it and got reordered.

The shared helpers in `numberFormatting.ts` now wrap output in
U+2066 (LRI) ... U+2069 (PDI) and put NBSP between digits and ₪.
That means a bare `<span>{formatCurrency(x)}</span>` is correct
under RTL — no `dir="ltr"` needed.

You **still** need `dir="ltr"` (or use `formatChange`, which already
includes the sign) when you concatenate something around the helper
output yourself:

```tsx
// WRONG — literal "+" sits outside the LRI/PDI envelope and flips
<span>{isPositive ? "+" : ""}{formatCurrency(amount)}</span>

// CORRECT — the literal "+" is now inside an LTR run
<span dir="ltr">{isPositive ? "+" : ""}{formatCurrency(amount)}</span>

// BETTER — let formatChange handle the sign
<span>{formatChange(amount)}</span>
```

Same rule for percent deltas (`(${formatPercentChange(x)})`), date +
currency joined on one line, two helper outputs joined with `" / "`,
etc. — anything you build outside the helpers needs the wrapper.

## Hardcoded Relative-Time Strings

Don't ship strings like `` `${days}d ago` `` or `"in 3 hours"`. They
slip into Hebrew UIs unchanged. Route them through `t(...)` with
`{{count}}` interpolation:

```json
// en.json
"daysAgo": "{{count}}d ago"

// he.json
"daysAgo": "לפני {{count}} ימים"
```

```tsx
t("investments.daysAgo", { count: snapshotAgeDays })
```

## SQLite Booleans in JSX

SQLite stores booleans as `0` / `1` integers. In JSX, `{0 && <Component />}` renders the string `"0"`.

```tsx
// WRONG — renders "0" when value is falsy
{transaction.is_pending && <PendingBadge />}

// CORRECT
{!!transaction.is_pending && <PendingBadge />}
// or
{transaction.is_pending > 0 && <PendingBadge />}
```

## React Query Keys

### Consistent Query Key Usage
Use the same `queryKey` array for the same data everywhere. The shared hooks enforce this:
- `["categories"]` → `useCategories()`
- `["cashBalances"]` → `useCashBalances()`
- `["taggingRules"]` → `useTaggingRules()`

### Writes refresh through their plan, not `onSuccess`
A `useMutation` does not invalidate on its own: the app-wide mutation cache
sweeps after every write along the `RefreshPlan` its `onMutate` returns
(CLAUDE.md → PWA / Offline Cache). Feedback on click, spinners for writes
that wait, and failure toasts: `frontend_writes.md`.

### But don't fan out — narrow keys + setQueryData patches
The flip side: `queryClient.invalidateQueries()` with no args
refetches every active query and saturates the mobile HTTP/1.1
connection pool. Prefer narrow keys
(`{ queryKey: ["specific"] }`) and synchronous `setQueriesData`
patches for local effects. The shared mutation cache already
runs a debounced global sweep after every mutation settles — you
don't need to add another one. It also cancels reads that were in
flight when the write began, so they cannot revert your patch. See `frontend_components.md` →
"Don't fan out invalidation in mutation hot paths".

### Multi-field inline editors stage and commit on Done
Editors with two or more correlated fields (category + tag,
amount + currency, etc.) must NOT fire a mutation per dropdown
change. Stage selections in local `useState` and commit once on
Done. See `frontend_components.md` →
"Multi-field inline editors: stage locally, commit on Done" for
the canonical pattern and the list of bugs the
per-selection-mutation design produced.

## Key Generation in Lists

### Stable, Unique Keys
Don't use array indices as React keys for dynamic lists. Use a stable identifier:
```tsx
// WRONG — index changes when list is filtered/sorted
transactions.map((tx, i) => <Row key={i} />)

// CORRECT — use a stable unique identifier
transactions.map((tx) => (
  <Row key={`${tx.source}_${tx.unique_id ?? tx.id ?? `${tx.date}-${tx.amount}`}`} />
))
```

## The Back Button

Back (Android's gesture, the browser's button) walks what the user did. Every
overlay calls `useBackToClose` beside `useScrollLock`; never seed `useState`
from `searchParams` (a same-page link and Back change the URL without
remounting); a link that opens a dialog runs once per history entry;
drill-downs push, tab switches and redirects replace. Full rules and the bugs
behind them: `frontend_navigation.md`.

## Modal Stacking

When a modal opens another modal (e.g., transaction edit → split transaction), the inner modal needs a higher z-index:
```tsx
<Modal zIndex="z-[60]" ...>  {/* Inner modal on top */}
```
Default is `z-50`. Use `z-[60]` for second-level modals.

## Rounded Scroll Containers

A scroll container cannot round its own scrollbar away. Blink paints the
scrollbar inside the element's **border box**, and `border-radius` clips
content, not scrollbar gutters — so an element that is both rounded and its
own scroller gets the scrollbar drawn across its rounded corners and over its
border. With this app's `::-webkit-scrollbar` styling (8px, solid track) that
is plainly visible; it shipped in the Settings popup.

The same defect has a second shape: a rounded **panel** that clamps its
height and lets a child scroll. The panel clips nothing, so the child's
scrollbar runs over the panel's corners instead.

```tsx
// WRONG — the rounded element is the scroller
<div className="rounded-2xl border p-6 max-h-[90vh] overflow-y-auto">…</div>

// WRONG — rounded panel, scrolling child, nothing clipping
<div className="rounded-2xl border max-h-[80vh] flex flex-col">
  <div className="flex-1 overflow-y-auto">…</div>
</div>

// CORRECT — radius + border on a clipping parent, scrolling on the child
<div className="rounded-2xl border overflow-hidden flex flex-col max-h-[90vh]">
  <div className="flex-1 min-h-0 overflow-y-auto p-6">…</div>
</div>
```

The radius, border and background belong to the wrapper; padding moves to the
scroller (so the scrollbar sits outside it, flush to the clipped edge). This
is what `components/common/Modal.tsx` already does — reach for it before
hand-rolling a panel.

Both shapes are enforced by `frontend/src/roundedScrollContainers.test.ts`
(a source scan, runs in `npm test`), with the behavioural half in
`e2e/transactions.spec.ts` (the row-actions menu).

## Dialogs Scroll Themselves, Never the Page

A dialog's content can outgrow the screen (a form that gained a section, a
long transaction description in a confirm, a phone in landscape). When it
does, the dialog must scroll **its own body**, and nothing the user does inside
it may move the page behind. The savings-goal editor broke both halves: the
panel capped its height and clipped the form (Save included) with no scroller
inside it, so a scroll gesture over it fell through to the dashboard.

- **Use `<Modal>`.** It owns the whole contract: `useScrollLock(isOpen)`, the
  `modal-overlay` class, a `max-h-[90dvh]` panel with `overflow-hidden`, and a
  `flex-1 min-h-0 overflow-y-auto overscroll-contain` body around its
  children. Everything a child renders scrolls together inside that body.
- **The scroller is a plain block, never itself a flex column.** The first
  version of the `Modal` body was `… flex flex-col overflow-y-auto` so children
  could keep a fixed footer; it scrolled in desktop Chromium and did not
  scroll at all for the user. Every dialog that scrolls on every device
  has the same shape — a block `overflow-y-auto` element sitting in the
  panel's flex column — so keep to it.
- **`dvh`, not `vh`, for the cap.** On iOS Safari `90vh` is measured with the
  toolbar hidden, so a `90vh` panel's bottom (usually the Save button) sits
  under the visible toolbar.
- **Hand-rolled overlay?** Every `fixed inset-0` backdrop needs all four:
  `useScrollLock(open)`, `modal-overlay` on the overlay, a height cap on the
  panel (`max-h-[90dvh]`, or `h-dvh` for full-screen sheets), and a
  `min-h-0 overflow-y-auto overscroll-contain` body between a `shrink-0`
  header/footer. Small confirmations are not exempt — their message is user
  data and can be any length.
- **`min-h-0` is not optional** on a flex child that should scroll: a flex
  item's minimum height is its content, so without it the child grows past
  the cap and the panel clips instead.
- **Dropdowns inside a scrolling body must portal** (`SelectDropdown` and
  `MultiSelect` already do), or the body clips them.

Enforced by `frontend/src/modalScrolling.test.ts` (a source scan over the
shared `Modal` and every hand-rolled overlay, runs in `npm test`), with the
behavioural half in `e2e/budget-savings-goal.spec.ts` (scrolls the goal
editor with the wheel on a short desktop viewport and with a real touch swipe
on a phone viewport, and asserts the dialog moves while the page stays put).
Drive touch with raw CDP `Input.dispatchTouchEvent` start/move/end events —
`Input.synthesizeScrollGesture` scrolls nothing in headless Chromium, not even
the bare page, so a test built on it passes vacuously.

## Search Boxes and the On-Screen Keyboard

A search box is where the phone keyboard comes up, and the keyboard is what
made the screen jump: a picker focused its search box on every open (the
keyboard popped before anyone chose to type), and its panel then flipped to
the other side of its trigger as the keyboard took the room — away from the
finger on the search box. Every search box follows four rules:

1. **Ask for the search keyboard, no suggestions:** `inputMode="search"`,
   `enterKeyHint="search"`, `autoComplete="off"`. (`type="search"` is
   optional; it adds the browser's own clear button, so skip it where the box
   already has one.)
2. **Never `autoFocus` a search box.** On a phone that opens the keyboard
   and shifts the screen before the user decided to search.
3. **Focus from code only off touch screens, without scrolling:**
   `if (!isTouchDevice) searchRef.current?.focus({ preventScroll: true })`.
   On a phone the user taps the search box when they want it.
4. **A search box in a floating (portaled) panel positions the panel with
   `useAnchoredPanel`** (`hooks/useAnchoredPanel.ts`). It measures the room
   in the *visible* viewport (what the keyboard leaves), follows it as it
   resizes and scrolls, and picks the panel's direction once per open so a
   keyboard never flips it. Never position such a panel by hand against
   `innerHeight` — that is the layout viewport, which ignores the keyboard.

```tsx
// WRONG — pops the keyboard on open, default keyboard, panel sized to innerHeight
<input ref={searchRef} type="text" autoFocus placeholder={t("common.search")} />

// CORRECT
const panelStyle = useAnchoredPanel(buttonRef, isOpen, { maxHeight: 208 });
useEffect(() => {
  if (isOpen && !isTouchDevice) searchRef.current?.focus({ preventScroll: true });
}, [isOpen]);
<input
  ref={searchRef}
  type="text"
  inputMode="search"
  enterKeyHint="search"
  autoComplete="off"
  placeholder={t("common.search")}
/>
```

Enforced by `frontend/src/searchBoxes.test.ts` (a source scan, runs in
`npm test`): it finds every input that is `type="search"` or whose
placeholder/label is a translation key about searching, and checks all four
rules. The behavioural half is the phone test in
`e2e/budget-savings-goal.spec.ts`, which opens a picker and shrinks the
viewport as a keyboard would — Playwright has no on-screen keyboard.

## Number Boxes Keep What Was Typed

A form that holds a **number** in its state must not feed it straight back
into `<input type="number">`. `Number("")` is `0`, so an emptied box stores
`0`, and React writes that `0` back into it: typing 300 gives "0300", and a
freshly added row that starts at `0` can never be typed into cleanly. It
shipped in the split dialog, the project budget, the refund link amount, the
investment rates and the alert threshold together.

```tsx
// WRONG — clearing the box puts a "0" in it that the next digits land beside
<input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
<input type="number" value={rate} onChange={(e) => setRate(parseFloat(e.target.value) || 0)} />

// CORRECT — the box keeps its own text; the form still gets a number
<NumberInput value={amount} onValueChange={setAmount} />
```

`components/common/NumberInput.tsx` keeps what was typed as text for as long
as it still reads as the form's number (so "0.05" and a half-typed "12." are
not rewritten under the cursor), shows zero as an empty box over a grey "0",
follows a value set from outside (a "fill" button, a reset), and tidies the
text on blur. `allowNegative={false}` is for a box that holds a size: a typed
or pasted minus is dropped.

A raw `type="number"` input is still fine when its state is the **text**
(`setAmount(e.target.value)`, parsed at submit), or when an empty box maps to
something that is not a number (`parseAmountInput` → `""`, a filter's `null`).

Enforced by `frontend/src/numberInputs.test.ts` (a source scan, runs in
`npm test`); behaviour in `components/common/NumberInput.test.tsx` and
`e2e/split-transaction-stable-keys.spec.ts`, which types into an emptied box
key by key — `fill()` replaces the box's content and cannot see this bug.

## Capped Scroll Regions Swallow the Page's Scroll

A height cap turns an element into a scroll container, and a scroll container
owns every gesture that starts on it. Browsers chain a drag to the page only
when the inner scroller **could not move at all**, and they do not start
chaining part-way through one — so a list capped at a height its content
barely passes scrolls those few pixels and then holds the finger. On a phone
that reads as "the page won't scroll here", over a list hiding nothing worth
reaching. The savings-goals card shipped exactly that.

Cap conditionally instead. `hooks/useScrollCap.ts` measures the content and
turns the cap on only once it hides about a row:

```tsx
// WRONG — a scroll region whether or not there is anything to scroll
<div className="space-y-2 max-h-[20rem] overflow-y-auto">…</div>

// CORRECT — a plain block until the cap earns its keep
const [listRef, capped] = useScrollCap(320, rows.length);
<div ref={listRef} className={capped ? "max-h-[20rem] overflow-y-auto" : ""}>…</div>
```

Pass anything that changes with the content as the second argument: a capped
element's own box stops changing size, so a resize observer alone never
notices rows arriving.

Two things stay exempt, and the scan knows both:

- **Modals, popups and drawers.** The page behind them is locked, so there is
  nothing to chain to and the cap is always right.
- **Panes the layout fixes** (`min-h-*` and `max-h-*` together, e.g. a grid
  cell that must match its neighbour's height). Their height is structural;
  dropping the cap would move the layout.

`overscroll-contain` is a different knob and does not help here — it governs
what happens once the inner scroller is exhausted, not whether the gesture was
taken in the first place.

A capped list that fills a phone's screen leaves nowhere to scroll the page
from. Put `<PageScrollEdges />` (`components/common/PageScrollEdges.tsx`)
beside the scroll region, inside a `relative isolate` wrapper: on touch phones
the outer 60px of each side of the screen scrolls the page, the middle scrolls
the list, and taps pass through to the row. The transactions feed uses it.
The strips must stay *outside* the scroller — inside it they would scroll it.

A long list also gets `<ScrollToTopButton />` (`components/common/ScrollToTopButton.tsx`)
as the **last child inside** what scrolls: the feed passes its `scrollerRef`,
the Transactions page leaves it out and scrolls the page. It is sticky, so at
the end it settles under the last row instead of covering it.

Enforced by `frontend/src/cappedScrollRegions.test.ts` (a source scan, runs in
`npm test`), with the behavioural half in `e2e/savings-goals.spec.ts`.

## Cards Fill Their Row

A card, panel or control strip that sits in a page's column of cards spans the
column's full width (`w-full`), like the cards above and below it. Never park a
small box at one end of an otherwise empty row: the empty part reads as a
missing card or a layout bug, and on a phone it pushes the box into a corner
away from the thumb.

```tsx
// WRONG — a self-sized box at the end of the row; the rest of it is empty
<div className="flex justify-end gap-2">
  <span>{t("budget.sort.label")}</span>
  <div className="rounded-lg border …">{options}</div>
</div>

// CORRECT — the card spans the row; its label sits inside it and the
// options share what is left
<div className="w-full flex items-center gap-2 rounded-xl border … p-1 ps-3">
  <span className="shrink-0">{t("budget.sort.label")}</span>
  <div className="flex flex-1 gap-1">{options /* each flex-1 */}</div>
</div>
```

- **Labels go inside the card they describe**, not beside it as loose text on
  the page background.
- **Fill the width with the content**, not with a void: let segmented options,
  stats or columns `flex-1` across the card, or push a secondary item to the
  far end (`justify-between`) so the card reads as one full row.
- **Side-by-side cards share the row** (`flex-1` / a grid), and when one is
  absent the other takes the whole row — `MonthlyBudgetView`'s goals/projects
  pair does this. Don't leave a half-width card next to empty space.
- Exempt: a lone primary action in a toolbar that is itself a full-width card
  (e.g. Add Rule at the end of `BudgetCommandBar`); the bar fills the row, the
  button inside it does not have to.

Reference: `components/budget/RuleSortControl.tsx`.

## Desktop Layout

The rules above are mostly about phones; these are the desktop mistakes that
shipped together in one round (PR #446). Check a page at 1440px and 1920px, not
only at phone width (`testing.md` → "Desktop screenshot sweep").

- **Pages fill the content column.** No `container`, `mx-auto` or
  `max-w-*xl` box around a page's root: the Budget page sat in `max-w-7xl` and
  left wide empty margins no other page had. `src/pageWidth.test.ts` enforces it.
- **Cap a list only where nothing around it already does.** The dashboard caps
  every card at `--dash-card-h` and scrolls the card itself from `lg:` up, so a
  list capped *inside* such a card (the recurring card's 220px review list)
  became a sliver of scroll in an otherwise empty card. Scope an inner cap to
  the breakpoints where its container does not scroll (`max-lg:max-h-…`).
- **Size a chart to its card, not in fixed pixels.** A card in a grid row
  stretches to its neighbour's height; a fixed 96px chart in it leaves the rest
  empty. Give the chart a responsive height (`h-44 md:h-52` around a
  `ResponsiveContainer`), or measure the box and draw the chart absolutely
  inside it so the chart never feeds back into the height it is given.
- **A toolbar that can wrap anchors its controls to the top** (`items-start`).
  With `items-center`, a second line of actions (a selected project's buttons)
  drops the tab strip to the middle of the taller bar, so the tabs move every
  time the user switches tab. Give a picker in a toolbar a fixed width rather
  than `flex-auto`, which pushes its neighbours onto a line of their own.
- **One-time events are toasts; standing states are inline.** "This month's
  rules were copied" happened once: announce it with `useNotify()` once per
  event (`useRulesCopiedToast`), never as a banner fed from a cached or
  persisted response that repeats it on every visit. A standing state (a
  category conflict) is one inline line saying the whole thing, with its
  dismiss button always visible — never a collapsed chip that has to be
  expanded before it can be dismissed.
- **An action belongs to the section it acts on** — "Add Liability" on the
  Active Liabilities heading, as on Investments — not alone in an empty row
  above the page (see "Cards Fill Their Row").

## Loading Is Not Empty

A query that has not answered yet has no data, and code that reads "no data"
as "nothing exists" tells the user they have no projects, no backups, no net
worth — for as long as the request takes. The usual culprit is a defaulted
destructure feeding an empty-state branch:

```tsx
// WRONG — `[]` while loading, so "No projects found" flashes on every load
const { data: projects = [] } = useQuery({ ... });
{projects.length === 0 && <EmptyState title={t("budget.noProjectsFound")} />}

// CORRECT — three states: loading, empty, data
const { data: projects = [], isPending } = useQuery({ ... });
{isPending ? (
  <LoadingSpinner />
) : projects.length === 0 ? (
  <EmptyState title={t("budget.noProjectsFound")} />
) : (
  <ProjectList projects={projects} />
)}
```

- **Every empty state is gated on the query that feeds it** being settled.
  Not on a sibling query — a page-level `isLoading` covering one request does
  not cover a card's own request running beside it (the budget trend, the
  refund sources rail and the portfolio balance chart all shipped that way).
- **Show `<LoadingSpinner />`** (`components/common/LoadingSpinner.tsx`;
  `size="inline"` for a row or a card section) in the region the empty state
  would occupy. A page that already renders a `Skeleton` layout while loading
  keeps it — include every query its empty state depends on in that gate.
  A short inline warning (e.g. "no categories available" under a picker) may
  simply be hidden while loading instead.
- **`isPending`, not `isFetching`.** `isPending` is "no data yet"; `isFetching`
  is also true on every background refetch, which would replace content the
  user is reading with a spinner.
- **Keys that change with a filter** (a toggle, a chip) start a new query with
  no data. Use `placeholderData: keepPreviousData` there so the old content
  stays up — `isPending` is then true only on the very first load.
- **A disabled query is `isPending` forever.** Pair the check with the same
  condition that enables it (`selectedProject && isDetailsLoading`), or the
  spinner never goes away.
- **Placeholders and labels too:** a picker's "No projects" placeholder is an
  empty state; show `t("common.loading")` while its options load.

Behavioural guard: `e2e/loading-states.spec.ts` holds the API response with
`page.route` and asserts the spinner is up and the empty message is not. A new
view whose empty state could flash should add a case there.

### Failed is not empty either

A query that failed has no data as well, and it is no longer `isPending`. The
same branch then tells the user there is nothing there, a total reads as zero,
or a card spins forever. The goals, refunds, net worth, wealth and retirement
cards, the investment, liability and insurance lists and both analysis dialogs
all did one of the three.

```tsx
const { data, isPending, isLoadingError, refetch } = useQuery({ ... });
{isPending ? (
  <LoadingSpinner />
) : isLoadingError ? (
  <LoadError onRetry={refetch} />
) : …}
```

- **`<LoadError>`** (`components/common/LoadError.tsx`; `size="inline"` for a
  row or a card section) says the data could not be loaded and asks again.
- **`isLoadingError`, not `isError`.** `isError` is also true when a
  background refetch failed over data that is still on screen; replacing that
  with an error hides good data.
- **A figure whose source failed is "—"**, never a zero worked out from the
  parts that did load.

Guards: `components/dashboard/failedReads.test.tsx`, the page tests, and the
failed-read case in `e2e/loading-states.spec.ts`.

## Transaction List Consumers

`TransactionsTable.tsx` serves the Transactions page only. `RecentTransactionsFeed`
(`components/dashboard/RecentTransactionsSection.tsx`) serves both the dashboard
card and, embedded, every budget pool (`budget/TransactionCollapsibleList.tsx`) —
a change to it shows up in both places, so check both.

## Provider/Service Name Maps

When adding a new financial provider:
1. Add to backend `PROVIDER_CONFIGS` in `scraper/models/credentials.py`
2. Add display names to BOTH `PROVIDER_LABELS` and `PROVIDER_LABELS_HE` in `frontend/src/utils/textFormatting.ts`
3. Add to both `en.json` and `he.json` under `services.*` if needed
