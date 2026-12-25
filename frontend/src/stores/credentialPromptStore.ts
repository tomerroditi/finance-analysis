import { create } from "zustand";
import type { AskedField } from "../services/api";
import type { Account } from "./scrapingStore";

/** A sync that cannot start until the user types what the account does not save. */
export interface CredentialRequest {
  account: Account;
  fields: AskedField[];
  scrapingPeriodDays: number | null;
  force2fa: boolean;
}

interface CredentialPromptState {
  queue: CredentialRequest[];
  enqueue: (request: CredentialRequest) => void;
  /** Drop the sync being asked about, started or skipped. */
  next: () => void;
  clear: () => void;
}

const isSameAccount = (a: Account, b: Account) =>
  a.service === b.service && a.provider === b.provider && a.account_name === b.account_name;

/**
 * Syncs waiting for login details, asked for one at a time by
 * `CredentialPrompt`. Holds which accounts are waiting, never what is typed.
 */
export const useCredentialPromptStore = create<CredentialPromptState>((set) => ({
  queue: [],
  enqueue: (request) =>
    set((state) =>
      state.queue.some((r) => isSameAccount(r.account, request.account))
        ? state
        : { queue: [...state.queue, request] },
    ),
  next: () => set((state) => ({ queue: state.queue.slice(1) })),
  clear: () => set({ queue: [] }),
}));
