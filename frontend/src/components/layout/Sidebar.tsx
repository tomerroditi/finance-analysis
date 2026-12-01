import { useState, useEffect, useRef, useCallback } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { ChevronLeft, ChevronRight, Search, Settings as SettingsIcon } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore";
import { transactionsApi } from "../../services/api";
import { useStaleSourceCount } from "../../hooks/useStaleSources";
import { useDemoMode } from "../../context/DemoModeContext";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { prefetchRoute } from "../../services/routePrefetch";
import { SettingsPopup } from "./SettingsPopup";
import { BudgetAlertsBell } from "./BudgetAlertsBell";
import { useBudgetAlertSettings } from "../../hooks/useBudgetAlertSettings";
import { NAV_SECTIONS, sectionForPath, type NavSectionId } from "./navigation";

const SECTION_LABEL_KEY: Record<NavSectionId, string> = {
  today: "sidebar.sectionToday",
  spending: "sidebar.sectionSpending",
  wealth: "sidebar.sectionWealth",
  setup: "sidebar.sectionSetup",
};

function Badge({ count }: { count: number | null }) {
  if (count == null) return null;
  return (
    <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-rose-500 text-white text-[10px] font-bold px-1">
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function Sidebar() {
  const { sidebarOpen, toggleSidebar, settingsOpen, setSettingsOpen, setPaletteOpen } = useAppStore();
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { isDemoMode } = useDemoMode();

  // Warm the destination route's data on hover / focus / press so the click
  // lands on an already-fetched page instead of a loading skeleton.
  const handlePrefetch = useCallback(
    (path: string) => prefetchRoute(queryClient, path, { isDemoMode }),
    [queryClient, isDemoMode],
  );

  const { enabled: budgetAlertsEnabled } = useBudgetAlertSettings();

  // Auto-hide mobile top bar on scroll down, show on scroll up
  const [topBarVisible, setTopBarVisible] = useState(true);
  const lastScrollY = useRef(0);
  const handleScroll = useCallback(() => {
    const y = window.scrollY;
    if (y < 10) {
      setTopBarVisible(true);
    } else if (y > lastScrollY.current + 5) {
      setTopBarVisible(false); // scrolling down
    } else if (y < lastScrollY.current - 5) {
      setTopBarVisible(true); // scrolling up
    }
    lastScrollY.current = y;
  }, []);

  useEffect(() => {
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [handleScroll]);

  const isRtl = i18n.language === "he";

  const qk = useQueryKeys();

  // Uncategorized-count badge — a dedicated count endpoint instead of
  // downloading the full transaction list to count client-side.
  const { data: uncategorizedData } = useQuery({
    queryKey: qk.transactions.uncategorizedCount(),
    queryFn: () =>
      transactionsApi.getUncategorizedCount().then((res) => res.data),
    staleTime: 5 * 60 * 1000,
  });
  const uncategorizedCount = uncategorizedData?.count ?? 0;

  const staleSourceCount = useStaleSourceCount();

  const getBadge = (path: string): number | null => {
    if (path === "/transactions" && uncategorizedCount > 0)
      return uncategorizedCount;
    if (path === "/data-sources" && staleSourceCount > 0)
      return staleSourceCount;
    return null;
  };

  const sectionBadge = (id: NavSectionId): number | null => {
    const total = NAV_SECTIONS.find((s) => s.id === id)!.items.reduce(
      (sum, item) => sum + (getBadge(item.path) ?? 0),
      0,
    );
    return total > 0 ? total : null;
  };

  const currentSection = sectionForPath(location.pathname);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `relative flex items-center gap-3 px-4 py-2.5 [@media(max-height:800px)]:py-1.5 rounded-lg transition-all ${
      isActive
        ? "bg-[var(--primary)] text-white"
        : "text-[var(--text-muted)] hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
    }`;

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`fixed start-0 top-0 h-screen bg-[var(--surface)] border-e border-[var(--surface-light)] transition-[width] duration-300 z-50 hidden md:flex md:flex-col ${
          sidebarOpen ? "w-64" : "w-20"
        }`}
      >
        <div className="h-16 shrink-0 flex items-center justify-between px-4 border-b border-[var(--surface-light)]">
          {sidebarOpen && (
            <span className="text-xl font-bold bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">
              {t("sidebar.logo")}
            </span>
          )}
          <button
            onClick={toggleSidebar}
            className="p-2 rounded-lg hover:bg-[var(--surface-light)] transition-colors"
          >
            {sidebarOpen
              ? (isRtl ? <ChevronRight size={20} /> : <ChevronLeft size={20} />)
              : (isRtl ? <ChevronLeft size={20} /> : <ChevronRight size={20} />)}
          </button>
        </div>

        <div className="shrink-0 px-4 pt-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title={sidebarOpen ? undefined : t("commandPalette.open")}
            aria-label={t("commandPalette.open")}
            className="flex w-full items-center gap-3 rounded-lg border border-[var(--surface-light)] px-4 py-2 text-sm text-[var(--text-muted)] transition-colors hover:border-[var(--primary)]/50 hover:text-[var(--text-default)]"
          >
            <Search size={16} className="shrink-0" />
            {sidebarOpen && (
              <>
                <span className="flex-1 text-start">{t("commandPalette.open")}</span>
                <kbd className="rounded border border-[var(--surface-light)] px-1.5 text-[10px]">Ctrl K</kbd>
              </>
            )}
          </button>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto scrollbar-auto-hide px-4 py-3 [@media(max-height:800px)]:py-2">
          {NAV_SECTIONS.map((section, index) => (
            <div
              key={section.id}
              data-testid={`nav-section-${section.id}`}
              className={
                index > 0
                  ? `mt-3 [@media(max-height:800px)]:mt-1.5 ${sidebarOpen ? "" : "border-t border-[var(--surface-light)] pt-3 [@media(max-height:800px)]:pt-1.5"}`
                  : ""
              }
            >
              {sidebarOpen && (
                <p className="px-4 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]/70">
                  {t(SECTION_LABEL_KEY[section.id])}
                </p>
              )}
              <div className="space-y-1 [@media(max-height:800px)]:space-y-0.5">
                {section.items.map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    title={sidebarOpen ? undefined : t(`sidebar.${item.key}`)}
                    onMouseEnter={() => handlePrefetch(item.path)}
                    onFocus={() => handlePrefetch(item.path)}
                    onPointerDown={() => handlePrefetch(item.path)}
                    className={linkClass}
                  >
                    <item.icon size={20} className="shrink-0" />
                    {sidebarOpen && <span>{t(`sidebar.${item.key}`)}</span>}
                    <Badge count={getBadge(item.path)} />
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div data-testid="sidebar-footer" className="shrink-0 p-4 [@media(max-height:800px)]:py-2 border-t border-[var(--surface-light)] space-y-1">
          {budgetAlertsEnabled && (
            <BudgetAlertsBell variant="sidebar" expanded={sidebarOpen} />
          )}
          <button
            onClick={() => setSettingsOpen(!settingsOpen)}
            className={`flex items-center gap-3 px-4 py-2.5 [@media(max-height:800px)]:py-1.5 rounded-lg transition-all w-full ${
              settingsOpen
                ? "bg-blue-500/10 text-[var(--primary)]"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
            }`}
          >
            <SettingsIcon size={20} />
            {sidebarOpen && <span className="text-sm font-medium">{t("settings.title")}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile top bar — the current section's pages, auto-hides on scroll */}
      <div
        data-testid="mobile-top-bar"
        className={`md:hidden fixed top-0 inset-x-0 h-10 bg-[var(--surface)]/95 backdrop-blur-md border-b border-[var(--surface-light)] z-40 flex items-center justify-between gap-2 px-3 transition-transform duration-200 ${topBarVisible ? "translate-y-0" : "-translate-y-full"}`}
      >
        {currentSection.items.length > 1 ? (
          <nav
            data-testid="mobile-section-tabs"
            aria-label={t(SECTION_LABEL_KEY[currentSection.id])}
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-none"
          >
            {currentSection.items.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                onPointerDown={() => handlePrefetch(item.path)}
                className={({ isActive }) =>
                  `relative shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                    isActive
                      ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                      : "text-[var(--text-muted)]"
                  }`
                }
              >
                {t(`sidebar.${item.key}`)}
              </NavLink>
            ))}
          </nav>
        ) : (
          <span className="text-sm font-bold bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">
            {t("sidebar.logo")}
          </span>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            onClick={() => setPaletteOpen(true)}
            aria-label={t("commandPalette.open")}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-default)] hover:bg-[var(--surface-light)] transition-colors"
          >
            <Search size={20} />
          </button>
          {budgetAlertsEnabled && <BudgetAlertsBell variant="compact" />}
          <button
            onClick={() => setSettingsOpen(true)}
            aria-label={t("settings.title")}
            className="p-1.5 -me-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-default)] hover:bg-[var(--surface-light)] transition-colors"
          >
            <SettingsIcon size={20} />
          </button>
        </div>
      </div>

      {/* Mobile bottom tab bar — one tab per section */}
      <nav
        data-testid="mobile-tab-bar"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 grid grid-cols-4 border-t border-[var(--surface-light)] bg-[var(--surface)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        {NAV_SECTIONS.map((section) => {
          const target = section.items[0].path;
          const isActive = section.id === currentSection.id;
          return (
            <Link
              key={section.id}
              to={target}
              onPointerDown={() => handlePrefetch(target)}
              aria-current={isActive ? "page" : undefined}
              className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                isActive ? "text-[var(--primary)]" : "text-[var(--text-muted)]"
              }`}
            >
              <span className="relative">
                <section.icon size={20} />
                <Badge count={sectionBadge(section.id)} />
              </span>
              {t(SECTION_LABEL_KEY[section.id])}
            </Link>
          );
        })}
      </nav>

      <SettingsPopup
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
