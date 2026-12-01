import { useCallback, useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

const STORAGE_KEY = "fa.theme";
const THEME_COLOR: Record<Theme, string> = { dark: "#0f172a", light: "#eef2f7" };

const listeners = new Set<() => void>();
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** The theme this browser chose; dark until it chooses otherwise. */
export function readTheme(): Theme {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/**
 * Put a theme on the document: `data-theme` on `<html>` (the stylesheet's
 * light palette hangs off it) and the browser chrome's `theme-color`.
 *
 * @param theme - The theme to show.
 */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", THEME_COLOR[theme]);
}

/**
 * The colour theme, persisted per browser. `main.tsx` applies the stored
 * theme before the first paint; this hook is how Settings reads and changes it.
 */
export function useTheme(): { theme: Theme; setTheme: (theme: Theme) => void } {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "dark" as Theme);
  const setTheme = useCallback((next: Theme) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable: the theme lasts for this visit only.
    }
    applyTheme(next);
    listeners.forEach((l) => l());
  }, []);
  return { theme, setTheme };
}
