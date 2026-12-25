import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exchangeStoredApiToken } from "./api";

const STORAGE_KEY = "fad_api_token";

describe("exchangeStoredApiToken", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("trades a stored token for the cookie and forgets it", async () => {
    localStorage.setItem(STORAGE_KEY, "abc+123");
    fetchMock.mockResolvedValue({ ok: true });

    await exchangeStoredApiToken();

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/?apiToken=abc%2B123");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it.each([
    ["the server is unreachable", () => Promise.reject(new TypeError("offline"))],
    ["the server fails", () => Promise.resolve({ ok: false })],
  ])("keeps the token for the next start when %s", async (_, answer) => {
    localStorage.setItem(STORAGE_KEY, "abc123");
    fetchMock.mockImplementation(answer);

    await exchangeStoredApiToken();

    expect(localStorage.getItem(STORAGE_KEY)).toBe("abc123");
  });

  it("asks for nothing when no token is stored", async () => {
    await exchangeStoredApiToken();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
