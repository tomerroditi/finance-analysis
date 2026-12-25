import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Target } from "lucide-react";
import {
  savingsGoalsApi,
  type SavingsGoalLink,
  type SavingsGoalLinkType,
} from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { qkPrefix } from "../../services/queryKeys";
import { savingsGoalPlan } from "../budget/budgetPlans";
import { Modal } from "../common/Modal";
import type { Transaction } from "../../types/transaction";
import { usePendingRows } from "../../hooks/usePendingRows";
import {
  isPart,
  rowAddress,
  rowKey,
  sourceAddress,
  sourceRowKey,
  wholeRowKey,
  writableAddress,
} from "../../utils/rowAddress";

/** The row as a goal link names it: by its stored id, a number. */
function linkSource(transaction: Transaction) {
  const source = sourceAddress(writableAddress(transaction));
  return { ...source, source_id: Number(source.source_id) };
}

/**
 * Row action for attaching one transaction to a savings goal.
 *
 * Two roles: money coming in can be *saved into* a goal (a contribution,
 * which fills it), and any transaction can be *paid from* one (a utilization,
 * which draws the goal down without ever moving its target; a refund nets
 * back). Only incoming money can be a contribution — putting money aside by
 * hand is the goal's "Add money", not a link — so spending is offered the
 * utilization alone.
 *
 * A split part takes a link of its own. Without one it follows the link of
 * the transaction it was cut from, which the ledger applies to every part —
 * so the popover shows that link and says whose it is.
 *
 * The button hides itself when the user keeps no goals, so the actions column
 * stays uncluttered for everyone who does not use the feature.
 *
 * The goal list is the full computed savings-goals read, so a table of rows
 * does not fetch it: each row reads it from the cache when something else
 * (the dashboard card, an earlier popover) already holds it, and fetches it
 * only once its popover opens. Until the list is known the button shows, and
 * the popover says so when there turns out to be no goal. The links — which
 * decide the icon's state — are a plain table read, shared by every row.
 */
export function GoalLinkAction({
  transaction,
  variant = "icon",
}: {
  transaction: Transaction;
  /**
   * `icon` — bare icon button for the transactions table's actions column.
   * `compact` — icon + label, matching the dashboard feed's row action bar.
   * `menu` — a full-width labelled entry of the table's "More actions" menu.
   */
  variant?: "icon" | "compact" | "menu";
}) {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);

  const { data: goals } = useQuery({
    queryKey: qk.savingsGoals.all(),
    queryFn: async () => {
      const res = await savingsGoalsApi.getAll();
      return res.data;
    },
    enabled: isOpen,
  });

  const { data: links } = useQuery({
    queryKey: qk.savingsGoals.links(),
    queryFn: async () => {
      const res = await savingsGoalsApi.getLinks();
      return res.data;
    },
  });

  const isIncoming = transaction.amount > 0;

  const linkOn = (key: string) => links?.find((link) => sourceRowKey(link) === key);
  const ownLink = linkOn(rowKey(transaction));
  const existing =
    ownLink ?? (isPart(transaction) ? linkOn(wholeRowKey(transaction)) : undefined);

  const linksKey = qk.savingsGoals.links();

  /** Show the row's new link state now; hand back how to undo it. */
  const patchLinks = async (change: (links: SavingsGoalLink[]) => SavingsGoalLink[]) => {
    await queryClient.cancelQueries({ queryKey: linksKey });
    const before = queryClient.getQueryData<SavingsGoalLink[]>(linksKey);
    if (before) queryClient.setQueryData<SavingsGoalLink[]>(linksKey, change(before));
    return () => queryClient.setQueryData(linksKey, before);
  };

  // The goals and the budget month (it carries each goal's month of
  // movement) refetch first; nothing outside the goals can change.
  const plan = () =>
    savingsGoalPlan([qkPrefix.savingsGoals, qkPrefix.budgetAnalysis]);

  // Per goal: linking to one goal must not disable the buttons on the other
  // goals in the list while the write is out. Both buttons on a goal's row
  // share its key — they are the same write with a different type. See
  // `usePendingRows`. `unlinkMutation` below is a single control, so it
  // stays on the mutation's own pending state.
  const linking = usePendingRows<number>();

  const linkMutation = useMutation({
    mutationFn: ({
      goalId,
      linkType,
    }: {
      goalId: number;
      linkType: SavingsGoalLinkType;
    }) =>
      savingsGoalsApi.link(goalId, { ...linkSource(transaction), link_type: linkType }),
    onMutate: async ({ goalId, linkType }) => {
      linking.begin(goalId);
      const next = {
        id: -1,
        goal_id: goalId,
        ...linkSource(transaction),
        link_type: linkType,
      };
      const restore = await patchLinks((all) => [
        ...all.filter((link) => sourceRowKey(link) !== rowKey(transaction)),
        next,
      ]);
      return { refresh: plan(), restore };
    },
    onSettled: (_data, _error, { goalId }) => linking.end(goalId),
    onSuccess: (res) => {
      if (Array.isArray(res.data)) queryClient.setQueryData(qk.savingsGoals.all(), res.data);
      setIsOpen(false);
    },
    onError: (_error, _variables, context) => context?.restore(),
  });

  const unlinkMutation = useMutation({
    mutationFn: (linkId: number) => savingsGoalsApi.unlink(linkId),
    onMutate: async (linkId) => ({
      refresh: plan(),
      restore: await patchLinks((all) => all.filter((link) => link.id !== linkId)),
    }),
    onSuccess: () => setIsOpen(false),
    onError: (_error, _variables, context) => context?.restore(),
  });

  const openGoals = (goals ?? []).filter((goal) => !goal.is_closed);
  // Without a goal to attach to, or without a stored id to name the row by,
  // the action can't do anything useful. An unknown goal list (not cached, not
  // yet fetched) keeps the button: the popover fetches it.
  if (!transaction.source || !Number(rowAddress(transaction)?.unique_id)) return null;
  if (goals !== undefined && openGoals.length === 0 && !isOpen) return null;

  const linkedGoal = existing
    ? goals?.find((goal) => goal.id === existing.goal_id)
    : undefined;

  return (
    <>
      <button
        className={`${
          variant === "compact"
            ? "flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap"
            : variant === "menu"
              ? "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm"
              : "p-1.5 rounded-md"
        } hover:bg-[var(--surface-light)] transition-colors ${
          existing
            ? "text-[var(--primary-text)]"
            : variant === "menu"
              ? "text-[var(--text-default)]"
              : "text-[var(--text-muted)] hover:text-white"
        }`}
        role={variant === "menu" ? "menuitem" : undefined}
        title={
          linkedGoal
            ? t("transactions.goalLink.linkedTo", { name: linkedGoal.name })
            : t("transactions.goalLink.action")
        }
        aria-label={t("transactions.goalLink.action")}
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(true);
        }}
      >
        <Target size={variant === "compact" ? 13 : variant === "menu" ? 15 : 14} className="shrink-0" />
        {variant === "compact" && t("transactions.goalLink.short")}
        {variant === "menu" &&
          (linkedGoal
            ? t("transactions.goalLink.linkedTo", { name: linkedGoal.name })
            : t("transactions.goalLink.action"))}
      </button>

      {isOpen && (
        <Modal
          isOpen
          onClose={() => setIsOpen(false)}
          title={t("transactions.goalLink.title")}
          titleIcon={<Target size={18} />}
          maxWidth="sm"
        >
          <div className="space-y-3 p-4 md:p-6">
            <p className="text-xs text-[var(--text-muted)]">
              {isIncoming
                ? t("transactions.goalLink.explainer")
                : t("transactions.goalLink.explainerSpending")}
            </p>

            {existing && !ownLink && (
              <p className="text-xs text-[var(--text-muted)]" data-testid="goal-link-inherited">
                {t("transactions.goalLink.onWholeTransaction")}
              </p>
            )}

            {goals === undefined && (
              <p className="text-xs text-[var(--text-muted)]">{t("common.loading")}</p>
            )}
            {goals !== undefined && openGoals.length === 0 && (
              <p className="text-sm text-[var(--text-muted)]" data-testid="goal-link-no-goals">
                {t("transactions.goalLink.noGoals")}
              </p>
            )}
            {openGoals.map((goal) => (
              <div
                key={goal.id}
                className="flex items-center justify-between gap-2 border border-[var(--surface-light)] rounded-lg px-3 py-2"
              >
                <span className="text-sm truncate" dir="auto" title={goal.name}>
                  {goal.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {isIncoming && (
                    <button
                      onClick={() =>
                        linkMutation.mutate({
                          goalId: goal.id,
                          linkType: "contribution",
                        })
                      }
                      disabled={linking.isPending(goal.id)}
                      className="px-2 py-1 rounded-md text-xs font-medium bg-[var(--surface-light)] hover:bg-[var(--primary)]/20 disabled:opacity-50 transition-colors"
                    >
                      {t("transactions.goalLink.asContribution")}
                    </button>
                  )}
                  <button
                    onClick={() =>
                      linkMutation.mutate({
                        goalId: goal.id,
                        linkType: "utilization",
                      })
                    }
                    disabled={linking.isPending(goal.id)}
                    className="px-2 py-1 rounded-md text-xs font-medium bg-[var(--surface-light)] hover:bg-[var(--primary)]/20 disabled:opacity-50 transition-colors"
                  >
                    {t("transactions.goalLink.asUtilization")}
                  </button>
                </div>
              </div>
            ))}

            <div className="flex justify-between items-center gap-2 pt-2">
              {existing ? (
                <button
                  onClick={() => unlinkMutation.mutate(existing.id)}
                  disabled={unlinkMutation.isPending || existing.id < 0}
                  className="px-3 py-2 rounded-lg text-sm font-medium text-rose-400 hover:bg-[var(--surface-light)] disabled:opacity-50 transition-colors"
                >
                  {t("transactions.goalLink.unlink")}
                </button>
              ) : (
                <span />
              )}
              <button
                onClick={() => setIsOpen(false)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--surface-light)] transition-colors"
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
