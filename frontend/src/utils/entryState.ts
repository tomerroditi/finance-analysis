/**
 * What each history entry looked like: its scroll position and the view state
 * that position depends on (the month on screen, the filters, the page).
 *
 * The router remembers *where* the user was — the URL — but not how the page
 * looked there, so Back and a refresh both landed at the top of a page on its
 * defaults. Every history entry gets one snapshot here, keyed by the router's
 * `location.key`, which survives Back, Forward and a reload.
 *
 * Kept in sessionStorage: it belongs to this tab's history and dies with it.
 * Writes are batched and flushed when the page is hidden or unloaded.
 */

const STORAGE_KEY = "fa.entries";
const MAX_ENTRIES = 50;
const FLUSH_MS = 200;

type Snapshot = Record<string, unknown>;

let entries: Map<string, Snapshot> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

/**
 * The snapshot key of a router location. The entry a tab opens on has no key
 * of its own (`"default"`), so its path tells it apart.
 */
export function entryIdOf(location: { key: string; pathname: string }): string {
  return location.key === "default" ? `default:${location.pathname}` : location.key;
}

/** True when this document was opened afresh rather than reloaded or returned to. */
function isFreshVisit(): boolean {
  const [navigation] = (performance.getEntriesByType?.("navigation") ??
    []) as PerformanceNavigationTiming[];
  return navigation?.type === "navigate";
}

function load(): Map<string, Snapshot> {
  if (entries) return entries;
  entries = new Map();
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    if (Array.isArray(stored)) entries = new Map(stored as [string, Snapshot][]);
  } catch {
    // Unreadable or blocked storage: start with nothing remembered.
  }
  // A typed address or an outside link opens on a keyless entry too, and is a
  // new visit: it must not inherit the previous keyless entry's snapshot.
  if (isFreshVisit()) {
    for (const id of [...entries.keys()]) {
      if (id.startsWith("default:")) entries.delete(id);
    }
  }
  return entries;
}

/** Write pending snapshots to sessionStorage now. */
export function flushEntryState() {
  clearTimeout(flushTimer);
  flushTimer = undefined;
  if (!entries) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...entries]));
  } catch {
    // Full or blocked storage: Back still works from memory, a reload won't.
  }
}

function scheduleFlush() {
  if (!listening) {
    listening = true;
    window.addEventListener("pagehide", flushEntryState);
    // A phone may discard a backgrounded tab without ever firing `pagehide`.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushEntryState();
    });
  }
  flushTimer ??= setTimeout(flushEntryState, FLUSH_MS);
}

/** The value `name` had on history entry `id`, or `undefined` if none was kept. */
export function readEntry<T>(id: string, name: string): T | undefined {
  return load().get(id)?.[name] as T | undefined;
}

/** Remember `value` (JSON-serializable) as `name` on history entry `id`. */
export function writeEntry(id: string, name: string, value: unknown) {
  const all = load();
  const snapshot = all.get(id) ?? {};
  if (name in snapshot && Object.is(snapshot[name], value)) return;
  // Re-inserted so the map stays in least-recently-written order.
  all.delete(id);
  all.set(id, { ...snapshot, [name]: value });
  while (all.size > MAX_ENTRIES) all.delete(all.keys().next().value!);
  scheduleFlush();
}

/** Forget every entry — the data under them changed (Demo Mode toggled). */
export function clearEntryState() {
  entries = new Map();
  flushEntryState();
}

/** Test-only: drop the in-memory copy, as a reload does. */
export function reloadEntryStateForTests() {
  flushEntryState();
  entries = null;
}
