import { ScrollToTopButton } from "../components/common/ScrollToTopButton";
import RefundsView from "../components/transactions/RefundsView";

/** The Refunds page: everything still owed back, and what already came. */
export function Refunds() {
  return (
    <div className="relative">
      <RefundsView />
      <ScrollToTopButton className="bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0" />
    </div>
  );
}
