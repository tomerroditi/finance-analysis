import { afterEach, describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "../i18n";
import { renderWithProviders } from "../test-utils";
import { Settings } from "./Settings";

describe("Settings", () => {
  afterEach(async () => {
    window.localStorage.removeItem("fa.budgetAlerts.enabled");
    window.localStorage.removeItem("fa.budgetAlerts.threshold");
    window.localStorage.removeItem("fa.moneyBasis");
    await i18n.changeLanguage("en");
  });

  it("offers Demo Mode and Budget Alerts as switches the keyboard can work", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Settings />, { route: "/settings?tab=data" });
    expect(screen.getByRole("switch", { name: "Demo Mode" })).not.toBeChecked();

    await user.click(screen.getByRole("tab", { name: "Alerts" }));
    const alerts = screen.getByRole("switch", { name: "Budget alerts" });
    expect(alerts).toBeChecked();

    alerts.focus();
    await user.keyboard(" ");

    expect(alerts).not.toBeChecked();
    expect(screen.queryByLabelText(/alert when this much/i)).not.toBeInTheDocument();
  });

  it("opens on General, also for a tab it does not know, and moves with the arrow keys", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Settings />, { route: "/settings?tab=nope" });
    const tab = (name: string) => screen.getByRole("tab", { name });
    expect(tab("General")).toHaveAttribute("aria-selected", "true");

    tab("General").focus();
    await user.keyboard("{ArrowRight}");
    expect(tab("Alerts")).toHaveFocus();
    expect(tab("Alerts")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Alerts" })).toBeInTheDocument();

    await user.keyboard("{End}");
    expect(tab("About")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(tab("General")).toHaveFocus();
  });

  it("switches how money is counted and says what the choice means", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Settings />);
    expect(screen.getByRole("button", { name: "Net cost" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Cash flow" }));

    expect(screen.getByRole("button", { name: "Cash flow" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("money-basis-help")).toHaveTextContent(/^Cash flow: money as it moved/);
    expect(window.localStorage.getItem("fa.moneyBasis")).toBe("cash_flow");
  });

  it("changes nothing when the language already in use is clicked", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Settings />);
    const english = screen.getByRole("button", { name: "English" });
    expect(english).toHaveAttribute("aria-pressed", "true");

    await user.click(english);
    expect(i18n.language).toBe("en");

    await user.click(screen.getByRole("button", { name: "עברית" }));
    expect(i18n.language).toBe("he");
  });

  it("stores the alert threshold only once it is a usable percentage", async () => {
    // Typing 85 passes through 8, which used to be stored: every rule past
    // 8% of its budget raised an alert until the second digit landed.
    const user = userEvent.setup();
    const stored = () => window.localStorage.getItem("fa.budgetAlerts.threshold");
    renderWithProviders(<Settings />, { route: "/settings?tab=alerts" });
    const box = screen.getByLabelText(/alert when this much/i);
    expect(box).toHaveValue(80);

    await user.clear(box);
    await user.type(box, "8");
    expect(box).toHaveValue(8);
    expect(stored()).toBeNull();

    await user.type(box, "5");
    expect(box).toHaveValue(85);
    expect(stored()).toBe("0.85");

    await user.clear(box);
    await user.type(box, "20");
    await user.tab();
    expect(box).toHaveValue(85);
    expect(stored()).toBe("0.85");
  });
});
