import { useCallback, useState } from "react";
import { useEntryState } from "./useEntryState";

interface Period {
  year: number;
  month: number;
}

/**
 * The month a budget view is on, kept with its history entry.
 *
 * Only a month the user stepped to is remembered. A view left on its opening
 * month stores nothing, so a tab refreshed after the month has turned opens on
 * the new month rather than on what used to be the current one.
 */
export function useEntryPeriod(
  name: string,
  initialYear?: number,
  initialMonth?: number,
): [Period, (year: number, month: number) => void] {
  const [opening] = useState<Period>(() => {
    const today = new Date();
    return {
      year: initialYear ?? today.getFullYear(),
      month: initialMonth ?? today.getMonth() + 1,
    };
  });
  const [chosen, setChosen] = useEntryState<Period | null>(name, null);
  const setPeriod = useCallback(
    (year: number, month: number) => setChosen({ year, month }),
    [setChosen],
  );
  return [chosen ?? opening, setPeriod];
}
