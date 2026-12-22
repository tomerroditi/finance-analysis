import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { mockCategories, mockLiabilities } from "../mocks/handlers";
import { liabilitiesApi } from "../services/api";
import { renderWithProviders } from "../test-utils";
import { Liabilities } from "./Liabilities";

describe("Liabilities", () => {
  describe("liability cards", () => {
    it("displays liability names from the API", async () => {
      renderWithProviders(<Liabilities />);
      await waitFor(() => {
        // The name appears in both the debt-donut legend and the card title.
        expect(screen.getAllByText("Home Mortgage").length).toBeGreaterThan(0);
      });
    });

    it("shows lender information", async () => {
      renderWithProviders(<Liabilities />);
      await waitFor(() => {
        expect(screen.getByText(/Bank Hapoalim/i)).toBeInTheDocument();
      });
    });

    it("shows add liability button", async () => {
      renderWithProviders(<Liabilities />);
      await waitFor(() => {
        expect(screen.getByText(/Add Liability/i)).toBeInTheDocument();
      });
    });
  });

  describe("debt overview", () => {
    it("renders debt over time section", async () => {
      renderWithProviders(<Liabilities />);
      await waitFor(() => {
        expect(screen.getByText(/Debt Over Time/i)).toBeInTheDocument();
      });
    });
  });

  describe("a read that failed", () => {
    it("does not claim there are no loans", async () => {
      server.use(
        http.get("/api/liabilities/", () => new HttpResponse(null, { status: 500 })),
      );
      renderWithProviders(<Liabilities />);

      expect(await screen.findByTestId("load-error")).toBeInTheDocument();
      expect(screen.queryByText("No liabilities tracked")).not.toBeInTheDocument();
    });

    it("ends the analysis dialog's placeholder with a way to try again", async () => {
      server.use(
        http.get("/api/liabilities/:id/analysis", () => new HttpResponse(null, { status: 500 })),
      );
      renderWithProviders(<Liabilities />);
      fireEvent.click(await screen.findByRole("button", { name: /Analysis/ }));
      const dialog = await screen.findByRole("dialog");

      expect(await within(dialog).findByTestId("load-error")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    });
  });

  describe("editing a loan", () => {
    it("sends an emptied lender and notes as null, so they are cleared", async () => {
      let body: Record<string, unknown> | undefined;
      server.use(
        http.get("/api/liabilities/", () =>
          HttpResponse.json([{ ...mockLiabilities[0], notes: "Call in May" }]),
        ),
        http.put("/api/liabilities/:id", async ({ request }) => {
          body = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ status: "ok" });
        }),
      );
      renderWithProviders(<Liabilities />);
      fireEvent.click(await screen.findByTitle("Edit"));
      const dialog = await screen.findByRole("dialog", { name: "Edit Liability" });
      fireEvent.change(within(dialog).getByDisplayValue("Bank Hapoalim"), {
        target: { value: "" },
      });
      fireEvent.change(within(dialog).getByDisplayValue("Call in May"), {
        target: { value: "" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(body).toBeDefined());
      expect(body).toMatchObject({ name: "Home Mortgage", lender: null, notes: null });
    });
  });

  describe("looking up a new loan's tag", () => {
    type Detection = Awaited<ReturnType<typeof liabilitiesApi.detectTransactions>>;
    const receipt = (amount: number) =>
      ({
        data: {
          has_receipt: true,
          receipt: { date: "2025-05-01", amount },
          payments: [],
        },
      }) as Detection;

    beforeEach(() => {
      server.use(
        http.get("/api/tagging/categories", () =>
          HttpResponse.json({ ...mockCategories, Liabilities: ["Car Loan", "Boat Loan"] }),
        ),
      );
    });
    afterEach(() => vi.restoreAllMocks());

    async function openForm() {
      const add = await screen.findByRole("button", { name: "Add Liability" });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      return screen.findByRole("dialog", { name: "Add Liability" });
    }

    async function pickTag(dialog: HTMLElement, current: string, tag: string) {
      fireEvent.click(within(dialog).getByRole("button", { name: current }));
      fireEvent.click(await screen.findByRole("option", { name: tag }));
    }

    it("ignores an answer about a tag the form has left", async () => {
      let answerCar: (value: Detection) => void = () => {};
      vi.spyOn(liabilitiesApi, "detectTransactions").mockImplementation((tag) =>
        tag === "Car Loan"
          ? new Promise<Detection>((resolve) => {
              answerCar = resolve;
            })
          : Promise.resolve(receipt(8000)),
      );
      renderWithProviders(<Liabilities />);
      const dialog = await openForm();
      await pickTag(dialog, "Select tag", "Car Loan");
      await pickTag(dialog, "Car Loan", "Boat Loan");
      expect(await within(dialog).findByText(/Detected loan receipt/)).toHaveTextContent("8,000");

      await act(async () => answerCar(receipt(50000)));

      expect(within(dialog).getByText(/Detected loan receipt/)).toHaveTextContent("8,000");
      expect(within(dialog).getByRole("button", { name: "Boat Loan" })).toBeInTheDocument();
    });

    it("asks for the amount and date itself when the lookup fails", async () => {
      vi.spyOn(liabilitiesApi, "detectTransactions").mockRejectedValue(new Error("offline"));
      renderWithProviders(<Liabilities />);
      const dialog = await openForm();
      await pickTag(dialog, "Select tag", "Car Loan");

      expect(await within(dialog).findByText(/Couldn't look up/)).toBeInTheDocument();
      expect(within(dialog).getByText(/Principal Amount/)).toBeInTheDocument();
      expect(dialog.querySelector('input[type="date"]')).toBeInTheDocument();
    });

    it("opens an empty form after a loan was saved", async () => {
      vi.spyOn(liabilitiesApi, "detectTransactions").mockResolvedValue(receipt(50000));
      renderWithProviders(<Liabilities />);
      const dialog = await openForm();
      await pickTag(dialog, "Select tag", "Car Loan");
      await within(dialog).findByText(/Detected loan receipt/);
      const [name] = within(dialog).getAllByRole("textbox");
      const [rate, term] = within(dialog).getAllByRole("spinbutton");
      fireEvent.change(name, { target: { value: "Car" } });
      fireEvent.change(rate, { target: { value: "4" } });
      fireEvent.change(term, { target: { value: "36" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      const reopened = await openForm();

      expect(within(reopened).getByRole("button", { name: "Select tag" })).toBeInTheDocument();
      expect(within(reopened).queryByText(/Detected loan receipt/)).not.toBeInTheDocument();
    });
  });
});
