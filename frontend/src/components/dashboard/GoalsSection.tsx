import { useState } from "react";
import {
  useQuery,
  useMutation,
  useQueryClient,
  useIsMutating,
} from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, HandCoins, Plus } from "lucide-react";
import {
  savingsGoalsApi,
  type SavingsGoal,
  type SavingsGoalFreeCash,
} from "../../services/api";
import { useEntryState } from "../../hooks/useEntryState";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useScrollCap } from "../../hooks/useScrollCap";
import { usePendingRows } from "../../hooks/usePendingRows";
import { savingsGoalPlan } from "../budget/budgetPlans";
import { qkPrefix } from "../../services/queryKeys";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { LoadError } from "../common/LoadError";
import { Skeleton } from "../common/Skeleton";
import { NetWorthGrowthSection } from "./NetWorthGrowthSection";
import { GoalsHistoryPanel } from "./GoalsHistoryPanel";
import { GoalEditorModal } from "./GoalEditorModal";
import { CashSplit } from "./goals/CashSplit";
import { GoalRow } from "./goals/GoalRow";
import { GOAL_WRITES, isFinished, showsShekels } from "./goals/goalState";
import { formatCurrency } from "../../utils/numberFormatting";
import { PendingButton } from "../common/PendingButton";

/** How tall the goal list may stand before it scrolls in place (26rem, px). */
const LIST_CAP_PX = 416;

/** A goal row, roughly — the least overflow worth capping for (see the hook). */
const LIST_CAP_SLACK_PX = 120;

/**
 * Every reorder shares this key and scope. The scope makes the server calls
 * run one after another, so rapid clicks cannot land out of order; the key
 * lets the card hold its list query while any reorder is still in flight.
 */
const REORDER_KEY = ["savings-goals", "reorder"] as const;

/**
 * Dashboard card: how much net worth grew this year, and the cash goals.
 *
 * The goals open with bank and cash split into what they hold and what is
 * free. Free cash goes negative when more is set aside than there is, and
 * "Cover it" then offers a plan that takes money back from the lowest-priority
 * goals first — nothing moves until the user confirms it.
 *
 * A goal holds what the user puts into it, as dated, undoable entries.
 * Spending linked to a goal draws it down and income matching its saved-into
 * rule fills it, on their own. Each row shows its progress and this month's
 * "Fund" button; a tap opens one row at a time for the rest. Goals with
 * nothing left to do fold into a single line at the end.
 */
export function GoalsSection() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const notify = useNotify();
  const [editing, setEditing] = useState<SavingsGoal | "new" | null>(null);
  const [openGoal, setOpenGoal] = useEntryState<number | null>("goals.open", null);
  const [showFinished, setShowFinished] = useEntryState("goals.finished", false);

  const reordering = useIsMutating({ mutationKey: REORDER_KEY }) > 0;

  const { data, isPending: isGoalsPending, isLoadingError, dataUpdatedAt, refetch } = useQuery({
    queryKey: qk.savingsGoals.all(),
    queryFn: async () => (await savingsGoalsApi.getAll()).data,
    // Held while reorders are queued: a refetch in between answers with an
    // order the user has already moved past and snaps the rows back. A
    // disabled query keeps its data and refetches once re-enabled.
    enabled: !reordering,
  });

  const { data: pool } = useQuery({
    queryKey: qk.savingsGoals.freeCash(),
    queryFn: async () => (await savingsGoalsApi.getFreeCash()).data,
  });

  /**
   * Every goal write answers with the whole list: show it now. The rest —
   * free cash, the month, the timeline, the year, the budget month — the
   * mutation cache refreshes after, along `savingsGoalPlan`. Nothing here
   * returns a promise: TanStack awaits one, which held each row's pending
   * state (and the sweep) until every savings-goals read had refetched.
   */
  const applyGoals = (res: AxiosResponse<SavingsGoal[]>) => {
    if (Array.isArray(res.data)) {
      queryClient.setQueryData(qk.savingsGoals.all(), res.data);
    }
  };
  const failed = () => notify.error(t("dashboard.goals.writeFailed"));
  const plan = { refresh: savingsGoalPlan() };

  // One mutation serves every row, so each row is gated on its own write.
  const pending = usePendingRows<string>();

  const deleteMutation = useMutation({
    mutationFn: (id: number) => savingsGoalsApi.delete(id),
    onMutate: (id) => {
      pending.begin(`delete:${id}`);
      return plan;
    },
    onSettled: (_data, _error, id) => pending.end(`delete:${id}`),
    onError: failed,
  });

  const entryMutation = useMutation({
    mutationFn: ({ goalId, amount, note }: { goalId: number; amount: number; note: string | null }) =>
      savingsGoalsApi.addEntry(goalId, amount, note),
    onMutate: ({ goalId }) => {
      pending.begin(`entry:${goalId}`);
      return plan;
    },
    onSettled: (_data, _error, { goalId }) => pending.end(`entry:${goalId}`),
    onSuccess: applyGoals,
    onError: failed,
  });

  const undoMutation = useMutation({
    mutationFn: (entryId: number) => savingsGoalsApi.deleteEntry(entryId),
    onMutate: (entryId) => {
      pending.begin(`undo:${entryId}`);
      return plan;
    },
    onSettled: (_data, _error, entryId) => pending.end(`undo:${entryId}`),
    onSuccess: applyGoals,
    onError: failed,
  });

  const fundOneMutation = useMutation({
    mutationFn: (goalId: number) => savingsGoalsApi.fund([goalId]),
    onMutate: (goalId) => {
      pending.begin(`fund:${goalId}`);
      return plan;
    },
    onSettled: (_data, _error, goalId) => pending.end(`fund:${goalId}`),
    onSuccess: applyGoals,
    onError: failed,
  });

  const fundAllMutation = useMutation({
    mutationFn: () => savingsGoalsApi.fund(null),
    onMutate: () => plan,
    onSuccess: applyGoals,
    onError: failed,
  });

  const closeMutation = useMutation({
    mutationFn: ({ goalId, close }: { goalId: number; close: boolean }) =>
      close ? savingsGoalsApi.close(goalId) : savingsGoalsApi.reopen(goalId),
    onMutate: ({ goalId }) => {
      pending.begin(`close:${goalId}`);
      return plan;
    },
    onSettled: (_data, _error, { goalId }) => pending.end(`close:${goalId}`),
    onSuccess: applyGoals,
    onError: failed,
  });

  const coverMutation = useMutation({
    mutationFn: () => savingsGoalsApi.cover(),
    onMutate: () => plan,
    onSuccess: applyGoals,
    onError: failed,
  });

  const reorderMutation = useMutation({
    mutationKey: REORDER_KEY,
    scope: { id: REORDER_KEY.join(":") },
    mutationFn: (goalIds: number[]) => savingsGoalsApi.reorder(goalIds),
    // Runs at click time even while an earlier reorder is still queued, so
    // the rows move immediately and each click builds on the last one.
    onMutate: async (goalIds: number[]) => {
      const key = qk.savingsGoals.all();
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<SavingsGoal[]>(key);
      if (previous) {
        const byId = new Map(previous.map((g) => [g.id, g]));
        queryClient.setQueryData<SavingsGoal[]>(
          key,
          goalIds.flatMap((id, priority) => {
            const goal = byId.get(id);
            return goal ? [{ ...goal, priority }] : [];
          }),
        );
      }
      // Order decides which goal claims a row two goals' rules both match,
      // so the budget month's goal movements can change too — nothing else.
      return {
        refresh: { only: [qkPrefix.savingsGoals, qkPrefix.budgetAnalysis] },
        // Only the last reorder in the queue may put an order back: an
        // earlier one's is one the user has already moved past.
        restore: () => {
          if (previous && queryClient.isMutating({ mutationKey: REORDER_KEY }) <= 1) {
            queryClient.setQueryData(key, previous);
          }
        },
      };
    },
    // Only the last reorder in the queue may write: an earlier one's answer
    // is for an order the user has already moved past.
    onSuccess: (res) => {
      if (queryClient.isMutating({ mutationKey: REORDER_KEY }) <= 1) {
        queryClient.setQueryData(qk.savingsGoals.all(), res.data);
      }
    },
    onError: (_err, _ids, context) => context?.restore(),
  });

  const goals = data ?? [];
  const active = goals.filter((goal) => !isFinished(goal));
  const finished = goals.filter(isFinished);
  // One suggestion has its own button on its row.
  const canFundAll =
    active.filter((goal) => showsShekels(goal.suggested_this_month)).length > 1;

  // Measured rather than counted: an open row runs far taller than the rest.
  // The key names everything that changes the list's height.
  const [listRef, capped] = useScrollCap(
    LIST_CAP_PX,
    `${dataUpdatedAt}:${openGoal}:${showFinished}`,
    LIST_CAP_SLACK_PX,
  );

  /** Swap a goal with the one shown next to it and persist the new order. */
  const swap = (goal: SavingsGoal, neighbour: SavingsGoal | undefined) => {
    if (!neighbour) return undefined;
    return () => {
      const order = new Map([
        [goal.id, neighbour.id],
        [neighbour.id, goal.id],
      ]);
      reorderMutation.mutate(goals.map(({ id }) => order.get(id) ?? id));
    };
  };

  const toggleClosed = async (goal: SavingsGoal) => {
    if (goal.is_closed) {
      closeMutation.mutate({ goalId: goal.id, close: false });
      return;
    }
    const ok = await confirm({
      title: t("dashboard.goals.closeTitle"),
      message: t("dashboard.goals.confirmClose", {
        name: goal.name,
        amount: formatCurrency(goal.available),
      }),
      confirmLabel: t("dashboard.goals.close"),
    });
    if (ok) closeMutation.mutate({ goalId: goal.id, close: true });
  };

  const remove = async (goal: SavingsGoal) => {
    const ok = await confirm({
      title: t("common.deleteTitle"),
      message: t("dashboard.goals.confirmDelete", { name: goal.name }),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (ok) deleteMutation.mutate(goal.id);
  };

  const cover = async (plan: SavingsGoalFreeCash) => {
    const steps = plan.cover_plan
      .map((step) =>
        t("dashboard.goals.coverStep", { name: step.name, amount: formatCurrency(step.amount) }),
      )
      .join("\n");
    const ok = await confirm({
      title: t("dashboard.goals.coverTitle"),
      message: `${t("dashboard.goals.coverConfirm", { amount: formatCurrency(plan.shortfall) })}\n\n${steps}`,
      confirmLabel: t("dashboard.goals.coverIt"),
    });
    if (ok) coverMutation.mutate();
  };

  /** A goal's row; `position` is its place among the goals in progress. */
  const row = (goal: SavingsGoal, position?: number) => (
    <GoalRow
      key={goal.id}
      goal={goal}
      open={openGoal === goal.id}
      onToggle={() => setOpenGoal(openGoal === goal.id ? null : goal.id)}
      writing={GOAL_WRITES.find((kind) => pending.isPending(`${kind}:${goal.id}`)) ?? null}
      isUndoing={(entryId) => pending.isPending(`undo:${entryId}`)}
      onMoveUp={position === undefined ? undefined : swap(goal, active[position - 1])}
      onMoveDown={position === undefined ? undefined : swap(goal, active[position + 1])}
      onEdit={() => setEditing(goal)}
      onEntry={(amount, note, done) =>
        entryMutation.mutate({ goalId: goal.id, amount, note }, { onSuccess: done })
      }
      onUndo={(entryId) => undoMutation.mutate(entryId)}
      onFund={() => fundOneMutation.mutate(goal.id)}
      onToggleClosed={() => toggleClosed(goal)}
      onDelete={() => remove(goal)}
    />
  );

  return (
    <div className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] p-4 md:p-6">
      <NetWorthGrowthSection />

      <hr className="-mx-4 md:-mx-6 my-5 border-[var(--surface-light)]" />

      <div className="flex items-center justify-between gap-2 mb-3.5">
        <p className="type-card-title min-w-0 truncate">
          {t("dashboard.goals.title")}
        </p>
        <div className="-my-2 -me-2 flex items-center gap-1 shrink-0">
          {canFundAll && (
            <PendingButton
              pending={fundAllMutation.isPending}
              onClick={() => fundAllMutation.mutate()}
              title={t("dashboard.goals.fundAllHint")}
              className="flex items-center p-2 text-sm font-semibold text-emerald-400 hover:opacity-80 disabled:opacity-50 transition-opacity"
              icon={<HandCoins size={15} />}
              spinnerSize={15}
            >
              {t("dashboard.goals.fundAll")}
            </PendingButton>
          )}
          <button
            type="button"
            onClick={() => setEditing("new")}
            aria-label={t("dashboard.goals.add")}
            className="flex items-center gap-1 p-2 text-sm font-semibold text-[var(--primary-text)] hover:opacity-80 transition-opacity"
          >
            <Plus size={16} />
            {t("dashboard.goals.addShort")}
          </button>
        </div>
      </div>

      {!!pool?.has_goals && (
        <CashSplit pool={pool} covering={coverMutation.isPending} onCover={() => cover(pool)} />
      )}

      {isGoalsPending ? (
        <Skeleton variant="card" className="h-32" />
      ) : isLoadingError ? (
        <LoadError onRetry={refetch} />
      ) : goals.length === 0 ? (
        <div className="py-6 text-center">
          <p className="text-sm text-[var(--text-muted)]">{t("dashboard.goals.empty")}</p>
          <button
            type="button"
            onClick={() => setEditing("new")}
            data-testid="goals-empty-add"
            className="mt-3 rounded-lg bg-[var(--primary-solid)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--primary-solid-hover)]"
          >
            {t("dashboard.goals.add")}
          </button>
        </div>
      ) : (
        /* The list scrolls in place past a few goals, so a dozen of them do
           not carry the history panel off the screen — but only once a cap
           would hide something worth scrolling to; until then it is a plain
           block, so a drag across it scrolls the page. Its scrollbar sits in
           the card's own padding, so the rows keep the card's edge. */
        <div
          ref={listRef}
          className={`mt-1.5 ${capped ? "-me-2 max-h-[26rem] overflow-y-auto pe-2 md:pe-0" : ""}`}
          data-testid="goals-list"
        >
          {active.map((goal, position) => row(goal, position))}
          {finished.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowFinished((shown) => !shown)}
                aria-expanded={showFinished}
                className="flex w-full items-center gap-2 border-t border-[var(--surface-light)] py-4 text-start text-sm text-[var(--text-muted)] first:border-t-0 hover:text-[var(--text)] transition-colors"
                data-testid="goals-finished-toggle"
              >
                <Check size={16} className="shrink-0 text-emerald-400" />
                <span className="min-w-0 flex-1">
                  {t("dashboard.goals.finished", { count: finished.length })}
                </span>
                <ChevronDown
                  size={16}
                  aria-hidden
                  className={`shrink-0 transition-transform ${showFinished ? "rotate-180" : ""}`}
                />
              </button>
              {showFinished && finished.map((goal) => row(goal))}
            </>
          )}
        </div>
      )}

      {goals.length > 0 && <GoalsHistoryPanel />}

      {editing !== null && (
        <GoalEditorModal
          goal={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
