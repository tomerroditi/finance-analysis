import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { EmptyState } from "./EmptyState";

interface ConnectAccountsEmptyStateProps {
  /** Already-translated headline. */
  title: string;
  /** Already-translated supporting copy. */
  description: string;
}

/** The connect → scrape → analyse walkthrough of a page with no data yet. */
export function ConnectAccountsEmptyState({ title, description }: ConnectAccountsEmptyStateProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <EmptyState
      title={title}
      description={description}
      steps={[
        {
          title: t("emptyStates.connectStep.title"),
          description: t("emptyStates.connectStep.description"),
        },
        {
          title: t("emptyStates.scrapeStep.title"),
          description: t("emptyStates.scrapeStep.description"),
        },
        {
          title: t("emptyStates.analyseStep.title"),
          description: t("emptyStates.analyseStep.description"),
        },
      ]}
      cta={{
        label: t("emptyStates.connectAccounts"),
        onClick: () => navigate("/data-sources"),
      }}
      demoOffer
    />
  );
}
