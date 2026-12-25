import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ResizableSplitPane } from "./ResizableSplitPane";

describe("ResizableSplitPane", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 100,
      right: 1100,
      width: 1000,
      top: 0,
      bottom: 500,
      height: 500,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });
  });

  /** Drag the divider to `clientX` and return the first pane's width. */
  function dragTo(clientX: number, direction: "ltr" | "rtl"): string {
    const { container } = render(
      <div style={{ direction }}>
        <ResizableSplitPane left={<p>rule</p>} right={<p>matches</p>} />
      </div>,
    );
    fireEvent.mouseDown(container.querySelector(".cursor-col-resize")!);
    fireEvent.mouseMove(window, { clientX });
    fireEvent.mouseUp(window);
    return screen.getByText("rule").parentElement!.style.width;
  }

  it("gives the first pane the space up to the pointer", () => {
    expect(dragTo(400, "ltr")).toBe("30%");
  });

  it("measures from the right edge when the page reads right to left", () => {
    expect(dragTo(800, "rtl")).toBe("30%");
  });

  it("remembers the width it was left at", () => {
    dragTo(400, "ltr");
    expect(localStorage.getItem("split-pane-width")).toBe("30");
  });
});
