import { describe, it, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "../test-utils";
import { server } from "../mocks/server";
import { mockFireProjection } from "../mocks/handlers";
import { EarlyRetirement } from "./EarlyRetirement";
import { SECTIONS } from "../components/fire/schema";

/** Render the page with every section unfolded, as a user who opened them all. */
async function renderPage() {
  window.localStorage.setItem(
    "fa.fire.openSections",
    JSON.stringify(SECTIONS.map((section) => section.key)),
  );
  renderWithProviders(<EarlyRetirement />);
  await screen.findByTestId("fire-row-portfolio-1");
}

function cashInput() {
  const section = screen.getByTestId("fire-section-cash");
  return within(section).getAllByRole("spinbutton")[1] as HTMLInputElement;
}

describe("EarlyRetirement", () => {
  it("starts with the account detail folded, and remembers what was opened", async () => {
    window.localStorage.removeItem("fa.fire.openSections");
    renderWithProviders(<EarlyRetirement />);
    const toggle = await screen.findByTestId("fire-toggle-portfolio");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("fire-row-portfolio-1")).toBeNull();
    expect(screen.getByTestId("fire-toggle-problem")).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(await screen.findByTestId("fire-row-portfolio-1")).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("fa.fire.openSections")!)).toContain("portfolio");
  });

  it("fills the form from the plan and shows the saved projection", async () => {
    await renderPage();
    const row = screen.getByTestId("fire-row-portfolio-1");
    expect(within(row).getByText("Index fund", { selector: "span" })).toBeInTheDocument();
    expect(cashInput().value).toBe("50000");
    expect(screen.getByTestId("fire-linked-balance")).toBeInTheDocument();
    expect(await screen.findByTestId("fire-verdict")).toHaveTextContent("2042");
  });

  it("unlinks a field the user types over, and relinks it on request", async () => {
    await renderPage();
    fireEvent.change(cashInput(), { target: { value: "1234" } });
    expect(screen.queryByTestId("fire-linked-balance")).not.toBeInTheDocument();
    expect(screen.getByTestId("fire-plan-unsaved")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("fire-relink-balance"));
    expect(cashInput().value).toBe("50000");
    expect(screen.getByTestId("fire-linked-balance")).toBeInTheDocument();
  });

  it("sync adds the tracked accounts the plan does not hold yet", async () => {
    await renderPage();
    expect(screen.queryByTestId("fire-row-portfolio-2")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("fire-plan-sync"));
    const added = await screen.findByTestId("fire-row-portfolio-2");
    expect(within(added).getByText("Bonds", { selector: "span" })).toBeInTheDocument();
  });

  it("saves the fields with what is still linked", async () => {
    let body: { fields: Record<string, string>; linked: string[] } | undefined;
    server.use(
      http.put("/api/fire/plan", async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json({ saved: true, fields: body!.fields, linked: body!.linked,
          tracked: { scalars: {}, rows: {} } });
      }),
    );
    await renderPage();
    fireEvent.click(screen.getByTestId("fire-plan-save"));
    await waitFor(() => expect(body).toBeDefined());
    expect(body!.fields.portfolioSource1).toBe("investment:1");
    expect(body!.linked).toEqual(["balance"]);
  });

  it("calculates without going through the mutation cache — it writes nothing", async () => {
    const { queryClient } = renderWithProviders(<EarlyRetirement />);
    await screen.findByTestId("fire-row-portfolio-1");
    const writes: unknown[] = [];
    queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "added") writes.push(event.mutation.options.mutationFn);
    });

    fireEvent.click(screen.getByTestId("fire-calculate"));

    expect(await screen.findByTestId("fire-preview-note")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("asks for the projection alongside the plan, not after it", async () => {
    let planAnswered = false;
    let projectionAskedBeforePlan = false;
    server.use(
      http.get("/api/fire/plan", async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        planAnswered = true;
        const { mockFirePlan } = await import("../mocks/handlers");
        return HttpResponse.json(mockFirePlan);
      }),
      http.get("/api/fire/plan/projection", () => {
        projectionAskedBeforePlan = !planAnswered;
        return HttpResponse.json(mockFireProjection);
      }),
    );
    await renderPage();
    expect(projectionAskedBeforePlan).toBe(true);
  });

  it("asks for setup while the plan has no date of birth", async () => {
    server.use(
      http.get("/api/fire/plan/projection", () =>
        HttpResponse.json({ ...mockFireProjection, status: "needs_setup", months: [] }),
      ),
    );
    await renderPage();
    expect(await screen.findByTestId("fire-needs-setup")).toBeInTheDocument();
  });
});
