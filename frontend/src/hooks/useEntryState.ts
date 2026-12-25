import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useLocation, useNavigationType } from "react-router";
import { entryIdOf, readEntry, writeEntry } from "../utils/entryState";

/**
 * `useState` that belongs to the history entry: a refresh, Back and Forward
 * bring back the value the entry had, a new visit starts from `initial`.
 *
 * For view state the scroll position depends on and the URL does not carry —
 * filters, the page of a table, which rule is expanded. Not for open dialogs
 * or half-typed forms.
 *
 * When a same-page link moves a mounted component to a new entry the value is
 * carried over, as plain state would be.
 *
 * @param name - Unique among everything mounted on the page; `null` keeps the
 *   state in memory only (a component that can be on screen more than once).
 * @param initial - JSON-serializable, like every value set later.
 */
export function useEntryState<T>(
  name: string | null,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const id = entryIdOf(useLocation());
  const navigationType = useNavigationType();
  const restored = (): T => {
    const saved = name === null ? undefined : readEntry<T>(id, name);
    return saved === undefined ? initial : saved;
  };

  const [value, setValue] = useState<T>(restored);
  const [seenId, setSeenId] = useState(id);
  let current = value;
  if (seenId !== id) {
    setSeenId(id);
    if (name !== null && navigationType === "POP") {
      // Returned from this very render too, so a caller comparing it with the
      // new URL does not act on the entry that was just left.
      current = restored();
      setValue(current);
    }
  }

  useEffect(() => {
    if (name !== null) writeEntry(id, name, value);
  }, [id, name, value]);

  return [current, setValue];
}
