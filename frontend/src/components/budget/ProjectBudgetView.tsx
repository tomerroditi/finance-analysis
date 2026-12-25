import React, { useState, useEffect, useMemo, useId } from "react";
import { useTranslation } from "react-i18next";
import { hashKey, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Plus, Trash2, PenSquare } from "lucide-react";
import { budgetApi, type ProjectStatus } from "../../services/api";
import { ProjectModal } from "../modals/ProjectModal";
import { BudgetRuleModal } from "../modals/BudgetRuleModal";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { ProjectBudgetList } from "./ProjectBudgetList";
import { isAllTagsRule } from "../../utils/budgetRules";
import { BAR_CONTROL, BudgetCommandBar } from "./BudgetCommandBar";
import { BudgetStatusBand, type BandStat } from "./BudgetStatusBand";
import { BudgetNoticeLine } from "./BudgetNoticeLine";
import { RuleSparkline } from "./RuleSparkline";
import { BudgetGoalLink } from "./BudgetGoalLink";
import { SelectDropdown } from "../common/SelectDropdown";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { LoadError } from "../common/LoadError";
import { useEntryState } from "../../hooks/useEntryState";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { projectPlan } from "./budgetPlans";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatMonthCompact } from "../../utils/dateFormatting";
import {
  bucketByMonth,
  projectMonthKeys,
  type TrendTransaction,
} from "../../utils/budgetTrends";
import type { Transaction } from "../../types/transaction";
import { PendingButton } from "../common/PendingButton";
import { ActionDivider } from "../common/ActionDivider";
import { EmptyState } from "../common/EmptyState";

interface ProjectBudgetRule {
  id: number;
  name: string;
  category: string;
  amount: number;
  tags?: string | string[];
}

interface ProjectRuleItem {
  rule: ProjectBudgetRule;
  current_amount: number;
  data: Transaction[];
  allow_edit: boolean;
  allow_delete: boolean;
}

interface ProjectBudgetViewProps {
  tabs: React.ReactNode;
  /** Project to open on, when the link that got here named one. */
  initialProject?: string;
}

export const ProjectBudgetView: React.FC<ProjectBudgetViewProps> = ({
  tabs,
  initialProject,
}) => {
  const { t } = useTranslation();
  const fieldId = useId();
  const confirm = useConfirm();
  const notify = useNotify();
  const [selectedProject, setSelectedProject] = useEntryState<string>(
    "budget.project",
    initialProject ?? "",
  );
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [isRuleModalOpen, setIsRuleModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingRule, setEditingRule] = useState<ProjectBudgetRule | null>(null);
  const [expandedRuleId, setExpandedRuleId] = useEntryState<string | null>(
    "budget.expandedProjectRule",
    null,
  );
  const [includeSplitParents, setIncludeSplitParents] = useEntryState(
    "budget.splitParents",
    false,
  );

  const qk = useQueryKeys();
  const queryClient = useQueryClient();

  // One read answers both "which projects" and "which are finished" — the
  // picker has to label the closed ones, so a plain name list is not enough.
  const {
    data: projectsStatus = [],
    isPending: isProjectsLoading,
    isLoadingError: projectsFailed,
    refetch: refetchProjects,
  } = useQuery({
    queryKey: qk.budget.projectsStatus(),
    queryFn: () => budgetApi.getProjectsStatus().then((res) => res.data),
  });
  const projects = useMemo(
    () => projectsStatus.map((project: ProjectStatus) => project.name),
    [projectsStatus],
  );
  const isSelectedClosed = Boolean(
    projectsStatus.find((p: ProjectStatus) => p.name === selectedProject)?.closed,
  );

  // Auto-select a project when none is selected yet: the first *open* one,
  // since a closed project is a finished one and landing on it means the tab
  // opens on history the user is no longer spending against. Only when every
  // project is closed does the first of those stand in — an empty tab would
  // say less than a settled project does.
  useEffect(() => {
    if (selectedProject || projectsStatus.length === 0) return;
    const firstOpen = projectsStatus.find((p: ProjectStatus) => !p.closed);
    setSelectedProject((firstOpen ?? projectsStatus[0]).name);
  }, [projectsStatus, selectedProject, setSelectedProject]);

  const {
    data: projectDetails,
    isPending: isDetailsLoading,
    isLoadingError: detailsFailed,
    refetch: refetchDetails,
  } = useQuery({
    queryKey: qk.budget.projectDetails(selectedProject, includeSplitParents),
    queryFn: () =>
      budgetApi.getProjectDetails(selectedProject, includeSplitParents).then((res) => res.data),
    enabled: !!selectedProject,
    // "Show split parents" is another read of the same project, so the page
    // stays up while it loads; another project's figures never stand in.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryHash ===
      hashKey(qk.budget.projectDetails(selectedProject, !includeSplitParents))
        ? previous
        : undefined,
  });

  // Every write refreshes along `projectPlan`: the project list and the
  // selected project's details first. Creating or deleting a project claims
  // or frees a whole category, so it reaches analytics too; the rest do not.
  const createMutation = useMutation({
    mutationFn: budgetApi.createProject,
    onMutate: (variables) => ({ refresh: projectPlan(variables.category, "structure") }),
    onSuccess: (_, variables) => {
      setSelectedProject(variables.category);
      setIsProjectModalOpen(false);
    },
    onError: (error: unknown) => {
      // ProjectModal stays open until this succeeds, so a 400 from the
      // backend — e.g. the category picker being bypassed/racing another tab
      // into claiming a category already used by a monthly/yearly budget —
      // is said here and the user can pick again.
      const axiosErr = error as { response?: { data?: { detail?: string } } };
      notify.error(axiosErr.response?.data?.detail || t("budget.failedCreateProject"));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ name, data }: { name: string; data: { total_budget: number } }) =>
      budgetApi.updateProject(name, data),
    onMutate: ({ name }) => ({ refresh: projectPlan(name, "edit") }),
    onSuccess: () => setIsProjectModalOpen(false),
  });

  const deleteMutation = useMutation({
    mutationFn: budgetApi.deleteProject,
    onMutate: () => ({ refresh: projectPlan(undefined, "structure") }),
    onSuccess: (_, name) => {
      // The list is refetched after this, and the auto-select above would pick
      // the deleted project straight back out of the old one.
      queryClient.setQueryData<ProjectStatus[]>(qk.budget.projectsStatus(), (cached) =>
        cached?.filter((project) => project.name !== name),
      );
      setSelectedProject("");
    },
  });

  const closedMutation = useMutation({
    mutationFn: ({ name, closed }: { name: string; closed: boolean }) =>
      budgetApi.setProjectClosed(name, closed),
    // Not only the project keys: the Overview's envelope list is built from
    // this flag, and the plan leaves the budget family unskipped.
    onMutate: ({ name }) => ({ refresh: projectPlan(name, "edit") }),
    onError: () => notify.error(t("budget.failedCloseProject")),
  });

  const updateRuleMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: ({ id, rule }: { id: number; rule: object }) =>
      budgetApi.updateRule(id, rule),
    onMutate: () => ({ refresh: projectPlan(selectedProject, "edit") }),
  });

  const createRuleMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (rule: object) => budgetApi.createRule(rule),
    onMutate: () => ({ refresh: projectPlan(selectedProject, "edit") }),
  });

  const handleCreateProject = (data: { category: string; total_budget: number }) =>
    createMutation.mutate(data);

  const handleUpdateProject = (data: { category: string; total_budget: number }) =>
    updateMutation.mutate({
      name: selectedProject,
      data: { total_budget: data.total_budget },
    });

  const handleDeleteProject = async () => {
    const ok = await confirm({
      title: t("common.deleteTitle"),
      message: t("budget.confirmDeleteProject", { name: selectedProject }),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (ok) deleteMutation.mutate(selectedProject);
  };

  // Reopening is a plain undo, so only closing asks first.
  const handleToggleClosed = async () => {
    if (isSelectedClosed) {
      closedMutation.mutate({ name: selectedProject, closed: false });
      return;
    }
    const ok = await confirm({
      title: t("budget.closeProject"),
      message: t("budget.confirmCloseProject", { name: selectedProject }),
      confirmLabel: t("budget.closeProject"),
    });
    if (ok) closedMutation.mutate({ name: selectedProject, closed: true });
  };

  const handleSaveRule = async (rule: object) => {
    if (editingRule) {
      await updateRuleMutation.mutateAsync({ id: editingRule.id, rule });
    } else {
      await createRuleMutation.mutateAsync(rule);
    }
  };

  const toggleExpand = (id: string) =>
    setExpandedRuleId((prev) => (prev === id ? null : id));

  const projectTotalRule = projectDetails?.rules?.find((r: ProjectRuleItem) =>
    isAllTagsRule(r.rule),
  );
  const initialModalData =
    isEditMode && projectTotalRule
      ? { category: selectedProject, total_budget: projectTotalRule.rule.amount }
      : null;

  // Spanned over every rule's transactions, not just the anchor's: a project
  // with no `all_tags` rule otherwise collapsed to the current month alone.
  const monthKeys = useMemo(
    () =>
      projectMonthKeys(
        (projectDetails?.rules ?? []).flatMap((r: ProjectRuleItem) => r.data ?? []),
        isSelectedClosed,
      ),
    [projectDetails, isSelectedClosed],
  );
  const allTransactions: Transaction[] = projectTotalRule?.data ?? [];
  const monthLabels = useMemo(
    () => monthKeys.map((key) => formatMonthCompact(`${key}-01`)),
    [monthKeys],
  );

  const spent = projectTotalRule?.current_amount ?? 0;
  const total = projectTotalRule?.rule.amount ?? 0;
  const tagCount =
    (projectDetails?.rules?.length ?? 0) - (projectTotalRule ? 1 : 0);
  const activeMonths = Math.max(monthKeys.length, 1);

  const stats: BandStat[] = [
    {
      key: "tags",
      label: t("budget.projectTags"),
      value: (
        <span className="flex items-baseline gap-1">
          <span className="type-stat">{tagCount}</span>
          <span className="text-xs text-[var(--text-muted)]">
            {t("budget.projectTagRules")}
          </span>
        </span>
      ),
    },
    {
      key: "burnRate",
      label: t("budget.projectAvgPerMonth"),
      value: (
        <span className="type-stat" dir="ltr">
          {formatCurrency(Math.max(spent, 0) / activeMonths)}
        </span>
      ),
    },
    {
      key: "burn",
      label: t("budget.projectBurn"),
      trend: (
        <RuleSparkline
          variant="burn"
          series={bucketByMonth(
            allTransactions as TrendTransaction[],
            monthKeys,
            spent,
          )}
          labels={monthLabels}
          budget={total}
          totalPeriods={monthKeys.length}
          width={84}
          height={26}
        />
      ),
    },
  ];

  const openNewProject = () => {
    setIsEditMode(false);
    setIsProjectModalOpen(true);
  };

  return (
    <div className="space-y-1.5">
      <BudgetCommandBar
        tabs={tabs}
        actions={
          <>
            <button
              onClick={openNewProject}
              className={`inline-flex items-center gap-2 px-3 md:px-4 text-xs md:text-sm bg-[var(--primary-solid)] text-white rounded-lg hover:bg-[var(--primary-solid-hover)] transition-colors shadow-sm font-medium whitespace-nowrap ${BAR_CONTROL}`}
            >
              <Plus size={18} className="shrink-0" />
              {t("budget.newProject")}
            </button>
            {selectedProject && (
              <>
                <BudgetGoalLink category={selectedProject} name={selectedProject} />
                <PendingButton
                  pending={closedMutation.isPending}
                  onClick={handleToggleClosed}
                  data-testid="project-closed-toggle"
                  className={`inline-flex items-center gap-2 px-3 md:px-4 text-xs md:text-sm bg-[var(--surface-light)] border border-[var(--surface-light)] rounded-lg hover:bg-[var(--surface)] transition-colors shadow-sm font-medium whitespace-nowrap disabled:opacity-60 ${BAR_CONTROL}`}
                  icon={
                    isSelectedClosed ? (
                      <ArchiveRestore size={18} className="shrink-0" />
                    ) : (
                      <Archive size={18} className="shrink-0" />
                    )
                  }
                  spinnerSize={18}
                >
                  {isSelectedClosed
                    ? t("budget.reopenProject")
                    : t("budget.closeProject")}
                </PendingButton>
                <ActionDivider />
                <PendingButton
                  pending={deleteMutation.isPending}
                  onClick={handleDeleteProject}
                  data-testid="project-delete"
                  className={`inline-flex items-center gap-2 px-3 md:px-4 text-xs md:text-sm bg-red-500/10 border border-red-500/20 text-red-400 rounded-lg hover:bg-red-500/20 transition-colors shadow-sm font-medium whitespace-nowrap disabled:opacity-60 ${BAR_CONTROL}`}
                  icon={<Trash2 size={18} className="shrink-0" />}
                  spinnerSize={18}
                >
                  {t("common.delete")}
                </PendingButton>
              </>
            )}
          </>
        }
      >
        {/* The picker takes a fixed width beside the tabs from `md:` up, like
            the month stepper does on the other tabs: it used to grow
            (`flex-auto`) and shove the actions onto a line of their own. On a
            phone it is a full line, so the actions wrap below it rather than
            squeezing the select down. */}
        <div className="flex w-full md:w-auto items-center gap-2 min-w-0">
          <label id={`${fieldId}-select-project-label`} htmlFor={`${fieldId}-select-project`} className="text-xs md:text-sm font-medium text-[var(--text-muted)] whitespace-nowrap">
            {t("budget.selectProject")}
          </label>
          <div
            className="flex-1 min-w-0 md:flex-none md:w-64"
            data-testid="project-picker"
          >
            <SelectDropdown
              id={`${fieldId}-select-project`}
              options={projectsStatus.map((p: ProjectStatus) => ({
                label: p.closed
                  ? t("budget.projectClosedOption", { name: p.name })
                  : p.name,
                value: p.name,
              }))}
              value={selectedProject}
              onChange={setSelectedProject}
              placeholder={
                isProjectsLoading
                  ? t("common.loading")
                  : projects.length === 0 && !projectsFailed
                    ? t("budget.noProjects")
                    : t("budget.selectProject")
              }
              disabled={projects.length === 0}
              size="sm"
              triggerClassName={`${BAR_CONTROL} py-0`}
            />
          </div>
        </div>
      </BudgetCommandBar>

      <BudgetNoticeLine />

      {/* Only the status band needs the project's `all_tags` anchor rule (it
          is where the project's total lives) — the rule ledger does not.
          Gating the whole block on the anchor rendered a project without one
          as a blank page: no band, no ledger, not even an empty state. */}
      {selectedProject && projectDetails && (
        <>
          {isSelectedClosed && (
            <p
              data-testid="project-closed-notice"
              className="flex items-center gap-2 text-xs md:text-sm text-[var(--text-muted)] bg-[var(--surface)] border border-[var(--surface-light)] rounded-xl px-3 py-2"
            >
              <Archive size={14} className="shrink-0" />
              {t("budget.projectClosedNotice")}
            </p>
          )}

          {projectTotalRule && (
            <BudgetStatusBand
              label={selectedProject}
              spent={spent}
              total={total}
              stats={stats}
              footer={
                projectTotalRule.allow_edit ? (
                  <button
                    onClick={() => {
                      setIsEditMode(true);
                      setIsProjectModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--primary-text)] hover:text-[var(--primary-text-hover)] transition-colors"
                  >
                    <PenSquare size={14} />
                    {t("budget.editTotalBudget")}
                  </button>
                ) : undefined
              }
            />
          )}

          <ProjectBudgetList
            projectDetails={projectDetails}
            monthKeys={monthKeys}
            expandedRuleId={expandedRuleId}
            toggleExpand={toggleExpand}
            includeSplitParents={includeSplitParents}
            onIncludeSplitParentsChange={setIncludeSplitParents}
            onEditTagRule={(rule) => {
              setEditingRule(rule);
              setIsRuleModalOpen(true);
            }}
          />
        </>
      )}

      {(isProjectsLoading || (selectedProject && isDetailsLoading)) && (
        <LoadingSpinner />
      )}

      {(projectsFailed || detailsFailed) && (
        <LoadError
          onRetry={() => {
            if (projectsFailed) void refetchProjects();
            if (detailsFailed) void refetchDetails();
          }}
        />
      )}

      {!isProjectsLoading && !projectsFailed && !selectedProject && projects.length === 0 && (
        <EmptyState
          title={t("budget.noProjectsFound")}
          description={t("budget.createProjectToStart")}
          cta={{ label: t("budget.newProject"), onClick: openNewProject }}
        />
      )}

      <ProjectModal
        isOpen={isProjectModalOpen}
        onClose={() => setIsProjectModalOpen(false)}
        onSubmit={isEditMode ? handleUpdateProject : handleCreateProject}
        initialData={initialModalData}
        isEdit={isEditMode}
        isSaving={createMutation.isPending || updateMutation.isPending}
      />

      <BudgetRuleModal
        isOpen={isRuleModalOpen}
        onClose={() => {
          setIsRuleModalOpen(false);
          setEditingRule(null);
        }}
        onSave={handleSaveRule}
        initialData={editingRule}
        selectedYear={0}
        selectedMonth={0}
      />
    </div>
  );
};
