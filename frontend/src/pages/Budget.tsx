import React from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router";
import { Layers, Calendar, CalendarRange, Gauge } from "lucide-react";
import { OverviewBudgetView } from "../components/budget/OverviewBudgetView";
import { MonthlyBudgetView } from "../components/budget/MonthlyBudgetView";
import { YearlyBudgetView } from "../components/budget/YearlyBudgetView";
import { ProjectBudgetView } from "../components/budget/ProjectBudgetView";
import {
  parseBudgetEntry,
  type BudgetLinkParams,
  type BudgetTabId,
} from "../utils/budgetNavigation";

/**
 * The page owns only the tab state, and the URL owns the page: `?tab=` (plus
 * the period or project a link opened it on) is read on every render, so a
 * link that lands here while the page is already open (the command palette's
 * budget tabs, a dashboard card) and the Back button both move the page.
 * Each view renders the shared command bar itself (with these tabs passed
 * in), because the period control next to the tabs is per-view — a month
 * stepper, a year stepper, or a project picker.
 *
 * Views read their cursor once, at mount, so the active view is keyed by the
 * history entry: a new entry mounts it afresh on that entry's period.
 *
 * Two kinds of move, two kinds of history (`frontend_navigation.md`):
 * - clicking a tab *replaces* the entry — the tab strip is one place, and
 *   Back leaves the page rather than walking every tab the user glanced at;
 * - following a row into another tab (`openTab`: an Overview row opening its
 *   month, "view projects") *pushes* one, so Back returns to the row.
 */
export const Budget: React.FC = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { key: entryKey } = useLocation();
  const entry = parseBudgetEntry(searchParams);
  const activeTab = entry.tab;

  const selectTab = (tab: BudgetTabId) => {
    if (tab === activeTab) return;
    setSearchParams({ tab }, { replace: true });
  };

  /**
   * Open another tab on a named period or project — the Overview's rows lead
   * to the rule they describe. The intent travels in the URL the same way a
   * deep link's does, on a new history entry.
   */
  const openTab = (tab: BudgetTabId, params: BudgetLinkParams = {}) => {
    const search: Record<string, string> = { tab };
    if (params.year !== undefined) search.year = String(params.year);
    if (params.month !== undefined) search.month = String(params.month);
    if (params.project) search.project = params.project;
    setSearchParams(search);
    window.scrollTo({ top: 0 });
  };

  // `shrink-0` + `whitespace-nowrap`: on mobile the tabs keep their natural
  // width and the bar scrolls, instead of the widest tab forcing the page
  // past the viewport. See frontend_responsive.md → "Tab Bars & Button Groups".
  const tabClass = (tab: BudgetTabId) =>
    `shrink-0 whitespace-nowrap flex items-center justify-center gap-1.5 px-2.5 md:px-3.5 rounded-lg font-bold text-xs md:text-sm transition-all ${
      activeTab === tab
        ? "bg-[var(--surface)] text-[var(--primary)] shadow-sm"
        : "text-[var(--text-muted)] hover:text-[var(--text-default)]"
    }`;

  const tabs = (
    <>
      <button
        onClick={() => selectTab("overview")}
        className={tabClass("overview")}
        aria-pressed={activeTab === "overview"}
      >
        <Gauge size={16} />
        {t("budget.overview.tab")}
      </button>
      <button
        onClick={() => selectTab("monthly")}
        className={tabClass("monthly")}
        aria-pressed={activeTab === "monthly"}
      >
        <Calendar size={16} />
        {t("budget.monthlyBudget")}
      </button>
      <button
        onClick={() => selectTab("yearly")}
        className={tabClass("yearly")}
        aria-pressed={activeTab === "yearly"}
      >
        <CalendarRange size={16} />
        {t("budget.yearly.tab")}
      </button>
      <button
        onClick={() => selectTab("projects")}
        className={tabClass("projects")}
        aria-pressed={activeTab === "projects"}
      >
        <Layers size={16} />
        {t("budget.projectBudgets")}
      </button>
    </>
  );

  return (
    <div data-testid="budget-page" className="w-full animate-in fade-in duration-500">
      <div className="min-h-[600px]">
        {activeTab === "overview" && (
          <OverviewBudgetView
            key={entryKey}
            tabs={tabs}
            onOpenTab={openTab}
            initialYear={entry.year}
            initialMonth={entry.month}
          />
        )}
        {activeTab === "monthly" && (
          <MonthlyBudgetView
            key={entryKey}
            tabs={tabs}
            onViewProjects={() => openTab("projects")}
            initialYear={entry.year}
            initialMonth={entry.month}
          />
        )}
        {activeTab === "yearly" && (
          <YearlyBudgetView key={entryKey} tabs={tabs} initialYear={entry.year} />
        )}
        {activeTab === "projects" && (
          <ProjectBudgetView key={entryKey} tabs={tabs} initialProject={entry.project} />
        )}
      </div>
    </div>
  );
};
