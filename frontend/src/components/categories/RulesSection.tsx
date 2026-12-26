import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
    Plus,
    Play,
    ShieldCheck,
    Edit2,
    Trash2,
    AlertTriangle,
    Search,
    X,
    ChevronRight,
    ChevronLeft,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { taggingApi } from "../../services/api";
import type { ConditionNode, TaggingRule } from "../../services/api";
import { RuleEditorModal } from "../transactions/RuleEditorModal";
import { useTaggingRules } from "../../hooks/useTaggingRules";
import { useConfirm } from "../../context/DialogContext";
import { useScrollLock } from "../../hooks/useScrollLock";
import { useBackToClose } from "../../hooks/useBackToClose";
import { useEscapeToClose } from "../../hooks/useEscapeToClose";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { usePendingRows } from "../../hooks/usePendingRows";
import { qkPrefix } from "../../services/queryKeys";
import { serverMessage } from "../../utils/serverMessage";
import { UNCHANGED_BY_RETAG } from "../budget/budgetOptimistic";
import { PendingButton } from "../common/PendingButton";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { EmptyState } from "../common/EmptyState";
import { RowActionsMenu, RowMenuItem } from "../transactions/RowActionsMenu";
import { useCategoryIcons } from "../../hooks/useCategories";
import { RuleConditionSummary } from "./RuleConditionSummary";

/** Every value a rule's conditions test, for the search box. */
function conditionTexts(node: ConditionNode): string[] {
    if (node.type !== "CONDITION") return (node.subconditions ?? []).flatMap(conditionTexts);
    return [node.value].flat().map((value) => String(value ?? ""));
}

/**
 * Categories-page entry point for auto-tagging rules: a launcher card that opens
 * the {@link RulesManagerModal}, which holds the list, the search and the actions.
 */
export function RulesSection() {
    const { t, i18n } = useTranslation();
    const isRtl = i18n.language === "he";
    const [isOpen, setIsOpen] = useState(false);
    const { data: rules } = useTaggingRules();

    return (
        <>
            <button
                onClick={() => setIsOpen(true)}
                className="w-full flex items-center gap-3 px-4 py-3 bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--surface-light)]/30 transition-all text-start"
            >
                <ShieldCheck className="text-[var(--primary-text)] shrink-0" size={20} />
                <div className="min-w-0 flex-1">
                    <h2 className="type-card-title truncate">{t("categories.rules.title")}</h2>
                    {rules?.length === 0 && (
                        <p className="text-xs text-[var(--text-muted)]">{t("categories.rules.subtitle")}</p>
                    )}
                </div>
                {!!rules?.length && (
                    <span className="text-xs text-[var(--text-muted)] shrink-0">
                        {t("categories.rules.count", { count: rules.length })}
                    </span>
                )}
                {isRtl ? (
                    <ChevronLeft size={18} className="text-[var(--text-muted)] shrink-0" />
                ) : (
                    <ChevronRight size={18} className="text-[var(--text-muted)] shrink-0" />
                )}
            </button>

            <RulesManagerModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
        </>
    );
}

/**
 * Every auto-tagging rule, under its category: a row is the tag and what the rule
 * matches. Clicking a row edits it; apply and delete sit in its menu. A rule's
 * stored name is not shown — it is the category and tag again — but is searched.
 * Rule creation / editing reuses {@link RuleEditorModal} on top.
 */
function RulesManagerModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    const { t, i18n } = useTranslation();
    const queryClient = useQueryClient();
    const confirm = useConfirm();

    const [error, setError] = useState<string | null>(null);
    // The manager stays mounted while closed, so an old failure would greet
    // the user on the next open.
    const close = () => {
        setError(null);
        onClose();
    };
    useScrollLock(isOpen);
    useBackToClose(isOpen, close);
    const dialogRef = useRef<HTMLDivElement>(null);
    useEscapeToClose(dialogRef, close);
    useDialogFocus(dialogRef, isOpen);

    const [success, setSuccess] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [isEditorOpen, setIsEditorOpen] = useState(false);
    const [editingRule, setEditingRule] = useState<TaggingRule | null>(null);

    const { data: rules, isLoading: rulesLoading } = useTaggingRules();
    const { data: icons } = useCategoryIcons();

    const flash = (msg: string) => {
        setSuccess(msg);
        setTimeout(() => setSuccess(null), 3000);
    };

    // Deleting a rule untags nothing (`tagging_rules_service.delete_rule`), so
    // the rule list is all it changes: drop the row now and refetch only it.
    const deleteMutation = useMutation({
        mutationFn: (id: number) => taggingApi.deleteRule(id),
        onMutate: async (id: number) => {
            await queryClient.cancelQueries({ queryKey: qkPrefix.taggingRules });
            const before = queryClient.getQueriesData<TaggingRule[]>({ queryKey: qkPrefix.taggingRules });
            for (const [key, list] of before) {
                if (list) queryClient.setQueryData(key, list.filter((rule) => rule.id !== id));
            }
            return {
                refresh: { only: [qkPrefix.taggingRules] },
                restore: () => before.forEach(([key, list]) => queryClient.setQueryData(key, list)),
            };
        },
        onError: (_error, _id, context) => context?.restore(),
    });

    const askDeleteRule = async (rule: TaggingRule) => {
        const ok = await confirm({
            title: t("common.deleteTitle"),
            message: t("transactions.autoTagging.confirmDeleteNamedRule", { name: `${rule.category} / ${rule.tag}` }),
            confirmLabel: t("common.delete"),
            isDestructive: true,
        });
        if (ok && rule.id != null) deleteMutation.mutate(rule.id);
    };

    const applyMutation = useMutation({
        mutationFn: () => taggingApi.applyRules(),
        // Applying retags rows in months nothing here knows: everything a tag
        // feeds refreshes, but not the rules, categories and accounts.
        onMutate: () => {
            setError(null);
            return { refresh: { skip: UNCHANGED_BY_RETAG } };
        },
        onSuccess: (res) => {
            flash(t("transactions.autoTagging.appliedRules", { count: res.data.tagged_count }));
        },
        onError: (err) => setError(serverMessage(err) ?? t("transactions.autoTagging.applyRulesFailed")),
    });

    const applyingRules = usePendingRows<number>();
    const applySingleMutation = useMutation({
        mutationFn: ({ id, overwrite }: { id: number; overwrite: boolean }) => taggingApi.applyRule(id, overwrite),
        onMutate: ({ id }) => {
            applyingRules.begin(id);
            setError(null);
            return { refresh: { skip: UNCHANGED_BY_RETAG } };
        },
        onSuccess: (res) => {
            flash(t("transactions.autoTagging.appliedRule", { count: res.data.tagged_count }));
        },
        onError: (err) => setError(serverMessage(err) ?? t("transactions.autoTagging.applyRuleFailed")),
        onSettled: (_data, _error, { id }) => applyingRules.end(id),
    });

    const byLabel = (a: string, b: string) =>
        a.localeCompare(b, i18n.language, { sensitivity: "base", numeric: true });
    const query = searchQuery.trim().toLowerCase();
    const groups = new Map<string, TaggingRule[]>();
    for (const rule of rules ?? []) {
        const texts = [rule.name, rule.category, rule.tag, ...conditionTexts(rule.conditions)];
        if (query && !texts.some((text) => text?.toLowerCase().includes(query))) continue;
        groups.set(rule.category, [...(groups.get(rule.category) ?? []), rule]);
    }
    const sortedGroups = [...groups]
        .sort(([a], [b]) => byLabel(a, b))
        .map(([category, list]) => ({
            category,
            rules: list.sort((a, b) => byLabel(a.tag ?? "", b.tag ?? "")),
        }));

    const openCreate = () => {
        setEditingRule(null);
        setIsEditorOpen(true);
    };

    const openEdit = (rule: TaggingRule) => {
        setEditingRule(rule);
        setIsEditorOpen(true);
    };

    if (!isOpen) return null;

    return (
        <div className="modal-overlay fixed inset-0 z-50 flex items-stretch sm:items-center justify-center">
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={close} />

            {/* Modal */}
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="rules-manager-title"
                tabIndex={-1}
                className="outline-none relative w-full h-dvh sm:w-[95vw] sm:max-w-5xl sm:h-[90vh] bg-[var(--surface-base)] sm:rounded-2xl shadow-2xl sm:border sm:border-[var(--surface-light)] flex flex-col overflow-hidden"
            >
                <div className="flex items-center justify-between gap-3 px-4 md:px-6 pt-3 md:pt-4">
                    <h2 id="rules-manager-title" className="type-section-title truncate">
                        {t("categories.rules.title")}
                    </h2>
                    <button
                        onClick={close}
                        aria-label={t("common.close")}
                        className="p-2 -me-2 hover:bg-[var(--surface-light)] rounded-lg transition-colors shrink-0"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Outside the scrolling list, so the search and actions stay put */}
                <div className="px-4 md:px-6 py-3 space-y-3 border-b border-[var(--surface-light)]">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative w-full sm:w-auto sm:flex-1">
                            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                            <input
                                inputMode="search"
                                enterKeyHint="search"
                                autoComplete="off"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t("transactions.autoTagging.searchRules")}
                                aria-label={t("transactions.autoTagging.searchRules")}
                                className="w-full bg-[var(--surface)] border border-[var(--surface-light)] rounded-xl py-2 ps-9 pe-4 text-sm outline-none focus:border-[var(--primary)] transition-colors placeholder:text-[var(--text-muted)]"
                            />
                        </div>
                        <PendingButton
                            pending={applyMutation.isPending}
                            onClick={() => applyMutation.mutate()}
                            className="flex-1 sm:flex-initial px-4 py-2 inline-flex items-center justify-center rounded-xl border border-[var(--surface-light)] hover:bg-[var(--surface-light)] font-medium transition-colors disabled:opacity-50 text-sm whitespace-nowrap"
                            icon={<Play size={16} />}
                            spinnerSize={16}
                        >
                            {t("transactions.autoTagging.applyRules")}
                        </PendingButton>
                        <button
                            onClick={openCreate}
                            className="flex-1 sm:flex-initial px-4 py-2 inline-flex items-center justify-center gap-1.5 border border-transparent bg-[var(--primary-solid)] text-white rounded-xl hover:bg-[var(--primary-solid-hover)] font-medium transition-colors text-sm whitespace-nowrap"
                        >
                            <Plus size={16} /> {t("transactions.autoTagging.newRule")}
                        </button>
                    </div>
                    {error && (
                        <p role="alert" className="flex items-start gap-2 text-red-400 text-sm">
                            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </p>
                    )}
                    {success && (
                        <p role="status" className="text-emerald-400 text-sm">
                            {success}
                        </p>
                    )}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 md:px-6">
                    {rulesLoading ? (
                        <LoadingSpinner />
                    ) : sortedGroups.length === 0 ? (
                        <EmptyState
                            size="inline"
                            className="my-4"
                            title={t(query ? "transactions.autoTagging.noMatchingRules" : "transactions.autoTagging.noRules")}
                            cta={
                                query
                                    ? { label: t("common.clearSearch"), onClick: () => setSearchQuery("") }
                                    : { label: t("transactions.autoTagging.newRule"), onClick: openCreate }
                            }
                        />
                    ) : (
                        <div className="divide-y divide-[var(--surface-light)]">
                            {sortedGroups.map((group) => (
                                <section
                                    key={group.category}
                                    data-testid="rule-group"
                                    className="py-3 md:py-2 md:grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-x-4"
                                >
                                    <h3 className="type-item-title flex items-baseline gap-2 min-w-0 md:py-2.5">
                                        {icons?.[group.category] && <span aria-hidden="true">{icons[group.category]}</span>}
                                        <span className="truncate"><bdi>{group.category}</bdi></span>
                                    </h3>
                                    <ul>
                                        {group.rules.map((rule) => (
                                            <li
                                                key={rule.id}
                                                data-testid="rule-card"
                                                className="flex items-center gap-1 -mx-2 rounded-lg hover:bg-[var(--surface-light)]/40 transition-colors"
                                            >
                                                <button
                                                    type="button"
                                                    data-testid="rule-open"
                                                    onClick={() => openEdit(rule)}
                                                    className="flex-1 min-w-0 px-2 py-2.5 rounded-lg text-start text-sm md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-x-4"
                                                >
                                                    <span className="block truncate font-medium" data-testid="rule-tag">
                                                        <bdi>{rule.tag}</bdi>
                                                    </span>
                                                    <span className="line-clamp-2 text-[var(--text-muted)]" data-testid="rule-summary">
                                                        <RuleConditionSummary node={rule.conditions} />
                                                    </span>
                                                </button>
                                                <RowActionsMenu size="card" busy={applyingRules.isPending(rule.id)}>
                                                    {(closeMenu) => (
                                                        <>
                                                            <RowMenuItem
                                                                icon={<Edit2 size={16} />}
                                                                label={t("transactions.autoTagging.editRule")}
                                                                onClick={() => {
                                                                    closeMenu();
                                                                    openEdit(rule);
                                                                }}
                                                            />
                                                            <RowMenuItem
                                                                icon={<Play size={16} />}
                                                                label={t("transactions.autoTagging.applyRuleTitle")}
                                                                onClick={() => {
                                                                    closeMenu();
                                                                    applySingleMutation.mutate({ id: rule.id, overwrite: false });
                                                                }}
                                                            />
                                                            <RowMenuItem
                                                                icon={<Trash2 size={16} />}
                                                                label={t("common.delete")}
                                                                destructive
                                                                onClick={() => {
                                                                    closeMenu();
                                                                    void askDeleteRule(rule);
                                                                }}
                                                            />
                                                        </>
                                                    )}
                                                </RowActionsMenu>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ))}
                        </div>
                    )}
                </div>

                <RuleEditorModal
                    isOpen={isEditorOpen}
                    onClose={() => setIsEditorOpen(false)}
                    editingRule={editingRule}
                    onSaved={() => flash(t("transactions.autoTagging.ruleSaved"))}
                />
            </div>
        </div>
    );
}
