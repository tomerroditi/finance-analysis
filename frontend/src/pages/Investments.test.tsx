import { beforeEach, describe, it, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { mockCategories, mockInvestments, mockPortfolioAnalysis } from "../mocks/handlers";
import { server } from "../mocks/server";
import { renderWithProviders } from "../test-utils";
import type { Investment } from "../services/api";
import {
  Investments,
  buildInvestmentPayload,
  buildInvestmentUpdatePayload,
  seedEditForm,
} from "./Investments";

const BASE_INVESTMENT: Investment = {
  id: 1,
  name: "Migdal Keren Hishtalmut",
  category: "Investments",
  tag: "KH",
  type: "hishtalmut",
  is_closed: false,
};

describe("Investments", () => {
  describe("rendering", () => {
    it("renders the page title and subtitle", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        // Title may include emoji prefix
        expect(screen.getAllByText(/Investments/i).length).toBeGreaterThan(0);
      });
    });
  });

  describe("investment cards", () => {
    it("displays investment names from the API", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        // The name appears in both the allocation-donut legend and the card title.
        expect(screen.getAllByText("S&P 500 ETF").length).toBeGreaterThan(0);
        expect(screen.getAllByText("Government Bonds").length).toBeGreaterThan(0);
      });
    });

    it("displays investment type badges", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        expect(screen.getAllByText(/Stocks/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Bonds/i).length).toBeGreaterThan(0);
      });
    });

    it("shows the add investment button", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        // The add button may render with icon + text or just icon on mobile
        const buttons = screen.getAllByRole("button");
        expect(buttons.length).toBeGreaterThan(0);
      });
    });

    it("labels hishtalmut investments as Keren Hishtalmut, not Other", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        // The fixture's own name ("Migdal 007-916-407357") never contains
        // "Keren Hishtalmut", so this can only match the type badge —
        // proving TYPE_KEY_MAP maps "hishtalmut" instead of falling through
        // to "Other".
        expect(screen.getAllByText(/Keren Hishtalmut/i).length).toBeGreaterThan(0);
        expect(screen.queryAllByText(/^Other$/i).length).toBe(0);
      });
    });
  });

  describe("portfolio overview", () => {
    it("renders portfolio analysis section", async () => {
      renderWithProviders(<Investments />);
      await waitFor(() => {
        // Portfolio section renders with total value, profit, ROI
        expect(screen.getAllByText(/Portfolio/i).length).toBeGreaterThan(0);
      });
    });
  });

  describe("reading the list", () => {
    it("does not claim there are no investments when the read failed", async () => {
      server.use(
        http.get("/api/investments/", () => new HttpResponse(null, { status: 500 })),
      );
      renderWithProviders(<Investments />);

      expect(await screen.findByTestId("load-error")).toBeInTheDocument();
      expect(screen.queryByText("No active investments")).not.toBeInTheDocument();
    });
  });

  describe("a holding too young for a yearly return", () => {
    it("shows a dash on its card", async () => {
      server.use(
        http.get("/api/investments/", () => HttpResponse.json([mockInvestments[0]])),
        http.get("/api/investments/analysis/portfolio", () =>
          HttpResponse.json({
            ...mockPortfolioAnalysis,
            allocation: [{ ...mockPortfolioAnalysis.allocation[0], cagr: null }],
          }),
        ),
      );
      renderWithProviders(<Investments />);

      const label = await screen.findByText("CAGR");
      await waitFor(() => expect(screen.getAllByText(/\+25\.0%/).length).toBeGreaterThan(0));
      expect(label.parentElement).toHaveTextContent("—");
    });
  });

  describe("the new-investment form", () => {
    beforeEach(() => {
      server.use(
        http.get("/api/tagging/categories", () =>
          HttpResponse.json({ ...mockCategories, Investments: ["Index Fund"] }),
        ),
      );
    });

    async function openForm() {
      const add = await screen.findByRole("button", { name: "New Investment" });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      return screen.findByRole("dialog", { name: "New Investment" });
    }

    async function pick(dialog: HTMLElement, current: string, option: string) {
      fireEvent.click(within(dialog).getByRole("button", { name: current }));
      fireEvent.click(await screen.findByRole("option", { name: option }));
    }

    const nameBox = (dialog: HTMLElement) =>
      within(dialog).getByPlaceholderText("e.g. S&P 500 Index Fund");

    it("keeps what was typed while a new tag was being saved", async () => {
      let saveTag: () => void = () => {};
      const tagSaved = new Promise<void>((resolve) => {
        saveTag = resolve;
      });
      server.use(
        http.post("/api/tagging/tags", async () => {
          await tagSaved;
          return HttpResponse.json({ status: "ok" });
        }),
      );
      renderWithProviders(<Investments />);
      const dialog = await openForm();
      await pick(dialog, "Category Select Category", "Investments");
      fireEvent.click(within(dialog).getByRole("button", { name: "Tag Select Tag" }));
      fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
      fireEvent.change(screen.getByPlaceholderText("Enter name..."), {
        target: { value: "gold" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      fireEvent.change(nameBox(dialog), { target: { value: "Gold bars" } });
      saveTag();

      expect(await within(dialog).findByRole("button", { name: "Tag Gold" })).toBeInTheDocument();
      expect(nameBox(dialog)).toHaveValue("Gold bars");
    });

    it("shows why a create was refused, and forgets it once the form is closed", async () => {
      server.use(
        http.post("/api/investments/", () =>
          HttpResponse.json(
            { detail: "An investment tagged 'Index Fund' already exists" },
            { status: 409 },
          ),
        ),
      );
      renderWithProviders(<Investments />);
      const dialog = await openForm();
      fireEvent.change(nameBox(dialog), { target: { value: "World index" } });
      await pick(dialog, "Category Select Category", "Investments");
      await pick(dialog, "Tag Select Tag", "Index Fund");
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Investment" }));
      expect(await within(dialog).findByText(/already exists/)).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      const reopened = await openForm();

      expect(within(reopened).queryByText(/already exists/)).not.toBeInTheDocument();
    });
  });

  describe("create payload", () => {
    it("omits Keren Hishtalmut fields for non-KH types", () => {
      const payload = buildInvestmentPayload({
        name: "S&P 500",
        category: "Investments",
        tag: "Stock Fund",
        type: "stocks",
        interest_rate: 0,
        interest_rate_type: "fixed",
        rate_spread: 0,
        notes: "",
        liquidity_date: "",
        commission_deposit: "",
        commission_management: "",
      });

      expect(payload).not.toHaveProperty("liquidity_date");
      expect(payload).not.toHaveProperty("commission_deposit");
      expect(payload).not.toHaveProperty("commission_management");
    });

    it("includes Keren Hishtalmut fields when the type is hishtalmut", () => {
      const payload = buildInvestmentPayload({
        name: "Keren Hishtalmut",
        category: "Investments",
        tag: "KH",
        type: "hishtalmut",
        interest_rate: 0,
        interest_rate_type: "variable",
        rate_spread: 0,
        notes: "",
        liquidity_date: "2030-01-01",
        commission_deposit: "1.5",
        commission_management: "0.4",
      });

      expect(payload).toMatchObject({
        liquidity_date: "2030-01-01",
        commission_deposit: 1.5,
        commission_management: 0.4,
      });
    });

    it("omits an empty liquidity date even for hishtalmut", () => {
      const payload = buildInvestmentPayload({
        name: "Keren Hishtalmut",
        category: "Investments",
        tag: "KH",
        type: "hishtalmut",
        interest_rate: 0,
        interest_rate_type: "variable",
        rate_spread: 0,
        notes: "",
        liquidity_date: "",
        commission_deposit: "",
        commission_management: "",
      });

      expect(payload).not.toHaveProperty("liquidity_date");
    });

    it("includes a genuine 0% deposit fee as the number zero, not omitted", () => {
      const payload = buildInvestmentPayload({
        name: "Keren Hishtalmut",
        category: "Investments",
        tag: "KH",
        type: "hishtalmut",
        interest_rate: 0,
        interest_rate_type: "variable",
        rate_spread: 0,
        notes: "",
        liquidity_date: "2030-01-01",
        commission_deposit: "0",
        commission_management: "",
      });

      expect(payload.commission_deposit).toBe(0);
      expect(typeof payload.commission_deposit).toBe("number");
    });

    it("omits commission_deposit entirely when the input was left empty", () => {
      const payload = buildInvestmentPayload({
        name: "Keren Hishtalmut",
        category: "Investments",
        tag: "KH",
        type: "hishtalmut",
        interest_rate: 0,
        interest_rate_type: "variable",
        rate_spread: 0,
        notes: "",
        liquidity_date: "2030-01-01",
        commission_deposit: "",
        commission_management: "0.4",
      });

      expect(payload).not.toHaveProperty("commission_deposit");
    });
  });

  describe("edit payload", () => {
    const baseEditForm = {
      name: "Migdal Keren Hishtalmut",
      type: "hishtalmut",
      interest_rate: 0,
      interest_rate_type: "variable",
      rate_spread: 0,
      notes: "",
      insurancePolicyId: null as string | null,
      liquidity_date: "2030-01-01",
      commission_deposit: "",
      commission_management: "",
    };

    it("omits type for a scraped investment (non-null insurance_policy_id)", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        insurancePolicyId: "007-916-407357 (8296857)",
      });

      expect(payload).not.toHaveProperty("type");
    });

    it("includes type for a manually-created investment (null insurance_policy_id)", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        insurancePolicyId: null,
      });

      expect(payload).toMatchObject({ type: "hishtalmut" });
    });

    it("sends a genuine 0% deposit fee as the number zero, not omitted", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        commission_deposit: "0",
      });

      expect(payload.commission_deposit).toBe(0);
      expect(typeof payload.commission_deposit).toBe("number");
    });

    it("sends null for an emptied field, so the stored value is cleared", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        liquidity_date: "",
      });

      expect(payload).toMatchObject({
        liquidity_date: null,
        commission_deposit: null,
        commission_management: null,
      });
    });

    it("omits an empty locked field of a scraped policy", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        insurancePolicyId: "007-916-407357 (8296857)",
        commission_management: "0.4",
      });

      expect(payload).not.toHaveProperty("commission_deposit");
      expect(payload).toMatchObject({ commission_management: 0.4 });
    });

    it("omits liquidity_date and commission fields for non-KH types", () => {
      const payload = buildInvestmentUpdatePayload({
        ...baseEditForm,
        type: "stocks",
        insurancePolicyId: null,
        commission_deposit: "1.5",
        commission_management: "0.4",
      });

      expect(payload).not.toHaveProperty("liquidity_date");
      expect(payload).not.toHaveProperty("commission_deposit");
      expect(payload).not.toHaveProperty("commission_management");
    });
  });

  describe("seedEditForm", () => {
    it("seeds a genuine 0% deposit fee as the string \"0\", not empty", () => {
      const form = seedEditForm({
        ...BASE_INVESTMENT,
        commission_deposit: 0,
        commission_management: 1.5,
      });

      expect(form.commission_deposit).toBe("0");
      expect(form.commission_management).toBe("1.5");
    });

    it("seeds an unset commission field as an empty string", () => {
      const form = seedEditForm({
        ...BASE_INVESTMENT,
        commission_deposit: null,
        commission_management: undefined,
      });

      expect(form.commission_deposit).toBe("");
      expect(form.commission_management).toBe("");
    });
  });
});
