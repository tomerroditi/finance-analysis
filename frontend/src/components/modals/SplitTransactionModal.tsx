import React, { useState, useMemo, useId } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus, Trash2, AlertCircle } from "lucide-react";
import { transactionsApi } from "../../services/api";
import { SelectDropdown } from "../common/SelectDropdown";
import { useCategoryTagCreate } from "../../hooks/useCategoryTagCreate";
import { useCategories } from "../../hooks/useCategories";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { Modal } from "../common/Modal";
import { formatCurrency } from "../../utils/numberFormatting";
import { useNotify } from "../../context/DialogContext";
import {
  budgetRefresh,
  patchBudgetForSplit,
  wholeOf,
  type SplitPart,
} from "../budget/budgetOptimistic";
import { UNCHANGED_BY_ROW_WRITE, splitInTransactionLists } from "../../writePlans";
import { NumberInput } from "../common/NumberInput";
import { isOfSplit, wholeId } from "../../utils/rowAddress";
import { splitSiblings } from "../../utils/splitParts";
import type { Transaction } from "../../types/transaction";
import {
  initialHalves,
  leftoverFor,
  signedSplitAmount,
  splitTotal,
} from "./splitAmounts";

interface SplitTransactionModalProps {
  /** The transaction to split, or any row of a split one to change its parts. */
  transaction: Transaction;
  onClose: () => void;
}

interface SplitItem {
  id: number;
  /** The part's size — always positive; the sign is the transaction's. */
  amount: number;
  category: string;
  tag: string;
}

let nextSplitId = 0;
/** Generate a stable, unique id for a split row so React keys survive add/remove/reorder. */
const makeSplitId = () => ++nextSplitId;

const toSplitItem = (amount: number, row: Partial<Transaction>): SplitItem => ({
  id: makeSplitId(),
  amount,
  category: row.category || "",
  tag: row.tag || "",
});

/**
 * Split a transaction into parts, or change the parts of one already split.
 *
 * Splitting again replaces every part, so the dialog opened on one part has
 * to show all of them — and the list it was opened from may hold only some (a
 * budget pool lists the parts it claims). They are read off the merged list.
 */
export function SplitTransactionModal({ transaction, onClose }: SplitTransactionModalProps) {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const isEdit = isOfSplit(transaction);
  const { data: rows, isError } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: () => transactionsApi.getAll().then((res) => res.data as Transaction[]),
    enabled: isEdit,
  });

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={t(isEdit ? "modals.split.editTitle" : "modals.split.title")}
      titleId="split-transaction-title"
      maxWidth="2xl"
    >
      {!isEdit ? (
        <SplitForm transaction={transaction} parts={[]} onClose={onClose} />
      ) : rows ? (
        <SplitForm
          transaction={transaction}
          parts={splitSiblings(rows, transaction)}
          onClose={onClose}
        />
      ) : isError ? (
        <p className="p-6 text-center text-sm text-[var(--text-muted)]">{t("common.loadFailed")}</p>
      ) : (
        <LoadingSpinner />
      )}
    </Modal>
  );
}

interface SplitFormProps extends SplitTransactionModalProps {
  /** The parts the transaction is split into now; none for a new split. */
  parts: Transaction[];
}

function SplitForm({ transaction, parts: currentParts, onClose }: SplitFormProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const notify = useNotify();
  const isEdit = isOfSplit(transaction);
  const whole = wholeOf(transaction);
  const originalAmount = Number(whole.amount);
  const total = splitTotal(originalAmount);
  const [splits, setSplits] = useState<SplitItem[]>(() => {
    if (currentParts.length > 0) {
      return currentParts.map((part) => toSplitItem(splitTotal(part.amount), part));
    }
    const [first, second] = initialHalves(total);
    return [toSplitItem(first, whole), toSplitItem(second, {})];
  });

  const { createCategory, createTag } = useCategoryTagCreate();

  const { data: categories } = useCategories();

  const totalSplitAmount = useMemo(
    () => splits.reduce((sum, item) => sum + item.amount, 0),
    [splits],
  );
  const remainingAmount = total - totalSplitAmount;
  const isBalanced = Math.abs(remainingAmount) < 0.01;
  const isValid = isBalanced && splits.every((s) => s.category && s.amount > 0);

  const addSplit = () => {
    const added = { id: makeSplitId(), amount: 0, category: "", tag: "" };
    setSplits((rows) => [...rows, added]);
  };

  const removeSplit = (id: number) => {
    setSplits((rows) => (rows.length <= 2 ? rows : rows.filter((row) => row.id !== id)));
  };

  // By id and on the current rows: creating a category or tag calls back once
  // the server has stored it, after amounts and parts may have changed.
  const updateSplit = (id: number, change: (row: SplitItem) => SplitItem) => {
    setSplits((rows) => rows.map((row) => (row.id === id ? change(row) : row)));
  };
  const setAmount = (id: number, amount: number) =>
    updateSplit(id, (row) => ({ ...row, amount }));
  const setCategory = (id: number, category: string) =>
    updateSplit(id, (row) => ({ ...row, category, tag: "" }));
  const setTag = (id: number, category: string, tag: string) =>
    updateSplit(id, (row) => (row.category === category ? { ...row, tag } : row));

  const queryClient = useQueryClient();

  // The split answers on click: the parts take the parent's place in every
  // cached list and budget month, and the dialog closes as the request goes
  // out. Options-level callbacks belong to the mutation, not to this dialog,
  // so a failure still puts everything back and says so after it closed.
  const splitMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: ({ uniqueId, parts }: { uniqueId: string | number; parts: SplitPart[] }) =>
      transactionsApi.split(uniqueId, { source: transaction.source || "", splits: parts }),
    onMutate: ({ parts }) => {
      const restoreLists = splitInTransactionLists(queryClient, transaction, parts);
      const budget = patchBudgetForSplit(queryClient, transaction, parts);
      onClose();
      return {
        restore: () => {
          restoreLists();
          budget.restore();
        },
        refresh: budgetRefresh(queryClient, budget, UNCHANGED_BY_ROW_WRITE),
      };
    },
    onError: (_error, _vars, context) => {
      context?.restore();
      notify.error(t("transactions.failedSplit"));
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    const uniqueId = wholeId(transaction);
    if (uniqueId === null) {
      console.error(
        "SplitTransactionModal: transaction.unique_id missing — refusing to fall back to external id, which would create orphan splits.",
        transaction,
      );
      notify.error(t("transactions.failedSplit"));
      return;
    }

    splitMutation.mutate({
      uniqueId,
      parts: splits.map((s) => ({
        amount: signedSplitAmount(originalAmount, s.amount),
        category: s.category,
        tag: s.tag,
      })),
    });
  };

  return (
    <>
        <div
          className="px-4 md:px-6 pb-2 text-sm text-[var(--text-muted)]"
          data-testid="split-summary"
        >
          <span dir="auto">{transaction.description ?? transaction.desc}</span>
          {" • "}
          {t(originalAmount < 0 ? "modals.split.expenseOf" : "modals.split.incomeOf", {
            amount: formatCurrency(total, 2),
          })}
          {isEdit && <p className="mt-1 text-xs">{t("modals.split.editNote")}</p>}
        </div>

        <div className="p-4 md:p-6 overflow-y-auto flex-1">
          <div className="space-y-4">
            {splits.map((split, index) => {
              const leftover = leftoverFor(total, splits.map((s) => s.amount), index);
              return (
              <div
                key={split.id}
                className="flex flex-col sm:flex-row gap-4 sm:items-end bg-[var(--surface-base)]/50 p-4 rounded-xl border border-[var(--surface-light)]"
              >
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={`${fieldId}-amount-${split.id}`} className="type-label block text-[var(--text-muted)] ms-1">
                      {t("common.amount")}
                    </label>
                    <button
                      type="button"
                      data-testid="split-fill-leftover"
                      onClick={() => setAmount(split.id, leftover)}
                      disabled={isBalanced || leftover <= 0}
                      className="text-2xs font-bold text-[var(--primary-text)] whitespace-nowrap hover:underline disabled:opacity-30 disabled:no-underline disabled:cursor-not-allowed"
                    >
                      {t("modals.split.fillLeftover")}
                    </button>
                  </div>
                  <div className="relative">
                    <span className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
                      ₪
                    </span>
                    <NumberInput
                      id={`${fieldId}-amount-${split.id}`}
                      allowNegative={false}
                      min="0"
                      step="0.01"
                      value={split.amount}
                      onValueChange={(amount) => setAmount(split.id, amount)}
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-lg ps-8 pe-3 py-2 text-sm outline-none focus:border-[var(--primary)] transition-all"
                    />
                  </div>
                </div>

                <div className="flex-[1.5] space-y-2">
                  <label id={`${fieldId}-category-${split.id}-label`} htmlFor={`${fieldId}-category-${split.id}`} className="type-label block text-[var(--text-muted)] ms-1">
                    {t("common.category")}
                  </label>
                  <SelectDropdown
                    id={`${fieldId}-category-${split.id}`}
                    options={categories ? Object.keys(categories).map((cat) => ({ label: cat, value: cat })) : []}
                    value={split.category}
                    onChange={(val) => setCategory(split.id, val)}
                    placeholder={t("modals.transactionForm.selectCategory")}
                    size="sm"
                    onCreateNew={async (name) => setCategory(split.id, await createCategory(name))}
                  />
                </div>

                <div className="flex-[1.5] space-y-2">
                  <label id={`${fieldId}-tag-${split.id}-label`} htmlFor={`${fieldId}-tag-${split.id}`} className="type-label block text-[var(--text-muted)] ms-1">
                    {t("common.tag")}
                  </label>
                  <SelectDropdown
                    id={`${fieldId}-tag-${split.id}`}
                    options={split.category && categories?.[split.category] ? categories[split.category].map((tag: string) => ({ label: tag, value: tag })) : []}
                    value={split.tag}
                    onChange={(val) => setTag(split.id, split.category, val)}
                    placeholder={t("modals.transactionForm.selectTag")}
                    disabled={!split.category}
                    size="sm"
                    onCreateNew={async (name) => {
                      const formatted = await createTag(split.category, name);
                      setTag(split.id, split.category, formatted);
                    }}
                  />
                </div>

                <button
                  onClick={() => removeSplit(split.id)}
                  disabled={splits.length <= 2}
                  aria-label={t("common.delete")}
                  className="p-2 mb-0.5 rounded-lg hover:bg-rose-500/10 text-rose-400 disabled:opacity-20 transition-all"
                >
                  <Trash2 size={18} />
                </button>
              </div>
              );
            })}
          </div>

          <button
            onClick={addSplit}
            className="mt-4 flex items-center gap-2 text-[var(--primary-text)] hover:text-[var(--primary-text-hover)] text-sm font-semibold transition-all"
          >
            <Plus size={16} /> {t("modals.split.addSplit")}
          </button>
        </div>

        <div className="p-4 md:p-6 border-t border-[var(--surface-light)] bg-[var(--surface-light)]/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {!isBalanced ? (
              <div
                className="flex items-center gap-2 text-amber-400"
                data-testid="split-remaining"
              >
                <AlertCircle size={18} />
                <span className="text-sm font-medium">
                  {t(remainingAmount > 0 ? "modals.split.leftToSplit" : "modals.split.overBy", {
                    amount: formatCurrency(Math.abs(remainingAmount), 2),
                  })}
                </span>
              </div>
            ) : (
              <div className="text-emerald-400 text-sm font-bold flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                {t("modals.split.balanced")}
              </div>
            )}
          </div>

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="px-6 py-2 rounded-xl border border-[var(--surface-light)] hover:bg-[var(--surface-light)] text-sm font-semibold transition-all"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={handleSubmit}
              disabled={!isValid}
              className="px-6 py-2 rounded-xl bg-[var(--primary-solid)] hover:bg-[var(--primary-solid-hover)] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold shadow-lg shadow-[var(--primary)]/20 transition-all"
            >
              {t(isEdit ? "common.save" : "modals.split.title")}
            </button>
          </div>
        </div>
    </>
  );
}
