import { describe, it, expect } from "vitest";
import { useState } from "react";
import { screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { RuleBuilder } from "./RuleBuilder";
import type { ConditionNode } from "../../services/api";

function StatefulRuleBuilder({ initial }: { initial: ConditionNode }) {
    const [node, setNode] = useState<ConditionNode>(initial);
    return (
        <>
            <RuleBuilder value={node} onChange={setNode} />
            <div data-testid="captured-value">{JSON.stringify(node.value)}</div>
        </>
    );
}

describe("RuleBuilder amount input", () => {
    it("captures a negative number typed into the amount value input", async () => {
        const user = userEvent.setup();
        const initial: ConditionNode = {
            type: "CONDITION",
            field: "amount",
            operator: "lt",
            value: "",
        };

        renderWithProviders(<StatefulRuleBuilder initial={initial} />);

        const valueInput = screen.getByPlaceholderText("Value");
        await user.type(valueInput, "-100");

        expect(screen.getByTestId("captured-value").textContent).toBe("-100");
    });

    it("captures a negative number typed into the 'between' min input", async () => {
        const user = userEvent.setup();
        const initial: ConditionNode = {
            type: "CONDITION",
            field: "amount",
            operator: "between",
            value: ["", ""],
        };

        renderWithProviders(<StatefulRuleBuilder initial={initial} />);

        const minInput = screen.getByPlaceholderText("Min");
        await user.type(minInput, "-50");

        expect(screen.getByTestId("captured-value").textContent).toBe('[-50,""]');
    });

    it("captures a positive number typed into the amount value input", async () => {
        const user = userEvent.setup();
        const initial: ConditionNode = {
            type: "CONDITION",
            field: "amount",
            operator: "gt",
            value: "",
        };

        renderWithProviders(<StatefulRuleBuilder initial={initial} />);

        const valueInput = screen.getByPlaceholderText("Value");
        await user.type(valueInput, "250");

        expect(screen.getByTestId("captured-value").textContent).toBe("250");
    });

    it("captures a decimal number typed into the amount value input", async () => {
        const user = userEvent.setup();
        const initial: ConditionNode = {
            type: "CONDITION",
            field: "amount",
            operator: "gt",
            value: "",
        };

        renderWithProviders(<StatefulRuleBuilder initial={initial} />);

        const valueInput = screen.getByPlaceholderText("Value");
        await user.type(valueInput, "-12.5");

        expect(screen.getByTestId("captured-value").textContent).toBe("-12.5");
    });

    it("uses a text input that preserves a lone '-' character during typing", () => {
        const initial: ConditionNode = {
            type: "CONDITION",
            field: "amount",
            operator: "lt",
            value: "",
        };

        renderWithProviders(<StatefulRuleBuilder initial={initial} />);

        const valueInput = screen.getByPlaceholderText("Value") as HTMLInputElement;
        expect(valueInput.type).toBe("text");
        expect(valueInput.inputMode).toBe("decimal");

        fireEvent.input(valueInput, { target: { value: "-" } });
        expect(valueInput.value).toBe("-");
    });
});

describe("RuleBuilder sign toggle", () => {
    const amountNode = (value: ConditionNode["value"], operator: ConditionNode["operator"] = "lte"): ConditionNode => ({
        type: "CONDITION",
        field: "amount",
        operator,
        value,
    });

    it("makes a typed amount negative without a minus key", async () => {
        const user = userEvent.setup();
        renderWithProviders(<StatefulRuleBuilder initial={amountNode("")} />);

        await user.type(screen.getByPlaceholderText("Value"), "100");
        await user.click(screen.getByRole("button", { name: "Flip sign (+/−)" }));

        expect(screen.getByTestId("captured-value").textContent).toBe("-100");
        expect((screen.getByPlaceholderText("Value") as HTMLInputElement).value).toBe("-100");
    });

    it("flips a negative amount back to positive", async () => {
        const user = userEvent.setup();
        renderWithProviders(<StatefulRuleBuilder initial={amountNode(-40)} />);

        await user.click(screen.getByRole("button", { name: "Flip sign (+/−)" }));

        expect(screen.getByTestId("captured-value").textContent).toBe("40");
    });

    it("starts an empty amount with a minus so the digits typed next are negative", async () => {
        const user = userEvent.setup();
        renderWithProviders(<StatefulRuleBuilder initial={amountNode("")} />);

        await user.click(screen.getByRole("button", { name: "Flip sign (+/−)" }));
        await user.type(screen.getByPlaceholderText("Value"), "75");

        expect(screen.getByTestId("captured-value").textContent).toBe("-75");
    });

    it("flips each 'between' bound on its own", async () => {
        const user = userEvent.setup();
        renderWithProviders(<StatefulRuleBuilder initial={amountNode([50, 200], "between")} />);

        const [minToggle, maxToggle] = screen.getAllByRole("button", { name: "Flip sign (+/−)" });
        await user.click(maxToggle);
        await user.click(minToggle);

        expect(screen.getByTestId("captured-value").textContent).toBe("[-50,-200]");
    });

    it("offers no sign toggle on a text field", () => {
        renderWithProviders(
            <StatefulRuleBuilder initial={{ type: "CONDITION", field: "description", operator: "contains", value: "" }} />,
        );

        expect(screen.queryByRole("button", { name: "Flip sign (+/−)" })).toBeNull();
    });
});

describe("RuleBuilder operator change", () => {
    /** Pick `to` in the operator list, now showing `from`. */
    async function switchOperator(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
        await user.click(screen.getByRole("button", { name: from }));
        await user.click(screen.getByRole("option", { name: to }));
    }

    it("carries a single amount into a range as its minimum, and back", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <StatefulRuleBuilder
                initial={{ type: "CONDITION", field: "amount", operator: "gt", value: 50 }}
            />,
        );

        await switchOperator(user, "Greater than", "Between");
        expect(screen.getByTestId("captured-value").textContent).toBe('[50,""]');
        expect(screen.getByPlaceholderText("Min")).toHaveValue("50");
        expect(screen.getByPlaceholderText("Max")).toHaveValue("");

        await switchOperator(user, "Between", "Less than");
        expect(screen.getByTestId("captured-value").textContent).toBe("50");
    });
});

describe("RuleBuilder highlighted conditions", () => {
    function HighlightedRuleBuilder({ initial, highlighted }: { initial: ConditionNode; highlighted: WeakSet<ConditionNode> }) {
        const [node, setNode] = useState<ConditionNode>(initial);
        return <RuleBuilder value={node} onChange={setNode} highlighted={highlighted} />;
    }

    const added: ConditionNode = { type: "CONDITION", field: "description", operator: "contains", value: "TENBIS" };
    const existing: ConditionNode = { type: "CONDITION", field: "description", operator: "contains", value: "WOLT" };

    it("marks only the highlighted branch as new", () => {
        renderWithProviders(
            <HighlightedRuleBuilder
                initial={{ type: "OR", subconditions: [added, existing] }}
                highlighted={new WeakSet([added])}
            />,
        );

        const marked = document.querySelectorAll("[data-new-condition]");
        expect(marked).toHaveLength(1);
        expect((marked[0].querySelector('input[placeholder="Value"]') as HTMLInputElement).value).toBe("TENBIS");
        expect(screen.getAllByText("New")).toHaveLength(1);
    });

    // Correcting the seeded value replaces the node object; the mark must
    // follow it rather than vanishing on the first keystroke.
    it("keeps the mark while the user edits the highlighted branch", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <HighlightedRuleBuilder
                initial={{ type: "OR", subconditions: [added, existing] }}
                highlighted={new WeakSet([added])}
            />,
        );

        const [newInput] = screen.getAllByPlaceholderText("Value");
        await user.type(newInput, " TLV");

        const marked = document.querySelectorAll("[data-new-condition]");
        expect(marked).toHaveLength(1);
        expect((marked[0].querySelector('input[placeholder="Value"]') as HTMLInputElement).value).toBe("TENBIS TLV");
    });
});
