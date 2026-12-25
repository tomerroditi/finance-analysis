import { addMonths } from "date-fns/addMonths";
import { format } from "date-fns/format";
import { parseISO } from "date-fns/parseISO";
import type { Liability } from "../../services/api";
import { todayISO } from "../../utils/dateFormatting";

/** One month of `/analytics/debt-payments-over-time`. */
export interface DebtPaymentMonth {
  month: string;
  amount: number;
  tags: Record<string, number>;
}

/** How many months the payments chart covers, ending at the last payment. */
const PAYMENT_MONTHS = 24;

/** The day a loan's last scheduled payment is due ("YYYY-MM-DD"). */
export function plannedEnd(loan: Pick<Liability, "start_date" | "term_months">): string {
  return format(addMonths(parseISO(loan.start_date), loan.term_months), "yyyy-MM-dd");
}

/** The date a loan being closed starts from: its last payment, never a future day. */
export function defaultPayOffDate(loan: Pick<Liability, "last_payment_date">): string {
  const today = todayISO();
  const last = loan.last_payment_date;
  return last && last < today ? last : today;
}

/** What the open loans (at least one) add up to. */
export function summarizeOpenLoans(loans: Liability[]) {
  const sum = (pick: (loan: Liability) => number) =>
    loans.reduce((total, loan) => total + pick(loan), 0);
  const paid = sum((loan) => loan.total_paid);
  const cost = sum((loan) => loan.principal_amount + loan.total_interest);
  const last = loans
    .map((loan) => ({ name: loan.name, date: plannedEnd(loan) }))
    .reduce((a, b) => (b.date > a.date ? b : a));
  return {
    debt: sum((loan) => loan.remaining_balance),
    monthly: sum((loan) => loan.monthly_payment),
    interest: sum((loan) => loan.total_interest),
    paid,
    /** Everything the loans cost over their life, interest included. */
    cost,
    percentPaid: cost > 0 ? Math.min((paid / cost) * 100, 100) : 0,
    /** The loan that ends last, or null once its planned end has passed. */
    last: last.date >= todayISO() ? last : null,
  };
}

/** What the paid-off loans came to. */
export function summarizePaidOffLoans(loans: Liability[]) {
  const dates = loans.flatMap((loan) => loan.paid_off_date ?? []).sort();
  return {
    count: loans.length,
    borrowed: loans.reduce((total, loan) => total + loan.principal_amount, 0),
    paid: loans.reduce((total, loan) => total + loan.total_paid, 0),
    lastPaidOff: dates[dates.length - 1] ?? null,
  };
}

/**
 * Rows and series for the monthly payments chart: the last 24 months up to the
 * latest payment, with the months nothing was paid kept as gaps.
 *
 * Series are keyed by position, because Recharts reads a dot in a key as a
 * path; a tag that belongs to a tracked loan goes by the loan's name.
 */
export function paymentsChart(months: DebtPaymentMonth[], loans: Liability[]) {
  if (months.length === 0) return { series: [], rows: [], total: 0 };

  const byMonth = new Map(months.map((entry) => [entry.month, entry]));
  const keys = months.map((entry) => entry.month).sort();
  const lastMonth = parseISO(`${keys[keys.length - 1]}-01`);
  const shown: string[] = [];
  for (let back = PAYMENT_MONTHS - 1; back >= 0; back--) {
    const month = format(addMonths(lastMonth, -back), "yyyy-MM");
    if (month >= keys[0]) shown.push(month);
  }

  const loanNames = new Map(loans.map((loan) => [loan.tag, loan.name]));
  // Open loans first, in the page's order, so a loan keeps the colour it has in
  // the debt chart.
  const order = [...loans]
    .sort((a, b) => Number(!!a.is_paid_off) - Number(!!b.is_paid_off))
    .map((loan) => loan.tag);
  const rank = (tag: string) => (order.includes(tag) ? order.indexOf(tag) : order.length);
  const tags = [...new Set(shown.flatMap((m) => Object.keys(byMonth.get(m)?.tags ?? {})))].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
  const series = tags.map((tag, i) => ({ key: `tag${i}`, name: loanNames.get(tag) ?? tag }));
  let total = 0;
  const rows = shown.map((month) => {
    const row: Record<string, number | string> = { month };
    tags.forEach((tag, i) => {
      const amount = byMonth.get(month)?.tags[tag] ?? 0;
      row[series[i].key] = amount;
      total += amount;
    });
    return row;
  });
  return { series, rows, total };
}

export interface UntrackedPayments {
  tag: string;
  total: number;
  months: number;
  lastMonth: string;
}

/**
 * Tags that carry loan payments but belong to no loan on the page, the most
 * recently paid first.
 *
 * @param freeTags - The Liabilities tags no loan uses yet.
 */
export function untrackedPayments(
  months: DebtPaymentMonth[],
  freeTags: string[],
): UntrackedPayments[] {
  return freeTags
    .flatMap((tag) => {
      const paid = months.filter((entry) => (entry.tags[tag] ?? 0) > 0);
      if (paid.length === 0) return [];
      return {
        tag,
        total: paid.reduce((sum, entry) => sum + entry.tags[tag], 0),
        months: paid.length,
        lastMonth: paid.map((entry) => entry.month).sort()[paid.length - 1],
      };
    })
    .sort((a, b) => b.lastMonth.localeCompare(a.lastMonth) || b.total - a.total);
}
