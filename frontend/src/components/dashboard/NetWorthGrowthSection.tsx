import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Pencil, X } from "lucide-react";
import {
  savingsGoalsApi,
  type YearlyGrowth,
  type YearlyGrowthPace,
  type YearlyGrowthYear,
} from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { formatChange, formatCurrency, formatShortCurrency } from "../../utils/numberFormatting";
import { InfoTooltip } from "../common/InfoTooltip";
import { LoadError } from "../common/LoadError";
import { PendingButton } from "../common/PendingButton";
import { Skeleton } from "../common/Skeleton";

/** How many years the small bars compare, this one included. */
const YEARS_SHOWN = 4;

/** The room the year bars have between them, above and below zero (px). */
const YEAR_BARS_PX = 52;

const LEGEND_FIGURE = "mt-1 text-base md:text-lg font-bold leading-tight";

const TARGET_STATUS = "mt-2.5 text-xs md:text-sm font-semibold";

/** Whether an amount survives rounding to whole shekels. */
const shows = (amount: number) => Math.abs(amount) >= 0.5;

/**
 * How much net worth grew this year, against the target set for it.
 *
 * Growth is measured on the Net Worth card's own series — see
 * `backend/services/savings_goals/yearly.py`. The part the goals still hold is
 * drawn in the goals' blue at the end of the bar, with what is left without it
 * beside it: that money is waiting to be spent. What a goal has already spent
 * has left net worth, so it is not taken off a second time.
 */
export function NetWorthGrowthSection() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const { data, isLoadingError, refetch } = useQuery({
    queryKey: qk.savingsGoals.yearly(),
    queryFn: async () => (await savingsGoalsApi.getYearly()).data,
  });

  const save = useMutation({
    mutationFn: ({ year, target }: { year: number; target: number | null }) =>
      savingsGoalsApi.setYearlyTarget(year, target),
    // The reply is the whole yearly read, and a target feeds nothing else:
    // nothing is left to refresh.
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: (res) => {
      queryClient.setQueryData(qk.savingsGoals.yearly(), res.data);
      setEditing(false);
    },
  });

  if (isLoadingError) {
    return <LoadError onRetry={refetch} size="inline" />;
  }
  if (!data) {
    return <Skeleton variant="card" className="h-36" />;
  }

  const thisYear = data.years.find((row) => row.is_current);
  if (!thisYear) return null;
  const { target } = thisYear;

  const startEditing = () => {
    setDraft(target ? String(target) : "");
    setEditing(true);
  };
  const submit = () => {
    const amount = Number(draft);
    save.mutate({ year: thisYear.year, target: draft.trim() && amount > 0 ? amount : null });
  };

  return (
    <div className="@container" data-testid="yearly-growth">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 text-sm md:text-base font-bold">
            {t("dashboard.goals.growth.title", { year: thisYear.year })}
          </p>
          {shows(thisYear.investment_growth) && (
            <span className="flex" data-testid="growth-split">
              <InfoTooltip
                text={t("dashboard.goals.growth.split", {
                  putAside: formatShortCurrency(thisYear.put_aside),
                  investments: formatShortCurrency(thisYear.investment_growth),
                })}
                placement="bottom"
                width={230}
              />
            </span>
          )}
        </div>
        {!editing && (
          <button
            type="button"
            onClick={startEditing}
            aria-label={target ? t("dashboard.goals.growth.editTarget") : undefined}
            title={target ? t("dashboard.goals.growth.editTarget") : undefined}
            className="-my-2 -me-2 flex shrink-0 items-center gap-1.5 rounded-lg p-2 text-xs md:text-sm font-medium text-[var(--text-muted)] hover:text-[var(--primary)] transition-colors"
          >
            {/* On a narrow card the words alone leave the title its one line. */}
            <Pencil size={16} className={target ? "" : "@max-[330px]:hidden"} />
            {!target && t("dashboard.goals.growth.setTarget")}
          </button>
        )}
      </div>

      {editing && (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label={t("dashboard.goals.growth.targetLabel", { year: thisYear.year })}
            placeholder={t("dashboard.goals.growth.targetPlaceholder")}
            className="w-full rounded-lg bg-[var(--surface-light)] px-3 py-1.5 text-sm"
            dir="ltr"
          />
          <PendingButton
            pending={save.isPending}
            type="submit"
            aria-label={t("common.save")}
            className="p-2 rounded-lg text-emerald-400 hover:bg-[var(--surface-light)] disabled:opacity-50"
            icon={<Check size={16} />}
            spinnerSize={16}
          />
          <button
            type="button"
            onClick={() => setEditing(false)}
            aria-label={t("common.cancel")}
            className="p-2 rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-light)]"
          >
            <X size={16} />
          </button>
        </form>
      )}

      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-3">
        <div>
          <p
            className={`text-[1.625rem] @min-[350px]:text-[2rem] font-bold leading-tight tracking-tight whitespace-nowrap ${thisYear.growth < 0 ? "text-red-400" : ""}`}
            data-testid="yearly-growth-amount"
          >
            {formatChange(thisYear.growth, { compact: false })}
          </p>
          {!!target && (
            <p className="mt-1 text-xs md:text-sm text-[var(--text-muted)]">
              {t("dashboard.goals.growth.ofTarget", { amount: formatShortCurrency(target) })}
            </p>
          )}
        </div>
        <YearBars years={data.years} />
      </div>

      <GrowthBar growth={thisYear.growth} target={target} inGoals={data.in_goals} />

      {!!target && data.pace && (
        <TargetStatus left={target - thisYear.growth} pace={data.pace} />
      )}

      {shows(data.in_goals) && <LeftAfterGoals data={data} />}
    </div>
  );
}

/**
 * This year beside the ones before it, each bar labelled with its growth.
 *
 * Bars share one zero line, so a year that lost money hangs below it. Drawn
 * only when there is a past year to compare with; a card too narrow for four
 * beside the headline drops the oldest.
 */
function YearBars({ years }: { years: YearlyGrowthYear[] }) {
  const shown = years
    .filter((row) => row.is_current || shows(row.growth))
    .slice(-YEARS_SHOWN);
  if (shown.length < 2) return null;

  const highest = Math.max(0, ...shown.map((row) => row.growth));
  const lowest = Math.max(0, ...shown.map((row) => -row.growth));
  const toPx = (amount: number) => (amount / (highest + lowest || 1)) * YEAR_BARS_PX;
  const barPx = (amount: number) => Math.max(2, toPx(Math.abs(amount)));

  return (
    <div className="ms-auto flex gap-1" dir="ltr" data-testid="growth-years">
      {shown.map((row) => (
        <div
          key={row.year}
          className={`w-9 text-center text-[10px] leading-tight @max-[330px]:nth-last-[n+4]:hidden ${row.is_current ? "font-bold" : "text-[var(--text-muted)]"}`}
          title={formatChange(row.growth, { compact: false })}
        >
          <div
            className="flex flex-col items-center justify-end gap-0.5"
            style={{ height: toPx(highest) + 16 }}
          >
            <span className={row.growth < 0 ? "text-red-400" : ""}>
              {formatChange(row.growth, { currency: false })}
            </span>
            {row.growth >= 0 && (
              <div
                className={`w-5 rounded-t ${row.is_current ? "bg-emerald-500" : "bg-slate-500"}`}
                style={{ height: barPx(row.growth) }}
              />
            )}
          </div>
          {lowest > 0 && (
            <div className="flex justify-center" style={{ height: toPx(lowest) }}>
              {row.growth < 0 && (
                <div className="w-5 rounded-b bg-red-400" style={{ height: barPx(row.growth) }} />
              )}
            </div>
          )}
          <p className="mt-1">{row.year}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * Growth toward the target: green, then the part the goals still hold in blue.
 *
 * Without a target the bar is the growth itself, drawn only when there is a
 * goals part to set apart.
 */
function GrowthBar({
  growth,
  target,
  inGoals,
}: {
  growth: number;
  target: number | null;
  inGoals: number;
}) {
  const grown = Math.max(0, growth);
  const held = Math.min(grown, shows(inGoals) ? inGoals : 0);
  if (!target && held === 0) return null;
  const scale = Math.max(target ?? 0, grown);
  const toPercent = (amount: number) => `${(amount / scale) * 100}%`;

  return (
    <div className="mt-3.5 flex h-2 gap-0.5 overflow-hidden rounded-full bg-[var(--surface-light)]">
      {grown > held && (
        <div
          className="h-2 rounded-full bg-emerald-500 transition-all duration-500"
          style={{ width: toPercent(grown - held) }}
          data-testid="growth-bar-free"
        />
      )}
      {held > 0 && (
        <div
          className="h-2 rounded-full bg-[var(--primary)] transition-all duration-500"
          style={{ width: toPercent(held) }}
          data-testid="growth-bar-goals"
        />
      )}
    </div>
  );
}

/**
 * The bar's legend: what is left once the goals are paid for, and what waits in them.
 *
 * Two columns, each a label over its figure. The green dot goes when nothing is
 * left, as the bar then has no green part for it to name.
 */
function LeftAfterGoals({ data }: { data: YearlyGrowth }) {
  const { t } = useTranslation();
  const left = data.left_after_goals;
  return (
    <div className="mt-4 grid grid-cols-2 gap-x-4">
      <div data-testid="growth-left-after-goals">
        <p className="flex items-center gap-1.5 text-xs md:text-sm text-[var(--text-muted)]">
          {left >= 0.5 && (
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
          )}
          {t("dashboard.goals.growth.leftAfterGoals")}
          <InfoTooltip
            text={t("dashboard.goals.growth.leftAfterGoalsHint")}
            iconSize={13}
            width={230}
          />
        </p>
        <p
          className={`${LEGEND_FIGURE} ${left < -0.5 ? "text-red-400" : ""}`}
          title={formatCurrency(left)}
        >
          {formatShortCurrency(left)}
        </p>
      </div>
      <div data-testid="growth-in-goals">
        <p className="flex items-center gap-1.5 text-xs md:text-sm text-[var(--text-muted)]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]" aria-hidden />
          {t("dashboard.goals.growth.forGoals")}
        </p>
        <p className={LEGEND_FIGURE} title={formatCurrency(data.in_goals)}>
          {formatShortCurrency(data.in_goals)}
        </p>
      </div>
    </div>
  );
}

/** Where the year stands against its target, in one phrase. */
function TargetStatus({ left, pace }: { left: number; pace: YearlyGrowthPace }) {
  const { t } = useTranslation();
  if (left < 0.5) {
    return (
      <p className={`${TARGET_STATUS} text-emerald-400`}>{t("dashboard.goals.growth.reached")}</p>
    );
  }
  const onPace = pace.ahead_by >= 0;
  // In the last month "per month" is just what is left.
  if (onPace || pace.months_left <= 1) {
    return (
      <p className={`${TARGET_STATUS} ${onPace ? "text-emerald-400" : "text-amber-400"}`}>
        {t("dashboard.goals.growth.toGo", { amount: formatShortCurrency(left) })}
      </p>
    );
  }
  return (
    <p className={`${TARGET_STATUS} text-amber-400`}>
      {t("dashboard.goals.growth.behind", { amount: formatShortCurrency(pace.needed_per_month) })}
    </p>
  );
}
