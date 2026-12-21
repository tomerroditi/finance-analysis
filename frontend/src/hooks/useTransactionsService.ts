import { useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router";
import { useAppStore } from "../stores/appStore";
import { useEntryState } from "./useEntryState";

type Service = ReturnType<typeof useAppStore.getState>["selectedService"];

/** Router state for a link that opens Transactions on one service's tab. */
export interface TransactionsLinkState {
  service?: Service;
}

/**
 * The Transactions page's service tab, kept with its history entry.
 *
 * The app store still holds the last one used, so opening the page from the
 * navigation lands where it was left; the entry's own value wins on Back and
 * on a refresh. A link followed from this very page names its tab in the
 * router state (`TransactionsLinkState`) rather than writing the store first,
 * which would also change the tab of the entry being left.
 */
export function useTransactionsService(): [Service, (service: Service) => void] {
  const { key, state } = useLocation();
  const navigationType = useNavigationType();
  const linked = (state as TransactionsLinkState | null)?.service;
  const stored = useAppStore((s) => s.selectedService);
  const store = useAppStore((s) => s.setSelectedService);
  const [service, setService] = useEntryState<Service>("transactions.service", linked ?? stored);

  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    if (linked && navigationType !== "POP") setService(linked);
  }
  const [seenStored, setSeenStored] = useState(stored);
  if (seenStored !== stored) {
    setSeenStored(stored);
    setService(stored);
  }

  useEffect(() => {
    store(service);
  }, [service, store]);

  return [service, setService];
}
