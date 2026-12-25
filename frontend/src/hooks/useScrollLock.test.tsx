import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useScrollLock } from "./useScrollLock";

const locked = () => document.body.classList.contains("modal-open");

describe("useScrollLock", () => {
  it("holds the page until the last overlay closes, then returns to its place", () => {
    const scrollY = vi.spyOn(window, "scrollY", "get").mockReturnValue(420);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

    const outer = renderHook(({ open }) => useScrollLock(open), { initialProps: { open: true } });
    // The locked page sits at 0 while its place is held by `--scroll-y`.
    scrollY.mockReturnValue(0);
    const inner = renderHook(({ open }) => useScrollLock(open), { initialProps: { open: true } });

    inner.rerender({ open: false });
    expect(locked()).toBe(true);
    expect(document.body.style.getPropertyValue("--scroll-y")).toBe("-420px");
    expect(scrollTo).not.toHaveBeenCalled();

    outer.rerender({ open: false });
    expect(locked()).toBe(false);
    expect(document.body.style.getPropertyValue("--scroll-y")).toBe("");
    expect(scrollTo).toHaveBeenCalledWith(0, 420);
  });

  it("lets go when an open overlay is unmounted", () => {
    const { unmount } = renderHook(() => useScrollLock(true));
    expect(locked()).toBe(true);

    unmount();
    expect(locked()).toBe(false);
  });
});
