import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { ProjectBudgetView } from "./ProjectBudgetView";
import { budgetApi, type ProjectStatus } from "../../services/api";
import type * as ApiModule from "../../services/api";

/**
 * Which project the tab opens on when the URL names none.
 *
 * A closed project is finished, not deleted — it keeps its tab and its
 * history. Opening on it (it merely happened to be first in the list) put
 * the user in front of spending they had already settled, with the rest of
 * the page's actions offering to reopen it. The tab now starts on the first
 * project still running, and only falls back to a closed one when there is
 * nothing else to show.
 */
vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    budgetApi: {
      ...actual.budgetApi,
      getProjectsStatus: vi.fn(),
      getProjectDetails: vi.fn(),
      deleteProject: vi.fn(),
    },
  };
});

vi.mock("./BudgetNoticeLine", () => ({ BudgetNoticeLine: () => null }));

function renderWithProjects(
  projects: ProjectStatus[],
  initialProject?: string,
) {
  vi.mocked(budgetApi.getProjectsStatus).mockResolvedValue({
    data: projects,
  } as Awaited<ReturnType<typeof budgetApi.getProjectsStatus>>);
  return renderWithProviders(
    <ProjectBudgetView tabs={null} initialProject={initialProject} />,
  );
}

/** The project the view asked the backend for — i.e. the one it selected. */
async function selectedProject() {
  await waitFor(() =>
    expect(budgetApi.getProjectDetails).toHaveBeenCalled(),
  );
  return vi.mocked(budgetApi.getProjectDetails).mock.calls[0][0];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(budgetApi.getProjectDetails).mockResolvedValue({
    data: { name: "", rules: [], total_spent: 0 },
  } as Awaited<ReturnType<typeof budgetApi.getProjectDetails>>);
});

describe("ProjectBudgetView auto-selection", () => {
  it("skips a closed project for the first one still running", async () => {
    renderWithProjects([
      { name: "Home Renovation", closed: true },
      { name: "Our Wedding", closed: false },
    ]);

    expect(await selectedProject()).toBe("Our Wedding");
  });

  it("keeps the first project when nothing is closed", async () => {
    renderWithProjects([
      { name: "Home Renovation", closed: false },
      { name: "Our Wedding", closed: false },
    ]);

    expect(await selectedProject()).toBe("Home Renovation");
  });

  it("falls back to a closed project when every project is closed", async () => {
    renderWithProjects([
      { name: "Home Renovation", closed: true },
      { name: "Our Wedding", closed: true },
    ]);

    // Better a settled project with its history than an empty tab.
    expect(await selectedProject()).toBe("Home Renovation");
  });

  it("honours a project named by the link that got here, closed or not", async () => {
    renderWithProjects(
      [
        { name: "Home Renovation", closed: true },
        { name: "Our Wedding", closed: false },
      ],
      "Home Renovation",
    );

    expect(await selectedProject()).toBe("Home Renovation");
  });
});

describe("ProjectBudgetView after a delete", () => {
  it("opens the next project instead of asking for the deleted one again", async () => {
    vi.mocked(budgetApi.deleteProject).mockResolvedValue(
      {} as Awaited<ReturnType<typeof budgetApi.deleteProject>>,
    );
    renderWithProjects([
      { name: "Home Renovation", closed: false },
      { name: "Our Wedding", closed: false },
    ]);
    expect(await selectedProject()).toBe("Home Renovation");
    vi.mocked(budgetApi.getProjectDetails).mockClear();

    await userEvent.click(screen.getByTestId("project-delete"));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    // The project list the server last sent still names the deleted project.
    expect(await selectedProject()).toBe("Our Wedding");
    expect(
      vi.mocked(budgetApi.getProjectDetails).mock.calls.map(([name]) => name),
    ).not.toContain("Home Renovation");
    expect(screen.getByTestId("project-picker")).toHaveTextContent("Our Wedding");
  });
});
