import { useTranslation } from "react-i18next";
import type { Liability } from "../../services/api";
import { LoadError } from "../common/LoadError";
import { Modal } from "../common/Modal";
import { Skeleton } from "../common/Skeleton";
import { LiabilityAnalysis } from "./LiabilityAnalysis";
import type { AnalysisData } from "./analysisView";

interface Props {
  /** The loan being looked at; none closes the dialog. */
  liability: Liability | undefined;
  onClose: () => void;
  analysisData: AnalysisData | undefined;
  /** The analysis could not be read, so there is nothing to wait for. */
  loadFailed: boolean;
  onRetry: () => unknown;
  onGenerate: () => void;
  isGenerating: boolean;
}

/** The dialog around one loan's {@link LiabilityAnalysis}: loading, failed, or shown. */
export function LiabilityAnalysisModal({
  liability,
  onClose,
  analysisData,
  loadFailed,
  onRetry,
  onGenerate,
  isGenerating,
}: Props) {
  const { t } = useTranslation();

  return (
    <Modal
      isOpen={!!liability}
      onClose={onClose}
      title={liability?.name ?? t("liabilities.analysis")}
      maxWidth="3xl"
    >
      <div className="p-4 md:p-6">
        {liability && analysisData ? (
          <LiabilityAnalysis
            key={liability.id}
            liability={liability}
            data={analysisData}
            onGenerate={onGenerate}
            isGenerating={isGenerating}
          />
        ) : loadFailed ? (
          <LoadError onRetry={onRetry} />
        ) : (
          <div className="space-y-4">
            <Skeleton variant="card" className="h-24" />
            <Skeleton variant="card" className="h-20" />
            <Skeleton variant="card" className="h-64" />
          </div>
        )}
      </div>
    </Modal>
  );
}
