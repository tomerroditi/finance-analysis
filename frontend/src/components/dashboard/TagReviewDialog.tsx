import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LoadError } from "../common/LoadError";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { Modal } from "../common/Modal";
import { TagReviewQueue } from "../transactions/TagReviewQueue";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { taggingApi, transactionsApi } from "../../services/api";
import type { Transaction } from "../../types/transaction";

/**
 * The tagging queue over the dashboard. The queue snapshots its rows as it
 * opens, so it waits for the transaction list — which the dashboard only
 * loads when one of its cards needs it.
 */
export function TagReviewDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qk = useQueryKeys();

  const { data: transactions, isLoadingError, refetch } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: () =>
      transactionsApi.getAll(undefined, false).then((res) => res.data as Transaction[]),
  });
  const { data: categoryIcons } = useQuery({
    queryKey: qk.tagging.icons(),
    queryFn: () => taggingApi.getIcons().then((res) => res.data),
  });

  if (transactions) {
    return (
      <TagReviewQueue
        isOpen
        onClose={onClose}
        transactions={transactions}
        categoryIcons={categoryIcons}
      />
    );
  }

  return (
    <Modal isOpen onClose={onClose} title={t("transactions.review.title")} maxWidth="lg">
      {isLoadingError ? <LoadError onRetry={refetch} /> : <LoadingSpinner />}
    </Modal>
  );
}
