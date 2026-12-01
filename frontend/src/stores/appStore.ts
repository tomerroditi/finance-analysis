import { create } from "zustand";

interface AppState {
  // Sidebar state
  sidebarOpen: boolean;
  toggleSidebar: () => void;

  // Overlays opened from more than one place (navigation, command palette)
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  // Selected filters
  selectedYear: number;
  selectedMonth: number;
  setSelectedYear: (year: number) => void;
  setSelectedMonth: (month: number) => void;

  // Active service filter for transactions
  selectedService: "all" | "credit_cards" | "banks" | "cash" | "manual_investments" | "refunds";
  setSelectedService: (
    service: "all" | "credit_cards" | "banks" | "cash" | "manual_investments" | "refunds",
  ) => void;
}

export const useAppStore = create<AppState>((set) => ({
  // Sidebar
  sidebarOpen: true,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),

  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  paletteOpen: false,
  setPaletteOpen: (open) => set({ paletteOpen: open }),

  // Filters - default to current month/year
  selectedYear: new Date().getFullYear(),
  selectedMonth: new Date().getMonth() + 1,
  setSelectedYear: (year) => set({ selectedYear: year }),
  setSelectedMonth: (month) => set({ selectedMonth: month }),

  // Service filter
  selectedService: "all",
  setSelectedService: (service) => set({ selectedService: service }),
}));
