import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { DollarSign, FileSpreadsheet, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { importedAccountsApi, type BankBalance } from "../../services/api";
import { qkPrefix } from "../../services/queryKeys";
import type { ImportedAccount } from "../../types/importedAccount";
import { formatRelativeDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { serverMessage } from "../../utils/serverMessage";
import { PendingButton } from "../common/PendingButton";
import { CARD_ACTION, RowActionsMenu, RowMenuItem } from "../transactions/RowActionsMenu";
import { EditMappingModal } from "./ImportAccountWizard";
import { IMPORT_FILE_TYPES, importFileProblem } from "./importFile";

interface ImportedAccountCardProps {
  account: ImportedAccount;
  /** A bank account's balance, once one was set. */
  balance: BankBalance | undefined;
  onOpenBalanceModal: () => void;
}

/** An account fed by files on the Data Sources page: its last import and its actions. */
export function ImportedAccountCard({
  account,
  balance,
  onOpenBalanceModal,
}: ImportedAccountCardProps) {
  const { t } = useTranslation();
  const notify = useNotify();
  const confirm = useConfirm();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isEditing, setIsEditing] = useState(false);

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      importedAccountsApi.upload(account.id, file).then((res) => res.data),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { first: [qkPrefix.importedAccounts] } }),
    onSuccess: (summary) =>
      notify.success(
        t("dataSources.import.summary", {
          inserted: summary.inserted,
          duplicates: summary.skipped_duplicates,
          invalid: summary.dropped_invalid,
        }),
      ),
    onError: (error) =>
      notify.error(serverMessage(error) ?? t("dataSources.import.uploadFailed")),
  });

  const deleteMutation = useMutation({
    mutationFn: () => importedAccountsApi.delete(account.id).then((res) => res.data),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { first: [qkPrefix.importedAccounts] } }),
    onSuccess: ({ transactions_deleted }) => {
      if (transactions_deleted > 0) {
        notify.success(t("dataSources.transactionsDeleted", { count: transactions_deleted }));
      }
    },
    onError: (error) =>
      notify.error(serverMessage(error) ?? t("dataSources.import.deleteFailed")),
  });

  const takeFile = (file: File | undefined) => {
    if (!file) return;
    const problem = importFileProblem(file);
    if (problem) notify.error(t(problem));
    else uploadMutation.mutate(file);
  };

  const askToDelete = async () => {
    const confirmed = await confirm({
      title: t("dataSources.import.deleteTitle"),
      message: t("dataSources.import.deleteMessage", { name: account.account_name }),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (confirmed) deleteMutation.mutate();
  };

  return (
    <div
      data-testid="imported-account-card"
      className="group flex flex-col justify-between gap-3 rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-3 transition-all hover:border-[var(--primary)]/30 hover:shadow-xl md:flex-row md:items-center md:p-5"
    >
      <div className="flex min-w-0 items-center gap-3 md:gap-5">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface-light)] text-[var(--text-muted)]">
          <FileSpreadsheet size={28} />
        </div>
        <div className="min-w-0">
          <div className="mb-0.5 flex flex-wrap items-center gap-2">
            <h3 className="type-card-title max-w-full truncate text-white" dir="auto">
              {account.account_name}
            </h3>
            <span
              dir="auto"
              className="type-label max-w-full truncate rounded bg-[var(--surface-light)] px-2 py-0.5 text-[var(--text-muted)]"
            >
              {account.provider}
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            {account.last_import_date
              ? t("dataSources.import.lastImport", {
                  date: formatRelativeDate(account.last_import_date),
                })
              : t("dataSources.import.neverImported")}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 md:gap-4">
        {account.service === "banks" && (
          <div className="flex w-full items-center gap-2 md:w-auto">
            {balance ? (
              <span className="flex items-baseline gap-1.5">
                <span className="text-xs text-[var(--text-muted)]">
                  {t("dataSources.balanceLabel")}
                </span>
                <span className="text-sm font-semibold text-amber-400">
                  {formatCurrency(balance.balance)}
                </span>
              </span>
            ) : (
              <span className="text-xs italic text-[var(--text-muted)]">
                {t("dataSources.noBalanceSet")}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenBalanceModal}
              title={t("dataSources.setBalance")}
              aria-label={t("dataSources.setBalance")}
              className="rounded-lg bg-amber-500/10 p-2 text-amber-400 transition-colors hover:bg-amber-500/20"
            >
              <DollarSign size={16} />
            </button>
          </div>
        )}
        <div className="flex w-full items-center justify-between gap-2 md:w-auto">
          <PendingButton
            pending={uploadMutation.isPending}
            icon={<Upload size={16} />}
            spinnerSize={16}
            onClick={() => inputRef.current?.click()}
            className={CARD_ACTION}
          >
            {t("dataSources.import.uploadFile")}
          </PendingButton>
          <input
            ref={inputRef}
            type="file"
            accept={IMPORT_FILE_TYPES}
            aria-label={t("dataSources.import.fileLabel")}
            className="hidden"
            onChange={(e) => {
              takeFile(e.target.files?.[0]);
              // Picking the same file again must fire another change.
              e.target.value = "";
            }}
          />
          <RowActionsMenu size="card" busy={deleteMutation.isPending}>
            {(closeMenu) => (
              <>
                <RowMenuItem
                  icon={<SlidersHorizontal size={15} />}
                  label={t("dataSources.import.editMapping")}
                  onClick={() => {
                    closeMenu();
                    setIsEditing(true);
                  }}
                />
                <RowMenuItem
                  destructive
                  icon={<Trash2 size={15} />}
                  label={t("dataSources.import.deleteAccount")}
                  onClick={() => {
                    closeMenu();
                    void askToDelete();
                  }}
                />
              </>
            )}
          </RowActionsMenu>
        </div>
      </div>
      {isEditing && <EditMappingModal account={account} onClose={() => setIsEditing(false)} />}
    </div>
  );
}
