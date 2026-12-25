import { create } from "zustand";

interface AppState {
  // Sidebar state
  sidebarOpen: boolean;
  toggleSidebar: () => void;

  // The command palette, opened from the navigation and the keyboard
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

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

  // Service filter
  selectedService: "all",
  setSelectedService: (service) => set({ selectedService: service }),
}));
