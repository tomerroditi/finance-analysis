/** An account fed by CSV or XLSX files; mirrors backend/routes/imported_accounts.py. */

export type ImportService = "banks" | "credit_cards" | "cash";

export const DATE_FORMATS = [
  "auto",
  "iso",
  "dd/mm/yyyy",
  "mm/dd/yyyy",
  "dd-mm-yyyy",
  "dd.mm.yyyy",
  "excel_serial",
] as const;

export type DateFormat = (typeof DATE_FORMATS)[number];

export type SignConvention = "positive_is_income" | "positive_is_expense";

export type AmountMapping =
  | { mode: "single"; column: string; sign_convention: SignConvention }
  | { mode: "split"; debit_column: string; credit_column: string };

/** Which column of the file holds each field; "" or null is not picked. */
export interface ColumnMapping {
  skip_rows: number;
  date: { column: string; format: DateFormat };
  description: { column: string };
  amount: AmountMapping;
  category: { column: string | null };
  tag: { column: string | null };
  account_number: { column: string | null };
}

export interface ImportedAccount {
  id: number;
  service: ImportService;
  provider: string;
  account_name: string;
  mapping: ColumnMapping;
  /** Day of the last upload (YYYY-MM-DD); null before the first. */
  last_import_date: string | null;
}

export interface ImportPreviewRow {
  date: string;
  description: string;
  amount: number;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  dropped_invalid: number;
  raw_headers: string[];
}

export interface ImportSummary {
  inserted: number;
  skipped_duplicates: number;
  dropped_invalid: number;
}
