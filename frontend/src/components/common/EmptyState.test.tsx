import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Inbox } from "lucide-react";
import { EmptyState } from "./EmptyState";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders } from "../../test-utils";
import { DemoModeProvider } from "../../context/DemoModeContext";

describe("EmptyState", () => {
  it("renders the title and (optional) description", () => {
    renderWithProviders(
      <EmptyState
        icon={Inbox}
        title="No transactions yet"
        description="Connect an account to see your history."
      />,
    );
    expect(screen.getByText("No transactions yet")).toBeInTheDocument();
    expect(
      screen.getByText("Connect an account to see your history."),
    ).toBeInTheDocument();
  });

  it("invokes the primary CTA on click", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderWithProviders(
      <EmptyState
        icon={Inbox}
        title="No transactions yet"
        cta={{ label: "Connect an account", onClick }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Connect an account" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("invokes the secondary CTA on click", async () => {
    const user = userEvent.setup();
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    renderWithProviders(
      <EmptyState
        icon={Inbox}
        title="No transactions yet"
        cta={{ label: "Connect", onClick: onPrimary }}
        secondary={{ label: "Try the demo", onClick: onSecondary }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Try the demo" }));
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(onPrimary).not.toHaveBeenCalled();
  });

  it("renders the footer slot when provided", () => {
    renderWithProviders(
      <EmptyState
        icon={Inbox}
        title="No transactions yet"
        footer={<span data-testid="custom-footer">Custom footer</span>}
      />,
    );
    expect(screen.getByTestId("custom-footer")).toBeInTheDocument();
  });

  it("hides the action row when no CTAs are provided", () => {
    renderWithProviders(
      <EmptyState icon={Inbox} title="No transactions yet" />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("exposes itself as a status region for screen readers", () => {
    renderWithProviders(
      <EmptyState icon={Inbox} title="No transactions yet" />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("renders without an icon when icon prop is omitted", () => {
    renderWithProviders(<EmptyState title="No data" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    // No SVG icon wrapper present
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders step cards with arrows when steps prop is provided", () => {
    renderWithProviders(
      <EmptyState
        title="No data"
        steps={[
          { title: "Connect", description: "Add your accounts" },
          { title: "Scrape", description: "Import transactions" },
          { title: "Analyse", description: "See your picture" },
        ]}
      />,
    );
    expect(screen.getByText("Connect")).toBeInTheDocument();
    expect(screen.getByText("Add your accounts")).toBeInTheDocument();
    expect(screen.getByText("Scrape")).toBeInTheDocument();
    expect(screen.getByText("Analyse")).toBeInTheDocument();
    // Two arrows between three steps
    expect(screen.getAllByText("→")).toHaveLength(2);
  });

  describe("demo offer", () => {
    it("offers demo mode outside it, and asks before switching", async () => {
      const user = userEvent.setup();
      renderWithProviders(<EmptyState title="No budgets" demoOffer />);
      await user.click(screen.getByRole("button", { name: "Try demo mode" }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });

    it("hides the offer while this browser is already in demo mode", () => {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <DemoModeProvider initialDemoMode>
            <EmptyState title="No budgets" demoOffer />
          </DemoModeProvider>
        </QueryClientProvider>,
      );
      expect(screen.queryByRole("button", { name: "Try demo mode" })).toBeNull();
    });

    it("keeps an explicit secondary action over the offer", () => {
      renderWithProviders(
        <EmptyState
          title="No budgets"
          secondary={{ label: "Import", onClick: () => {} }}
          demoOffer
        />,
      );
      expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try demo mode" })).toBeNull();
    });
  });
});
