import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "../test-utils";
import { server } from "../mocks/server";
import { OtpPrompt } from "./OtpPrompt";

const WAITING = {
  process_id: 7101,
  service: "banks",
  provider: "onezero",
  account_name: "Joint",
  status: "waiting_for_2fa",
};

describe("OtpPrompt", () => {
  it("stays open with the typed code when submitting it fails, then closes once sent", async () => {
    let refuse = true;
    const submitted: string[] = [];
    server.use(
      http.get("/api/scraping/active", () => HttpResponse.json([WAITING])),
      http.post("/api/scraping/2fa", async ({ request }) => {
        submitted.push(((await request.json()) as { code: string }).code);
        return refuse
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json({ status: "ok" });
      }),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    renderWithProviders(<OtpPrompt />, { route: "/data-sources?otp=7101" });

    const code = await screen.findByRole("textbox", { name: "Verification code" });
    await user.type(code, "123456{Enter}");

    expect(await screen.findByText(/couldn't send the code/i)).toBeInTheDocument();
    expect(screen.getByTestId("otp-prompt")).toBeInTheDocument();
    expect(code).toHaveValue("123456");

    refuse = false;
    await user.click(screen.getByRole("button", { name: "Verify" }));

    await waitFor(() => expect(screen.queryByTestId("otp-prompt")).not.toBeInTheDocument());
    expect(await screen.findByText(/code sent/i)).toBeInTheDocument();
    expect(submitted).toEqual(["123456", "123456"]);
    consoleError.mockRestore();
  });
});
