import { describe, it, expect, beforeEach } from "vitest";
import { useAppStore } from "./appStore";

describe("appStore", () => {
  beforeEach(() => {
    // Reset store to initial state between tests
    useAppStore.setState({
      sidebarOpen: true,
      selectedService: "all",
    });
  });

  describe("sidebar", () => {
    it("starts open", () => {
      expect(useAppStore.getState().sidebarOpen).toBe(true);
    });

    it("toggles closed then open", () => {
      useAppStore.getState().toggleSidebar();
      expect(useAppStore.getState().sidebarOpen).toBe(false);

      useAppStore.getState().toggleSidebar();
      expect(useAppStore.getState().sidebarOpen).toBe(true);
    });
  });

  describe("service filter", () => {
    it("defaults to all", () => {
      expect(useAppStore.getState().selectedService).toBe("all");
    });

    it("sets service filter", () => {
      useAppStore.getState().setSelectedService("credit_cards");
      expect(useAppStore.getState().selectedService).toBe("credit_cards");
    });
  });
});
