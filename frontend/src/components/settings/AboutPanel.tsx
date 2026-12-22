import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useUpdateCheck } from "../../hooks/useUpdateCheck";
import { useVersionInfo } from "../../hooks/useVersionInfo";
import { updatesApi, type UpdateInfo } from "../../services/api";
import { PendingButton } from "../common/PendingButton";

function formatRelative(iso: string | null | undefined, lang: string): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  return new Intl.DateTimeFormat(lang === "he" ? "he-IL" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(then);
}

/**
 * About panel inside Settings: shows current vs latest version with a
 * manual "Check now" button. Falls back to the `versionInfo` query for the
 * current version when the update check is disabled (dev) or errored, and
 * only calls the app up to date once a check has said so.
 */
export function AboutPanel() {
  const { t, i18n } = useTranslation();
  const { data: version } = useVersionInfo();
  const { data: update, isLoading: isChecking, isError: checkErrored } = useUpdateCheck();
  const [pending, setPending] = useState<UpdateInfo | null>(null);
  const queryClient = useQueryClient();

  const refreshMutation = useMutation({
    mutationFn: () => updatesApi.refresh().then((res) => res.data),
    // Re-checking for an update changes no app data; its answer is written
    // into the cache below, so nothing else needs refreshing.
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: (data) => {
      setPending(data);
      queryClient.setQueryData(["updateCheck"], data);
    },
  });

  const effective = pending ?? update ?? null;
  const current = effective?.current ?? version?.version ?? "";
  const latest = effective?.latest ?? null;
  const isOutdated = effective?.is_outdated ?? false;
  const downloadHref = effective?.asset_url ?? effective?.html_url ?? null;
  const checkedAt = effective?.checked_at ?? null;
  const probeFailed = effective?.error === "unavailable";

  // Nothing has been checked in a dev build, so there is nothing to say.
  let statusLine: string | null = null;
  if (probeFailed || (!effective && checkErrored)) statusLine = t("updates.checkFailed");
  else if (effective) statusLine = t(isOutdated ? "updates.outdated" : "updates.upToDate");
  else if (isChecking) statusLine = t("updates.checking");

  return (
    <div>
      <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2 block">
        {t("updates.aboutTitle")}
      </label>
      <div className="space-y-2 rounded-lg bg-[var(--surface-light)]/40 p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[var(--text-muted)]">{t("updates.currentVersion")}</span>
          <span className="font-mono text-[var(--text)]" dir="ltr">
            {current || "—"}
          </span>
        </div>
        {latest && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-muted)]">{t("updates.latestVersion")}</span>
            <span className="font-mono text-[var(--text)]" dir="ltr">
              {latest}
            </span>
          </div>
        )}
        {statusLine && (
          <div className="text-xs text-[var(--text)] pt-1" dir="auto">
            {statusLine}
          </div>
        )}
        {checkedAt && (
          <div className="text-[10px] text-[var(--text-muted)]" dir="auto">
            {t("updates.lastCheckedAt", {
              when: formatRelative(checkedAt, i18n.language),
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <PendingButton
            pending={refreshMutation.isPending}
            type="button"
            onClick={() => refreshMutation.mutate()}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--surface-light)] text-[var(--text)] hover:bg-[var(--surface-light)]/70 transition-colors disabled:opacity-50"
            icon={<RefreshCw size={12} />}
            spinnerSize={12}
          >
            {refreshMutation.isPending ? t("updates.checking") : t("updates.checkNow")}
          </PendingButton>
          {isOutdated && downloadHref && (
            <a
              href={downloadHref}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--primary)] text-white hover:opacity-90 transition-opacity"
            >
              {t("updates.download")}
            </a>
          )}
          <a
            href="https://github.com/tomerroditi/finance-analysis/releases"
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
          >
            {t("updates.openReleases")}
            <ExternalLink size={10} />
          </a>
        </div>
      </div>
    </div>
  );
}
