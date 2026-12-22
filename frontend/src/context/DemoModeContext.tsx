import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { testingApi } from "../services/api";
import { useQueryClient } from "@tanstack/react-query";
import {
  DEMO_MODE_STORAGE_KEY,
  readStoredDemoMode,
} from "../services/demoMode";
import { clearEntryState } from "../utils/entryState";

// Re-exported so existing imports of these two names from this module keep
// resolving. The canonical definitions live in `services/demoMode.ts` — a
// standalone module was needed because this file imports `testingApi` from
// `services/api.ts`, and `api.ts` in turn needs to read the stored flag on
// every request; putting both here would create a circular import.
// eslint-disable-next-line react-refresh/only-export-components
export { DEMO_MODE_STORAGE_KEY, readStoredDemoMode };

interface DemoModeContextType {
  isDemoMode: boolean;
  toggleDemoMode: (enabled: boolean) => Promise<void>;
  isLoading: boolean;
  /**
   * True when the server serves this browser a private demo sandbox that is
   * NOT mirrored to durable storage (a Vercel deployment without a Blob
   * store). Edits then live only on the instance that handled them, so the
   * layout shows a warning instead of letting visitors believe they saved.
   */
  sandboxEphemeral: boolean;
}

const DemoModeContext = createContext<DemoModeContextType | undefined>(
  undefined,
);

interface DemoModeProviderProps {
  children: ReactNode;
  /**
   * Pre-resolved demo flag, overriding localStorage. Exists for the unit-test
   * harness (`test-utils.tsx`), which renders components synchronously.
   */
  initialDemoMode?: boolean;
}

export function DemoModeProvider({
  children,
  initialDemoMode,
}: DemoModeProviderProps) {
  // Read synchronously: every key from `useQueryKeys()` carries this flag as
  // its last segment, so it must be correct BEFORE the first fetch. The old
  // implementation fetched it and blocked rendering until the round trip
  // finished; localStorage makes the gate unnecessary.
  const [{ isDemoMode, epoch }, setMode] = useState(() => ({
    isDemoMode: initialDemoMode ?? readStoredDemoMode(),
    epoch: 0,
  }));
  const [sandboxEphemeral, setSandboxEphemeral] = useState(false);
  const queryClient = useQueryClient();
  // Tracks the current flag for the effects below, which subscribe once and
  // outlive the render they were created in — a closed-over `isDemoMode`
  // would go stale if the user toggles Demo Mode before they fire. Synced
  // after every render (never mutated during render itself, which the
  // react-hooks lint rule forbids).
  const isDemoModeRef = useRef(isDemoMode);
  useEffect(() => {
    isDemoModeRef.current = isDemoMode;
  });
  const isForcedRef = useRef(false);

  /**
   * Move the app to the other database, keeping every answer under its own
   * mode's key.
   *
   * `resetQueries()` alone refetched whatever was mounted at once — still
   * under the key of the mode being left, already with the header of the mode
   * being entered — and so filed one database's rows under the other's key.
   * Emptying the cache first also cancels every read still in flight or
   * waiting to retry, including the few whose key carries no mode.
   */
  const enterMode = useCallback(
    (demo: boolean, { remount = false } = {}) => {
      // Remembered projects, filters and positions describe the other data.
      clearEntryState();
      for (const query of queryClient.getQueryCache().getAll()) query.reset();
      // Synchronous, so every mounted read has moved to its new key (and
      // started fetching there) before the leftovers are asked again below.
      flushSync(() =>
        setMode((prev) => ({
          isDemoMode: demo,
          epoch: remount ? prev.epoch + 1 : prev.epoch,
        })),
      );
      return queryClient.refetchQueries({
        type: "active",
        predicate: (query) => query.state.fetchStatus === "idle",
      });
    },
    [queryClient],
  );

  useEffect(() => {
    // The only reason to ask the server: a deployment (the shared Vercel
    // instance) may pin the mode and refuse the client's choice. A
    // non-forced answer is ignored — the client owns its own mode.
    testingApi
      .getDemoModeStatus()
      .then((res) => {
        setSandboxEphemeral(res.data.sandboxed && !res.data.durable);
        if (!res.data.forced) return;
        isForcedRef.current = true;
        if (isDemoModeRef.current !== res.data.demo_mode) {
          void enterMode(res.data.demo_mode);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch demo mode status:", err);
      });
  }, [enterMode]);

  // The flag is shared by every tab of this browser and the axios interceptor
  // reads it on each request, so a toggle in one tab redirects the requests of
  // all of them. Without following it, a tab still showing real data read and
  // wrote the demo database (and the reverse). The app under it is remounted:
  // an open dialog holds the id of a row in the database just left.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== DEMO_MODE_STORAGE_KEY) return;
      const stored = readStoredDemoMode();
      if (isForcedRef.current || stored === isDemoModeRef.current) return;
      void enterMode(stored, { remount: true });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [enterMode]);

  const toggleDemoMode = async (enabled: boolean) => {
    if (enabled) {
      // Build the demo database if this is the first client to ask for it.
      // Idempotent by design: another client may be browsing demo data, and
      // rebuilding would wipe its session mid-browse.
      await testingApi.prepareDemo();
    }
    // The axios interceptor re-reads localStorage on every request to decide
    // whether to send X-FAD-Demo. If the write below fails (private
    // browsing, full storage quota, disabled storage), React state and the
    // interceptor would disagree about the mode: query keys would move to
    // the new namespace while requests kept going out under the old one,
    // so responses land under the wrong-mode cache keys and get displayed
    // as if they were the other mode's data. Bail out before flipping state
    // so the two always agree — surface the failure to the caller instead.
    localStorage.setItem(DEMO_MODE_STORAGE_KEY, enabled ? "1" : "0");
    await enterMode(enabled);
  };

  return (
    <DemoModeContext.Provider
      value={{ isDemoMode, toggleDemoMode, isLoading: false, sandboxEphemeral }}
    >
      <Fragment key={epoch}>{children}</Fragment>
    </DemoModeContext.Provider>
  );
}

/**
 * Whether this browser is in Demo Mode, or `false` outside a provider — for
 * shared presentational components that render in tests without one.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useIsDemoMode(): boolean {
  return useContext(DemoModeContext)?.isDemoMode ?? false;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDemoMode() {
  const context = useContext(DemoModeContext);
  if (context === undefined) {
    throw new Error("useDemoMode must be used within a DemoModeProvider");
  }
  return context;
}
