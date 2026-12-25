import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { mockImportedAccounts } from "../../mocks/handlers";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { ImportedAccount } from "../../types/importedAccount";
import { EditMappingModal, ImportAccountWizard } from "./ImportAccountWizard";

const FILE = new File(["date,description,amount\n2026-03-01,Coffee,-12.5\n"], "march.csv", {
  type: "text/csv",
});

/** Answers every preview with these columns and one readable row. */
function stubPreview(headers = ["date", "description", "amount"]) {
  server.use(
    http.post("/api/imported-accounts/preview", () =>
      HttpResponse.json({
        rows: [{ date: "2026-03-01", description: "Coffee", amount: -12.5 }],
        dropped_invalid: 0,
        raw_headers: headers,
      }),
    ),
  );
}

describe("ImportAccountWizard", () => {
  it("adds the account once, however many tries its first file takes", async () => {
    stubPreview();
    const calls: string[] = [];
    let uploads = 0;
    server.use(
      http.post("/api/imported-accounts/", async ({ request }) => {
        const body = (await request.json()) as { account_name: string };
        calls.push(`create ${body.account_name}`);
        return HttpResponse.json({ ...mockImportedAccounts[0], id: 7 });
      }),
      http.put("/api/imported-accounts/7", () => {
        calls.push("update");
        return HttpResponse.json(mockImportedAccounts[0]);
      }),
      http.post("/api/imported-accounts/7/upload", () => {
        calls.push("upload");
        uploads += 1;
        return uploads === 1
          ? HttpResponse.json({ detail: "The file could not be read" }, { status: 400 })
          : HttpResponse.json({ inserted: 1, skipped_duplicates: 0, dropped_invalid: 0 });
      }),
    );
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ImportAccountWizard onClose={onClose} />);

    await user.type(screen.getByLabelText("Bank or company"), "Revolut");
    await user.type(screen.getByLabelText("Account name"), "Travel");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.upload(screen.getByLabelText("File to import"), FILE);

    const save = await screen.findByRole("button", { name: "Import transactions" });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Date column"), "date");
    await user.selectOptions(screen.getByLabelText("Description column"), "description");
    await user.selectOptions(screen.getByLabelText("Amount column"), "amount");
    expect(await screen.findByRole("cell", { name: "Coffee" })).toBeInTheDocument();

    await user.click(save);
    expect(await screen.findByText("The file could not be read")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toEqual(["create Travel", "upload", "update", "upload"]);
  });
});

describe("EditMappingModal", () => {
  it("asks again for a saved column the file does not have", async () => {
    stubPreview(["date", "description", "sum"]);
    const user = userEvent.setup();
    renderWithProviders(
      <EditMappingModal
        account={mockImportedAccounts[0] as ImportedAccount}
        onClose={() => {}}
      />,
    );
    await user.upload(screen.getByLabelText("File to import"), FILE);

    expect(await screen.findByLabelText("Date column")).toHaveValue("date");
    expect(screen.getByLabelText("Amount column")).toHaveValue("");
    const save = screen.getByRole("button", { name: "Save columns" });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Amount column"), "sum");
    expect(save).toBeEnabled();
  });
});
