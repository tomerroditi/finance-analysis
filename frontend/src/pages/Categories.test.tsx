import { describe, it, expect } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { renderWithProviders } from "../test-utils";
import { Categories } from "./Categories";

describe("Categories", () => {
  describe("rendering", () => {
    it("renders the new-category action", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /categories\.newCategory|new category/i }),
        ).toBeInTheDocument();
      });
    });
  });

  describe("new category dialog", () => {
    it("sends one request however often Create is asked for, and stays open until it lands", async () => {
      let answer: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        answer = resolve;
      });
      let requests = 0;
      server.use(
        http.post("/api/tagging/categories", async () => {
          requests += 1;
          await held;
          return HttpResponse.json({ status: "success" });
        }),
      );
      renderWithProviders(<Categories />);
      fireEvent.click(await screen.findByRole("button", { name: /new category/i }));
      const dialog = screen.getByRole("dialog");
      const input = within(dialog).getByRole("textbox");
      fireEvent.change(input, { target: { value: "Hobbies" } });
      const create = within(dialog).getByRole("button", { name: "Create" });
      fireEvent.click(create);
      await waitFor(() => expect(requests).toBe(1));
      expect(create).toBeDisabled();
      expect(create).toHaveAttribute("aria-busy", "true");
      fireEvent.click(create);
      fireEvent.keyDown(input, { key: "Enter" });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(requests).toBe(1);

      answer();
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });
  });

  describe("category grid", () => {
    it("displays category cards from the API", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Food")).toBeInTheDocument();
        expect(screen.getByTestId("category-card-Transport")).toBeInTheDocument();
      });
    });

    it("displays tags inside the detail panel when a card is clicked", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Food")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId("category-card-Food"));
      await waitFor(() => {
        expect(screen.getByText("Groceries")).toBeInTheDocument();
        expect(screen.getByText("Restaurants")).toBeInTheDocument();
      });
    });

    it("closes the detail panel when backdrop is clicked", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Food")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId("category-card-Food"));
      await waitFor(() => {
        expect(screen.getByTestId("category-panel")).toBeInTheDocument();
      });
      const panel = screen.getByTestId("category-panel");
      const backdrop = panel.parentElement!;
      fireEvent.click(backdrop);
      await waitFor(() => {
        expect(screen.queryByTestId("category-panel")).not.toBeInTheDocument();
      });
    });

    it("displays protected categories as cards", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Salary")).toBeInTheDocument();
        expect(screen.getByTestId("category-card-Investments")).toBeInTheDocument();
      });
    });
  });

  describe("the detail panel", () => {
    async function openFood() {
      renderWithProviders(<Categories />);
      fireEvent.click(await screen.findByTestId("category-card-Food"));
      return screen.findByRole("dialog", { name: "Food" });
    }

    it("follows a rename to the name the server stored", async () => {
      const panel = await openFood();
      fireEvent.click(within(panel).getByRole("heading", { name: "Food" }));
      const input = within(panel).getByDisplayValue("Food");
      fireEvent.change(input, { target: { value: "eating out" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(await within(panel).findByRole("heading", { name: "Eating Out" })).toBeInTheDocument();
    });

    it("shows why the server refused to delete the category, and stays open", async () => {
      const reason = "Cannot delete tag 'Groceries': it tracks 'Shop Loan'.";
      server.use(
        http.delete("/api/tagging/categories/:name", () =>
          HttpResponse.json({ detail: reason }, { status: 400 }),
        ),
      );
      const panel = await openFood();
      fireEvent.click(within(panel).getByRole("button", { name: /delete category/i }));
      const confirmDialog = await screen.findByRole("alertdialog");
      expect(within(confirmDialog).getByText(/tagging rules and budgets/i)).toBeInTheDocument();
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(screen.getByTestId("category-panel")).toBeInTheDocument();
    });

    it("closes on Escape", async () => {
      await openFood();
      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("category-panel")).not.toBeInTheDocument());
    });

    it("lets Escape cancel an inline rename without closing", async () => {
      const panel = await openFood();
      fireEvent.click(within(panel).getByRole("heading", { name: "Food" }));
      fireEvent.keyDown(within(panel).getByDisplayValue("Food"), { key: "Escape" });

      expect(await within(panel).findByRole("heading", { name: "Food" })).toBeInTheDocument();
      expect(screen.getByTestId("category-panel")).toBeInTheDocument();
    });

    it("leaves Escape to a dialog open over it", async () => {
      const panel = await openFood();
      fireEvent.click(within(panel).getByRole("button", { name: /delete category/i }));
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

      fireEvent.keyDown(document.body, { key: "Escape" });

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(screen.getByTestId("category-panel")).toBeInTheDocument();
    });
  });

  describe("unused categories", () => {
    it("does not render the section when every category is in use", async () => {
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Food")).toBeInTheDocument();
      });
      expect(
        screen.queryByTestId("unused-categories-toggle"),
      ).not.toBeInTheDocument();
    });

    it("moves unused categories out of the main grid and into the section", async () => {
      server.use(
        http.get("/api/tagging/categories/usage", () =>
          HttpResponse.json({
            Food: { last_used: "2026-08-01", unused: false },
            Transport: { last_used: "2025-01-05", unused: true },
          }),
        ),
      );
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("unused-categories-toggle")).toBeInTheDocument();
      });
      expect(screen.getByTestId("category-card-Food")).toBeInTheDocument();
      expect(screen.queryByTestId("category-card-Transport")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("unused-categories-toggle"));
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Transport")).toBeInTheDocument();
      });
    });

    it("auto-expands the section when a search matches an unused category", async () => {
      server.use(
        http.get("/api/tagging/categories/usage", () =>
          HttpResponse.json({
            Food: { last_used: "2026-08-01", unused: false },
            Transport: { last_used: "2025-01-05", unused: true },
          }),
        ),
      );
      renderWithProviders(<Categories />);
      await waitFor(() => {
        expect(screen.getByTestId("unused-categories-toggle")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("category-card-Transport")).not.toBeInTheDocument();

      fireEvent.change(
        screen.getByPlaceholderText(/searchPlaceholder|search categories/i),
        { target: { value: "Transport" } },
      );
      await waitFor(() => {
        expect(screen.getByTestId("category-card-Transport")).toBeInTheDocument();
      });
    });
  });
});
