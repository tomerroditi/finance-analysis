import React, { useState, useId } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { tagRow, transactionsApi } from "../../services/api";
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
import { isManualEntry, isOfSplit, isPart, wholeId } from "../../utils/rowAddress";
import type { Transaction } from "../../types/transaction";

interface TransactionEditorModalProps {
  transaction: Transaction;
  onClose: () => void;
  onSuccess: () => void;
}

export function TransactionEditorModal({
  transaction,
  onClose,
  onSuccess,
}: TransactionEditorModalProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const part = isPart(transaction);
  const isManual = isManualEntry(transaction);
  const isCash = isManual && !!transaction.source?.includes("cash");
  // Its parts add up to its amount, so a split transaction's amount is fixed.
  const amountLocked = !isManual || isOfSplit(transaction);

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
  const noteChanged = note !== (transaction.note ?? "");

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
    mutationFn: async (amount: number) => {
      if (part) {
        const tagged = await tagRow(transaction, formData.category, formData.tag);
        const target = noteTarget(transaction);
        if (target && noteChanged) {
          await transactionsApi.update(target.unique_id, { source: target.source, note });
        }
        return tagged;
      }
      return transactionsApi.update(String(wholeId(transaction) ?? ""), {
        ...formData,
        note,
        amount: amountLocked ? undefined : amount,
        source: transaction.source,
      });
    },
    // A new date or amount changes the row's month or cost, which only the
    // server can place; a plain retag moves it in the budget right away, and
    // a note is on every list the moment it is saved.
    onMutate: (amount) => {
      const target = noteTarget(transaction);
      const restoreNote =
        target && noteChanged
          ? patchTransactionNote(queryClient, target, note)
          : undefined;
      const retag =
        formData.date === transaction.date && amount === transaction.amount
          ? patchBudgetForRetag(queryClient, [
              { ...transaction, category: formData.category, tag: formData.tag },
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
          {amountLocked && (
            <div className="bg-blue-500/10 border border-blue-500/20 text-blue-400 p-3 rounded-xl text-xs mb-4">
              {part
                ? t("transactions.splitPart.readOnlyNote")
                : isManual
                  ? t("transactions.splitPart.amountLocked")
                  : t("modals.transactionForm.readOnlyNote")}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label htmlFor={`${fieldId}-date`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                {t("common.date")}
              </label>
              <input
                id={`${fieldId}-date`}
                type="date"
                disabled={!isManual}
                value={formData.date}
                onChange={(e) =>
                  setFormData({ ...formData, date: e.target.value })
                }
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] disabled:opacity-50 transition-all tabular-nums"
              />
            </div>

            {isManual && (
              <div>
                <label id={`${fieldId}-account-name-label`} htmlFor={`${fieldId}-account-name`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                  {t("modals.transactionForm.accountName")}
                </label>
                {isCash ? (
                  <SelectDropdown
                    id={`${fieldId}-account-name`}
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
                    id={`${fieldId}-account-name`}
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
              <label htmlFor={`${fieldId}-description`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                {t("common.description")}
              </label>
              <input
                id={`${fieldId}-description`}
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
              <label htmlFor={`${fieldId}-amount`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                {t("common.amount")}
              </label>
              <div className="relative">
                <span className="absolute start-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-sm">
                  ₪
                </span>
                <input
                  id={`${fieldId}-amount`}
                  type="number"
                  step="0.01"
                  disabled={amountLocked}
                  value={formData.amount}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      amount: parseAmountInput(e.target.value),
                    })
                  }
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl ps-10 pe-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] disabled:opacity-50 transition-all tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--surface-light)] mt-4">
              <div>
                <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                  {t("common.category")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-category`}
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
                    // The rest of the form can change while the name is saved.
                    setFormData((form) => ({ ...form, category: formatted, tag: "" }));
                  }}
                />
              </div>

              <div>
                <label id={`${fieldId}-tag-label`} htmlFor={`${fieldId}-tag`} className="type-label block text-[var(--text-muted)] mb-1.5 ms-1">
                  {t("common.tag")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-tag`}
                  options={availableTags.map((tag: string) => ({ label: tag, value: tag }))}
                  value={formData.tag}
                  onChange={(val) =>
                    setFormData({ ...formData, tag: val })
                  }
                  placeholder={t("modals.transactionForm.selectTag")}
                  disabled={!formData.category}
                  onCreateNew={async (name) => {
                    const { category } = formData;
                    const formatted = await createTag(category, name);
                    setFormData((form) =>
                      form.category === category ? { ...form, tag: formatted } : form,
                    );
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
                  ...transaction,
                  description: formData.description,
                  // Rule preview needs a number; an in-progress empty field
                  // falls back to the transaction's own amount.
                  amount:
                    formData.amount === "" ? transaction.amount : formData.amount,
                  date: formData.date,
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
              className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--primary-solid)] hover:bg-[var(--primary-solid-hover)] text-white text-sm font-semibold shadow-lg shadow-[var(--primary)]/20 transition-all disabled:opacity-60"
            >
              {t("modals.transactionForm.saveChanges")}
            </PendingButton>
          </div>
        </form>
    </Modal>
  );
}
