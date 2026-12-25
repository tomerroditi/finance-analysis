import { describe, it, expect, beforeEach } from "vitest";
import { useAppStore } from "./appStore";

describe("appStore", () => {
  beforeEach(() => {
    // Reset store to initial state between tests
    useAppStore.setState({
      sidebarOpen: true,
      selectedYear: new Date().getFullYear(),
      selectedMonth: new Date().getMonth() + 1,
      selectedService: "all",
    });
  });

  it("starts with the sidebar open, on this month, over every service", () => {
    const now = new Date();
    // Not `getState()`, which would only read back what `beforeEach` set.
    expect(useAppStore.getInitialState()).toMatchObject({
      sidebarOpen: true,
      selectedYear: now.getFullYear(),
      selectedMonth: now.getMonth() + 1,
      selectedService: "all",
    });
  });

  describe("sidebar", () => {
    it("toggles closed then open", () => {
      useAppStore.getState().toggleSidebar();
      expect(useAppStore.getState().sidebarOpen).toBe(false);

      useAppStore.getState().toggleSidebar();
      expect(useAppStore.getState().sidebarOpen).toBe(true);
    });
  });

  describe("year/month selection", () => {
    it("sets year", () => {
      useAppStore.getState().setSelectedYear(2025);
      expect(useAppStore.getState().selectedYear).toBe(2025);
    });

    it("sets month", () => {
      useAppStore.getState().setSelectedMonth(6);
      expect(useAppStore.getState().selectedMonth).toBe(6);
    });
  });

  describe("service filter", () => {
    it("sets service filter", () => {
      useAppStore.getState().setSelectedService("credit_cards");
      expect(useAppStore.getState().selectedService).toBe("credit_cards");
    });
  });
});
