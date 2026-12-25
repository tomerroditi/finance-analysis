import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNotify } from "../../context/DialogContext";

const SHOWN_KEY = "fad_rules_copied_shown";

function shownSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Announce an auto-filled month once, as a toast, when the copy happens.
 *
 * The analysis carries `copied_from` on the read that filled the month, and
 * that response stays cached (and persisted), so rendering it as a banner
 * repeated the news on every visit. Each `(month, source)` pair is announced
 * once per browser.
 *
 * Parameters
 * ----------
 * monthKey
 *   The viewed month, e.g. `"2026-12"`.
 * copiedFrom
 *   The month the rules were copied from, or nothing when the month was not
 *   auto-filled.
 */
export function useRulesCopiedToast(monthKey: string, copiedFrom?: string | null): void {
  const { t } = useTranslation();
  const notify = useNotify();

  useEffect(() => {
    if (!copiedFrom) return;
    const id = `${monthKey}:${copiedFrom}`;
    const shown = shownSet();
    if (shown.has(id)) return;
    shown.add(id);
    try {
      localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown].slice(-24)));
    } catch {
      // Private mode: it may be announced again on a later visit.
    }
    notify.info(t("budget.rulesCopiedFrom", { month: copiedFrom }));
  }, [monthKey, copiedFrom, notify, t]);
}
