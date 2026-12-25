import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import type { ClearingHouseReport } from "../../services/api";
import { formatDate } from "../../utils/dateFormatting";
import { isSubscriptionEndingSoon } from "../../utils/policyDetails";

/** Warns that the monthly clearing-house reports are about to stop arriving. */
export function SubscriptionNotice({ reports }: { reports: ClearingHouseReport[] }) {
  const { t } = useTranslation();
  const latest = reports[reports.length - 1];
  if (!isSubscriptionEndingSoon(latest)) return null;
  return (
    <div
      role="status"
      data-testid="clearing-house-subscription-notice"
      className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
    >
      <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-400" />
      <span>
        {latest.subscription_expires
          ? t("insurance.clearingHouse.subscriptionEnding", {
              date: formatDate(new Date(latest.subscription_expires)),
              count: latest.subscription_months_left ?? 0,
            })
          : t("insurance.clearingHouse.subscriptionEndingNoDate", {
              count: latest.subscription_months_left ?? 0,
            })}
      </span>
    </div>
  );
}
