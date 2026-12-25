import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SelectDropdown } from "../common/SelectDropdown";
import { FIELD_INPUT, FIELD_LABEL, LOAN_TYPES } from "./loanTypes";

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
}

/** A labelled one-line box of the liability dialogs. */
export function LiabilityField({
  label,
  type = "text",
  step,
  value,
  onChange,
}: FieldProps & { label: string; type?: "text" | "number" | "date"; step?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input
        id={id}
        type={type}
        step={step}
        className={FIELD_INPUT}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function LiabilityNotesField({ value, onChange }: FieldProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>{t("liabilities.notes")}</label>
      <textarea
        id={id}
        className={`${FIELD_INPUT} resize-none`}
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function LoanTypeField({ label, value, onChange }: FieldProps & { label: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div>
      <label id={`${id}-label`} htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <SelectDropdown
        id={id}
        options={LOAN_TYPES.map((type) => ({
          label: t(`liabilities.loanTypes.${type}`),
          value: type,
        }))}
        value={value}
        onChange={onChange}
      />
    </div>
  );
}
