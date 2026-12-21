import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useEffect, useState } from "react";
import { initBackToClose, resetBackToCloseForTests, useBackToClose } from "./useBackToClose";

/**
 * A session history the test drives by hand. Traversals (`back`, `go`,
 * `forward`) are queued and land on `flush()`, as a browser lands them
 * asynchronously — which is exactly the window the hook has to get right.
 */
class FakeHistory {
  entries: unknown[] = [{ idx: 0, key: "home", usr: null }];
  index = 0;
  /** Target entries, fixed when `go` is called — as Chrome resolves them. */
  private queue: unknown[] = [];

  get state() {
    return this.entries[this.index];
  }

  pushState = (state: unknown) => {
    this.entries.splice(this.index + 1);
    this.entries.push(state);
    this.index += 1;
  };

  go = (delta: number) => {
    const target = this.index + delta;
    if (target < 0 || target >= this.entries.length) return;
    this.queue.push(this.entries[target]);
  };

  back = () => this.go(-1);
  forward = () => this.go(1);

  /** The user's Back button. */
  userBack() {
    this.go(-1);
    this.flush();
  }

  /** The router pushing a new page (as `navigate` does). */
  routerPush(idx: number, key: string) {
    this.pushState({ idx, key, usr: null });
  }

  flush() {
    while (this.queue.length) {
      const target = this.entries.indexOf(this.queue.shift());
      // An entry a later push cut off is gone; the traversal does nothing.
      if (target === -1 || target === this.index) continue;
      this.index = target;
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: this.state }));
      });
    }
  }
}

let fake: FakeHistory;

beforeEach(() => {
  resetBackToCloseForTests();
  fake = new FakeHistory();
  vi.spyOn(window.history, "state", "get").mockImplementation(() => fake.state);
  vi.spyOn(window.history, "pushState").mockImplementation((s) => fake.pushState(s));
  vi.spyOn(window.history, "go").mockImplementation((d) => fake.go(d ?? 0));
  vi.spyOn(window.history, "back").mockImplementation(() => fake.back());
  vi.spyOn(window.history, "forward").mockImplementation(() => fake.forward());
});

afterEach(() => {
  vi.restoreAllMocks();
  resetBackToCloseForTests();
});

const api = {} as {
  setOuter: (open: boolean) => void;
  setInner: (open: boolean) => void;
  outer: boolean;
  inner: boolean;
};

function Overlays() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  useBackToClose(outer, () => setOuter(false));
  useBackToClose(inner, () => setInner(false));
  useEffect(() => {
    Object.assign(api, { setOuter, setInner, outer, inner });
  }, [outer, inner]);
  return null;
}

describe("useBackToClose", () => {
  it("Back closes an open overlay instead of leaving the page", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    expect(fake.entries).toHaveLength(2);
    // The overlay's entry keeps the router's location: same key and index.
    expect(fake.state).toMatchObject({ idx: 0, key: "home", fadOverlay: 1 });

    fake.userBack();
    expect(api.outer).toBe(false);
    expect(fake.index).toBe(0);
  });

  it("closing in the app rewinds its entry, so the next Back is not a dead press", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    act(() => api.setOuter(false));
    fake.flush();
    expect(fake.index).toBe(0);
  });

  it("nested overlays close one Back at a time, topmost first", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    act(() => api.setInner(true));
    expect(fake.state).toMatchObject({ fadOverlay: 2 });

    fake.userBack();
    expect(api.inner).toBe(false);
    expect(api.outer).toBe(true);

    fake.userBack();
    expect(api.outer).toBe(false);
    expect(fake.index).toBe(0);
  });

  it("closing both at once rewinds both entries", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    act(() => api.setInner(true));
    act(() => {
      api.setInner(false);
      api.setOuter(false);
    });
    fake.flush();
    expect(fake.index).toBe(0);
  });

  it("an overlay that navigated away leaves the new page alone, and Back skips its orphan", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    // A link inside the overlay: the router pushes the next page first, then
    // the overlay closes.
    act(() => {
      fake.routerPush(1, "next");
      api.setOuter(false);
    });
    fake.flush();
    expect(fake.state).toMatchObject({ key: "next" });

    // Back lands on the orphaned overlay entry and keeps going to the page.
    fake.userBack();
    expect(fake.index).toBe(0);
    expect(fake.state).toMatchObject({ key: "home" });
  });

  it("an overlay opened while the last one's entry is still rewinding stays open", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    // One dialog gives way to another before the browser lands the rewind.
    act(() => api.setOuter(false));
    act(() => api.setInner(true));
    fake.flush();
    expect(api.inner).toBe(true);
    expect(fake.state).toMatchObject({ fadOverlay: 1 });

    fake.userBack();
    expect(api.inner).toBe(false);
    expect(fake.state).toMatchObject({ key: "home" });
  });

  it("a page reloaded on an overlay's entry steps back to its own", () => {
    fake.routerPush(1, "page");
    fake.pushState({ idx: 1, key: "page", usr: null, fadOverlay: 1 });
    initBackToClose();
    fake.flush();
    expect(fake.state).toMatchObject({ key: "page" });
    expect(fake.state).not.toHaveProperty("fadOverlay");

    fake.userBack();
    expect(fake.state).toMatchObject({ key: "home" });
  });

  it("reopening right after closing keeps one entry per open overlay", () => {
    render(<Overlays />);
    act(() => api.setOuter(true));
    act(() => api.setOuter(false));
    act(() => api.setOuter(true));
    fake.flush();
    expect(api.outer).toBe(true);
    fake.userBack();
    expect(api.outer).toBe(false);
    expect(fake.state).toMatchObject({ key: "home" });
    expect(fake.state).not.toHaveProperty("fadOverlay");
  });
});
