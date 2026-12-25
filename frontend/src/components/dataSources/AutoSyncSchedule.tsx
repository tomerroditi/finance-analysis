import { useState, useId } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, KeyRound } from "lucide-react";
import { Modal } from "../common/Modal";
import { SelectDropdown } from "../common/SelectDropdown";
import { PendingButton } from "../common/PendingButton";
import { syncSchedulesApi } from "../../services/api";
import type { SyncSchedule } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { humanizeProvider } from "../../utils/textFormatting";
import { SYNC_INTERVALS, hourLabel, nextRunLabel, syncIntervalLabel } from "./syncScheduleLabels";

interface AutoSyncChipProps {
  schedule: SyncSchedule | undefined;
  onEdit: () => void;
  /** The account asks for login details at every sync, so it has no schedule. */
  asksAtSync?: boolean;
}

/** One line on an account card: how often it syncs by itself, and when next. */
export function AutoSyncChip({ schedule, onEdit, asksAtSync = false }: AutoSyncChipProps) {
  const { t } = useTranslation();
  if (asksAtSync) {
    return (
      <span
        data-testid="asks-at-sync-chip"
        title={t("dataSources.storage.manualHint")}
        className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--surface-light)] text-2xs font-semibold text-[var(--text-muted)]"
      >
        <KeyRound size={12} />
        <span>{t("dataSources.storage.manualOnly")}</span>
      </span>
    );
  }
  if (!schedule) return null;
  const off = schedule.interval_days === 0;
  return (
    <button
      type="button"
      onClick={onEdit}
      data-testid="auto-sync-chip"
      title={t("dataSources.autoSync.edit")}
      className={`mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-2xs font-semibold transition-colors ${
        off
          ? "border-[var(--surface-light)] text-[var(--text-muted)] hover:text-[var(--text)]"
          : "border-[var(--primary)]/30 bg-[var(--primary)]/10 text-[var(--primary-text)] hover:bg-[var(--primary)]/20"
      }`}
    >
      <CalendarClock size={12} />
      <span>
        {off
          ? t("dataSources.autoSync.offLong")
          : `${syncIntervalLabel(t, schedule.interval_days)} · ${nextRunLabel(t, schedule)}`}
      </span>
    </button>
  );
}

interface SyncScheduleModalProps {
  schedule: SyncSchedule | null;
  onClose: () => void;
}

/** Pick how often one account syncs by itself, and from what hour. */
export function SyncScheduleModal({ schedule, onClose }: SyncScheduleModalProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [intervalDays, setIntervalDays] = useState<number | null>(null);
  const [hour, setHour] = useState<number | null>(null);
  const currentInterval = intervalDays ?? schedule?.interval_days ?? 7;
  const currentHour = hour ?? schedule?.hour ?? 9;

  const close = () => {
    setIntervalDays(null);
    setHour(null);
    onClose();
  };

  const save = useMutation({
    mutationFn: () =>
      syncSchedulesApi
        .update({
          service: schedule!.service,
          provider: schedule!.provider,
          account_name: schedule!.account_name,
          interval_days: currentInterval,
          hour: currentHour,
        })
        .then((res) => res.data),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { only: [qk.scraping.syncSchedules()] } }),
    onSuccess: (updated) => {
      queryClient.setQueryData<SyncSchedule[]>(qk.scraping.syncSchedules(), (old) =>
        old?.map((s) =>
          s.service === updated.service &&
          s.provider === updated.provider &&
          s.account_name === updated.account_name
            ? updated
            : s,
        ),
      );
      close();
    },
  });

  const intervalOptions = SYNC_INTERVALS.map((days) => ({
    value: String(days),
    label: syncIntervalLabel(t, days),
  }));
  const hourOptions = Array.from({ length: 24 }, (_, h) => ({
    value: String(h),
    label: hourLabel(h),
  }));

  return (
    <Modal
      isOpen={schedule !== null}
      onClose={close}
      title={t("dataSources.autoSync.title")}
      titleIcon={<CalendarClock size={18} />}
      maxWidth="sm"
    >
      {schedule && (
        <div className="p-4 md:p-6 space-y-4" data-testid="sync-schedule-modal">
          <p className="text-sm text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--text)]" dir="auto">
              {schedule.account_name}
            </span>{" "}
            · {humanizeProvider(schedule.provider)}
          </p>
          <div>
            <label id={`${fieldId}-frequency-label`} htmlFor={`${fieldId}-frequency`} className="type-label text-[var(--text-muted)] mb-1.5 block">
              {t("dataSources.autoSync.frequency")}
            </label>
            <SelectDropdown
              id={`${fieldId}-frequency`}
              options={intervalOptions}
              value={String(currentInterval)}
              onChange={(v) => setIntervalDays(Number(v))}
            />
          </div>
          {currentInterval > 0 && (
            <div>
              <label id={`${fieldId}-not-before-label`} htmlFor={`${fieldId}-not-before`} className="type-label text-[var(--text-muted)] mb-1.5 block">
                {t("dataSources.autoSync.notBefore")}
              </label>
              <SelectDropdown
                id={`${fieldId}-not-before`}
                options={hourOptions}
                value={String(currentHour)}
                onChange={(v) => setHour(Number(v))}
              />
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                {t("dataSources.autoSync.hint")}
              </p>
            </div>
          )}
          {save.isError && (
            <p className="text-xs text-red-400">{t("dataSources.autoSync.saveFailed")}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={save.isPending}
              onClick={() => save.mutate()}
              className="px-4 py-2 rounded-lg bg-[var(--primary-solid)] text-white text-sm font-semibold disabled:opacity-50"
            >
              {t("common.save")}
            </PendingButton>
          </div>
        </div>
      )}
    </Modal>
  );
}
