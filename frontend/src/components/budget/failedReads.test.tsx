import { describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import { MonthlyBudgetTab } from "../dashboard/budget/MonthlyBudgetTab";
import { OverviewBudgetTab } from "../dashboard/budget/OverviewBudgetTab";
import { ProjectBudgetTab } from "../dashboard/budget/ProjectBudgetTab";
import { YearlyBudgetTab } from "../dashboard/budget/YearlyBudgetTab";
import { BudgetAlertsPopup } from "../layout/BudgetAlertsPopup";
import { MonthlyBudgetView } from "./MonthlyBudgetView";
import { OverviewBudgetView } from "./OverviewBudgetView";
import { ProjectBudgetView } from "./ProjectBudgetView";
import { YearlyBudgetView } from "./YearlyBudgetView";

const noop = () => {};
const period = {
  year: 2026,
  month: 3,
  onYearChange: noop,
  onMonthChange: noop,
};

/**
 * Budget reads that fail say so and can be asked again. Each of these used to
 * tell the user they had no budget, no projects or no alerts, or to keep its
 * skeleton up for good.
 */
const VIEWS: { name: string; path: string; view: ReactElement; insteadOf?: RegExp }[] = [
  {
    name: "monthly view",
    path: "/api/budget/analysis/:year/:month",
    view: <MonthlyBudgetView tabs={null} onViewProjects={noop} />,
    insteadOf: /No budget/i,
  },
  {
    name: "yearly view",
    path: "/api/budget/yearly/:year",
    view: <YearlyBudgetView tabs={null} />,
    insteadOf: /No yearly/i,
  },
  {
    name: "project view",
    path: "/api/budget/projects/status",
    view: <ProjectBudgetView tabs={null} />,
    insteadOf: /No projects/i,
  },
  {
    name: "a project's details",
    path: "/api/budget/projects/Wedding",
    view: <ProjectBudgetView tabs={null} initialProject="Wedding" />,
    insteadOf: /No projects/i,
  },
  {
    name: "overview",
    path: "/api/budget/overview/:year/:month",
    view: <OverviewBudgetView tabs={null} onOpenTab={noop} />,
  },
  {
    name: "dashboard monthly tab",
    path: "/api/budget/analysis/:year/:month",
    view: <MonthlyBudgetTab {...period} categoryIcons={undefined} />,
    insteadOf: /No budget rules/i,
  },
  {
    name: "dashboard yearly tab",
    path: "/api/budget/yearly/:year",
    view: <YearlyBudgetTab year={2026} onYearChange={noop} categoryIcons={undefined} />,
    insteadOf: /No yearly/i,
  },
  {
    name: "dashboard projects tab",
    path: "/api/budget/projects/status",
    view: (
      <ProjectBudgetTab selectedProject={null} onSelectProject={noop} categoryIcons={undefined} />
    ),
    insteadOf: /No project/i,
  },
  {
    name: "one project on the dashboard",
    path: "/api/budget/projects/Wedding",
    view: (
      <ProjectBudgetTab
        selectedProject="Wedding"
        onSelectProject={noop}
        categoryIcons={undefined}
      />
    ),
  },
  {
    name: "dashboard overview tab",
    path: "/api/budget/overview/:year/:month",
    view: <OverviewBudgetTab {...period} />,
  },
  {
    name: "alerts popup",
    path: "/api/budget/alerts",
    view: <BudgetAlertsPopup isOpen onClose={noop} />,
    insteadOf: /within|No .*alerts/i,
  },
];

describe("budget reads that failed", () => {
  it.each(VIEWS)("$name says so, and recovers on Try Again", async ({ path, view, insteadOf }) => {
    let failing = true;
    server.use(
      http.get("/api/budget/projects/status", () =>
        HttpResponse.json([{ name: "Wedding", closed: false }]),
      ),
      // The Overview reads its trend too, and must not fail on that one here.
      http.get("/api/budget/trend/:year/:month", () => HttpResponse.json([])),
    );
    server.use(
      http.get(path, () => (failing ? new HttpResponse(null, { status: 500 }) : undefined)),
    );
    renderWithProviders(view);

    const failure = await screen.findByTestId("load-error");
    expect(failure).toHaveTextContent("Couldn't load this.");
    if (insteadOf) expect(screen.queryByText(insteadOf)).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(within(failure).getByRole("button", { name: "Try Again" }));

    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());
  });

  it("does not claim every rule is within limits when the month's rules did not load", async () => {
    server.use(
      http.get(
        "/api/budget/analysis/:year/:month",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderWithProviders(<OverviewBudgetView tabs={null} onOpenTab={noop} />);

    const attention = await screen.findByTestId("overview-attention");
    expect(await within(attention).findByTestId("load-error")).toBeInTheDocument();
    expect(within(attention).queryByText(/within/i)).not.toBeInTheDocument();
  });

  it("keeps the month on screen when only a refresh of it fails", async () => {
    let failing = false;
    let asked = 0;
    server.use(
      http.get("/api/budget/analysis/:year/:month", () => {
        asked += 1;
        return failing ? new HttpResponse(null, { status: 500 }) : undefined;
      }),
    );
    const { queryClient } = renderWithProviders(
      <MonthlyBudgetTab {...period} categoryIcons={undefined} />,
    );
    const link = await screen.findByRole("link");

    failing = true;
    const before = asked;
    await queryClient.invalidateQueries({ queryKey: ["budget", "analysis"] });

    expect(asked).toBeGreaterThan(before);
    expect(link).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});
