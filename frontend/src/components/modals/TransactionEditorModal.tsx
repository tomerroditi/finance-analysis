import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { transactionsApi } from "../../services/api";
import { SelectDropdown } from "../common/SelectDropdown";
import { useCategoryTagCreate } from "../../hooks/useCategoryTagCreate";
import { useCategories } from "../../hooks/useCategories";
import { useCashBalances } from "../../hooks/useCashBalances";
import { Modal } from "../common/Modal";
import { useNotify } from "../../context/DialogContext";
import { RuleQuickAction } from "../transactions/RuleQuickAction";
import { parseAmountInput } from "../../utils/numberFormatting";
import { patchBudgetForRetag, widenForCascade } from "../budget/budgetOptimistic";
import { PendingButton } from "../common/PendingButton";
import { NoteField } from "../transactions/NoteField";
import { NOTE_MAX_LENGTH, cleanNote, noteTarget } from "../../utils/transactionNote";
import { patchTransactionNote } from "../../writePlans";

interface TransactionEditorModalProps {
  transaction: { unique_id: string; source?: string; description?: string; desc?: string; amount: number; date: string; category?: string; tag?: string; account_name?: string; provider?: string; note?: string | null };
  onClose: () => void;
  onSuccess: () => void;
}

export function TransactionEditorModal({
  transaction,
  onClose,
  onSuccess,
}: TransactionEditorModalProps) {
  const { t } = useTranslation();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const isManual =
    transaction.source?.includes("cash") ||
    transaction.source?.includes("manual_investment");
  const isCash = transaction.source?.includes("cash");

  // `amount` is `number | ""` so clearing the field is representable. A bare
  // `parseFloat(e.target.value)` stored NaN, React rendered "NaN" back into
  // the controlled input, and submit serialised `"amount": null` → backend
  // 422 → a generic "failed" toast that named no field.
  const [formData, setFormData] = useState<{
    date: string;
    description: string;
    amount: number | "";
    category: string;
    tag: string;
    account_name: string;
    note: string;
  }>({
    date: transaction.date,
    description: transaction.description || transaction.desc || "",
    amount: transaction.amount,
    category: transaction.category || "",
    tag: transaction.tag || "",
    account_name: transaction.account_name || "",
    note: transaction.note || "",
  });
  const note = cleanNote(formData.note);
  const noteTooLong = note.length > NOTE_MAX_LENGTH;

  const { createCategory, createTag } = useCategoryTagCreate();

  const { data: categories } = useCategories();
  const { data: cashBalances = [] } = useCashBalances({ enabled: isCash });

  const availableTags =
    formData.category && categories ? categories[formData.category] || [] : [];

  // A write, not a bare request: it goes through the app's mutation cache, so
  // stale reads are dropped and the refresh after it follows the patch's
  // plan — the touched budget month first.
  const updateMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (amount: number) =>
      transactionsApi.update(transaction.unique_id, {
        ...formData,
        note,
        amount,
        source: transaction.source,
      }),
    // A new date or amount changes the row's month or cost, which only the
    // server can place; a plain retag moves it in the budget right away, and
    // a note is on every list the moment it is saved.
    onMutate: (amount) => {
      const target = noteTarget(transaction);
      const restoreNote =
        target && note !== (transaction.note ?? "")
          ? patchTransactionNote(queryClient, target, note)
          : undefined;
      const retag =
        formData.date === transaction.date && amount === transaction.amount
          ? patchBudgetForRetag(queryClient, [
              {
                source: transaction.source ?? "",
                unique_id: transaction.unique_id,
                category: formData.category,
                tag: formData.tag,
              },
            ])
          : undefined;
      if (!restoreNote) return retag;
      return {
        ...retag,
        restore: () => {
          retag?.restore();
          restoreNote();
        },
      };
    },
    onError: (_error, _amount, context) => {
      context?.restore();
      notify.error(t("transactions.failedUpdate"));
    },
    onSuccess: (res, _amount, context) => {
      widenForCascade(context?.refresh, res.data.refunds_retagged);
      onSuccess();
      onClose();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(formData.amount);
    if (formData.amount === "" || Number.isNaN(amount)) {
      notify.error(t("transactions.invalidAmount"));
      return;
    }
    updateMutation.mutate(amount);
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={t("modals.transactionForm.editTitle")}
      titleId="transaction-editor-title"
    >
        <form onSubmit={handleSubmit} className="p-4 md:p-6 space-y-4 overflow-y-auto">
          {!isManual && (
            <div className="bg-blue-500/10 border border-blue-500/20 text-blue-400 p-3 rounded-xl text-xs mb-4">
              {t("modals.transactionForm.readOnlyNote")}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                {t("common.date")}
              </label>
              <input
                type="date"
                disabled={!isManual}
                value={formData.date}
                onChange={(e) =>
                  setFormData({ ...formData, date: e.target.value })
                }
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] disabled:opacity-50 transition-all font-mono"
              />
            </div>

            {isManual && (
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                  {t("modals.transactionForm.accountName")}
                </label>
                {isCash ? (
                  <SelectDropdown
                    options={cashBalances.map((b: { account_name: string }) => ({
                      label: b.account_name,
                      value: b.account_name,
                    }))}
                    value={formData.account_name}
                    onChange={(val) =>
                      setFormData({ ...formData, account_name: val })
                    }
                    placeholder={t("modals.transactionForm.selectEnvelope")}
                  />
                ) : (
                  <input
                    type="text"
                    value={formData.account_name}
                    onChange={(e) =>
                      setFormData({ ...formData, account_name: e.target.value })
                    }
                    className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] transition-all"
                  />
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                {t("common.description")}
              </label>
              <input
                type="text"
                disabled={!isManual}
                value={formData.description}
                onChange={(e) =>
                  setFormData({ ...formData, description: e.target.value })
                }
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] disabled:opacity-50 transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                {t("common.amount")}
              </label>
              <div className="relative">
                <span className="absolute start-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-sm">
                  ₪
                </span>
                <input
                  type="number"
                  step="0.01"
                  disabled={!isManual}
                  value={formData.amount}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      amount: parseAmountInput(e.target.value),
                    })
                  }
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl ps-10 pe-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] disabled:opacity-50 transition-all font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--surface-light)] mt-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                  {t("common.category")}
                </label>
                <SelectDropdown
                  options={categories ? Object.keys(categories).map((cat) => ({ label: cat, value: cat })) : []}
                  value={formData.category}
                  onChange={(val) =>
                    setFormData({
                      ...formData,
                      category: val,
                      tag: "",
                    })
                  }
                  placeholder={t("modals.transactionForm.selectCategory")}
                  onCreateNew={async (name) => {
                    const formatted = await createCategory(name);
                    setFormData({ ...formData, category: formatted, tag: "" });
                  }}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1">
                  {t("common.tag")}
                </label>
                <SelectDropdown
                  options={availableTags.map((tag: string) => ({ label: tag, value: tag }))}
                  value={formData.tag}
                  onChange={(val) =>
                    setFormData({ ...formData, tag: val })
                  }
                  placeholder={t("modals.transactionForm.selectTag")}
                  disabled={!formData.category}
                  onCreateNew={async (name) => {
                    const formatted = await createTag(formData.category, name);
                    setFormData({ ...formData, tag: formatted });
                  }}
                />
              </div>
            </div>
          </div>

          <NoteField
            value={formData.note}
            onChange={(value) => setFormData({ ...formData, note: value })}
          />

          <div className="flex justify-center mt-6">
            <RuleQuickAction
              transactions={[
                {
                  unique_id: transaction.unique_id,
                  source: transaction.source,
                  description: formData.description,
                  // Rule preview needs a number; an in-progress empty field
                  // falls back to the transaction's own amount.
                  amount:
                    formData.amount === "" ? transaction.amount : formData.amount,
                  date: formData.date,
                  category: transaction.category,
                  tag: transaction.tag,
                  provider: transaction.provider,
                  account_name: formData.account_name,
                },
              ]}
              stagedCategory={formData.category}
              stagedTag={formData.tag}
              variant="inline"
            />
          </div>

          <div className="flex gap-3 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--surface-light)] hover:bg-[var(--surface-light)] text-sm font-semibold transition-all"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={updateMutation.isPending}
              type="submit"
              disabled={noteTooLong}
              className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white text-sm font-semibold shadow-lg shadow-[var(--primary)]/20 transition-all disabled:opacity-60"
            >
              {t("modals.transactionForm.saveChanges")}
            </PendingButton>
          </div>
        </form>
    </Modal>
  );
}
