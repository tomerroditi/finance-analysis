import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PageScrollEdges } from "./PageScrollEdges";

function stubPhone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("PageScrollEdges", () => {
  const originalFromPoint = document.elementFromPoint;

  beforeEach(() => {
    // A list 23px in from the left of a 390px screen and 40px from the right.
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { left: 23, right: 350, top: 0, bottom: 500, width: 327, height: 500 } as DOMRect,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.elementFromPoint = originalFromPoint;
  });

  it("reaches 60px in from each side of the screen, whatever the list's own inset", () => {
    stubPhone(true);
    render(<PageScrollEdges />);

    expect(screen.getByTestId("page-scroll-edge-left")).toHaveStyle({ width: "37px" });
    expect(screen.getByTestId("page-scroll-edge-right")).toHaveStyle({ width: "20px" });
  });

  it("renders nothing off a touch phone", () => {
    stubPhone(false);
    render(<PageScrollEdges />);

    expect(screen.queryByTestId("page-scroll-edge-left")).toBeNull();
  });

  it("hands a tap to what it covers, once, and focuses a field", () => {
    stubPhone(true);
    const onRowClick = vi.fn();
    const onHostClick = vi.fn();
    render(
      <div onClick={onHostClick}>
        <input aria-label="note" onClick={onRowClick} />
        <PageScrollEdges />
      </div>,
    );
    const field = screen.getByLabelText("note");
    document.elementFromPoint = () => field;

    fireEvent.click(screen.getByTestId("page-scroll-edge-left"));

    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onHostClick).toHaveBeenCalledTimes(1);
    expect(field).toHaveFocus();
  });
});
