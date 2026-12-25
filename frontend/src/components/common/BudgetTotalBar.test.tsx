import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BudgetTotalBar } from "./BudgetTotalBar";

function fill(container: HTMLElement) {
  return container.querySelector('[data-testid="budget-total-bar-fill"]')!;
}

describe("BudgetTotalBar", () => {
  it("renders spent out of total with the remaining pill", () => {
    render(<BudgetTotalBar spent={66} total={12000} />);
    expect(screen.getByText(/66/)).toBeInTheDocument();
    expect(screen.getByText(/12,000/)).toBeInTheDocument();
    expect(screen.getByText(/11,934.*remaining/)).toBeInTheDocument();
  });

  it("prints one shekel sign on the line, carried by the ceiling", () => {
    // Spent, ceiling and remainder are plainly the same currency; three signs
    // across them is decoration. The envelope rows under this bar read the
    // same way.
    const { container } = render(
      <BudgetTotalBar spent={11185} total={28000} />,
    );
    const line = container.querySelector('[data-testid="budget-total-bar"]')!;
    expect(line.textContent!.match(/\u20aa/g)).toHaveLength(1);
    expect(line.textContent).toMatch(/28,000\s*\u20aa/);
    expect(line.textContent).toMatch(/11,185/);
    expect(line.textContent).toMatch(/16,815.*remaining/);
  });

  it("is emerald and proportionally filled while comfortably under budget", () => {
    const { container } = render(<BudgetTotalBar spent={250} total={1000} />);
    expect(fill(container).className).toContain("bg-emerald-500");
    expect(fill(container).getAttribute("style")).toContain("width: 25%");
  });

  it("turns amber past 90% without being over", () => {
    const { container } = render(<BudgetTotalBar spent={950} total={1000} />);
    expect(fill(container).className).toContain("bg-amber-500");
  });

  it("turns rose and reports the overage once spend exceeds the total", () => {
    const { container } = render(<BudgetTotalBar spent={1200} total={1000} />);
    expect(fill(container).className).toContain("bg-rose-500");
    expect(screen.getByText(/200.*over/)).toBeInTheDocument();
  });

  it("caps the bar at 100% so an overspend cannot overflow its track", () => {
    const { container } = render(<BudgetTotalBar spent={5000} total={1000} />);
    expect(fill(container).getAttribute("style")).toContain("width: 100%");
  });

  // Regression: a zero budget with spend against it used to render a full
  // emerald bar, reading as healthy when nothing was budgeted at all.
  it("treats spend against a zero budget as fully over", () => {
    const { container } = render(<BudgetTotalBar spent={80} total={0} />);
    expect(fill(container).className).toContain("bg-rose-500");
    expect(fill(container).getAttribute("style")).toContain("width: 100%");
    expect(screen.getByText(/80.*over/)).toBeInTheDocument();
  });

  it("shows an empty bar and no pill when nothing is budgeted or spent", () => {
    const { container } = render(<BudgetTotalBar spent={0} total={0} />);
    expect(fill(container).getAttribute("style")).toContain("width: 0%");
    expect(screen.queryByText(/remaining|over/)).not.toBeInTheDocument();
  });

  it("clamps a negative spend (net refund) to zero", () => {
    const { container } = render(<BudgetTotalBar spent={-40} total={1000} />);
    expect(fill(container).getAttribute("style")).toContain("width: 0%");
    expect(fill(container).className).toContain("bg-emerald-500");
  });

  describe("remaining below the bar", () => {
    it("says what is left under the bar, worded like a rule card, with no pill", () => {
      const { container } = render(
        <BudgetTotalBar spent={15544} total={28000} remainingBelow />,
      );
      const below = screen.getByTestId("budget-total-remaining");
      expect(below.textContent).toMatch(/12,456\s*\u20aa\W* remaining/);
      // The figures line no longer carries the pill.
      const pill = container.querySelector(".rounded-full.px-2");
      expect(pill).toBeNull();
    });

    it("says how far over once spending passes the total", () => {
      render(<BudgetTotalBar spent={1200} total={1000} remainingBelow />);
      expect(screen.getByTestId("budget-total-remaining").textContent).toMatch(
        /200\s*\u20aa\W* over/,
      );
    });

    it("carries an aside on the figures line and a control at the end of the line below", () => {
      render(
        <BudgetTotalBar
          spent={10}
          total={100}
          remainingBelow
          figureAside={<span>5 days left</span>}
          belowEnd={<button type="button">Edit</button>}
        />,
      );
      const below = screen.getByTestId("budget-total-remaining").parentElement!;
      expect(below.querySelector("button")?.textContent).toBe("Edit");
      expect(screen.getByText("5 days left")).toBeInTheDocument();
    });
  });
});
