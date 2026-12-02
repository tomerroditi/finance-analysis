import { useCallback, useMemo, useState } from "react";

const STORAGE_KEY = "fad_refund_suggestions_dismissed";

const read = (): string[] => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
};

/**
 * The refund suggestions this browser said "not this one" to. A per-browser
 * convenience: a dismissal only stops the same transaction being offered to
 * the same refund again — linking it by hand still works.
 */
export function useDismissedSuggestions() {
  const [list, setList] = useState<string[]>(read);
  const keys = useMemo(() => new Set(list), [list]);

  const dismiss = useCallback((key: string) => {
    setList((current) => {
      if (current.includes(key)) return current;
      const next = [...current, key];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* per-browser convenience only */
      }
      return next;
    });
  }, []);

  return { keys, dismiss };
}
