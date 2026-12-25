import { act, renderHook } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import {
  cardSize,
  normalize,
  DASHBOARD_CARDS,
  isBetaCard,
  useDashboardLayout,
} from "./useDashboardLayout";

describe("cardSize", () => {
  it("returns 'half' for the compact cards", () => {
    expect(cardSize("budget")).toBe("half");
    expect(cardSize("recent")).toBe("half");
    expect(cardSize("heatmap")).toBe("half");
  });

  it("returns 'full' for the chart cards", () => {
    expect(cardSize("income_expenses")).toBe("full");
    expect(cardSize("net_worth")).toBe("full");
  });

  it("every declared card has a size", () => {
    for (const card of DASHBOARD_CARDS) {
      expect(cardSize(card.id)).toMatch(/^(half|full)$/);
    }
  });
});

describe("default visibility", () => {
  it("ships income_expenses + net_worth visible", () => {
    const { order } = normalize({});
    expect(order).toContain("income_expenses");
    expect(order).toContain("net_worth");
  });

  it("drops the retired Cash Flow (Sankey) card from a stored layout", () => {
    const { order, hidden } = normalize({ v: 5, order: ["budget", "cash_flow"], hidden: ["cash_flow"] });
    expect(order).not.toContain("cash_flow");
    expect(hidden).not.toContain("cash_flow");
  });

  it("ships the retirement card hidden, full-width, and not beta", () => {
    const { order, hidden } = normalize({});
    expect(order).not.toContain("retirement");
    expect(hidden).toContain("retirement");
    expect(cardSize("retirement")).toBe("full");
    expect(isBetaCard("retirement")).toBe(false);
  });

  it("moves the retirement card to hidden for existing stored layouts that never saw it", () => {
    const { order, hidden } = normalize({ v: 3, order: ["budget", "recent"], hidden: [] });
    expect(order).not.toContain("retirement");
    expect(hidden).toContain("retirement");
  });
});

describe("v3 -> v4 graduation of the recurring card out of beta", () => {
  it("ships it visible and unbadged on a fresh layout", () => {
    const { order, hidden } = normalize({});
    expect(order).toContain("recurring");
    expect(hidden).not.toContain("recurring");
    expect(isBetaCard("recurring")).toBe(false);
  });

  it("un-hides it for a stored layout that hid it under the beta policy", () => {
    const { order, hidden } = normalize({
      v: 3,
      order: ["budget", "recent"],
      hidden: ["recurring", "forecast"],
    });
    expect(order).toContain("recurring");
    expect(hidden).not.toContain("recurring");
    // The other beta cards are untouched — only this one graduated.
    expect(hidden).toContain("forecast");
  });

  it("leaves a v4 layout that hides it alone", () => {
    const { order, hidden } = normalize({
      v: 4,
      order: ["budget"],
      hidden: ["recurring"],
    });
    expect(hidden).toContain("recurring");
    expect(order).not.toContain("recurring");
  });
});

describe("v4 -> v5 graduation of the savings-goals card out of beta", () => {
  it("ships it visible and unbadged on a fresh layout", () => {
    const { order, hidden } = normalize({});
    expect(order).toContain("goals");
    expect(hidden).not.toContain("goals");
    expect(isBetaCard("goals")).toBe(false);
  });

  it("un-hides it for a stored layout that hid it under the beta policy", () => {
    const { order, hidden } = normalize({
      v: 4,
      order: ["budget", "recent"],
      hidden: ["goals", "forecast"],
    });
    expect(order).toContain("goals");
    expect(hidden).not.toContain("goals");
    // Only this card graduated; the remaining beta cards stay hidden.
    expect(hidden).toContain("forecast");
  });

  it("leaves a v5 layout that hides it alone", () => {
    const { order, hidden } = normalize({
      v: 5,
      order: ["budget"],
      hidden: ["goals"],
    });
    expect(hidden).toContain("goals");
    expect(order).not.toContain("goals");
  });
});

describe("v2 -> v3 migration of the old 'charts' card", () => {
  it("replaces a VISIBLE charts card with income_expenses + net_worth, hiding the rest", () => {
    const { order, hidden } = normalize({ v: 2, order: ["budget", "charts", "recent"], hidden: [] });
    expect(order).toContain("income_expenses");
    expect(order).toContain("net_worth");
    expect(order).not.toContain("charts");
    // "cash_flow" and "category" were cards when v3 shipped; both are
    // dropped as unknown ids now.
    expect(hidden).not.toContain("cash_flow");
    expect(hidden).not.toContain("category");
    expect(order).toContain("budget");
    expect(order).toContain("recent");
  });

  it("keeps the new chart cards hidden when charts was hidden", () => {
    const { order, hidden } = normalize({ v: 2, order: ["budget", "recent"], hidden: ["charts"] });
    expect(hidden).toEqual(expect.arrayContaining(["income_expenses", "net_worth"]));
    expect(order).not.toContain("income_expenses");
    expect(order).not.toContain("charts");
  });
});

describe("two tabs open", () => {
  it("adds to the layout another tab stored instead of undoing it", () => {
    const { result } = renderHook(() => useDashboardLayout());
    const reordered = [...result.current.layout.order].reverse();

    act(() => {
      localStorage.setItem(
        "fa.dashboard.layout",
        JSON.stringify({ v: 5, order: reordered, hidden: result.current.layout.hidden }),
      );
      window.dispatchEvent(new StorageEvent("storage", { key: "fa.dashboard.layout" }));
    });
    expect(result.current.layout.order).toEqual(reordered);

    act(() => result.current.toggleHidden(reordered[0]));
    expect(result.current.layout.order).toEqual(reordered.slice(1));
  });
});
