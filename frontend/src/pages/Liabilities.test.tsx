import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { mockCategories, mockLiabilities } from "../mocks/handlers";
import { liabilitiesApi } from "../services/api";
import { renderWithProviders } from "../test-utils";
import { Liabilities } from "./Liabilities";

/** Pick an entry of the first loan card's "More actions" menu. */
async function chooseAction(name: string) {
  fireEvent.click((await screen.findAllByRole("button", { name: "More actions" }))[0]);
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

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

  describe("with nothing owed", () => {
    const paidOff = {
      ...mockLiabilities[0],
      is_paid_off: 1,
      paid_off_date: "2026-03-05",
      remaining_balance: 0,
    };

    it("sums up the paid-off loans instead of claiming none were tracked", async () => {
      server.use(http.get("/api/liabilities/", () => HttpResponse.json([paidOff])));
      renderWithProviders(<Liabilities />);

      const overview = await screen.findByTestId("debt-free-overview");
      expect(overview).toHaveTextContent("No open loans");
      expect(overview).toHaveTextContent("Last one on 05/03/2026");
      expect(screen.queryByText("No liabilities tracked")).not.toBeInTheDocument();
      expect(await screen.findByTestId("debt-payments")).toBeInTheDocument();
    });

    it("offers no reopen on a loan its own payments cleared", async () => {
      server.use(
        http.get("/api/liabilities/", () =>
          HttpResponse.json([
            { ...paidOff, fully_repaid: true },
            { ...paidOff, id: 2, name: "Closed By Hand", tag: "Other" },
          ]),
        ),
      );
      renderWithProviders(<Liabilities />);

      await screen.findByText("Closed By Hand");
      const reopenable = () =>
        screen.getAllByRole("button", { name: "More actions" }).filter((menu) => {
          fireEvent.click(menu);
          const offered = screen.queryByRole("menuitem", { name: "Reopen" }) !== null;
          fireEvent.click(menu);
          return offered;
        });
      expect(reopenable()).toHaveLength(1);
    });

    it("opens the form on a tag whose payments have no loan", async () => {
      server.use(
        http.get("/api/liabilities/", () => HttpResponse.json([])),
        http.get("/api/tagging/categories", () =>
          HttpResponse.json({ ...mockCategories, Liabilities: ["Mortgage", "Debt"] }),
        ),
      );
      renderWithProviders(<Liabilities />);

      fireEvent.click(await screen.findByRole("button", { name: "Add loan: Mortgage" }));

      const dialog = await screen.findByRole("dialog", { name: "Add liability" });
      expect(within(dialog).getByRole("button", { name: "Tag * Mortgage" })).toBeInTheDocument();
      expect(within(dialog).getByDisplayValue("Mortgage")).toBeInTheDocument();
    });
  });

  describe("editing a loan", () => {
    it("switches a fixed loan to follow prime", async () => {
      const update = vi.spyOn(liabilitiesApi, "update");
      renderWithProviders(<Liabilities />);
      await chooseAction("Edit");
      const dialog = await screen.findByRole("dialog", { name: "Edit liability" });

      fireEvent.click(within(dialog).getByRole("button", { name: "Loan type Fixed rate" }));
      fireEvent.click(await screen.findByRole("option", { name: "Prime-linked" }));
      const save = within(dialog).getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      fireEvent.change(within(dialog).getByLabelText("Spread vs prime"), {
        target: { value: "-0.5" },
      });
      fireEvent.click(save);

      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          1,
          expect.objectContaining({ loan_type: "prime_linked", rate_spread: -0.5 }),
        ),
      );
      update.mockRestore();
    });
  });

  describe("closing a loan", () => {
    it("starts from the date of its last payment", async () => {
      renderWithProviders(<Liabilities />);
      await chooseAction("Mark paid off");
      const dialog = await screen.findByRole("dialog", { name: "Mark paid off" });

      expect(dialog.querySelector('input[type="date"]')).toHaveValue(
        mockLiabilities[0].last_payment_date,
      );
    });
  });

  describe("a loan's analysis", () => {
    it("flags the months with no payment and folds the plan by year", async () => {
      renderWithProviders(<Liabilities />);
      fireEvent.click(await screen.findByRole("button", { name: /Analysis/ }));
      const dialog = await screen.findByRole("dialog", { name: "Home Mortgage" });

      expect(await within(dialog).findByText(/1 scheduled payment has nothing on file/)).toBeInTheDocument();
      expect(within(dialog).getByText("Missing")).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("tab", { name: "Amortization schedule" }));
      expect(within(dialog).queryByText("01/02/2024")).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "2024" }));
      expect(within(dialog).getByText("01/02/2024")).toBeInTheDocument();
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
      expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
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
      await chooseAction("Edit");
      const dialog = await screen.findByRole("dialog", { name: "Edit liability" });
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
      const add = await screen.findByRole("button", { name: "Add liability" });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      return screen.findByRole("dialog", { name: "Add liability" });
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
      await pickTag(dialog, "Tag * Select tag", "Car Loan");
      await pickTag(dialog, "Tag * Car Loan", "Boat Loan");
      expect(await within(dialog).findByText(/Detected loan receipt/)).toHaveTextContent("8,000");

      await act(async () => answerCar(receipt(50000)));

      expect(within(dialog).getByText(/Detected loan receipt/)).toHaveTextContent("8,000");
      expect(within(dialog).getByRole("button", { name: "Tag * Boat Loan" })).toBeInTheDocument();
    });

    it("asks for the amount and date itself when the lookup fails", async () => {
      vi.spyOn(liabilitiesApi, "detectTransactions").mockRejectedValue(new Error("offline"));
      renderWithProviders(<Liabilities />);
      const dialog = await openForm();
      await pickTag(dialog, "Tag * Select tag", "Car Loan");

      expect(await within(dialog).findByText(/Couldn't look up/)).toBeInTheDocument();
      expect(within(dialog).getByText(/Principal amount/)).toBeInTheDocument();
      expect(dialog.querySelector('input[type="date"]')).toBeInTheDocument();
    });

    it("opens an empty form after a loan was saved", async () => {
      vi.spyOn(liabilitiesApi, "detectTransactions").mockResolvedValue(receipt(50000));
      renderWithProviders(<Liabilities />);
      const dialog = await openForm();
      await pickTag(dialog, "Tag * Select tag", "Car Loan");
      await within(dialog).findByText(/Detected loan receipt/);
      const [name] = within(dialog).getAllByRole("textbox");
      const [rate, term] = within(dialog).getAllByRole("spinbutton");
      fireEvent.change(name, { target: { value: "Car" } });
      fireEvent.change(rate, { target: { value: "4" } });
      fireEvent.change(term, { target: { value: "36" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      const reopened = await openForm();

      expect(within(reopened).getByRole("button", { name: "Tag * Select tag" })).toBeInTheDocument();
      expect(within(reopened).queryByText(/Detected loan receipt/)).not.toBeInTheDocument();
    });
  });
});
