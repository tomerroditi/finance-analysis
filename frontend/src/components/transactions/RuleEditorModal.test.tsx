import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "../../mocks/server";
import type { ConditionNode } from "../../services/api";
import { renderWithProviders } from "../../test-utils";
import { RuleEditorModal } from "./RuleEditorModal";

const row = (source: string, description: string) => ({
  unique_id: 5,
  source,
  description,
  amount: -20,
  date: "2026-03-10",
});

describe("RuleEditorModal", () => {
  let previewed: ConditionNode[];

  beforeEach(() => {
    previewed = [];
    server.use(
      http.post("/api/tagging-rules/rules/preview", async ({ request }) => {
        previewed.push(((await request.json()) as { conditions: ConditionNode }).conditions);
        return HttpResponse.json({
          matches: [row("bank_transactions", "RENT"), row("credit_card_transactions", "CAFE")],
          count: 2,
        });
      }),
    );
  });

  const amountRule = (operator: "gt" | "between", value: unknown): ConditionNode =>
    ({
      type: "OR",
      subconditions: [{ type: "CONDITION", field: "amount", operator, value }],
    }) as ConditionNode;

  const open = (conditions: ConditionNode) =>
    renderWithProviders(<RuleEditorModal isOpen onClose={() => {}} prefill={{ conditions }} />);

  it("previews an amount compared with zero", async () => {
    open(amountRule("gt", 0));
    await waitFor(() => expect(previewed).toHaveLength(1));
    expect((await screen.findAllByText("CAFE")).length).toBeGreaterThan(0);
  });

  it("asks for no preview until a range has both its ends", async () => {
    const user = userEvent.setup();
    open(amountRule("between", ["", ""]));
    // Longer than the editor waits before it asks.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(previewed).toEqual([]);

    const [min] = screen.getAllByPlaceholderText("Min");
    const [max] = screen.getAllByPlaceholderText("Max");
    await user.type(min, "10");
    await user.type(max, "20");
    await waitFor(() => expect(previewed.at(-1)).toEqual(amountRule("between", [10, 20])));
  });

  it("lists a bank row and a card row that share an id as two rows", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    open(amountRule("gt", 5));
    await screen.findAllByText("CAFE");
    expect(screen.getAllByText("RENT").length).toBe(screen.getAllByText("CAFE").length);
    const warnings = consoleError.mock.calls.map((args) => String(args[0]));
    consoleError.mockRestore();
    expect(warnings.filter((text) => text.includes("same key"))).toEqual([]);
  });

  it("keeps showing a category just created in the picker", async () => {
    const user = userEvent.setup();
    open(amountRule("gt", 0));
    const [picker] = await screen.findAllByRole("button", { name: /^Category/ });
    await user.click(picker);
    await user.click(await screen.findByRole("button", { name: "Create new" }));
    await user.type(screen.getByPlaceholderText("Enter name..."), "Hobbies{Enter}");

    await waitFor(() => expect(picker).toHaveTextContent("Hobbies"));
  });
});
