import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import type { InsuranceAccount } from "../../services/api";
import { formatDate } from "../../utils/dateFormatting";
import { formatChange, formatCurrency } from "../../utils/numberFormatting";
import {
  parseCovers,
  parseTracks,
  type InsuranceTransaction,
} from "../../utils/insurancePolicy";
import { classifyStatement } from "../../utils/insuranceStatement";
import { computePensionKpis } from "../../utils/pensionKpis";
import { isInactive, parsePolicyDetails } from "../../utils/policyDetails";
import { DepositHistory } from "./DepositHistory";
import { FactRow } from "./FactRow";
import { FundName } from "./FundName";
import { PolicyDetailsSection } from "./PolicyDetailsSection";

type Section = "covers" | "deposits" | "details";

function Badge({ tone, testId, children }: { tone: string; testId?: string; children: string }) {
  return (
    <span data-testid={testId} className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
      {children}
    </span>
  );
}

function FundFacts({
  account,
  transactions,
}: {
  account: InsuranceAccount;
  transactions: InsuranceTransaction[];
}) {
  const { t } = useTranslation();
  const details = parsePolicyDetails(account.details);
  const statement = classifyStatement(account.insurance_costs);
  const kpis = computePensionKpis([account], transactions);
  const rates = [
    account.commission_savings_pct != null &&
      t("insurance.costs.ofSavings", { pct: `${account.commission_savings_pct.toFixed(2)}%` }),
    account.commission_deposits_pct != null &&
      t("insurance.costs.ofDeposits", { pct: `${account.commission_deposits_pct.toFixed(2)}%` }),
  ].filter(Boolean);

  return (
    <div className="divide-y divide-[var(--surface-light)]/50">
      {account.policy_type === "pension" && details?.monthly_pension_forecast != null && (
        <FactRow
          label={t("insurance.fund.pension")}
          hint={t("insurance.headline.ifDepositsContinue")}
          value={
            <>
              {formatCurrency(details.monthly_pension_forecast)}
              <span className="ms-1 text-xs font-normal text-[var(--text-muted)]">
                {t("insurance.perMonth")}
              </span>
            </>
          }
        />
      )}
      <FactRow label={t("insurance.fund.paidIn")} value={formatCurrency(kpis.recentDeposits)} />
      {kpis.ytdProfit != null && (
        <FactRow
          label={t("insurance.earnedThisYear")}
          value={
            <span className={kpis.ytdProfit < 0 ? "text-rose-400" : "text-emerald-400"}>
              {formatChange(kpis.ytdProfit, { compact: false })}
            </span>
          }
        />
      )}
      {(rates.length > 0 || statement.managementFee > 0) && (
        <FactRow
          testId="insurance-mgmt-fee"
          label={t("insurance.costs.managementFees")}
          hint={rates.join(" · ")}
          value={statement.managementFee > 0 ? formatCurrency(statement.managementFee) : "—"}
        />
      )}
      {statement.riskCost > 0 && (
        <FactRow
          testId="insurance-risk-cost"
          label={t("insurance.costs.insurance")}
          value={formatCurrency(statement.riskCost)}
        />
      )}
      {/* A deduction we saw but could not name: when the provider renames a
          row, the cost above disappears, and this line says why. */}
      {statement.unclassified > 0 && (
        <FactRow
          testId="insurance-unclassified"
          label={<span className="text-amber-400">{t("insurance.unclassifiedDeductions")}</span>}
          hint={t("insurance.unclassifiedDeductionsHint")}
          value={formatCurrency(statement.unclassified)}
        />
      )}
      {parseTracks(account.investment_tracks).map((track) => (
        <FactRow
          key={track.name}
          label={t("insurance.fund.investedIn")}
          hint={<bdi>{track.name}</bdi>}
          value={
            track.yield_pct == null ? (
              "—"
            ) : (
              <span dir="ltr" className={track.yield_pct < 0 ? "text-rose-400" : "text-emerald-400"}>
                {track.yield_pct > 0 ? "+" : ""}
                {track.yield_pct}%
              </span>
            )
          }
        />
      ))}
    </div>
  );
}

function CoverList({ covers }: { covers: ReturnType<typeof parseCovers> }) {
  return (
    <div className="divide-y divide-[var(--surface-light)]/50">
      {covers.map((cover, i) => (
        <FactRow
          key={`${cover.title}-${i}`}
          testId="insurance-cover-row"
          label={<bdi>{cover.title}</bdi>}
          hint={cover.desc && <bdi>{cover.desc}</bdi>}
          value={formatCurrency(cover.amount)}
        />
      ))}
    </div>
  );
}

/**
 * One fund. Closed it is a name, what kind of fund it is and its balance;
 * a tap opens its key figures, and the long lists (covers, deposits, the
 * clearing house's paperwork) sit one more tap behind those.
 */
export function FundCard({
  account,
  transactions,
  open,
  onToggle,
}: {
  account: InsuranceAccount;
  /** This fund's own rows, newest first. */
  transactions: InsuranceTransaction[];
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section | null>(null);
  const details = parsePolicyDetails(account.details);
  const loanCount = details?.loans?.length ?? 0;
  const covers = parseCovers(account.insurance_covers);
  const isPension = account.policy_type === "pension";
  const bodyId = `fund-${account.policy_id}`;

  const kind = isPension
    ? `${t("insurance.pension")} · ${t(account.pension_type === "makifa" ? "insurance.makifa" : "insurance.mashlima")}`
    : t("insurance.kerenHistahlmut");
  const liquidity = account.liquidity_date ? new Date(account.liquidity_date) : null;
  const access =
    liquidity &&
    (liquidity > new Date()
      ? t("insurance.fund.lockedUntil", { date: formatDate(liquidity) })
      : t("insurance.fund.availableNow"));

  const sections: { id: Section; label: string }[] = [
    ...(covers.length > 0
      ? [{ id: "covers" as const, label: t("insurance.fund.covers", { count: covers.length }) }]
      : []),
    { id: "deposits", label: t("insurance.fund.deposits", { count: transactions.length }) },
    ...(details ? [{ id: "details" as const, label: t("insurance.fund.details") }] : []),
  ];

  return (
    <div data-testid="insurance-account-card" className="relative">
      <div
        className={`absolute inset-y-0 start-0 w-1 ${isPension ? "bg-blue-400" : "bg-purple-400"}`}
      />
      <button
        type="button"
        data-testid="insurance-fund-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full items-center gap-3 py-3.5 pe-4 ps-5 text-start transition-colors hover:bg-[var(--surface-light)]/30 md:pe-5"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold text-[var(--text)] md:text-base">
            <bdi>{account.custom_name || account.account_name}</bdi>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--text-muted)]">
            <span>{[kind, access].filter(Boolean).join(" · ")}</span>
            {isInactive(details) && (
              <Badge tone="bg-[var(--surface-light)] text-[var(--text-muted)]">
                {t("insurance.inactive")}
              </Badge>
            )}
            {loanCount > 0 && (
              <Badge tone="bg-rose-500/15 text-rose-400" testId="insurance-loan-badge">
                {t("insurance.hasLoan", { count: loanCount })}
              </Badge>
            )}
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums text-[var(--text)] md:text-lg">
          {formatCurrency(account.balance ?? 0)}
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div id={bodyId} className="pb-4 pe-4 ps-5 md:pe-5">
          <FundFacts account={account} transactions={transactions} />

          <div className="mt-3 flex gap-1 rounded-xl bg-[var(--background)]/50 p-1">
            {sections.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                data-testid={`insurance-${id}-toggle`}
                aria-expanded={section === id}
                aria-controls={`${bodyId}-section`}
                onClick={() => setSection((current) => (current === id ? null : id))}
                className={`min-h-9 flex-1 rounded-lg px-2 text-xs font-semibold transition-colors ${
                  section === id
                    ? "bg-[var(--surface-light)] text-[var(--text)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {section && (
            <div id={`${bodyId}-section`} className="pt-2">
              {section === "covers" && <CoverList covers={covers} />}
              {section === "deposits" && <DepositHistory transactions={transactions} />}
              {section === "details" && details && (
                <PolicyDetailsSection details={details} isPension={isPension} />
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
            <span>
              {t("insurance.policy")} <bdi>{account.policy_id}</bdi>
              {account.balance_date && (
                <>
                  {" "}
                  · {t("insurance.updated")} {formatDate(new Date(account.balance_date))}
                </>
              )}
              {account.custom_name && (
                <>
                  {" "}
                  · <bdi>{account.account_name}</bdi>
                </>
              )}
            </span>
            <FundName account={account} />
          </div>
        </div>
      )}
    </div>
  );
}
