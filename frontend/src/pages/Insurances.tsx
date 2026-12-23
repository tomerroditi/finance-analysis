import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { insuranceAccountsApi, transactionsApi } from "../services/api";
import { EmptyState } from "../components/common/EmptyState";
import { LoadError } from "../components/common/LoadError";
import { LoadingSpinner } from "../components/common/LoadingSpinner";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";
import { FundCard } from "../components/insurance/FundCard";
import { PensionExplainers } from "../components/insurance/PensionExplainers";
import { PensionHeadline } from "../components/insurance/PensionHeadline";
import { SubscriptionNotice } from "../components/insurance/SubscriptionNotice";
import { useEntryState } from "../hooks/useEntryState";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { computePensionKpis } from "../utils/pensionKpis";
import { trackShares, type InsuranceTransaction } from "../utils/insurancePolicy";

/** Below `lg` the page's two columns take turns behind these tabs. */
const PHONE_TABS = [
  { id: "funds", label: "insurance.yourFunds" },
  { id: "topics", label: "insurance.goodToKnow" },
] as const;
type PhoneTab = (typeof PHONE_TABS)[number]["id"];

/**
 * Pension savings, read top down: how much there is and what it should pay,
 * then each fund, then the topics behind the figures. Funds and topics open
 * on a tap; the page at rest is only names and one number each.
 */
export function Insurances() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const [openFunds, setOpenFunds] = useEntryState<string[]>("pension-funds", []);
  const [tab, setTab] = useEntryState<PhoneTab>("pension-tab", "funds");
  const qk = useQueryKeys();
  const {
    data: accountsData,
    isLoading: accountsLoading,
    isLoadingError: accountsFailed,
    refetch: refetchAccounts,
  } = useQuery({
    queryKey: qk.insurance.accounts(),
    queryFn: () => insuranceAccountsApi.getAll().then((r) => r.data),
  });

  const { data: reports = [], isLoading: reportsLoading } = useQuery({
    queryKey: qk.insurance.clearingHouseReports(),
    queryFn: () => insuranceAccountsApi.getClearingHouseReports().then((r) => r.data),
  });

  const { data: transactions = [], isLoading: txLoading } = useQuery({
    queryKey: qk.transactions.list("insurances", false),
    queryFn: () =>
      transactionsApi.getAll("insurances").then((r) => r.data as InsuranceTransaction[]),
  });

  const accounts = accountsData ?? [];
  const isLoading = accountsLoading || txLoading || reportsLoading;

  if (isLoading) return <LoadingSpinner />;

  if (accountsFailed) return <LoadError onRetry={refetchAccounts} />;

  if (accounts.length === 0) {
    return (
      <EmptyState
        title={t("emptyStates.insurance.title")}
        description={t("emptyStates.insurance.description")}
        cta={{
          label: t("emptyStates.connectAccounts"),
          onClick: () => navigate("/data-sources"),
        }}
        demoOffer={() => setShowDemoConfirm(true)}
        footer={
          showDemoConfirm ? (
            <DemoModeConfirmPopover onClose={() => setShowDemoConfirm(false)} />
          ) : undefined
        }
      />
    );
  }

  const deposits = transactions.filter((tx) => tx.amount > 0);
  const kpis = computePensionKpis(accounts, deposits);
  const newestFirst = [...transactions].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="flex flex-col gap-1.5">
      <SubscriptionNotice reports={reports} />
      <PensionHeadline kpis={kpis} report={reports[reports.length - 1]} />

      <div className="flex w-full gap-1 rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-1 lg:hidden">
        {PHONE_TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            data-testid={`pension-tab-${id}`}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
            className={`min-h-10 flex-1 rounded-lg px-2 text-sm font-semibold transition-colors ${
              tab === id
                ? "bg-[var(--surface-light)] text-[var(--text)]"
                : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-1.5 lg:grid-cols-2 lg:pt-3">
        <section className={`min-w-0 ${tab === "funds" ? "" : "max-lg:hidden"}`}>
          <h2 className="type-section-title mb-2 max-lg:hidden px-1 text-[var(--text)]">{t("insurance.yourFunds")}</h2>
          <div className="divide-y divide-[var(--surface-light)] overflow-hidden rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)]">
            {accounts.map((account) => (
              <FundCard
                key={account.id}
                account={account}
                transactions={newestFirst.filter((tx) => tx.account_number === account.policy_id)}
                open={openFunds.includes(account.policy_id)}
                onToggle={() =>
                  setOpenFunds((ids) =>
                    ids.includes(account.policy_id)
                      ? ids.filter((id) => id !== account.policy_id)
                      : [...ids, account.policy_id],
                  )
                }
              />
            ))}
          </div>
        </section>
        <section className={`min-w-0 ${tab === "topics" ? "" : "max-lg:hidden"}`}>
          <h2 className="type-section-title mb-2 max-lg:hidden px-1 text-[var(--text)]">{t("insurance.goodToKnow")}</h2>
          <PensionExplainers
            kpis={kpis}
            reports={reports}
            deposits={deposits}
            tracks={trackShares(accounts)}
          />
        </section>
      </div>
    </div>
  );
}
