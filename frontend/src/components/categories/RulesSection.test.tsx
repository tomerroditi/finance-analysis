import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RulesSection } from "./RulesSection";
import { taggingApi, testingApi, type TaggingRule } from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";

/**
 * Deleting a tagging rule untags nothing, so the rule list is all it
 * changes: the row goes on click and comes back if the server refuses.
 */

vi.mock("../../context/DialogContext", () => ({
  useConfirm: () => async () => true,
  useNotify: () => ({ error: vi.fn(), info: vi.fn() }),
}));

const rule = (id: number, name: string): TaggingRule => ({
  id,
  name,
  category: "Food",
  tag: name,
  conditions: { type: "CONDITION", field: "description", operator: "contains", value: `${name} LTD` },
});

async function openManager() {
  vi.spyOn(taggingApi, "getRules").mockResolvedValue({
    data: [rule(1, "Supermarket"), rule(2, "Bakery")],
  } as Awaited<ReturnType<typeof taggingApi.getRules>>);
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DemoModeProvider>
        <RulesSection />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("2 rules"));
  await screen.findByText("Bakery");
}

/** Pick an entry from the "More actions" menu of the nth rule (Bakery first). */
function chooseAction(index: number, name: string) {
  fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[index]);
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

describe("RulesSection list", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("names a category once, and finds a rule by what it matches", async () => {
    await openManager();
    expect(screen.getAllByText("Food")).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Search rules"), { target: { value: "bakery ltd" } });

    expect(screen.getByText("Bakery")).toBeInTheDocument();
    expect(screen.queryByText("Supermarket")).toBeNull();
  });
});

describe("RulesSection delete", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("drops the rule before the server answers", async () => {
    vi.spyOn(taggingApi, "deleteRule").mockReturnValue(new Promise(() => {}));
    await openManager();

    chooseAction(0, "Delete");

    await waitFor(() => expect(screen.queryByText("Bakery")).toBeNull());
    expect(screen.getByText("Supermarket")).toBeInTheDocument();
  });

  it("puts the rule back when the delete fails", async () => {
    vi.spyOn(taggingApi, "deleteRule").mockRejectedValue(new Error("boom"));
    await openManager();

    chooseAction(0, "Delete");

    await waitFor(() => expect(taggingApi.deleteRule).toHaveBeenCalledWith(2));
    expect(await screen.findByText("Bakery")).toBeInTheDocument();
  });
});

describe("RulesSection dialog", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("takes the focus, and closes on Escape but not under the rule editor", async () => {
    await openManager();
    const manager = screen.getByRole("dialog", { name: "Auto-tagging rules" });
    expect(manager).toHaveFocus();

    fireEvent.click(screen.getAllByTestId("rule-open")[0]);
    expect(await screen.findByRole("dialog", { name: "Edit rule" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Edit rule" })).toBeNull();
    expect(manager).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(manager).not.toBeInTheDocument();
  });
});

describe("RulesSection apply", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("spins the applied rule's menu alone, and sends the apply once", async () => {
    const apply = vi.spyOn(taggingApi, "applyRule").mockReturnValue(new Promise(() => {}));
    await openManager();
    const [first, second] = screen.getAllByRole("button", { name: "More actions" });

    chooseAction(0, "Apply rule");
    await waitFor(() => expect(first).toHaveAttribute("aria-busy", "true"));
    fireEvent.click(first);

    expect(second).toBeEnabled();
    expect(apply).toHaveBeenCalledOnce();
  });

  const failure = "Failed to apply rules";

  async function failToApply() {
    vi.spyOn(taggingApi, "applyRules").mockRejectedValueOnce(new Error("boom"));
    await openManager();
    fireEvent.click(screen.getByRole("button", { name: "Apply rules" }));
    expect(await screen.findByText(failure)).toBeInTheDocument();
  }

  it("takes the old error down as soon as the user tries again", async () => {
    await failToApply();
    vi.mocked(taggingApi.applyRules).mockReturnValue(new Promise(() => {}));

    fireEvent.click(screen.getByRole("button", { name: "Apply rules" }));

    await waitFor(() => expect(screen.queryByText(failure)).toBeNull());
  });

  it("does not greet the user with it on the next open", async () => {
    await failToApply();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByText("2 rules"));

    expect(await screen.findByText("Bakery")).toBeInTheDocument();
    expect(screen.queryByText(failure)).toBeNull();
  });
});
