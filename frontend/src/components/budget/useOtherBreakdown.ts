import { useState } from "react";

const STORAGE_KEY = "fad_budget_other_by_category";

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Whether Other Expenses is split by category, remembered per browser. */
export function useOtherBreakdown(): [boolean, () => void] {
  const [shown, setShown] = useState(readStored);
  const toggle = () => {
    const next = !shown;
    setShown(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Storage unavailable (private window): the choice lasts this visit.
    }
  };
  return [shown, toggle];
}
