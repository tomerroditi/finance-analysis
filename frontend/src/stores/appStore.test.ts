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

  it("starts with the sidebar open, over every service", () => {
    // Not `getState()`, which would only read back what `beforeEach` set.
    expect(useAppStore.getInitialState()).toMatchObject({
      sidebarOpen: true,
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

  describe("service filter", () => {
    it("sets service filter", () => {
      useAppStore.getState().setSelectedService("credit_cards");
      expect(useAppStore.getState().selectedService).toBe("credit_cards");
    });
  });
});
