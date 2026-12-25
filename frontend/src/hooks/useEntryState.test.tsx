import { useEffect } from "react";
import { describe, it, expect } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { useEntryState } from "./useEntryState";
import { reloadEntryStateForTests } from "../utils/entryState";

const api = {} as { set: (value: string) => void };

function Page({ name }: { name: string | null }) {
  const [value, setValue] = useEntryState(name, "initial");
  useEffect(() => {
    Object.assign(api, { set: setValue });
  }, [setValue]);
  return <p data-testid="value">{value}</p>;
}

function openApp(name: string | null = "field") {
  const router = createMemoryRouter(
    [
      { path: "/page", element: <Page name={name} /> },
      { path: "/other", element: <p>other</p> },
    ],
    { initialEntries: ["/page"] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, view };
}

const shown = () => screen.getByTestId("value").textContent;

describe("useEntryState", () => {
  it("comes back with Back after another page", async () => {
    const { router } = openApp();
    act(() => api.set("changed"));
    await act(() => router.navigate("/other"));
    await act(() => router.navigate(-1));
    expect(shown()).toBe("changed");
  });

  it("starts afresh when the page is opened by a new link", async () => {
    const { router } = openApp();
    act(() => api.set("changed"));
    await act(() => router.navigate("/other"));
    await act(() => router.navigate("/page"));
    expect(shown()).toBe("initial");
  });

  it("gives each entry of a page that stays mounted its own value", async () => {
    const { router } = openApp();
    act(() => api.set("first"));
    await act(() => router.navigate("/page?q=1"));
    expect(shown()).toBe("first");
    act(() => api.set("second"));

    await act(() => router.navigate(-1));
    expect(shown()).toBe("first");
    await act(() => router.navigate(1));
    expect(shown()).toBe("second");
  });

  it("survives a reload", () => {
    const { view } = openApp();
    act(() => api.set("changed"));
    view.unmount();
    reloadEntryStateForTests();
    openApp();
    expect(shown()).toBe("changed");
  });

  it("keeps nothing without a name", async () => {
    const { router } = openApp(null);
    act(() => api.set("changed"));
    await act(() => router.navigate("/other"));
    await act(() => router.navigate(-1));
    expect(shown()).toBe("initial");
  });
});
