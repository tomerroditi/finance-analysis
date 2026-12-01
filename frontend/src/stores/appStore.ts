import { create } from "zustand";

interface AppState {
  // Sidebar state
  sidebarOpen: boolean;
  toggleSidebar: () => void;

  // The command palette, opened from the navigation and the keyboard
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
