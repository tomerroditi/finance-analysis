import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useLatestRequest } from "./useLatestRequest";

describe("useLatestRequest", () => {
  it("answers yes only for the request started last", () => {
    const { result } = renderHook(() => useLatestRequest());

    const first = result.current();
    expect(first()).toBe(true);

    const second = result.current();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it("keeps counting across renders", () => {
    const { result, rerender } = renderHook(() => useLatestRequest());
    const first = result.current();
    rerender();
    result.current();
    expect(first()).toBe(false);
  });
});
