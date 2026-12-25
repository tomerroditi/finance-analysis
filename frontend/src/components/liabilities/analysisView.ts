import { todayISO } from "../../utils/dateFormatting";

export interface ScheduleEntry {
  payment_number: number;
  date: string;
  payment: number;
  principal_portion: number;
  interest_portion: number;
  remaining_balance: number;
  /** The annual rate (%) this payment was priced at. */
  annual_rate: number;
}

export interface PaymentComparison {
  date: string;
  expected_payment: number;
  actual_payment: number;
  difference: number;
  /** The part of `actual_payment` the user recorded by hand. */
  recorded_payment?: number;
}

/** A payment the user recorded on the loan, having no transaction for it. */
export interface RecordedPayment {
  id: number;
  date: string;
  amount: number;
  /** Its real transaction is on file, so this one is not counted. */
  superseded: boolean;
}

/** A scheduled payment due by today with none on file. */
export interface MissingPayment {
  payment_number: number;
  date: string;
  amount: number;
}

export interface AnalysisData {
  schedule: ScheduleEntry[];
  transactions: Array<Record<string, unknown>>;
  actual_vs_expected: PaymentComparison[];
  /** Newest first. Absent from an answer cached by an older version. */
  recorded_payments?: RecordedPayment[];
  missing_payments?: MissingPayment[];
  summary: {
    total_receipts: number;
    total_payments: number;
    total_interest_cost: number;
    interest_paid: number;
    interest_remaining: number;
    monthly_payment: number;
    remaining_balance: number;
    percent_paid: number;
    payments_made: number;
    /** How many scheduled payments the balance stands for. */
    schedule_position?: number;
  };
}

export interface ScheduleYear {
  year: string;
  entries: ScheduleEntry[];
  payment: number;
  principal: number;
  interest: number;
  /** What is still owed after the year's last payment. */
  balance: number;
}

/** The amortization schedule folded into calendar years, in order. */
export function scheduleByYear(schedule: ScheduleEntry[]): ScheduleYear[] {
  const years = new Map<string, ScheduleYear>();
  for (const entry of schedule) {
    const year = entry.date.slice(0, 4);
    const row = years.get(year) ?? {
      year,
      entries: [],
      payment: 0,
      principal: 0,
      interest: 0,
      balance: 0,
    };
    row.entries.push(entry);
    row.payment += entry.payment;
    row.principal += entry.principal_portion;
    row.interest += entry.interest_portion;
    row.balance = entry.remaining_balance;
    years.set(year, row);
  }
  return [...years.values()];
}

export type PaymentStatus = "paid" | "over" | "under" | "missing" | "due";

export interface PaymentRow extends PaymentComparison {
  status: PaymentStatus;
}

/** A gap below this is rounding, not a payment that differed. */
const SAME_AMOUNT = 1;

function statusOf(row: PaymentComparison): PaymentStatus {
  if (row.actual_payment === 0) return row.date > todayISO() ? "due" : "missing";
  if (Math.abs(row.difference) < SAME_AMOUNT) return "paid";
  return row.difference > 0 ? "over" : "under";
}

/**
 * Each month's payment against the plan, newest first. A loan closed early
 * owes nothing after that day, so its later empty months are left out.
 */
export function paymentRows(
  comparison: PaymentComparison[],
  paidOffDate?: string | null,
): PaymentRow[] {
  return comparison
    .filter((row) => !paidOffDate || row.date <= paidOffDate || row.actual_payment > 0)
    .map((row) => ({ ...row, status: statusOf(row) }))
    .reverse();
}

export interface RatePeriod {
  /** The first payment priced at this rate. */
  date: string;
  rate: number;
  payment: number;
  /** Percentage points against the period before; `null` for the first. */
  change: number | null;
}

/** Each rate the loan has had up to today, newest first. */
export function rateHistory(schedule: ScheduleEntry[]): RatePeriod[] {
  const periods: RatePeriod[] = [];
  for (const { date, annual_rate: rate, payment } of schedule) {
    const last = periods.at(-1);
    if (last && (date > todayISO() || last.rate === rate)) continue;
    periods.push({ date, rate, payment, change: last ? rate - last.rate : null });
  }
  return periods.reverse();
}

/** Whether a date and amount can be a payment on a loan taken on `loanStart`. */
export function canBePayment(
  payment: { date: string; amount: number },
  loanStart: string,
): boolean {
  return payment.amount > 0 && payment.date >= loanStart && payment.date <= todayISO();
}
