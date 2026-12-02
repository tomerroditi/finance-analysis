import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { transactionsApi } from "../services/api";
import type { Transaction } from "../types/transaction";
import { noteTarget, type NoteTarget } from "../utils/transactionNote";
import { patchTransactionNote } from "../writePlans";

/**
 * Write a transaction's note from anywhere the transaction is listed.
 *
 * The note shows at once on every cached copy of the row and is put back if
 * the write fails. Nothing is refetched after it: a note feeds no total, no
 * rule and no chart, so the patch is the whole effect.
 *
 * @returns `save(row, note)` — an empty note clears it. A row that cannot be
 *   addressed ({@link noteTarget} answers null) is left alone.
 */
export function useTransactionNote(): (
  row: Transaction | NoteTarget,
  note: string,
) => void {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ target, note }: { target: NoteTarget; note: string }) =>
      transactionsApi.update(target.unique_id, { source: target.source, note }),
    onMutate: ({ target, note }) => ({
      restore: patchTransactionNote(queryClient, target, note),
      refresh: { only: [] },
    }),
    onError: (_error, _variables, context) => context?.restore(),
  });
  const { mutate } = mutation;
  return useCallback(
    (row, note) => {
      const target = "amount" in row ? noteTarget(row) : row;
      if (target) mutate({ target, note });
    },
    [mutate],
  );
}
