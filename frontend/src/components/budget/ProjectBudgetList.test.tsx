import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils";
import { ProjectBudgetList } from "./ProjectBudgetList";
import type { Transaction } from "../../types/transaction";

/**
 * What a project spent that no tag rule covers is worked out in the browser,
 * from the rows of its "all tags" rule. It has to agree with the figures the
 * server sends for every other line of the same project.
 */
const row = (extra: Partial<Transaction>): Transaction => ({
  source: "bank_transactions",
  date: "2026-05-04",
  amount: -100,
  category: "Renovation",
  ...extra,
});

function renderList(all: Transaction[], paint: Transaction[] = []) {
  const item = (id: number, name: string, tags: string[], data: Transaction[]) => ({
    rule: { id, name, category: "Renovation", amount: 1000, tags },
    current_amount: 0,
    data,
    allow_edit: true,
    allow_delete: false,
  });
  renderWithProviders(
    <ProjectBudgetList
      projectDetails={{
        name: "Renovation",
        rules: [item(1, "Total", ["all_tags"], all), item(2, "Paint", ["Paint"], paint)],
        total_spent: 0,
      }}
      monthKeys={["2026-05"]}
      expandedRuleId={null}
      toggleExpand={vi.fn()}
      includeSplitParents
      onIncludeSplitParentsChange={vi.fn()}
      onEditTagRule={vi.fn()}
    />,
  );
}

/** The figure on the "not covered by a tag" line, the last of the ledger. */
const uncoveredFigure = () => screen.getAllByTestId("ledger-figures").at(-1)!;

describe("ProjectBudgetList uncovered spending", () => {
  it("counts a refunded purchase for what it cost in the end", () => {
    renderList([
      row({ unique_id: "1", amount: -500, net_amount: -120 }),
      row({ unique_id: "2", amount: -30 }),
    ]);

    expect(uncoveredFigure()).toHaveTextContent("150");
  });

  it("counts a split purchase once, by its parts, when its parent is listed too", () => {
    const part = (id: number, amount: number) =>
      row({
        unique_id: `split_${id}`,
        split_id: id,
        type: "split_child",
        parent_unique_id: 1,
        amount,
      });
    renderList([
      row({ unique_id: "1", amount: -300, type: "split_parent" }),
      part(8, -200),
      part(9, -100),
    ]);

    expect(uncoveredFigure()).toHaveTextContent("300");
  });

  it("does not take a card purchase as covered by a bank one with the same number", () => {
    const bank = row({ unique_id: "5", amount: -40, tag: "Paint" });
    renderList(
      [bank, row({ unique_id: "5", source: "credit_card_transactions", amount: -65 })],
      [bank],
    );

    expect(screen.getAllByText("Uncategorized spending").length).toBeGreaterThan(0);
    expect(uncoveredFigure()).toHaveTextContent("65");
  });
});
