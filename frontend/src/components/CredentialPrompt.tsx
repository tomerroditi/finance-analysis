import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, RefreshCw } from "lucide-react";
import { Modal } from "./common/Modal";
import { PendingButton } from "./common/PendingButton";
import { CredentialField } from "./dataSources/CredentialField";
import { useScraping } from "../hooks/useScraping";
import { useCredentialPromptStore } from "../stores/credentialPromptStore";
import type { CredentialRequest } from "../stores/credentialPromptStore";
import { isTouchDevice } from "../utils/chartStyle";
import {
  INTERNATIONAL_PHONE_PROVIDERS,
  isValidIsraeliMobile,
} from "../utils/phoneNumbers";
import { serverMessage } from "../utils/serverMessage";
import { humanizeProvider } from "../utils/textFormatting";

const autoCompleteFor = (field: string) =>
  field === "password"
    ? "current-password"
    : ["username", "userCode", "email", "id"].includes(field)
      ? "username"
      : "off";

/**
 * Asks for the login details an account does not save, once per sync.
 *
 * Mounted once in `Layout`: `useScraping` queues a sync here whenever its
 * account has something to ask for, whichever page or dialog started it.
 * What is typed lives in the form below and goes with it.
 */
export function CredentialPrompt() {
  const { t } = useTranslation();
  const { queue, next, clear } = useCredentialPromptStore();
  const request = queue[0];

  return (
    <Modal
      isOpen={!!request}
      onClose={clear}
      title={t("credentialPrompt.title")}
      titleIcon={<KeyRound size={18} className="text-[var(--primary-text)]" />}
      maxWidth="sm"
      zIndex="z-[60]"
    >
      {request && (
        <CredentialForm
          key={`${request.account.service}|${request.account.provider}|${request.account.account_name}`}
          request={request}
          othersWaiting={queue.length - 1}
          onDone={next}
          onCancel={clear}
        />
      )}
    </Modal>
  );
}

interface CredentialFormProps {
  request: CredentialRequest;
  othersWaiting: number;
  onDone: () => void;
  onCancel: () => void;
}

function CredentialForm({ request, othersWaiting, onDone, onCancel }: CredentialFormProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { launchScrape } = useScraping();
  const [values, setValues] = useState<Record<string, string>>({});
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { account, fields } = request;

  useEffect(() => {
    if (isTouchDevice) return;
    formRef.current
      ?.querySelector<HTMLInputElement>("input:not([aria-hidden])")
      ?.focus({ preventScroll: true });
  }, []);

  const isComplete = fields.every(({ name, required }) => {
    const value = values[name] ?? "";
    if (name === "phoneNumber" && INTERNATIONAL_PHONE_PROVIDERS.has(account.provider)) {
      return isValidIsraeliMobile(value);
    }
    return !required || value !== "";
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isComplete || isStarting) return;
    setIsStarting(true);
    setError(null);
    try {
      await launchScrape(account, request.scrapingPeriodDays, {
        force2fa: request.force2fa,
        credentials: values,
      });
      onDone();
    } catch (err) {
      setError(serverMessage(err) ?? t("credentialPrompt.startFailed"));
      setIsStarting(false);
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      className="p-4 md:p-6 space-y-4"
      data-testid="credential-prompt"
    >
      <p className="text-sm text-[var(--text-muted)]">
        <span className="font-semibold text-[var(--text)]" dir="auto">
          {account.account_name}
        </span>
        {" · "}
        {humanizeProvider(account.provider)}
      </p>
      {/* Tells a password manager which account the lone password belongs to. */}
      {fields.every((f) => autoCompleteFor(f.name) !== "username") && (
        <input
          type="text"
          autoComplete="username"
          value={`${account.account_name} (${humanizeProvider(account.provider)})`}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}
      {fields.map(({ name, required }) => (
        <CredentialField
          key={name}
          id={`${fieldId}-${name}`}
          provider={account.provider}
          field={name}
          value={values[name] ?? ""}
          onChange={(value) => setValues((prev) => ({ ...prev, [name]: value }))}
          disabled={isStarting}
          optional={!required}
          autoComplete={autoCompleteFor(name)}
        />
      ))}
      <p className="text-xs text-[var(--text-muted)]">{t("credentialPrompt.notSaved")}</p>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {othersWaiting > 0 && (
          <span className="me-auto text-xs text-[var(--text-muted)]">
            {t("credentialPrompt.othersWaiting", { count: othersWaiting })}
          </span>
        )}
        <button
          type="button"
          onClick={othersWaiting > 0 ? onDone : onCancel}
          className="px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          {othersWaiting > 0 ? t("credentialPrompt.skip") : t("common.cancel")}
        </button>
        <PendingButton
          type="submit"
          pending={isStarting}
          disabled={!isComplete}
          icon={<RefreshCw size={16} />}
          spinnerSize={16}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary-solid)] text-white text-sm font-semibold hover:bg-[var(--primary-solid-hover)] disabled:opacity-50"
        >
          {t("dataSources.syncStale")}
        </PendingButton>
      </div>
    </form>
  );
}
