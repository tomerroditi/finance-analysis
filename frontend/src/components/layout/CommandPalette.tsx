import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Calendar,
  CalendarRange,
  CornerDownLeft,
  Layers,
  ListChecks,
  Receipt,
  Repeat,
  Search,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { transactionsApi } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useScrollLock } from "../../hooks/useScrollLock";
import { useBackToClose } from "../../hooks/useBackToClose";
import { useEscapeToClose } from "../../hooks/useEscapeToClose";
import { useAppStore } from "../../stores/appStore";
import type { TransactionsLinkState } from "../../hooks/useTransactionsService";
import { dashboardCardLink } from "../../hooks/useScrollToDashboardCard";
import { isTouchDevice } from "../../utils/chartStyle";
import type { Transaction } from "../../types/transaction";
import { NAV_SECTIONS } from "./navigation";

interface Command {
  id: string;
  group: "pages" | "actions" | "merchants";
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
}

const MAX_MERCHANTS = 6;

/**
 * Distinct merchants whose description contains the query, most transactions
 * first — a search for "aroma" offers "AROMA · 14 transactions", not fourteen
 * rows.
 */
function matchMerchants(transactions: Transaction[], needle: string) {
  const counts = new Map<string, number>();
  for (const tx of transactions) {
    const description = (tx.description ?? tx.desc ?? "").trim();
    if (description && description.toLowerCase().includes(needle)) {
      counts.set(description, (counts.get(description) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_MERCHANTS);
}

/**
 * One search box for the whole app, opened with Ctrl/Cmd+K or the search
 * button in the navigation: every page, the things there are to do (review
 * untagged transactions, confirm recurring charges, open refunds)
 * and, once something is typed, the merchants matching it — each opening the
 * Transactions page already searched for that merchant.
 */
export function CommandPalette() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qk = useQueryKeys();
  const isOpen = useAppStore((s) => s.paletteOpen);
  const setOpen = useAppStore((s) => s.setPaletteOpen);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useScrollLock(isOpen);
  useBackToClose(isOpen, () => setOpen(false));
  // Heard wherever the focus is: a touch screen's search box starts unfocused.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(dialogRef, () => setOpen(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useAppStore.getState().paletteOpen);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setQuery("");
      setActive(0);
    }
  }

  useEffect(() => {
    if (isOpen && !isTouchDevice) inputRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  const needle = query.trim().toLowerCase();

  // The merged list the dashboard and the Transactions page already hold;
  // asked for only once something is typed.
  const { data: transactions } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: () =>
      transactionsApi.getAll(undefined, false).then((res) => res.data as Transaction[]),
    enabled: isOpen && needle.length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => navigate(to);
    const pages: Command[] = NAV_SECTIONS.flatMap((section) =>
      section.items.map((item) => ({
        id: `page:${item.path}`,
        group: "pages" as const,
        label: t(`sidebar.${item.key}`),
        hint: t(`sidebar.section${section.id[0].toUpperCase()}${section.id.slice(1)}`),
        icon: item.icon,
        run: go(item.path),
      })),
    );
    const budgetTabs: Command[] = [
      { tab: "monthly", label: t("budget.monthlyBudget"), icon: Calendar },
      { tab: "yearly", label: t("budget.yearly.tab"), icon: CalendarRange },
      { tab: "projects", label: t("budget.projectBudgets"), icon: Layers },
    ].map(({ tab, label, icon }) => ({
      id: `page:/budget?tab=${tab}`,
      group: "pages" as const,
      label: `${t("sidebar.budget")} · ${label}`,
      hint: t("sidebar.sectionSpending"),
      icon,
      run: go(`/budget?tab=${tab}`),
    }));
    const actions: Command[] = [
      {
        id: "action:review",
        group: "actions",
        label: t("commandPalette.reviewUntagged"),
        icon: ListChecks,
        run: go("/transactions?untagged=1&review=1"),
      },
      {
        id: "action:recurring",
        group: "actions",
        label: t("commandPalette.reviewRecurring"),
        icon: Repeat,
        run: go(dashboardCardLink("recurring")),
      },
      {
        id: "action:refunds",
        group: "actions",
        label: t("commandPalette.openRefunds"),
        icon: Undo2,
        run: () =>
          navigate("/transactions", {
            state: { service: "refunds" } satisfies TransactionsLinkState,
          }),
      },
    ];
    const all = [...pages, ...budgetTabs, ...actions];
    if (!needle) return all;

    const matched = all.filter((c) => c.label.toLowerCase().includes(needle));
    const merchants: Command[] =
      needle.length >= 2
        ? matchMerchants(transactions ?? [], needle).map(([description, count]) => ({
            id: `merchant:${description}`,
            group: "merchants" as const,
            label: description,
            hint: t("commandPalette.transactionCount", { count }),
            icon: Receipt,
            run: () =>
              navigate(`/transactions?q=${encodeURIComponent(description)}`, {
                state: { service: "all" } satisfies TransactionsLinkState,
              }),
          }))
        : [];
    return [...matched, ...merchants];
  }, [needle, transactions, t, navigate]);

  const activeIndex = Math.min(active, Math.max(0, commands.length - 1));

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!isOpen) return null;

  const close = () => setOpen(false);
  const run = (command: Command | undefined) => {
    if (!command) return;
    close();
    command.run();
  };

  const groupLabel: Record<Command["group"], string> = {
    pages: t("commandPalette.pages"),
    actions: t("commandPalette.actions"),
    merchants: t("commandPalette.merchants"),
  };

  return (
    <div
      className="modal-overlay fixed inset-0 z-[70] flex items-start justify-center bg-black/60 px-4 pt-[12dvh] backdrop-blur-sm animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("commandPalette.title")}
        data-testid="command-palette"
        className="flex max-h-[70dvh] w-full max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] shadow-2xl sm:max-w-xl"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((activeIndex + 1) % Math.max(1, commands.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((activeIndex - 1 + commands.length) % Math.max(1, commands.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(commands[activeIndex]);
          }
        }}
      >
        <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--surface-light)] px-4">
          <Search size={18} className="shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder={t("commandPalette.searchPlaceholder")}
            aria-label={t("commandPalette.searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent py-3.5 text-base outline-none placeholder:text-[var(--text-muted)]"
          />
          <kbd className="hidden shrink-0 rounded border border-[var(--surface-light)] px-1.5 py-0.5 text-2xs text-[var(--text-muted)] md:inline">
            Esc
          </kbd>
        </div>
        <div ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {commands.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-[var(--text-muted)]">
              {t("commandPalette.noResults")}
            </p>
          )}
          {commands.map((command, index) => {
            const startsGroup = index === 0 || commands[index - 1].group !== command.group;
            const isActive = index === activeIndex;
            return (
              <div key={command.id}>
                {startsGroup && (
                  <p className="type-label px-3 pb-1 pt-2 text-[var(--text-muted)]">
                    {groupLabel[command.group]}
                  </p>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-index={index}
                  onClick={() => run(command)}
                  onMouseMove={() => setActive(index)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-sm transition-colors ${
                    isActive ? "bg-[var(--primary)]/15 text-[var(--text-default)]" : "text-[var(--text-muted)]"
                  }`}
                >
                  <command.icon size={16} className="shrink-0" />
                  <span dir="auto" className="min-w-0 flex-1 truncate font-medium">
                    {command.label}
                  </span>
                  {command.hint && (
                    <span className="shrink-0 text-xs text-[var(--text-muted)]">{command.hint}</span>
                  )}
                  {isActive && <CornerDownLeft size={14} className="hidden shrink-0 md:block" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
