import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Banknote, CreditCard, Download, Landmark } from "lucide-react";
import { useNotify } from "../../context/DialogContext";
import { importedAccountsApi } from "../../services/api";
import { qkPrefix } from "../../services/queryKeys";
import type { ColumnMapping, ImportedAccount, ImportService } from "../../types/importedAccount";
import { serverMessage } from "../../utils/serverMessage";
import { Modal } from "../common/Modal";
import { ColumnMappingForm } from "./ColumnMappingForm";
import { UploadFileDropzone } from "./UploadFileDropzone";

const SERVICES = [
  { service: "banks", icon: Landmark, label: "dataSources.bankAccount" },
  { service: "credit_cards", icon: CreditCard, label: "dataSources.creditCard" },
  { service: "cash", icon: Banknote, label: "dataSources.cash" },
] as const;

const FIELD =
  "w-full rounded-xl border border-[var(--surface-light)] bg-[var(--surface-base)] px-4 py-3 text-sm outline-none focus:border-[var(--primary)]";

/**
 * Adds an account fed by files: what it is, its name, then its first file and
 * how to read it. Mount it to open it, so every opening starts clean.
 */
export function ImportAccountWizard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const id = useId();
  const [service, setService] = useState<ImportService>("banks");
  const [provider, setProvider] = useState("");
  const [accountName, setAccountName] = useState("");
  const [isNamed, setIsNamed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  // The account a failed upload left behind: the next try fills it rather
  // than adding it again, which its name would refuse.
  const createdId = useRef<number | null>(null);

  const importMutation = useMutation({
    mutationFn: async ({ mapping, upload }: { mapping: ColumnMapping; upload: File }) => {
      if (createdId.current === null) {
        const created = await importedAccountsApi.create({
          service,
          provider: provider.trim(),
          account_name: accountName.trim(),
          mapping,
        });
        createdId.current = created.data.id;
      } else {
        await importedAccountsApi.updateMapping(createdId.current, mapping);
      }
      return importedAccountsApi.upload(createdId.current, upload).then((res) => res.data);
    },
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { first: [qkPrefix.importedAccounts] } }),
    onSuccess: (summary) => {
      notify.success(
        t("dataSources.import.summary", {
          inserted: summary.inserted,
          duplicates: summary.skipped_duplicates,
          invalid: summary.dropped_invalid,
        }),
      );
      onClose();
    },
    onError: (error) =>
      notify.error(serverMessage(error) ?? t("dataSources.import.uploadFailed")),
  });

  return (
    <Modal isOpen onClose={onClose} title={t("dataSources.import.title")} maxWidth="2xl">
      <div className="space-y-4 p-4 md:p-6">
        {!isNamed ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setIsNamed(true);
            }}
          >
            <div role="group" aria-labelledby={`${id}-kind`}>
              <p id={`${id}-kind`} className="type-label mb-1.5 text-[var(--text-muted)]">
                {t("dataSources.import.kindLabel")}
              </p>
              <div className="flex gap-2">
                {SERVICES.map(({ service: option, icon: Icon, label }) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={service === option}
                    onClick={() => setService(option)}
                    className={`flex flex-1 flex-col items-center gap-1.5 rounded-xl border p-3 text-xs transition-colors ${
                      service === option
                        ? "border-[var(--primary)] bg-[var(--primary)]/10 font-bold"
                        : "border-[var(--surface-light)] text-[var(--text-muted)]"
                    }`}
                  >
                    <Icon size={20} />
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label
                htmlFor={`${id}-provider`}
                className="type-label mb-1.5 block text-[var(--text-muted)]"
              >
                {t("dataSources.import.providerLabel")}
              </label>
              <input
                id={`${id}-provider`}
                type="text"
                maxLength={100}
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder={t("dataSources.import.providerPlaceholder")}
                className={FIELD}
              />
            </div>
            <div>
              <label
                htmlFor={`${id}-name`}
                className="type-label mb-1.5 block text-[var(--text-muted)]"
              >
                {t("dataSources.import.nameLabel")}
              </label>
              <input
                id={`${id}-name`}
                type="text"
                maxLength={100}
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder={t("dataSources.import.namePlaceholder")}
                className={FIELD}
              />
            </div>
            <button
              type="submit"
              disabled={!provider.trim() || !accountName.trim()}
              className="w-full rounded-xl bg-[var(--primary-solid)] px-5 py-3 font-bold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("common.next")}
            </button>
          </form>
        ) : !file ? (
          <>
            <UploadFileDropzone onFile={setFile} />
            <FormatNotes />
            <button
              type="button"
              onClick={() => setIsNamed(false)}
              className="w-full py-3 text-sm font-bold text-[var(--text-muted)] transition-colors hover:text-white"
            >
              {t("common.back")}
            </button>
          </>
        ) : (
          <>
            <ColumnMappingForm
              file={file}
              saveLabel={t("dataSources.import.saveAndImport")}
              saving={importMutation.isPending}
              onSave={(mapping) => importMutation.mutate({ mapping, upload: file })}
            />
            <button
              type="button"
              onClick={() => setFile(null)}
              className={`w-full py-2 text-sm font-bold text-[var(--text-muted)] transition-colors hover:text-white ${
                importMutation.isPending ? "invisible" : ""
              }`}
            >
              {t("dataSources.import.otherFile")}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

interface EditMappingModalProps {
  account: ImportedAccount;
  onClose: () => void;
}

/**
 * Changes how an imported account's next files are read. The columns to pick
 * from come from a file, which is only looked at, never imported.
 */
export function EditMappingModal({ account, onClose }: EditMappingModalProps) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [file, setFile] = useState<File | null>(null);

  const saveMutation = useMutation({
    mutationFn: (mapping: ColumnMapping) =>
      importedAccountsApi.updateMapping(account.id, mapping),
    meta: { reportsOwnError: true },
    onMutate: () => ({ refresh: { only: [qkPrefix.importedAccounts] } }),
    onSuccess: () => {
      notify.success(t("dataSources.import.mappingSaved"));
      onClose();
    },
    onError: (error) =>
      notify.error(serverMessage(error) ?? t("dataSources.import.mappingSaveFailed")),
  });

  return (
    <Modal isOpen onClose={onClose} title={t("dataSources.import.editMapping")} maxWidth="2xl">
      <div className="space-y-4 p-4 md:p-6">
        {file ? (
          <ColumnMappingForm
            file={file}
            initialMapping={account.mapping}
            saveLabel={t("dataSources.import.saveMapping")}
            saving={saveMutation.isPending}
            onSave={(mapping) => saveMutation.mutate(mapping)}
          />
        ) : (
          <>
            <p className="text-sm text-[var(--text-muted)]">
              {t("dataSources.import.editMappingHint")}
            </p>
            <UploadFileDropzone onFile={setFile} />
          </>
        )}
      </div>
    </Modal>
  );
}

/** What a file has to hold, and an example to download. */
function FormatNotes() {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 rounded-2xl border border-blue-500/15 bg-blue-500/5 p-4 text-xs">
      <p className="font-bold">{t("dataSources.import.formatTitle")}</p>
      <ul className="list-inside list-disc space-y-1 text-[var(--text-muted)]">
        {(["required", "optional", "types", "banner", "repeat"] as const).map((note) => (
          <li key={note}>{t(`dataSources.import.formatNotes.${note}`)}</li>
        ))}
      </ul>
      <a
        href={importedAccountsApi.templateUrl}
        download
        className="inline-flex items-center gap-1.5 font-semibold text-[var(--primary-text)] underline"
      >
        <Download size={14} />
        {t("dataSources.import.template")}
      </a>
    </div>
  );
}
