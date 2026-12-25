---
paths:
  - "frontend/src/**/*.{ts,tsx}"
---

# Frontend Responsive Design - Mobile/Desktop Compatibility

## Layout Architecture

### Sidebar & Navigation
- **Four sections, one config.** `components/layout/navigation.ts` (`NAV_SECTIONS`) groups every page under Today, Spending, Wealth or Setup. Adding a page means adding it there — the desktop sidebar, the phone's tabs and the command palette all read it.
- **Desktop (`md:` and up):** Fixed sidebar (`hidden md:flex`), collapsible between `w-64` (open) and `w-20` (icons), listing every page under its section heading. Main content uses `md:ms-64` / `md:ms-20` margin. The footer holds only the Budget Alerts bell, and is absent when alerts are turned off.
- **Mobile (below `md:`):** No drawer. A bottom tab bar (`data-testid="mobile-tab-bar"`, `h-14`, `z-40`) has one tab per section, opening the section's first page; the top bar (`h-10`, auto-hides on scroll down) lists the current section's pages as tabs, beside Search and Budget Alerts. Settings is a page of the Setup section (`/settings`), not a popup. `Layout.tsx` pads the content `pt-10 pb-14` so neither bar covers it.
- **DOM order matters to specs:** the desktop `<aside>` is rendered before the two phone bars, so `getByRole("link", { name }).first()` finds the sidebar link on desktop, as it always has.
- **Command palette:** `CommandPalette.tsx` (Ctrl/Cmd+K, or the Search button in the sidebar / top bar) searches pages, actions and merchants. Its open state lives in `appStore` (`paletteOpen`) because it is opened from more than one place.

### Main Content
- Padding: `p-2 sm:p-4 md:p-8` (tighter on mobile to maximize screen real estate)
- Mobile bar offsets: `pt-10 pb-14 md:pt-0 md:pb-0` (top bar and bottom tab bar)

## Responsive Breakpoint Strategy

**Mobile-first** — write base styles for mobile, add `sm:`, `md:`, `lg:` for larger screens.

| Breakpoint | Width | Use for |
|---|---|---|
| (base) | < 640px | Phone portrait — single column, compact spacing |
| `sm:` | ≥ 640px | Phone landscape / small tablet — 2-column grids |
| `md:` | ≥ 768px | Tablet — sidebar visible, desktop-like padding |
| `lg:` | ≥ 1024px | Desktop — multi-column layouts, side-by-side panels |

## Desktop vs Mobile Design Patterns

### Action Buttons: Hover-Reveal (Desktop) vs Tap-Reveal (Mobile)

**The core UX difference:** Desktop uses hover to reveal contextual actions. Mobile has no hover — use **tap-to-reveal** action bars instead.

#### Pattern 1: Always-Visible on Dedicated Row (Budget rules, categories)
For items where actions are always relevant (edit/delete on budget rules, categories):
```tsx
{/* Desktop: inline, hidden until hover */}
{actions && (
  <div className="hidden md:flex opacity-0 group-hover:opacity-100 transition-opacity items-center gap-1">
    {actions}
  </div>
)}

{/* Mobile: dedicated row, always visible */}
{actions && (
  <div className="md:hidden flex items-center gap-1 mt-1.5">
    {actions}
  </div>
)}
```

#### Pattern 2: Tap-to-Reveal Action Card (Transaction lists, pending refunds)
For lists where showing all buttons inline would be too noisy:
```tsx
const [mobileActionsTxKey, setMobileActionsTxKey] = useState<string | null>(null);

{/* Row — tappable on mobile */}
<div
  className={`... sm:cursor-default cursor-pointer ${mobileActionsTxKey === txKey ? "bg-[var(--surface-light)]/30" : ""}`}
  onClick={() => {
    if (window.innerWidth < 640) {
      setMobileActionsTxKey(mobileActionsTxKey === txKey ? null : txKey);
    }
  }}
>
  {/* Desktop inline buttons */}
  <div className="hidden sm:grid ...">
    {/* action buttons */}
  </div>
</div>

{/* Mobile action card — slides in below tapped row */}
{mobileActionsTxKey === txKey && (
  <div className="sm:hidden flex items-center gap-1 mx-2 mb-1 ms-9 p-1.5 rounded-lg bg-[var(--surface-light)]/40 border border-[var(--surface-light)] animate-in fade-in slide-in-from-top-1 duration-150">
    <button onClick={(e) => { e.stopPropagation(); /* action */ }}>
      <Icon size={14} /> {t("label")}
    </button>
    {/* more action buttons with labels */}
  </div>
)}
```

**Key rules for tap-to-reveal:**
- Use `e.stopPropagation()` on action button clicks to prevent toggling the card
- Highlight the active row with a subtle background change
- Label buttons with text (not just icons) — mobile users need clarity
- Tapping another row should move the card, tapping the same row dismisses it

### Tables: Layout & Alignment

**The default `<table>` will squish itself to fit the viewport — on mobile that means headers collide ("BALANCEDEPOSITSWITHDRAWALS"), date cells wrap mid-token ("2026-/02-28"), badges and action buttons get clipped at the edge.** Force horizontal scroll instead:

```tsx
<div className="overflow-x-auto">
  <table className="w-full min-w-[640px] text-sm">
    <thead>
      <tr className="type-label text-[var(--text-muted)] border-b border-[var(--surface-light)]">
        <th className="text-start px-3 py-2 whitespace-nowrap">{t("common.date")}</th>
        <th className="text-right px-3 py-2 whitespace-nowrap">{t("investments.balance")}</th>
        <th className="text-right px-3 py-2 whitespace-nowrap">{t("investments.profit")}</th>
        <th className="text-center px-3 py-2 w-px"></th>{/* actions: collapse to content */}
      </tr>
    </thead>
    <tbody>
      {rows.map((row) => (
        <tr key={row.key} className="border-b border-[var(--surface-light)]/50 hover:bg-[var(--surface-light)]/30">
          <td className="text-start  px-3 py-2 whitespace-nowrap">{row.date}</td>
          <td className="text-right px-3 py-2 whitespace-nowrap tabular-nums">
            <span dir="ltr">{formatCurrency(row.balance)}</span>
          </td>
          <td className="text-right px-3 py-2 whitespace-nowrap tabular-nums">…</td>
          <td className="text-center px-3 py-2 whitespace-nowrap">{actionButtons}</td>
        </tr>
      ))}
    </tbody>
  </table>
</div>
```

**Required pattern:**
- **Wrap in `overflow-x-auto`** so the table can scroll horizontally inside its container instead of overflowing the modal/card.
- **Set `min-w-[640px]`** (or whatever the table needs) so columns can't squish below readability — the wrapper scrolls instead.
- **Make sure the modal/card the table lives in has `overflow-x-hidden`** (or `overflow-hidden` / `overflow-auto`). Otherwise, even with `overflow-x-auto` on the wrapper, a wide table can leak past the parent and turn the whole modal into a sideways-scrollable sheet of empty space. **Do not use `-mx-*` to extend the wrapper past the card padding** — the negative margin propagates the overflow out of the parent and produces that exact bug.
- **Every `<th>` and `<td>` must have `px-3 py-2`** — no padding = headers/cells run into each other.
- **Every cell needs `whitespace-nowrap`** — dates, currency, badges, and action buttons must not wrap or get truncated mid-content. If a cell genuinely needs to wrap (long descriptions), opt out explicitly.
- **Match alignment between `<th>` and `<td>`** — mixing `text-right` cells with `text-center` headers makes columns look misaligned. Pick one per column and apply it to both.
  - Numeric columns (currency, percentages): `text-right` in both, in Hebrew too (see `frontend_design.md`), in header and cell, `tabular-nums`, one number of decimals per column, so digits line up. The Transactions table centres its text columns on purpose.
  - Date / identifier columns: `text-start`.
  - Action / button columns: `text-center` and `w-px` to collapse to content width.
- **Wrap currency/numbers in `dir="ltr"`** so the shekel sign and minus stay in the right place under RTL.
- **Use `formatCurrency()`** (never `Intl.NumberFormat` inline) so RTL/locale handling is consistent.
- **Cell content must not bleed across column boundaries.** When the table is horizontally scrolled on mobile, content from a hidden column can leak into the visible neighbor (e.g. `erials` from a "Materials" tag bleeding past its cell). The `<td>` itself must clip its overflow — either let `whitespace-nowrap` truncate with `overflow: hidden` + `text-overflow: ellipsis`, or wrap the inner content in a sized box (`<span className="block max-w-[180px] truncate">`). A long badge or pill inside a cell that has no max-width will paint past the cell edge even though the cell itself is fixed-width.

### Tables: Mobile Column Trimming
- **Checkbox columns:** Hide on mobile with `hidden md:table-cell` — row tap already toggles selection with visual highlight, saving ~50px of horizontal space.
- **Column order:** Most important data (date, description, amount) appears first; less critical columns (account, source) come last so horizontal scroll on mobile shows the important columns first.
- **Source/badge columns** are often noise on mobile — consider whether they earn their column or whether the value can move into the row's primary cell or be removed entirely.

### Tooltips: Hover (Desktop) vs Tap-to-Toggle (Mobile)
Hover tooltips (`hidden group-hover:block`) don't work on touch. Use tap-to-toggle:
```tsx
function InfoTooltip({ text }: { text: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className="group relative">
      <Info size={12} onClick={(e) => { e.stopPropagation(); setShow(v => !v); }} />
      <span className={`absolute ... max-w-[calc(100vw-3rem)] ${show ? "block" : "hidden group-hover:block"}`}>
        {text}
      </span>
      {show && <div className="fixed inset-0 z-[9]" onClick={() => setShow(false)} />}
    </span>
  );
}
```

### Dropdowns & Floating Panels
All dropdowns that use `createPortal` or `absolute` positioning MUST:
1. **Enforce minimum width:** `Math.max(rect.width, minWidth)` — at least 220px for multi-selects, 260px for create forms
2. **Clamp to viewport:** `Math.min(width, window.innerWidth - 16)` and `Math.max(8, left)`
3. **Fixed-width popovers:** Use `w-full max-w-[calc(100vw-2rem)] sm:max-w-80` instead of `w-80`

### Charts (Recharts)
- Wrap every chart in `<ResponsiveContainer width="100%" height="100%">` inside a sized div — charts auto-resize with their container
- Shared style lives in `utils/chartStyle.ts` (spread `{...AXIS_DEFAULTS}` into every axis) and `components/charts/` (`ChartTooltip`, `DonutChart`, `AreaGradientDef`, `stackedBarShape`)
- **Stacked bars round only at each column's outer end** — use `stackEnds` + `roundedStackShape` from `components/charts/stackedBarShape.tsx` rather than a per-`Bar` `radius`, which rounds every segment and renders a column as a string of beads. A single-series bar can keep `radius={BAR_RADIUS}`: Recharts applies `radius[0]`/`[1]` at the bar's *value* end for either sign, so a negative bar still rounds at its tip
- **Legends:** horizontal by default; use `iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: CHART_TEXT_COLOR }}`
- **Hover/touch:** Recharts tooltips follow taps natively; SVG charts never hijack page scroll, so no dragmode/touch workarounds are needed
- Keep chart margins tight: `margin: { top: 8, bottom: 4, left: 0, right: 8 }`-style, YAxis `width` 48–56
- Container height: use `min-h-[400px] md:h-[600px]`

## Required Patterns

### Spacing & Padding
Always use responsive variants for container padding:
```
p-4 md:p-6        (cards, modals)
p-2 sm:p-4 md:p-8 (page content — via Layout.tsx)
gap-2 md:gap-3    (tight grids)
gap-3 md:gap-6    (section grids)
space-y-4 md:space-y-6  (vertical stacks)
```

### Text Sizing
```
type-page-title / type-section-title / type-hero / type-figure / type-stat
                        (grow at md by themselves — never add a size beside one)
type-card-title / type-item-title / type-label   (one size at every width)
text-xs md:text-sm      (toolbar buttons that must fit a phone)
```
The roles are listed in `frontend_components.md` → "Type Scale".

### Grids
Always start with mobile-first column count:
```
grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4    (stat cards)
grid grid-cols-1 lg:grid-cols-2                     (side-by-side panels)
grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6      (KPI strips)
grid grid-cols-1 sm:grid-cols-2                     (form fields in modals)
```

### Tab Bars & Button Groups
Tab bars MUST scroll horizontally on mobile instead of squishing:
```tsx
<div className="flex overflow-x-auto scrollbar-auto-hide gap-1">
  <button className="sm:flex-1 shrink-0 whitespace-nowrap px-2 md:px-3 ...">
```
- Use `sm:flex-1` (NOT `flex-1`) so tabs keep natural width on mobile
- Always add `shrink-0` and `whitespace-nowrap` on tab buttons
- Container needs `overflow-x-auto scrollbar-auto-hide`
- Scroll-snap is applied automatically via CSS on mobile

### Flex Layouts
Headers and control rows that overflow on mobile should stack:
```
flex flex-col md:flex-row md:items-center gap-3
```

### Fixed Widths
Avoid fixed widths on mobile. Use responsive variants:
```
w-full md:w-64      (dropdowns, selectors)
w-full md:w-auto    (button groups that should be full-width on mobile)
w-36 md:w-48        (month navigation labels)
```

### Modals
All modals must use this responsive container pattern:
```
w-full max-w-[calc(100vw-2rem)] sm:max-w-md    (small modals)
w-full max-w-[calc(100vw-2rem)] md:max-w-2xl   (large modals)
```
- Inner padding: `p-4 md:p-6`
- Form grids: `grid-cols-1 sm:grid-cols-2`
- Add `max-h-[90dvh] flex flex-col` with a `min-h-0 overflow-y-auto` block body (`dvh`: iOS Safari measures `vh` with its toolbar hidden)
- The rounded panel also needs `overflow-hidden`, and the scrolling body
  carries the padding: a scrollbar is painted in its element's border box and
  `border-radius` does not clip it, so without that the body's scrollbar runs
  over the panel's rounded corners (and a panel that scrolls *itself* is worse
  — see `frontend_pitfalls.md` → Rounded Scroll Containers). `components/common/Modal.tsx`
  already does this; prefer it over a hand-rolled panel.

### Floating Bars / Fixed Position Elements
Floating action bars (bulk actions, FABs) must:
- Use `inset-x-4` on mobile (not centered with `left-1/2 -translate-x-1/2`)
- Have solid opaque backgrounds with `backdrop-blur-xl` and strong shadows
- Sit above the phone's bottom tab bar (`h-14`): `bottom-[4.5rem] md:bottom-8`

### Sidebar Panels (e.g., AutoTaggingPanel)
Desktop sticky panels don't work on mobile. Pattern:
- Desktop: `hidden md:flex` sticky side panel
- Mobile: Floating action button (FAB) + full-screen bottom sheet overlay

### Touch Targets
Minimum 32px (preferably 44px) for tappable elements:
- Modal close buttons: `p-2` minimum (not `p-1`)
- Action icon buttons: `w-[32px] h-[32px]` minimum
- Inline rule actions: `p-2` with `size={16}` icons

## Mobile Infrastructure

### Viewport & Meta Tags (`index.html`)
- `viewport-fit=cover` enables safe area support for notched devices
- `theme-color` matches `--background` for native-like status bar
- `apple-mobile-web-app-capable` + `black-translucent` status bar style

### Global Touch CSS (`index.css`)
- `touch-action: manipulation` — eliminates 300ms tap delay on buttons/links/inputs
- `-webkit-tap-highlight-color` — subtle blue tap feedback instead of default gray
- `user-select: none` on buttons/nav — prevents accidental text selection
- `-webkit-touch-callout: none` on buttons — prevents long-press context menu
- `active:scale(0.97)` on touch devices (`@media (hover: none)`) — instant pressed feedback
- `scroll-snap-type: x proximity` on `.scrollbar-auto-hide` — tab bars snap on mobile
- `overscroll-behavior-y: contain` on body — prevents browser pull-to-refresh

### iOS Input Zoom Prevention (`index.css`)
iOS Safari auto-zooms when focusing inputs with `font-size < 16px`. Global CSS rule forces `font-size: 16px` on all inputs/selects/textareas below `md:` breakpoint.

### Safe Areas (`index.css`)
Body has `env(safe-area-inset-*)` padding for notched devices (iPhone X+, Dynamic Island). Requires `viewport-fit=cover` in the viewport meta tag.

### Dynamic Viewport Height
Use `h-dvh` instead of `h-screen` for full-height elements on mobile. `100dvh` accounts for the mobile browser address bar, `100vh` does not.
- Body: `min-height: 100dvh`
- Layout wrapper: `min-h-dvh`

### Modal Scroll Lock
All modals/overlays MUST use the `useScrollLock(isOpen)` hook to prevent background scrolling on mobile:
```tsx
import { useScrollLock } from "../../hooks/useScrollLock";
// Inside component:
useScrollLock(isOpen);
```
Also add `modal-overlay` CSS class to the outermost `fixed inset-0` div for `overscroll-behavior: contain`.
And beside the lock, `useBackToClose(isOpen, onClose)`: on a phone the back gesture must close the overlay, not navigate the page under it away — see `frontend_navigation.md` (guarded by `src/backButton.test.ts`).
The lock is only half of it: the dialog must also cap its height and scroll its own body, or tall content is clipped and the gesture has nowhere to go. `<Modal>` does all of this; a hand-rolled overlay must do it by hand — see `frontend_pitfalls.md` → "Dialogs Scroll Themselves, Never the Page" (guarded by `src/modalScrolling.test.ts`).

### Touch Detection (`chartStyle.ts`)
For UI that needs to branch on touch capability (e.g. dropdown behavior), import the shared constant:
```tsx
import { isTouchDevice } from "../utils/chartStyle";
```
Recharts tooltips handle taps natively — charts need no touch-specific configuration.

## Anti-Patterns (Do NOT)

- `flex-1` on tab buttons without `sm:` prefix — causes squishing instead of scrolling
- `whitespace-nowrap` without `overflow-x-auto` on parent — causes clipping
- Fixed `h-[Npx]` on containers with variable content — use `min-h-[Npx]` on mobile
- `opacity-0 group-hover:opacity-100` without mobile fallback — buttons invisible on touch
- Physical `left`/`right` properties — use logical `start`/`end` (RTL compatibility)
- Large fixed margins (`margin: { l: 100, r: 200 }`) on charts — clips on narrow screens
- `h-screen` / `100vh` on mobile-visible elements — use `h-dvh` / `100dvh` instead
- Inputs with `text-xs` / `text-sm` without the global iOS zoom fix — will cause unwanted zoom
- `w-80` or other fixed widths on popover panels without `max-w-[calc(100vw-2rem)]` — overflows on small phones
- `hidden group-hover:block` on tooltips without tap-to-toggle fallback — inaccessible on touch
- Checkbox columns in tables on mobile — waste space when row tap already selects
- `<table className="w-full">` without `min-w-[…]` — columns squish on mobile, headers collide, dates wrap mid-token, badges/actions get clipped at the edge
- Table cells without `px-3` and `whitespace-nowrap` — adjacent column content touches and labels like "BALANCEDEPOSITS" run together
- Mixing `text-right` cells with `text-center` headers (or vice versa) — values look misaligned with their column header on narrow screens
- Currency/numbers in tables without a `dir="ltr"` wrapper — shekel sign and minus drift around in RTL
- `-mx-*` on a horizontally-scrollable table wrapper to "bleed to the edge" of the card — combined with a missing `overflow-x-hidden` on the modal/card, the whole modal becomes sideways-scrollable into empty space
- Modal/card that hosts a wide table without `overflow-x-hidden` — same root cause; the table overflows the modal even though the wrapper has `overflow-x-auto`
- Inline action buttons in lists on mobile without tap-to-reveal alternative — unreachable
