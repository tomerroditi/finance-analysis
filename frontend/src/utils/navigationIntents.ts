/**
 * One-shot actions carried by a link's query string (`?review=1` opens the
 * tagging queue) run once per history entry, never again on that entry.
 *
 * A param that names a *place* or a *filter* (`?tab=`, `?untagged=1`, `?q=`)
 * is state: re-read it whenever the location changes, so Back restores it.
 * A param that *does* something — opens a dialog — is not: once the user has
 * closed the dialog, coming Back to the same entry from another page must not
 * open it again. The router keeps an entry's `location.key` across Back and
 * Forward, so remembering the keys already acted on is enough. A reload
 * starts a fresh session of the app and acts on the link again, as a fresh
 * visit to it would.
 */
const handled = new Set<string>();

/**
 * True the first time `intent` is seen on the history entry `locationKey`,
 * false on every later call for that pair.
 */
export function consumeNavigationIntent(locationKey: string, intent: string): boolean {
  const id = `${locationKey}\u0000${intent}`;
  if (handled.has(id)) return false;
  handled.add(id);
  return true;
}

/** Test-only: forget which intents ran. */
export function resetNavigationIntentsForTests() {
  handled.clear();
}
