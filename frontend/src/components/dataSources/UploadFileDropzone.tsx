import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { UploadCloud } from "lucide-react";
import { IMPORT_FILE_TYPES, importFileProblem } from "./importFile";

interface UploadFileDropzoneProps {
  onFile: (file: File) => void;
}

/** Takes a CSV or XLSX file, dropped on it or picked from the device. */
export function UploadFileDropzone({ onFile }: UploadFileDropzoneProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const take = (file: File | undefined) => {
    if (!file) return;
    const found = importFileProblem(file);
    setProblem(found && t(found));
    if (!found) onFile(file);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          take(e.dataTransfer.files[0]);
        }}
        className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-8 text-sm text-[var(--text-muted)] transition-colors ${
          isDragOver
            ? "border-[var(--primary)] bg-[var(--primary)]/5"
            : "border-[var(--surface-light)] hover:border-[var(--primary)]/50"
        }`}
      >
        <UploadCloud size={32} />
        {t("dataSources.import.dropzoneHint")}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={IMPORT_FILE_TYPES}
        aria-label={t("dataSources.import.fileLabel")}
        className="hidden"
        onChange={(e) => {
          take(e.target.files?.[0]);
          // Picking the same file again must fire another change.
          e.target.value = "";
        }}
      />
      {problem && (
        <p role="alert" className="text-xs text-red-400">
          {problem}
        </p>
      )}
    </div>
  );
}
