import { useMutation } from "@tanstack/react-query";
import { liabilitiesApi, type NewLoanPayment } from "../services/api";
import { qkPrefix } from "../services/queryKeys";

/** A payment being changed: its new date and amount. */
export interface PaymentChange {
  id: number;
  date: string;
  amount: number;
}

/**
 * The writes on the payments the user records on one loan.
 *
 * Such a payment is a record on the loan alone, so nothing beyond the loans
 * and the retirement plan (which carries their balances) is read again. Which
 * scheduled payment it stands for, and what is then left to pay, only the
 * server knows, so each of these waits for it.
 */
export function useLoanPayments(loanId: number) {
  const onMutate = () => ({
    refresh: {
      first: [["liabilities", "analysis", loanId], ["liabilities", "list"]],
      only: [qkPrefix.liabilities, qkPrefix.fire],
    },
  });

  const add = useMutation({
    mutationFn: (payments: NewLoanPayment[]) => liabilitiesApi.addPayments(loanId, payments),
    onMutate,
  });
  const change = useMutation({
    mutationFn: ({ id, ...payment }: PaymentChange) =>
      liabilitiesApi.updatePayment(loanId, id, payment),
    onMutate,
  });
  const remove = useMutation({
    mutationFn: (paymentId: number) => liabilitiesApi.deletePayment(loanId, paymentId),
    onMutate,
  });
  return { add, change, remove };
}
