import { Fragment, useState, useId } from "react";
import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, KeyRound } from "lucide-react";
import { Modal } from "../common/Modal";
import { SelectDropdown } from "../common/SelectDropdown";
import { PendingButton } from "../common/PendingButton";
import { syncSchedulesApi } from "../../services/api";
import type { SyncSchedule, SyncScheduleDefault } from "../../services/api";
import { qkPrefix } from "../../services/queryKeys";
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

const DEFAULT_CHOICE = "default";

// The last syncs too: when an account counts as overdue follows its schedule.
const SCHEDULE_WRITE_PLAN = { only: [qkPrefix.syncSchedules, qkPrefix.lastScrapes] };

const intervalOptions = (t: TFunction) =>
  SYNC_INTERVALS.map((days) => ({ value: String(days), label: syncIntervalLabel(t, days) }));

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: hourLabel(h),
}));

interface ScheduleFormProps {
  frequencyLabel: string;
  options: { value: string; label: string }[];
  frequency: string;
  onFrequencyChange: (value: string) => void;
  hour: number;
  onHourChange: (hour: number) => void;
  save: { isPending: boolean; isError: boolean; mutate: () => void };
  onCancel: () => void;
  children?: ReactNode;
}

/** The frequency and hour pickers both schedule dialogs share. */
function ScheduleForm({
  frequencyLabel,
  options,
  frequency,
  onFrequencyChange,
  hour,
  onHourChange,
  save,
  onCancel,
  children,
}: ScheduleFormProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  return (
    <>
      <div>
        <label
          id={`${fieldId}-frequency-label`}
          htmlFor={`${fieldId}-frequency`}
          className="type-label text-[var(--text-muted)] mb-1.5 block"
        >
          {frequencyLabel}
        </label>
        <SelectDropdown
          id={`${fieldId}-frequency`}
          options={options}
          value={frequency}
          onChange={onFrequencyChange}
        />
      </div>
      {frequency !== DEFAULT_CHOICE && frequency !== "0" && (
        <div>
          <label
            id={`${fieldId}-not-before-label`}
            htmlFor={`${fieldId}-not-before`}
            className="type-label text-[var(--text-muted)] mb-1.5 block"
          >
            {t("dataSources.autoSync.notBefore")}
          </label>
          <SelectDropdown
            id={`${fieldId}-not-before`}
            options={HOUR_OPTIONS}
            value={String(hour)}
            onChange={(v) => onHourChange(Number(v))}
          />
          <p className="mt-1.5 text-xs text-[var(--text-muted)]">
            {t("dataSources.autoSync.hint")}
          </p>
        </div>
      )}
      {children}
      {save.isError && (
        <p className="text-xs text-red-400">{t("dataSources.autoSync.saveFailed")}</p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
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
    </>
  );
}

interface SyncScheduleModalProps {
  schedule: SyncSchedule | null;
  defaultSchedule: SyncScheduleDefault | undefined;
  onClose: () => void;
}

/** Keep one account on the default schedule, or give it one of its own. */
export function SyncScheduleModal({ schedule, defaultSchedule, onClose }: SyncScheduleModalProps) {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [pickedFrequency, setFrequency] = useState<string | null>(null);
  const [pickedHour, setHour] = useState<number | null>(null);
  const frequency =
    pickedFrequency ??
    (!schedule || schedule.is_default ? DEFAULT_CHOICE : String(schedule.interval_days));
  const hour = pickedHour ?? schedule?.hour ?? 9;

  const close = () => {
    setFrequency(null);
    setHour(null);
    onClose();
  };

  const save = useMutation({
    mutationFn: () => {
      const { service, provider, account_name } = schedule!;
      const account = { service, provider, account_name };
      return (
        frequency === DEFAULT_CHOICE
          ? syncSchedulesApi.reset(account)
          : syncSchedulesApi.update({ ...account, interval_days: Number(frequency), hour })
      ).then((res) => res.data);
    },
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: SCHEDULE_WRITE_PLAN }),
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

  const defaultLabel = !defaultSchedule
    ? t("dataSources.autoSync.default")
    : t("dataSources.autoSync.defaultOption", {
        schedule:
          defaultSchedule.interval_days === 0
            ? syncIntervalLabel(t, 0)
            : t("dataSources.autoSync.fromHour", {
                interval: syncIntervalLabel(t, defaultSchedule.interval_days),
                hour: hourLabel(defaultSchedule.hour),
              }),
      });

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
          <ScheduleForm
            frequencyLabel={t("dataSources.autoSync.frequency")}
            options={[{ value: DEFAULT_CHOICE, label: defaultLabel }, ...intervalOptions(t)]}
            frequency={frequency}
            onFrequencyChange={setFrequency}
            hour={hour}
            onHourChange={setHour}
            save={save}
            onCancel={close}
          />
        </div>
      )}
    </Modal>
  );
}

interface DefaultScheduleModalProps {
  defaultSchedule: SyncScheduleDefault;
  /** The accounts on a schedule of their own. */
  overrides: SyncSchedule[];
  onClose: () => void;
}

/** Change the schedule every account without one of its own follows. */
export function DefaultScheduleModal({
  defaultSchedule,
  overrides,
  onClose,
}: DefaultScheduleModalProps) {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [frequency, setFrequency] = useState(String(defaultSchedule.interval_days));
  const [hour, setHour] = useState(defaultSchedule.hour);
  const [replaceOverrides, setReplaceOverrides] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      syncSchedulesApi
        .updateDefault({
          interval_days: Number(frequency),
          hour,
          clear_overrides: replaceOverrides,
        })
        .then((res) => res.data),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: SCHEDULE_WRITE_PLAN }),
    onSuccess: (updated) => {
      queryClient.setQueryData(qk.scraping.syncScheduleDefault(), updated);
      onClose();
    },
  });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("dataSources.autoSync.defaultTitle")}
      titleIcon={<CalendarClock size={18} />}
      maxWidth="sm"
    >
      <div className="p-4 md:p-6 space-y-4" data-testid="default-schedule-modal">
        <p className="text-sm text-[var(--text-muted)]">
          {t("dataSources.autoSync.defaultIntro")}
        </p>
        <ScheduleForm
          frequencyLabel={t("dataSources.autoSync.defaultFrequency")}
          options={intervalOptions(t)}
          frequency={frequency}
          onFrequencyChange={setFrequency}
          hour={hour}
          onHourChange={setHour}
          save={save}
          onCancel={onClose}
        >
          {overrides.length > 0 && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--surface-light)] p-3">
              <input
                type="checkbox"
                checked={replaceOverrides}
                onChange={(e) => setReplaceOverrides(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">
                  {t("dataSources.autoSync.replaceOverrides", { count: overrides.length })}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                  {overrides.map((s, i) => (
                    <Fragment key={`${s.service}-${s.provider}-${s.account_name}`}>
                      {i > 0 && ", "}
                      <bdi>{`${s.account_name} (${humanizeProvider(s.provider)})`}</bdi>
                    </Fragment>
                  ))}
                </span>
              </span>
            </label>
          )}
        </ScheduleForm>
      </div>
    </Modal>
  );
}
