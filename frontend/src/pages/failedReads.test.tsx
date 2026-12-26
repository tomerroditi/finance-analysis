import { afterEach, describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { renderWithProviders } from "../test-utils";
import { useAppStore } from "../stores/appStore";
import type { PendingRefund } from "../services/api";
import type { Transaction } from "../types/transaction";
import { LinkRefundModal } from "../components/modals/LinkRefundModal";
import { DataSources } from "./DataSources";
import { EarlyRetirement } from "./EarlyRetirement";
import { Settings } from "./Settings";
import { Transactions } from "./Transactions";

const noop = () => {};

const purchase = {
  id: 1,
  source_type: "transaction",
  source_id: 10,
  source_table: "credit_cards",
  expected_amount: 100,
  total_refunded: 0,
  remaining: 100,
  status: "pending",
  description: "Shoes",
  date: "2026-03-01",
  links: [],
} as unknown as PendingRefund;

const incoming = {
  unique_id: 20,
  source: "bank_transactions",
  description: "Shoe shop credit",
  amount: 100,
  date: "2026-03-05",
} as unknown as Transaction;

/** Fails `path` until the returned function is called. */
function failUntilFixed(path: string) {
  let failing = true;
  server.use(http.get(path, () => (failing ? new HttpResponse(null, { status: 500 }) : undefined)));
  return () => {
    failing = false;
  };
}

/**
 * Page reads that fail say so and can be asked again. Each of these used to
 * show its empty state, or nothing at all.
 */
const PAGES: {
  name: string;
  path: string;
  view: ReactElement;
  /** The Transactions page's tab. */
  service?: "cash";
  /** Where the page is opened, when the read is not on its first tab. */
  route?: string;
  insteadOf: RegExp;
}[] = [
  {
    name: "transactions",
    path: "/api/transactions/",
    view: <Transactions />,
    insteadOf: /No transactions|Connect accounts/i,
  },
  {
    name: "cash envelopes",
    path: "/api/cash-balances/",
    view: <Transactions />,
    service: "cash",
    insteadOf: /No cash accounts/i,
  },
  {
    name: "backups",
    path: "/api/backups/",
    view: <Settings />,
    route: "/settings?tab=data",
    insteadOf: /No backups/i,
  },
  {
    name: "connected accounts",
    path: "/api/credentials/accounts",
    view: <DataSources />,
    insteadOf: /No accounts connected/i,
  },
  {
    name: "retirement projection",
    path: "/api/fire/plan/projection",
    view: <EarlyRetirement />,
    insteadOf: /calculation failed/i,
  },
  {
    name: "retirement plan",
    path: "/api/fire/plan",
    view: <EarlyRetirement />,
    insteadOf: /calculation failed/i,
  },
  {
    name: "refunds to link money to",
    path: "/api/pending-refunds/",
    view: <LinkRefundModal isOpen onClose={noop} refundTransaction={incoming} />,
    insteadOf: /No (open|pending)/i,
  },
  {
    name: "money to link a refund to",
    path: "/api/transactions/",
    view: <LinkRefundModal isOpen onClose={noop} pendingRefund={purchase} />,
    insteadOf: /No (incoming|transactions|refund)/i,
  },
];

describe("page reads that failed", () => {
  afterEach(() => useAppStore.getState().setSelectedService("all"));

  it.each(PAGES)("$name says so, and recovers on Try again", async ({ path, view, service, route, insteadOf }) => {
    if (service) useAppStore.getState().setSelectedService(service);
    const fix = failUntilFixed(path);
    renderWithProviders(view, { route });

    const failure = await screen.findByTestId("load-error");
    expect(screen.queryByText(insteadOf)).not.toBeInTheDocument();

    fix();
    fireEvent.click(within(failure).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());
  });

  it("the provider list of the add-account wizard says so, and recovers", async () => {
    const user = userEvent.setup();
    const fix = failUntilFixed("/api/credentials/providers");
    renderWithProviders(<DataSources />);
    await user.click(await screen.findByRole("button", { name: "Connect account" }));
    await user.click(screen.getByRole("button", { name: /Credit card/ }));

    const failure = await screen.findByTestId("load-error");
    fix();
    await user.click(within(failure).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());
  });

  it("offers no money for a refund while what is linked already is unknown", async () => {
    server.use(http.get("/api/transactions/", () => HttpResponse.json([incoming])));
    const fix = failUntilFixed("/api/pending-refunds/");
    renderWithProviders(<LinkRefundModal isOpen onClose={noop} pendingRefund={purchase} />);

    const failure = await screen.findByTestId("load-error");
    expect(screen.queryByText(/Shoe shop credit/)).not.toBeInTheDocument();

    fix();
    fireEvent.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Shoe shop credit/)).toBeInTheDocument();
  });

  it("keeps the retirement plan on screen when only a refresh of it fails", async () => {
    const { queryClient } = renderWithProviders(<EarlyRetirement />);
    const save = await screen.findByTestId("fire-plan-save");
    await waitFor(() => expect(save).toBeEnabled());

    failUntilFixed("/api/fire/plan");
    failUntilFixed("/api/fire/plan/projection");
    await act(() => queryClient.invalidateQueries({ queryKey: ["fire"] }));

    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    expect(screen.queryByText(/calculation failed/i)).not.toBeInTheDocument();
  });
});
