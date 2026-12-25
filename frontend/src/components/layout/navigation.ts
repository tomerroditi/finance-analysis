import {
  LayoutDashboard,
  Receipt,
  Wallet,
  Tags,
  Undo2,
  TrendingUp,
  Database,
  PiggyBank,
  Landmark,
  Sunset,
  Workflow,
  Scale,
  Settings,
  Sun,
  Gem,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  path: string;
  icon: LucideIcon;
  /** Key under `sidebar.` in the locale files. */
  key: string;
}

export type NavSectionId = "today" | "spending" | "wealth" | "setup";

export interface NavSection {
  id: NavSectionId;
  icon: LucideIcon;
  items: NavItem[];
}

/**
 * The app's pages, grouped by the job they do: what needs me today, where
 * the money goes, what I own and owe, and how the data gets in. The desktop
 * sidebar lists every page under its section; the phone shows one bottom tab
 * per section and the section's pages across the top bar.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    id: "today",
    icon: Sun,
    items: [{ path: "/", icon: LayoutDashboard, key: "dashboard" }],
  },
  {
    id: "spending",
    icon: Receipt,
    items: [
      { path: "/transactions", icon: Receipt, key: "transactions" },
      { path: "/refunds", icon: Undo2, key: "refunds" },
      { path: "/budget", icon: Wallet, key: "budget" },
      { path: "/categories", icon: Tags, key: "categories" },
    ],
  },
  {
    id: "wealth",
    icon: Gem,
    items: [
      { path: "/wealth", icon: Scale, key: "wealthOverview" },
      { path: "/investments", icon: TrendingUp, key: "investments" },
      { path: "/insurances", icon: PiggyBank, key: "insurance" },
      { path: "/liabilities", icon: Landmark, key: "liabilities" },
      { path: "/early-retirement", icon: Sunset, key: "earlyRetirement" },
    ],
  },
  {
    id: "setup",
    icon: SlidersHorizontal,
    items: [
      { path: "/data-sources", icon: Database, key: "dataSources" },
      { path: "/data-flow", icon: Workflow, key: "dataFlow" },
      { path: "/settings", icon: Settings, key: "settings" },
    ],
  },
];

/**
 * The section a path belongs to — the dashboard's when nothing matches.
 *
 * @param pathname - The current location's pathname.
 */
export function sectionForPath(pathname: string): NavSection {
  return (
    NAV_SECTIONS.find((section) =>
      section.items.some((item) => item.path === pathname),
    ) ?? NAV_SECTIONS[0]
  );
}
