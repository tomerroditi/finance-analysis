import { describe, it, expect } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import { Transactions } from "./Transactions";

describe("Transactions", () => {
  describe("rendering", () => {
    it("renders service filter tabs", async () => {
      renderWithProviders(<Transactions />);
      await waitFor(() => {
        expect(screen.getByText("All")).toBeInTheDocument();
        expect(screen.getByText("Credit card")).toBeInTheDocument();
        expect(screen.getByText("Bank")).toBeInTheDocument();
        expect(screen.getByText("Cash")).toBeInTheDocument();
        expect(screen.getByText("Investment")).toBeInTheDocument();
      });
    });
  });

  describe("transaction list", () => {
    it("displays transactions from the API with their amounts", async () => {
      renderWithProviders(<Transactions />);
      const row = (await screen.findByText("Supermarket Purchase")).closest("tr");
      expect(row).toHaveTextContent(/-250\.00/);
    });
  });

  describe("service tab switching", () => {
    it("filters transactions when clicking service tabs", async () => {
      const user = userEvent.setup();
      renderWithProviders(<Transactions />);

      expect(await screen.findByText("Supermarket Purchase")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Cash" }));

      expect(await screen.findByText("Coffee")).toBeInTheDocument();
      expect(screen.queryByText("Supermarket Purchase")).not.toBeInTheDocument();
    });
  });
});
