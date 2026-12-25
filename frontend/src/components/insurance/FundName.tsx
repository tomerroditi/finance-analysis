import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import { PendingButton } from "../common/PendingButton";
import { insuranceAccountsApi, type InsuranceAccount } from "../../services/api";
import { qkPrefix } from "../../services/queryKeys";

const ICON_BUTTON =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-[var(--text)]";

/** Renames a fund: one labelled button that turns into the name's edit box. */
export function FundName({ account }: { account: InsuranceAccount }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);

  const rename = useMutation({
    mutationFn: (customName: string | null) =>
      insuranceAccountsApi.rename(account.policy_id, customName),
    // The name shows at once. Only what carries it refreshes after: the
    // accounts, the synced investment (`insurance_sync.py` copies it) and the
    // retirement plan, whose fund rows are labelled with it.
    onMutate: async (customName) => {
      await queryClient.cancelQueries({ queryKey: qkPrefix.insuranceAccounts });
      const before = queryClient.getQueriesData<unknown>({ queryKey: qkPrefix.insuranceAccounts });
      for (const [key, data] of before) {
        if (!Array.isArray(data)) continue;
        queryClient.setQueryData(
          key,
          data.map((row: { policy_id?: string }) =>
            row.policy_id === account.policy_id ? { ...row, custom_name: customName } : row,
          ),
        );
      }
      return {
        refresh: { only: [qkPrefix.insuranceAccounts, qkPrefix.investments, qkPrefix.fire] },
        restore: () => before.forEach(([key, data]) => queryClient.setQueryData(key, data)),
      };
    },
    onSuccess: () => setDraft(null),
    onError: (_error, _variables, context) => context?.restore(),
  });

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(account.custom_name ?? "")}
        className="inline-flex items-center gap-1.5 py-1 text-xs font-semibold text-blue-400 hover:text-blue-300"
      >
        <Pencil size={12} />
        {t("insurance.renameFund")}
      </button>
    );
  }

  const save = () => rename.mutate(draft.trim() || null);
  return (
    <div className="w-full">
      <div className="flex items-center gap-2">
        <input
          type="text"
          dir="auto"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setDraft(null);
          }}
          placeholder={account.account_name}
          disabled={rename.isPending}
          autoFocus
          aria-label={t("insurance.renameFund")}
          className="min-w-0 flex-1 rounded-lg border border-[var(--surface-light)] bg-[var(--background)] px-3 py-1.5 text-base text-[var(--text)] outline-none focus:border-[var(--primary)]"
        />
        <PendingButton
          pending={rename.isPending}
          icon={<Check size={16} />}
          onClick={save}
          aria-label={t("insurance.save")}
          title={t("insurance.save")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30"
        />
        {account.custom_name && (
          <PendingButton
            pending={rename.isPending}
            icon={<RotateCcw size={14} />}
            onClick={() => rename.mutate(null)}
            aria-label={t("insurance.resetToScrapedName")}
            title={t("insurance.resetToScrapedName")}
            className={ICON_BUTTON}
          />
        )}
        <button
          type="button"
          onClick={() => setDraft(null)}
          aria-label={t("insurance.cancel")}
          title={t("insurance.cancel")}
          className={ICON_BUTTON}
        >
          <X size={16} />
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{t("insurance.renameFundHint")}</p>
    </div>
  );
}
