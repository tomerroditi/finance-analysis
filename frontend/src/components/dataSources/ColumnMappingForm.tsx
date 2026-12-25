import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { importedAccountsApi } from "../../services/api";
import {
  DATE_FORMATS,
  type AmountMapping,
  type ColumnMapping,
  type DateFormat,
  type ImportPreview,
  type SignConvention,
} from "../../types/importedAccount";
import { serverMessage } from "../../utils/serverMessage";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { NumberInput } from "../common/NumberInput";
import { PendingButton } from "../common/PendingButton";
import { MappingPreviewTable } from "./MappingPreviewTable";

const EMPTY_MAPPING: ColumnMapping = {
  skip_rows: 0,
  date: { column: "", format: "auto" },
  description: { column: "" },
  amount: { mode: "single", column: "", sign_convention: "positive_is_income" },
  category: { column: null },
  tag: { column: null },
  account_number: { column: null },
};

const MAX_SKIPPED_ROWS = 100;
/** Typing a number of rows to skip asks once, not once per digit. */
const PREVIEW_DELAY_MS = 250;

const CONTROL =
  "w-full rounded-xl border border-[var(--surface-light)] bg-[var(--surface-base)] px-3 py-2 text-sm outline-none focus:border-[var(--primary)]";

interface ColumnMappingFormProps {
  file: File;
  initialMapping?: ColumnMapping;
  saveLabel: string;
  saving: boolean;
  onSave: (mapping: ColumnMapping) => void;
}

/**
 * Says which of a file's columns holds each field, over a live preview of the
 * rows as they would be imported. A saved column this file does not have
 * counts as not picked.
 */
export function ColumnMappingForm({
  file,
  initialMapping,
  saveLabel,
  saving,
  onSave,
}: ColumnMappingFormProps) {
  const { t } = useTranslation();
  const id = useId();
  const [mapping, setMapping] = useState(initialMapping ?? EMPTY_MAPPING);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let superseded = false;
    const timer = setTimeout(() => {
      importedAccountsApi.preview(file, mapping).then(
        (res) => {
          if (superseded) return;
          setPreview(res.data);
          setProblem(null);
        },
        (error) => {
          if (superseded) return;
          setPreview({ rows: [], dropped_invalid: 0, raw_headers: [] });
          setProblem(serverMessage(error) ?? t("dataSources.import.previewFailed"));
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      superseded = true;
      clearTimeout(timer);
    };
  }, [file, mapping, t]);

  const headers = preview?.raw_headers ?? [];
  const inFile = (column: string | null) => !!column && headers.includes(column);
  const { amount } = mapping;
  const amountColumns =
    amount.mode === "single" ? [amount.column] : [amount.debit_column, amount.credit_column];
  const isComplete = [mapping.date.column, mapping.description.column, ...amountColumns].every(
    inFile,
  );

  const patch = (change: Partial<ColumnMapping>) =>
    setMapping((current) => ({ ...current, ...change }));
  const setAmount = (next: AmountMapping) => patch({ amount: next });

  const save = () => {
    const optional = (field: { column: string | null }) => ({
      column: inFile(field.column) ? field.column : null,
    });
    onSave({
      ...mapping,
      category: optional(mapping.category),
      tag: optional(mapping.tag),
      account_number: optional(mapping.account_number),
    });
  };

  const columnField = (
    name: string,
    value: string | null,
    onChange: (column: string) => void,
    optional = false,
  ) => (
    <div>
      <label htmlFor={`${id}-${name}`} className="type-label mb-1.5 block text-[var(--text-muted)]">
        {t(`dataSources.import.field.${name}`)}
      </label>
      <select
        id={`${id}-${name}`}
        value={inFile(value) ? (value ?? "") : ""}
        onChange={(e) => onChange(e.target.value)}
        className={CONTROL}
      >
        <option value="">
          {t(optional ? "dataSources.import.noColumn" : "dataSources.import.pickColumn")}
        </option>
        {headers.map((header) => (
          <option key={header} value={header}>
            {header}
          </option>
        ))}
      </select>
    </div>
  );

  if (!preview) return <LoadingSpinner />;

  return (
    <div className="space-y-4">
      <p className="truncate text-sm font-semibold" dir="auto">
        {file.name}
      </p>
      {problem && (
        <p role="alert" className="text-sm text-red-400">
          {problem}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {columnField("date", mapping.date.column, (column) =>
          patch({ date: { ...mapping.date, column } }),
        )}
        <div>
          <label
            htmlFor={`${id}-format`}
            className="type-label mb-1.5 block text-[var(--text-muted)]"
          >
            {t("dataSources.import.field.dateFormat")}
          </label>
          <select
            id={`${id}-format`}
            value={mapping.date.format}
            onChange={(e) =>
              patch({ date: { ...mapping.date, format: e.target.value as DateFormat } })
            }
            className={CONTROL}
          >
            {DATE_FORMATS.map((format) => (
              <option key={format} value={format}>
                {format === "auto"
                  ? t("dataSources.import.formatAuto")
                  : format === "excel_serial"
                    ? t("dataSources.import.formatExcelSerial")
                    : format === "iso"
                      ? "YYYY-MM-DD"
                      : format.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {columnField("description", mapping.description.column, (column) =>
          patch({ description: { column } }),
        )}
        <div role="group" aria-labelledby={`${id}-amount-mode`}>
          <p id={`${id}-amount-mode`} className="type-label mb-1.5 text-[var(--text-muted)]">
            {t("dataSources.import.field.amountMode")}
          </p>
          <div className="flex gap-2">
            {(["single", "split"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={amount.mode === mode}
                onClick={() => {
                  if (mode === amount.mode) return;
                  setAmount(
                    mode === "single"
                      ? { mode, column: "", sign_convention: "positive_is_income" }
                      : { mode, debit_column: "", credit_column: "" },
                  );
                }}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs transition-colors ${
                  amount.mode === mode
                    ? "border-[var(--primary)] bg-[var(--primary)]/10 font-bold"
                    : "border-[var(--surface-light)] text-[var(--text-muted)]"
                }`}
              >
                {t(`dataSources.import.amountMode.${mode}`)}
              </button>
            ))}
          </div>
        </div>

        {amount.mode === "single" ? (
          <>
            {columnField("amount", amount.column, (column) => setAmount({ ...amount, column }))}
            <div>
              <label
                htmlFor={`${id}-sign`}
                className="type-label mb-1.5 block text-[var(--text-muted)]"
              >
                {t("dataSources.import.field.sign")}
              </label>
              <select
                id={`${id}-sign`}
                value={amount.sign_convention}
                onChange={(e) =>
                  setAmount({ ...amount, sign_convention: e.target.value as SignConvention })
                }
                className={CONTROL}
              >
                <option value="positive_is_income">{t("dataSources.import.signIncome")}</option>
                <option value="positive_is_expense">{t("dataSources.import.signExpense")}</option>
              </select>
            </div>
          </>
        ) : (
          <>
            {columnField("debit", amount.debit_column, (column) =>
              setAmount({ ...amount, debit_column: column }),
            )}
            {columnField("credit", amount.credit_column, (column) =>
              setAmount({ ...amount, credit_column: column }),
            )}
          </>
        )}

        {columnField(
          "category",
          mapping.category.column,
          (column) => patch({ category: { column: column || null } }),
          true,
        )}
        {columnField(
          "tag",
          mapping.tag.column,
          (column) => patch({ tag: { column: column || null } }),
          true,
        )}
        {columnField(
          "accountNumber",
          mapping.account_number.column,
          (column) => patch({ account_number: { column: column || null } }),
          true,
        )}
        <div>
          <label htmlFor={`${id}-skip`} className="type-label mb-1.5 block text-[var(--text-muted)]">
            {t("dataSources.import.field.skipRows")}
          </label>
          <NumberInput
            id={`${id}-skip`}
            value={mapping.skip_rows}
            onValueChange={(rows) =>
              patch({ skip_rows: Math.min(MAX_SKIPPED_ROWS, Math.trunc(rows)) })
            }
            allowNegative={false}
            min={0}
            max={MAX_SKIPPED_ROWS}
            className={CONTROL}
          />
        </div>
      </div>

      {isComplete && (
        <section className="space-y-2">
          <h3 className="type-label text-[var(--text-muted)]">
            {t("dataSources.import.previewTitle")}
          </h3>
          {preview.rows.length > 0 ? (
            <MappingPreviewTable rows={preview.rows} />
          ) : (
            <p className="text-xs text-[var(--text-muted)]">{t("dataSources.import.noRows")}</p>
          )}
          {preview.dropped_invalid > 0 && (
            <p className="text-xs text-amber-400">
              {t("dataSources.import.rowsUnreadable", { count: preview.dropped_invalid })}
            </p>
          )}
        </section>
      )}

      <PendingButton
        pending={saving}
        disabled={!isComplete}
        onClick={save}
        className="w-full rounded-xl bg-[var(--primary-solid)] px-5 py-3 font-bold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saveLabel}
      </PendingButton>
    </div>
  );
}
