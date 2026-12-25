/**
 * The pub-sub behind a browser-stored preference, shaped for
 * `useSyncExternalStore`: every mounted reader hears about a write at once.
 */
export function createListeners() {
  const listeners = new Set<() => void>();
  return {
    subscribe(onChange: () => void): () => void {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    notify() {
      listeners.forEach((onChange) => onChange());
    },
  };
}
