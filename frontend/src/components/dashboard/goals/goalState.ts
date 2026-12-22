import type { SavingsGoal } from "../../../services/api";

/** Whether an amount survives rounding to whole shekels — "0 ₪" is noise. */
export function showsShekels(amount: number): boolean {
  return amount >= 0.5;
}

/**
 * Whether a goal has nothing left to do: closed, or filled and spent.
 *
 * A filled goal that still holds its money is not finished — the money is
 * waiting to be spent, and free cash is short of it.
 */
export function isFinished(goal: SavingsGoal): boolean {
  return !!goal.is_closed || (!!goal.is_achieved && !showsShekels(goal.available));
}

/** The writes a goal's row can have in flight, each spinning its own control. */
export const GOAL_WRITES = ["entry", "fund", "close", "delete"] as const;
export type GoalWrite = (typeof GOAL_WRITES)[number];
