---
paths:
  - "frontend/src/**/*.{tsx,css}"
---

# Frontend Design Rules

How a screen should look and behave. Text sizes are in `frontend_components.md`
→ "Type Scale", phone layout and touch targets in `frontend_responsive.md`,
bugs already made once in `frontend_pitfalls.md`.

Rules marked **(test)** are enforced by `src/designRules.test.ts`. The others
are for new and touched UI; some older screens still break them, so an existing
screen is not proof that a pattern is allowed.

## Colour

- **Use only variables `index.css` defines (test).** An undefined
  `var(--text-primary)` fails silently: text inherits its parent's colour and a
  background turns transparent. Text is `--text` / `--text-muted`.
- **White text goes on `--primary-solid` (test)**, with
  `hover:bg-[var(--primary-solid-hover)]`. Blue text and icons use
  `--primary-text`; `--primary` is for bars, dots, borders and tints. White on
  `--primary` is only 3.7:1. Small text needs 4.5:1.
- **Status is said in words or an icon too**, never by colour alone.

## Spacing and alignment

- **The gap between two groups is at least twice the gap inside one**, and a
  heading has more space above it than below. Equal gaps read as one block.
- **Reuse the alignment lines a card already has** before adding another, and
  align text of different sizes on its baseline (`items-baseline`).
- **Numbers in a table align to the right, in Hebrew too** (`text-right`, header
  and cells): digits read left to right in both languages, so only a shared
  right edge puts units under units. This is the one place a physical class is
  right and `text-end` is wrong. Add `tabular-nums` and the same number of
  decimals down the column (`formatCurrency(x, 2, 2)`). Don't switch to
  `font-mono` for it, or for any amount: it is for codes, versions and log text.

## Labels, buttons and forms

- **Every `<label>` is tied to its control (test):** `htmlFor` and `id` built
  from one `useId()`, or the control inside the label. `SelectDropdown` and
  `MultiSelect` take an `id`; give their label `id={`${id}-label`}` as well, so
  the trigger is announced as its label and its value. A caption over a group
  of buttons is a `<p>`, and the group carries `role="group"` and the name.
- **A placeholder is an example, never the only label.** A field with no room
  for a visible label (a search box, min / max) needs an `aria-label`.
- **Sentence case (test):** "Add rule", not "Add Rule". Names keep their capitals
  ("Keren Hishtalmut", "Demo Mode"), and so does "Total Budget", a stored rule
  name.
- **A button names its action** ("Save rule", not "Submit"), and its text never
  wraps.
- **Delete sits apart from Edit and Save:** at the other end of the row, or
  last in it behind an `<ActionDivider />`. In a `RowActionsMenu` it is the last
  entry, with `ROW_MENU_ITEM_DELETE`.
- **A card's actions carry their names:** one or two used often are
  `CARD_ACTION` buttons with an icon and a word; the rest go in a
  `<RowActionsMenu size="card">` as `<RowMenuItem>`s, Delete last with
  `destructive`. Never a row of bare icons. Pass `busy` while a write waits.
- **Say a thing once.** What a group's heading names ("Credit cards") is not
  repeated on each card under it.
- **Prefill what the app already knows.**
- **Keep the focus ring.** `outline-none` needs a visible replacement on the
  same element or its wrapper (`focus-visible:ring-2`, `focus-within:border-…`).
  Actions shown on hover also appear on keyboard focus (`focus-within:opacity-100`).

## Empty states

Say what is missing and offer the button that fixes it, right there, even when
a toolbar has the same button. Use `<EmptyState>`. A search or filter with no
matches offers to clear it.

## Long names

Cut an account number, policy ID or file name in the **middle**, so the ending
that tells two apart stays visible. Descriptions and titles cut at the end.

## Motion

- **300ms at most (test)**, and less the more often it is seen. Pages don't
  animate in: moving between them happens all day.
- **What opens over or inside a page enters with `animate-in`** plus `fade-in`,
  `zoom-in-95` or `slide-in-from-{top,bottom,left,right}-N`. They are defined in
  `index.css`, not by a plugin, and an undefined one does nothing **(test)**.
  There is no exit animation.
- **"Reduce motion" is handled once** in `index.css`: animations and
  transitions finish at once, spinners and skeletons keep going. Motion driven
  from JavaScript checks `prefers-reduced-motion` itself.

## Fonts

Inter (Latin) and Heebo (Hebrew and ₪) ship with the build, declared in
`index.css`. The CSP allows no font host, and the service worker precaches them
(`woff2` in `globPatterns`), so a new font needs both.

## Deliberately not adopted

Common advice that is wrong here: a 16px body size (dense financial lists use
14px), `svh` instead of `dvh` (a dialog should use the space there is), and
decorative effects such as squash and stretch or letter rolls.
