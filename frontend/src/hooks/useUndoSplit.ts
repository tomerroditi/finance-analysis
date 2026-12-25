import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { transactionsApi } from "../services/api";
import { useConfirm } from "../context/DialogContext";
import { budgetRefresh, patchBudgetForUnsplit } from "../components/budget/budgetOptimistic";
import { UNCHANGED_BY_ROW_WRITE, unsplitInTransactionLists } from "../writePlans";
import { wholeId } from "../utils/rowAddress";
import type { Transaction } from "../types/transaction";

/**
 * Putting a split transaction back together, from any row of it.
 *
 * Asked about first: the parts go for good, and with them whatever hangs on
 * one of them (a refund being tracked, a move to another budget month). Then
 * it answers on click — the whole transaction takes its parts' place in every
 * cached list and budget month.
 *
 * @returns A function that asks and undoes the split behind a row.
 */
export function useUndoSplit(): (tx: Transaction) => Promise<void> {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const undo = useMutation({
    mutationFn: async (tx: Transaction) => {
      const id = wholeId(tx);
      if (id === null) throw new Error("This row does not say what it was split from");
      return transactionsApi.revertSplit(id, tx.source || "");
    },
    onMutate: (tx) => {
      const restoreLists = unsplitInTransactionLists(queryClient, tx);
      const budget = patchBudgetForUnsplit(queryClient, tx);
      return {
        restore: () => {
          restoreLists();
          budget.restore();
        },
        refresh: budgetRefresh(queryClient, budget, UNCHANGED_BY_ROW_WRITE),
      };
    },
    onError: (_error, _tx, context) => context?.restore(),
  });

  return async (tx) => {
    const ok = await confirm({
      title: t("transactions.splitPart.undoTitle"),
      message: t("transactions.splitPart.undoMessage"),
      confirmLabel: t("transactions.splitPart.undo"),
      isDestructive: true,
    });
    if (ok) undo.mutate(tx);
  };
}
