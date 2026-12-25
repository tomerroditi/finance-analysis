import { useTranslation } from "react-i18next";
import type { ImportPreviewRow } from "../../types/importedAccount";
import { formatDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";

/** A file's first rows as they would be imported. */
export function MappingPreviewTable({ rows }: { rows: ImportPreviewRow[] }) {
  const { t } = useTranslation();
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--surface-light)]">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-xs">
          <thead>
            <tr className="type-label border-b border-[var(--surface-light)] text-[var(--text-muted)]">
              <th className="whitespace-nowrap px-3 py-2 text-start">{t("common.date")}</th>
              <th className="whitespace-nowrap px-3 py-2 text-start">{t("common.description")}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right">{t("common.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              // The rows never reorder, and two of them can be identical.
              <tr
                key={index}
                className="border-b border-[var(--surface-light)]/50 last:border-b-0"
              >
                <td className="whitespace-nowrap px-3 py-2 text-start">{formatDate(row.date)}</td>
                <td className="px-3 py-2 text-start">
                  <span dir="auto" className="block max-w-[240px] truncate">
                    {row.description}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {formatCurrency(row.amount, 2, 2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
