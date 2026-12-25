import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TransactionNote } from "./TransactionNote";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, RotateCcw, Wand2 } from "lucide-react";
import { taggingApi, tagRow, type ConditionNode, type TaggingRule } from "../../services/api";
import type { Transaction } from "../../types/transaction";
import { Modal } from "../common/Modal";
import { SelectDropdown } from "../common/SelectDropdown";
import { useCategories } from "../../hooks/useCategories";
import { useCategoryTagCreate } from "../../hooks/useCategoryTagCreate";
import { useTaggingRules } from "../../hooks/useTaggingRules";
import { useNotify } from "../../context/DialogContext";
import { patchBudgetForRetag, widenForCascade, UNCHANGED_BY_RETAG } from "../budget/budgetOptimistic";
import { patchTransactionLists } from "../../writePlans";
import { qkPrefix } from "../../services/queryKeys";
import type { RefreshPlan } from "../../queryInvalidation";
import {
  appendDescriptionConditions,
  evalConditionTree,
  findMatchingRules,
  isRuleApplicable,
} from "../../utils/taggingRuleEval";
import { PossibleOverlapNote } from "./PossibleOverlapNote";
import {
  addBranch,
  descriptionContains,
  findConflicts,
  findLikelyOverlaps,
  suggestResolutions,
  type ConflictResolution,
} from "./ruleConflicts";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatDate } from "../../utils/dateFormatting";
import { rowKey } from "../../utils/rowAddress";
import { isUncategorized } from "../../utils/uncategorized";
import { suggestTags, type TagSuggestion } from "./tagSuggestions";

interface TagReviewQueueProps {
  isOpen: boolean;
  onClose: () => void;
  /** Every transaction on the page — the queue is its untagged rows, and the tagged ones feed the suggestions. */
  transactions: Transaction[];
  categoryIcons?: Record<string, string>;
}

/** Saving a rule applies it at once, so every tag-fed read refreshes, the rule list first. */
const RULE_SAVE_PLAN: { refresh: RefreshPlan } = {
  refresh: {
    first: [qkPrefix.taggingRules],
    skip: UNCHANGED_BY_RETAG.filter((key) => key[0] !== qkPrefix.taggingRules[0]),
  },
};

const RESOLVE_BUTTON =
  "block w-full rounded-lg border border-[var(--surface-light)] bg-[var(--surface)] px-2.5 py-2 text-start transition-colors hover:border-[var(--primary)]/60";

type AmountResolution = Extract<ConflictResolution, { kind: "amount" }>;

/**
 * Whether an amount split is between two expenses. Rules compare signed
 * amounts, where "above -167" means a *smaller* charge — so a split between
 * expenses is worded by the size of the charge instead.
 */
const isExpenseSplit = (option: AmountResolution, tx: Transaction) =>
  option.threshold < 0 && tx.amount < 0;

/** Locale-key stem for an amount split: by charge size for expenses, by signed amount otherwise. */
function amountWording(option: AmountResolution, tx: Transaction): string {
  if (isExpenseSplit(option, tx)) return option.side === "above" ? "ChargeSmaller" : "ChargeLarger";
  return option.side === "above" ? "AmountAbove" : "AmountBelow";
}

const amountShown = (option: AmountResolution, tx: Transaction) =>
  formatCurrency(isExpenseSplit(option, tx) ? Math.abs(option.threshold) : option.threshold);

const describe = (tx: Transaction) => (tx.description ?? tx.desc ?? "").trim();

/**
 * Categorize untagged transactions one at a time.
 *
 * The queue is a snapshot of the untagged rows taken when the dialog opens,
 * so tagging one (which takes it out of the live list at once) moves on to
 * the next instead of reshuffling what is on screen. Each transaction shows
 * the pair of any auto-tagging rule that already matches it, then the pairs
 * the same merchant was tagged with before — `1`–`4` apply one
 * outright — beside the full category/tag pickers; `Enter` applies what is
 * picked, `S` skips. "Always tag … like this" saves the choice as an
 * auto-tagging rule (growing the rule that already owns the pair, since only
 * one rule per category/tag is allowed), which also tags the merchant's other
 * waiting transactions. What the rule matches on is editable — the whole
 * description by default, trimmed to the merchant when that is what recurs —
 * and has to stay a part of this transaction's description, so the rule
 * always covers the row it was saved from. A text trimmed far enough to
 * overlap another rule is called out by name before anything is saved, with
 * the ways round it. Every way offered leaves the rules provably apart — on
 * their filters, not just on today's transactions: the full description
 * again, excluding the other rule's text, or a split by amount or account
 * applied to both rules. A rule that merely could overlap another on a future
 * charge is saved, with a note saying which.
 */
export function TagReviewQueue({ isOpen, onClose, transactions, categoryIcons }: TagReviewQueueProps) {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.dir() === "rtl";
  const queryClient = useQueryClient();
  const notify = useNotify();
  const { data: categories } = useCategories({ enabled: isOpen });
  const { data: rules } = useTaggingRules();
  const { createCategory, createTag } = useCategoryTagCreate();

  const [queue, setQueue] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [taggedCount, setTaggedCount] = useState(0);
  const [category, setCategory] = useState("");
  const [tag, setTag] = useState("");
  const [always, setAlways] = useState(false);
  const [matchEdit, setMatchEdit] = useState<{ key: string; text: string } | null>(null);
  const [resolutionChoice, setResolutionChoice] = useState<{
    id: string;
    kind: ConflictResolution["kind"];
  } | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const queueRef = useRef<HTMLDivElement>(null);

  // Snapshot the queue as the dialog opens (state adjusted during render,
  // not in an effect, so the first paint already has it).
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setQueue(transactions.filter(isUncategorized).map(rowKey));
      setIndex(0);
      setTaggedCount(0);
      setCategory("");
      setTag("");
      setAlways(false);
    }
  }

  const byKey = useMemo(() => new Map(transactions.map((tx) => [rowKey(tx), tx])), [transactions]);

  // The current row: the first from `index` on that is still untagged — a
  // rule saved for one merchant tags its other rows behind the queue's back.
  const position = useMemo(() => {
    for (let i = index; i < queue.length; i += 1) {
      const tx = byKey.get(queue[i]);
      if (tx && isUncategorized(tx)) return i;
    }
    return queue.length;
  }, [index, queue, byKey]);
  const current = position < queue.length ? byKey.get(queue[position]) : undefined;
  // What Back returns to: the last row passed over that still waits. The ones
  // tagged on the way are done, and stepping onto one would only bounce back.
  const previous = useMemo(() => {
    for (let i = position - 1; i >= 0; i -= 1) {
      const tx = byKey.get(queue[i]);
      if (tx && isUncategorized(tx)) return i;
    }
    return -1;
  }, [position, queue, byKey]);

  // The pairs the rules matching this row assign, one each. A single pair
  // is the strongest suggestion there is — rules only tag rows when applied,
  // so a matching row can still be waiting. Several means the rules disagree:
  // none of them tagged the row, and each is offered for the user to choose.
  // Rule pairs lead the list; the merchant's history follows.
  const rulePairs = useMemo<TagSuggestion[]>(() => {
    if (!current || !isRuleApplicable(current)) return [];
    const pairs = new Map<string, TagSuggestion>();
    for (const rule of findMatchingRules(rules ?? [], current)) {
      pairs.set(`${rule.category}\u0000${rule.tag}`, { category: rule.category, tag: rule.tag, count: 0 });
    }
    return [...pairs.values()];
  }, [current, rules]);
  const rulesDisagree = rulePairs.length > 1;
  const suggestions = useMemo<TagSuggestion[]>(() => {
    if (!current) return [];
    const fromHistory = suggestTags(current, transactions).filter(
      (s) => !rulePairs.some((pair) => pair.category === s.category && pair.tag === s.tag),
    );
    return [...rulePairs, ...fromHistory].slice(0, Math.max(4, rulePairs.length));
  }, [current, transactions, rulePairs]);

  const tagMutation = useMutation({
    mutationFn: ({ tx, category, tag }: { tx: Transaction; category: string; tag: string }) =>
      tagRow(tx, category, tag),
    onMutate: ({ tx, category, tag }) => {
      const edit = { ...tx, category, tag };
      const budget = patchBudgetForRetag(queryClient, [edit]);
      const restoreLists = patchTransactionLists(queryClient, [edit]);
      return {
        refresh: budget.refresh,
        restore: () => {
          budget.restore();
          restoreLists();
        },
      };
    },
    onError: (_error, _vars, context) => context?.restore(),
    onSuccess: (res, _vars, context) =>
      widenForCascade(context?.refresh, res.data.refunds_retagged),
  });

  const ruleMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: async ({ branch, category, tag, owner, others }: {
      /** What the new rule matches on: the description text, plus any restriction chosen to settle a conflict. */
      branch: ConditionNode;
      category: string;
      tag: string;
      owner: TaggingRule | undefined;
      /** Conflicting rules to narrow first, so the new rule no longer overlaps them. */
      others: { rule: TaggingRule; conditions: ConditionNode }[];
    }): Promise<void> => {
      for (const other of others) {
        await taggingApi.updateRule(other.rule.id, { ...other.rule, conditions: other.conditions });
      }
      if (owner) {
        const conditions =
          branch.type === "CONDITION" && typeof branch.value === "string"
            ? appendDescriptionConditions(owner.conditions, [branch.value]).conditions
            : addBranch(owner.conditions, branch);
        await taggingApi.updateRule(owner.id, { ...owner, conditions });
        return;
      }
      await taggingApi.createRule({
        name: `${category} - ${tag}`,
        category,
        tag,
        conditions: { type: "OR", subconditions: [branch] },
      });
    },
    onMutate: () => RULE_SAVE_PLAN,
    onError: (err: unknown) => {
      const detail = (err as { response?: { data?: { detail?: string } } }).response?.data?.detail;
      notify.error(detail || t("transactions.review.ruleFailed"));
    },
  });

  const canMakeRule =
    !!current && isRuleApplicable(current) && describe(current) !== "" && rulePairs.length === 0;

  // What the saved rule matches on. It starts as the whole description and
  // can be trimmed to the merchant ("UBER TRIP 1234" → "UBER"); an edit
  // belongs to the transaction it was typed for, so moving on starts afresh.
  const currentKey = current ? rowKey(current) : "";
  const matchText =
    matchEdit && matchEdit.key === currentKey ? matchEdit.text : current ? describe(current) : "";
  const matchNeedle = matchText.trim().toLowerCase();
  // The rule has to cover the transaction it is being saved for.
  const matchValid =
    matchNeedle !== "" && !!current && describe(current).toLowerCase().includes(matchNeedle);
  const ruleOn = always && canMakeRule && matchValid;

  // A text trimmed too far overlaps other rules — "AM" for AM:PM also catches
  // every AMAZON charge. The backend refuses such a rule, so it is found here
  // first, named, and offered a way round. A rule assigning the very pair
  // being picked is no conflict; until a pair is picked, every overlap counts.
  const conflicts = useMemo(
    () =>
      ruleOn
        ? findConflicts(
            rules ?? [],
            transactions,
            descriptionContains(matchText.trim()),
            category && tag ? { category, tag } : undefined,
          )
        : [],
    [ruleOn, rules, transactions, matchText, category, tag],
  );
  const resolutions = useMemo(
    () =>
      current && conflicts.length > 0
        ? suggestResolutions(current, matchText.trim(), conflicts, transactions)
        : [],
    [current, conflicts, matchText, transactions],
  );
  // The chosen way round belongs to the exact text it was offered for.
  const resolutionId = `${currentKey}\u0000${matchNeedle}`;
  const resolution =
    resolutionChoice && resolutionChoice.id === resolutionId
      ? resolutions.find((r) => r.kind === resolutionChoice.kind)
      : undefined;
  const fullDescriptionIsClear = useMemo(
    () =>
      !!current &&
      conflicts.length > 0 &&
      matchText.trim() !== describe(current) &&
      findConflicts(rules ?? [], transactions, descriptionContains(describe(current))).length === 0,
    [current, conflicts, matchText, rules, transactions],
  );
  const ruleBranch = resolution ? resolution.mine : descriptionContains(matchText.trim());
  // Rules the saved branch is likely to meet on a future charge though
  // nothing matches both today. Allowed, and said.
  const possibleOverlaps = useMemo(
    () =>
      ruleOn
        ? findLikelyOverlaps(
            rules ?? [],
            ruleBranch,
            category && tag ? { category, tag } : undefined,
          )
        : [],
    [ruleOn, rules, ruleBranch, category, tag],
  );
  const unresolved = conflicts.length > 0 && !resolution;
  const ruleBlocked = always && canMakeRule && (!matchValid || unresolved);
  const matchReach = useMemo(() => {
    if (!ruleOn) return null;
    let total = 0;
    let untagged = 0;
    for (const tx of transactions) {
      if (!isRuleApplicable(tx) || !evalConditionTree(ruleBranch, tx)) continue;
      total += 1;
      if (isUncategorized(tx)) untagged += 1;
    }
    return { total, untagged };
  }, [ruleOn, ruleBranch, transactions]);

  const advance = useCallback(() => {
    setIndex(position + 1);
    setCategory("");
    setTag("");
    setAlways(false);
  }, [position]);

  const apply = useCallback(
    (pickedCategory: string, pickedTag: string) => {
      if (!current || !pickedCategory) return;
      if (always && canMakeRule) {
        if (!matchValid) return;
        // A merchant can have been given a category alone, but a rule needs a
        // tag: stage the category and leave the tag to be picked.
        if (!pickedTag) {
          setCategory(pickedCategory);
          setTag("");
          return;
        }
        // A suggestion's pair may conflict where the staged one did not (or
        // nothing was staged yet): stage it, so the conflict and its ways
        // round are shown for the pair actually being saved.
        const pending = findConflicts(
          rules ?? [],
          transactions,
          descriptionContains(matchText.trim()),
          { category: pickedCategory, tag: pickedTag },
        );
        if (pending.length > 0 && !resolution) {
          setCategory(pickedCategory);
          setTag(pickedTag);
          return;
        }
      }
      tagMutation.mutate({ tx: current, category: pickedCategory, tag: pickedTag });
      if (always && canMakeRule) {
        const owner = (rules ?? [])
          .filter((r) => r.category === pickedCategory && r.tag === pickedTag)
          .sort((a, b) => a.id - b.id)[0];
        ruleMutation.mutate({
          branch: ruleBranch,
          category: pickedCategory,
          tag: pickedTag,
          owner,
          others: resolution?.others ?? [],
        });
      }
      setTaggedCount((n) => n + 1);
      advance();
    },
    [
      current,
      always,
      canMakeRule,
      matchValid,
      matchText,
      resolution,
      ruleBranch,
      rules,
      transactions,
      tagMutation,
      ruleMutation,
      advance,
    ],
  );

  const back = useCallback(() => {
    setIndex(previous);
    setCategory("");
    setTag("");
    setAlways(false);
  }, [previous]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      // An open picker owns its own keys, and so does anything over the queue.
      if (target !== document.body && !queueRef.current?.closest("[role='dialog']")?.contains(target)) return;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!current) return;
      const digit = Number(e.key);
      if (digit >= 1 && digit <= suggestions.length) {
        e.preventDefault();
        apply(suggestions[digit - 1].category, suggestions[digit - 1].tag);
      } else if (e.key === "Enter" && category && tag && !target?.closest("button")) {
        e.preventDefault();
        apply(category, tag);
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        advance();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, current, suggestions, category, tag, apply, advance]);

  const categoryOptions = Object.keys(categories ?? {}).map((name) => ({
    value: name,
    label: `${categoryIcons?.[name] ? `${categoryIcons[name]} ` : ""}${name}`,
  }));
  const tagOptions = (categories?.[category] ?? []).map((name: string) => ({ value: name, label: name }));

  const Back = isRtl ? ChevronRight : ChevronLeft;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("transactions.review.title")} maxWidth="lg">
      <div ref={queueRef} data-testid="tag-review-queue" className="space-y-4 p-4 sm:p-6">
        {!current ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <CheckCircle2 size={40} className="text-emerald-400" />
            <p className="type-section-title">{t("transactions.review.doneTitle")}</p>
            <p className="text-sm text-[var(--text-muted)]">
              {t("transactions.review.doneSummary", { tagged: taggedCount, total: queue.length })}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 rounded-lg bg-[var(--primary-solid)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--primary-solid-hover)]"
            >
              {t("common.done")}
            </button>
          </div>
        ) : (
          <>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span data-testid="tag-review-progress">
                  {t("transactions.review.progress", { current: position + 1, total: queue.length })}
                </span>
                <span>{t("transactions.review.taggedSoFar", { count: taggedCount })}</span>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-[var(--surface-light)]">
                <div
                  className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-200"
                  style={{ width: `${(position / queue.length) * 100}%` }}
                />
              </div>
            </div>

            <div
              data-testid="tag-review-current"
              className="rounded-xl border border-[var(--surface-light)] bg-[var(--background)]/50 p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <p dir="auto" className="type-stat min-w-0 break-words">
                  {describe(current) || t("transactions.review.noDescription")}
                </p>
                <p
                  dir="ltr"
                  className={`type-stat shrink-0 tabular-nums ${current.amount < 0 ? "text-rose-400" : "text-emerald-400"}`}
                >
                  {formatCurrency(current.amount)}
                </p>
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                <span dir="ltr">{formatDate(current.date)}</span>
                {current.account_name && (
                  <>
                    {" · "}
                    <span dir="auto">{current.account_name}</span>
                  </>
                )}
              </p>
              {/* What it was is often worked out here, while deciding its tag. */}
              <div className="mt-2">
                <TransactionNote key={queue[position]} transaction={current} variant="line" />
              </div>
            </div>

            {suggestions.length > 0 && (
              <div>
                <p
                  data-testid={rulesDisagree ? "tag-review-rules-disagree" : undefined}
                  className={`mb-1.5 text-xs font-semibold ${rulesDisagree ? "text-amber-400" : "text-[var(--text-muted)]"}`}
                >
                  {rulesDisagree
                    ? t("transactions.review.suggestionsDisagree", { count: rulePairs.length })
                    : t(rulePairs.length > 0 ? "transactions.review.suggestionsRule" : "transactions.review.suggestions")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((s, i) => (
                    <button
                      key={`${s.category}/${s.tag}`}
                      type="button"
                      data-testid="tag-review-suggestion"
                      onClick={() => apply(s.category, s.tag)}
                      disabled={always && canMakeRule && !matchValid}
                      className="flex items-center gap-2 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-2 text-sm font-semibold text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/20 disabled:opacity-40"
                    >
                      <kbd className="hidden rounded border border-[var(--primary)]/40 px-1.5 text-2xs font-bold md:inline">
                        {i + 1}
                      </kbd>
                      <span dir="auto">
                        {categoryIcons?.[s.category] ? `${categoryIcons[s.category]} ` : ""}
                        {s.category}
                        {s.tag ? ` / ${s.tag}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <p className="mb-1.5 text-xs font-semibold text-[var(--text-muted)]">
                {suggestions.length > 0
                  ? t("transactions.review.orPick")
                  : t("transactions.review.pick")}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <SelectDropdown
                  options={categoryOptions}
                  value={category}
                  onChange={(value) => {
                    setCategory(value);
                    setTag("");
                  }}
                  placeholder={t("modals.transactionForm.selectCategory")}
                  onCreateNew={async (name) => {
                    setCategory(await createCategory(name));
                    setTag("");
                  }}
                />
                <SelectDropdown
                  options={tagOptions}
                  value={tag}
                  onChange={setTag}
                  placeholder={t("modals.transactionForm.selectTag")}
                  disabled={!category}
                  onCreateNew={async (name) => setTag(await createTag(category, name))}
                />
              </div>
            </div>

            {canMakeRule && (
              <div className="rounded-lg border border-[var(--surface-light)] px-3 py-2.5 text-sm">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={always}
                    onChange={(e) => setAlways(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <Wand2 size={14} className="shrink-0 text-violet-400" />
                      {t("transactions.review.always")}
                    </span>
                    <span className="block text-xs text-[var(--text-muted)]">
                      {t("transactions.review.alwaysHint")}
                    </span>
                  </span>
                </label>
                {always && (
                  <div className="mt-2.5 ps-[26px]">
                    <label
                      htmlFor="tag-review-match"
                      className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                    >
                      {t("transactions.review.matchOn")}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="tag-review-match"
                        data-testid="tag-review-match"
                        type="text"
                        dir="auto"
                        autoComplete="off"
                        value={matchText}
                        onChange={(e) => setMatchEdit({ key: currentKey, text: e.target.value })}
                        aria-invalid={!matchValid}
                        className={`min-w-0 flex-1 rounded-lg border bg-[var(--background)] px-2.5 py-1.5 text-sm outline-none ${
                          matchValid
                            ? "border-[var(--surface-light)] focus:border-[var(--primary)]"
                            : "border-rose-500/60 focus:border-rose-500"
                        }`}
                      />
                      {matchText !== describe(current) && (
                        <button
                          type="button"
                          onClick={() => setMatchEdit(null)}
                          title={t("transactions.review.matchReset")}
                          aria-label={t("transactions.review.matchReset")}
                          className="shrink-0 rounded-lg p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                    </div>
                    <p
                      data-testid="tag-review-match-note"
                      className={`mt-1 text-xs ${matchValid ? "text-[var(--text-muted)]" : "text-rose-400"}`}
                    >
                      {matchReach
                        ? t("transactions.review.matchReach", {
                            total: matchReach.total,
                            untagged: matchReach.untagged,
                          })
                        : t("transactions.review.matchInvalid")}
                    </p>
                    {conflicts.length === 0 && (
                      <PossibleOverlapNote rules={possibleOverlaps} className="mt-1.5" />
                    )}
                    {conflicts.length > 0 && (
                      <div
                        data-testid="tag-review-conflict"
                        role="alert"
                        className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs"
                      >
                        <p className="flex items-start gap-1.5 font-semibold text-amber-400">
                          <AlertTriangle size={14} className="mt-px shrink-0" />
                          <span>{t("transactions.review.conflictTitle")}</span>
                        </p>
                        <ul className="mt-1.5 space-y-1 ps-5 text-[var(--text-default)]">
                          {conflicts.map(({ rule, overlap }) => (
                            <li key={rule.id} className="list-disc">
                              <span dir="auto" className="font-semibold">
                                {rule.category} / {rule.tag}
                              </span>{" "}
                              — {t("transactions.review.conflictOverlap", { count: overlap.length })}{" "}
                              <span dir="auto" className="text-[var(--text-muted)]">
                                ({describe(overlap[0])})
                              </span>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 font-medium text-[var(--text-muted)]">
                          {t("transactions.review.conflictWays")}
                        </p>
                        <div className="mt-1.5 space-y-1.5">
                          {fullDescriptionIsClear && (
                            <button
                              type="button"
                              data-testid="tag-review-resolve-full"
                              onClick={() => setMatchEdit(null)}
                              className={RESOLVE_BUTTON}
                            >
                              <span className="font-semibold">
                                {t("transactions.review.resolveFull")}
                              </span>
                              <span dir="auto" className="block text-[var(--text-muted)]">
                                {describe(current)}
                              </span>
                            </button>
                          )}
                          {resolutions.map((option) => {
                            const chosen = resolution?.kind === option.kind;
                            return (
                              <button
                                key={option.kind}
                                type="button"
                                data-testid={`tag-review-resolve-${option.kind}`}
                                aria-pressed={chosen}
                                onClick={() =>
                                  setResolutionChoice(
                                    chosen ? null : { id: resolutionId, kind: option.kind },
                                  )
                                }
                                className={`${RESOLVE_BUTTON} ${chosen ? "border-[var(--primary)] bg-[var(--primary)]/10" : ""}`}
                              >
                                <span className="font-semibold">
                                  {option.kind === "amount"
                                    ? t(`transactions.review.resolve${amountWording(option, current)}`, {
                                        amount: amountShown(option, current),
                                      })
                                    : option.kind === "account"
                                      ? t("transactions.review.resolveAccount", {
                                          account: option.account,
                                        })
                                      : t("transactions.review.resolveExclude", {
                                          texts: option.excluded.join(", "),
                                        })}
                                </span>
                                <span className="block text-[var(--text-muted)]">
                                  {option.kind === "exclude"
                                    ? t("transactions.review.resolveExcludeOthers")
                                    : t(
                                        option.kind === "amount"
                                          ? `transactions.review.resolve${amountWording(option, current)}Others`
                                          : "transactions.review.resolveAccountOthers",
                                        {
                                          rules: option.others
                                            .map(({ rule }) => `${rule.category} / ${rule.tag}`)
                                            .join(", "),
                                          account: option.kind === "account" ? option.account : "",
                                          amount:
                                            option.kind === "amount" ? amountShown(option, current) : "",
                                        },
                                      )}
                                </span>
                              </button>
                            );
                          })}
                          {!fullDescriptionIsClear && resolutions.length === 0 && (
                            <p className="text-[var(--text-muted)]">
                              {t("transactions.review.resolveNone")}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={back}
                disabled={previous === -1}
                className={`flex items-center gap-1 rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/40 px-3 py-2 text-sm font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-light)] active:bg-[var(--surface-light)]/80 ${
                  previous === -1 ? "invisible" : ""
                }`}
              >
                <Back size={16} /> {t("common.back")}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={advance}
                  className="rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/40 px-4 py-2 text-sm font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-light)] active:bg-[var(--surface-light)]/80"
                >
                  {t("transactions.review.skip")}
                  <kbd className="ms-1.5 hidden rounded border border-[var(--surface-light)] px-1 text-2xs md:inline">S</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => apply(category, tag)}
                  disabled={!category || !tag || ruleBlocked}
                  className="flex items-center gap-1.5 rounded-lg bg-[var(--primary-solid)] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:opacity-40"
                >
                  <Check size={16} /> {t("transactions.review.apply")}
                  <kbd className="ms-1 hidden rounded border border-white/40 px-1 text-2xs md:inline">↵</kbd>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
