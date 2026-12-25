import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { ProjectModal } from "./ProjectModal";

const modal = (total: number, isOpen = true) => (
  <ProjectModal
    isOpen={isOpen}
    onClose={vi.fn()}
    onSubmit={vi.fn()}
    // A new object each time, as the budget view derives it on every render.
    initialData={{ category: "Renovation", total_budget: total }}
    isEdit
  />
);
const totalBox = () => screen.getByRole("spinbutton");

describe("ProjectModal", () => {
  it("keeps the typed total when the page behind it refetches", async () => {
    const { rerender } = renderWithProviders(modal(5000));
    expect(totalBox()).toHaveValue(5000);

    await userEvent.clear(totalBox());
    await userEvent.type(totalBox(), "7200");
    rerender(modal(5000));

    expect(totalBox()).toHaveValue(7200);
  });

  it("starts from the project's own total each time it opens", async () => {
    const { rerender } = renderWithProviders(modal(5000));
    await userEvent.clear(totalBox());
    await userEvent.type(totalBox(), "7200");

    rerender(modal(5000, false));
    rerender(modal(6000));

    expect(totalBox()).toHaveValue(6000);
  });
});
