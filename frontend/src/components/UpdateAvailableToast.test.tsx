import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../i18n";
import { useUpdateCheck } from "../hooks/useUpdateCheck";
import { UpdateAvailableToast } from "./UpdateAvailableToast";

vi.mock("../hooks/useUpdateCheck", () => ({ useUpdateCheck: vi.fn() }));

function release(latest: string) {
  vi.mocked(useUpdateCheck).mockReturnValue({
    data: { latest, is_outdated: true, asset_url: null, html_url: "https://example.com" },
  } as unknown as ReturnType<typeof useUpdateCheck>);
}

describe("UpdateAvailableToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it("says nothing more of a dismissed version, and still announces the next", () => {
    release("9.0.0");
    const { rerender } = render(<UpdateAvailableToast />);
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole("status")).toHaveTextContent("9.0.0");

    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // The page was left open and the next check found a newer release.
    release("9.1.0");
    rerender(<UpdateAvailableToast />);
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole("status")).toHaveTextContent("9.1.0");
  });
});
