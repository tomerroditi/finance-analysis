import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Bell, BellOff, Send } from "lucide-react";
import { PendingButton } from "../common/PendingButton";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { useNotify } from "../../context/DialogContext";
import {
  disablePush,
  enablePush,
  readPushState,
  sendTestPush,
  updatePushLanguage,
} from "../../services/pushNotifications";
import type { PushState } from "../../services/pushNotifications";

const HELP_KEYS: Partial<Record<PushState, string>> = {
  unsupported: "settings.notifications.unsupported",
  "needs-install": "settings.notifications.needsInstall",
  "no-worker": "settings.notifications.noWorker",
  denied: "settings.notifications.denied",
};

/**
 * Turn push notifications on for this browser: an automatic sync that needs
 * a one-time code then asks for it with a notification that opens straight
 * to the code box, so nobody has to open the app to keep syncs going.
 */
export function NotificationsSection() {
  const { t, i18n } = useTranslation();
  const notify = useNotify();
  const [state, setState] = useState<PushState | null>(null);

  useEffect(() => {
    let cancelled = false;
    readPushState()
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch(() => {
        if (!cancelled) setState("off");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Notifications are written in the UI's language; follow a switch.
  useEffect(() => {
    if (state === "on") void updatePushLanguage(i18n.language).catch(() => undefined);
  }, [state, i18n.language]);

  const enable = useMutation({
    mutationFn: () => enablePush(i18n.language),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: (next) => {
      setState(next);
      if (next === "on") notify.success(t("settings.notifications.enabled"));
    },
    onError: () => notify.error(t("settings.notifications.enableFailed")),
  });
  const disable = useMutation({
    mutationFn: disablePush,
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: setState,
    onError: () => notify.error(t("settings.notifications.disableFailed")),
  });
  const test = useMutation({
    mutationFn: sendTestPush,
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: (delivered) =>
      delivered > 0
        ? notify.success(t("settings.notifications.testSent"))
        : notify.error(t("settings.notifications.testFailed")),
    onError: () => notify.error(t("settings.notifications.testFailed")),
  });

  const help = state ? HELP_KEYS[state] : undefined;

  return (
    <div className="space-y-3">
      <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
        {t("settings.notifications.title")}
      </label>
      <p className="text-xs text-[var(--text-muted)]">{t("settings.notifications.description")}</p>
      {state === null ? (
        <LoadingSpinner size="inline" />
      ) : help ? (
        <p className="text-xs text-amber-400" data-testid="push-unavailable">
          {t(help)}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {state === "on" ? (
            <>
              <span
                className="inline-flex items-center gap-1.5 text-sm text-emerald-400"
                data-testid="push-on"
              >
                <Bell size={14} />
                {t("settings.notifications.on")}
              </span>
              <PendingButton
                pending={test.isPending}
                onClick={() => test.mutate()}
                icon={<Send size={14} />}
                className="ms-auto text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--surface-light)] text-[var(--text)] disabled:opacity-50"
              >
                {t("settings.notifications.sendTest")}
              </PendingButton>
              <PendingButton
                pending={disable.isPending}
                onClick={() => disable.mutate()}
                icon={<BellOff size={14} />}
                className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] disabled:opacity-50"
              >
                {t("settings.notifications.turnOff")}
              </PendingButton>
            </>
          ) : (
            <PendingButton
              pending={enable.isPending}
              onClick={() => enable.mutate()}
              icon={<Bell size={14} />}
              data-testid="push-enable"
              className="w-full text-sm font-semibold px-3 py-2 rounded-lg bg-[var(--primary)] text-white disabled:opacity-50"
            >
              {t("settings.notifications.turnOn")}
            </PendingButton>
          )}
        </div>
      )}
    </div>
  );
}
