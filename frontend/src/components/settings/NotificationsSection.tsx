import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Bell, BellOff, Send } from "lucide-react";
import { PendingButton } from "../common/PendingButton";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { SETTINGS_BUTTON, SETTINGS_BUTTON_PRIMARY, SettingRow } from "./SettingsPrimitives";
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
    <SettingRow
      data-testid="settings-notifications"
      label={t("settings.notifications.title")}
      description={
        <>
          <p>{t("settings.notifications.description")}</p>
          {help && (
            <p className="mt-1.5 text-amber-400" data-testid="push-unavailable">
              {t(help)}
            </p>
          )}
          {state === "on" && (
            <p
              className="mt-1.5 inline-flex items-center gap-1.5 text-emerald-400"
              data-testid="push-on"
            >
              <Bell size={14} />
              {t("settings.notifications.on")}
            </p>
          )}
        </>
      }
      control={
        state === null ? (
          <LoadingSpinner size="inline" />
        ) : state === "on" ? (
          <div className="flex flex-wrap items-center gap-2">
            <PendingButton
              pending={test.isPending}
              onClick={() => test.mutate()}
              icon={<Send size={14} />}
              className={SETTINGS_BUTTON}
            >
              {t("settings.notifications.sendTest")}
            </PendingButton>
            <PendingButton
              pending={disable.isPending}
              onClick={() => disable.mutate()}
              icon={<BellOff size={14} />}
              className={SETTINGS_BUTTON}
            >
              {t("settings.notifications.turnOff")}
            </PendingButton>
          </div>
        ) : help ? undefined : (
          <PendingButton
            pending={enable.isPending}
            onClick={() => enable.mutate()}
            icon={<Bell size={14} />}
            data-testid="push-enable"
            className={SETTINGS_BUTTON_PRIMARY}
          >
            {t("settings.notifications.turnOn")}
          </PendingButton>
        )
      }
    />
  );
}
