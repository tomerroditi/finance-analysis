import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cardBillingApi, type CardBillingLogin } from "../services/api";
import { qkPrefix } from "../services/queryKeys";

/**
 * Mark one card of a login as canceled, or as in use again.
 *
 * The card changes on click and is put back if the write fails. The mark
 * feeds no figure, so only the card list is asked again.
 */
export function useCardCanceled() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cardBillingApi.setCanceled,
    onMutate: ({ provider, account_name, account_number, canceled }) => {
      const before = queryClient.getQueriesData<CardBillingLogin[]>({
        queryKey: qkPrefix.cardBilling,
      });
      queryClient.setQueriesData<CardBillingLogin[]>(
        { queryKey: qkPrefix.cardBilling },
        (logins) =>
          logins?.map((login) =>
            login.provider === provider && login.account_name === account_name
              ? {
                  ...login,
                  cards: login.cards.map((card) =>
                    card.account_number === account_number ? { ...card, canceled } : card,
                  ),
                }
              : login,
          ),
      );
      return {
        restore: () => before.forEach(([key, data]) => queryClient.setQueryData(key, data)),
        refresh: { only: [qkPrefix.cardBilling] },
      };
    },
    onError: (_error, _variables, context) => context?.restore(),
  });
}
