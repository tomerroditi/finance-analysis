import { type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { DemoModeProvider } from "../context/DemoModeContext";
import { createTestQueryClient } from "../test-utils";
import { useBudgetAlertDismissals } from "./useBudgetAlertDismissals";

const KEY = "fa.budgetAlertsDismissed.real.2026-3";
const client = createTestQueryClient();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>
    <DemoModeProvider initialDemoMode={false}>{children}</DemoModeProvider>
  </QueryClientProvider>
);

describe("useBudgetAlertDismissals", () => {
  it("keeps what another tab dismissed when this one dismisses too", () => {
    const { result } = renderHook(() => useBudgetAlertDismissals(2026, 3), { wrapper });
    expect(result.current.isDismissed(1)).toBe(false);

    act(() => {
      localStorage.setItem(KEY, "[1]");
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    });
    expect(result.current.isDismissed(1)).toBe(true);

    act(() => result.current.dismiss(2));
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([1, 2]);
  });
});
