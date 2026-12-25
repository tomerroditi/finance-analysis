import { useState, type InputHTMLAttributes } from "react";

interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  /** The number the form holds. Zero shows as an empty box. */
  value: number;
  /** Called with the number typed; an empty or unreadable box is zero. */
  onValueChange: (value: number) => void;
  /** Refuse a minus sign: the box is a size, not a signed amount. */
  allowNegative?: boolean;
}

function toNumber(text: string): number {
  const parsed = parseFloat(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

const toText = (value: number) => (value === 0 ? "" : String(value));

/**
 * A number box for a form that keeps a number, not text, in its state.
 *
 * A plain `<input type="number" value={n}>` whose `onChange` stores
 * `Number(e.target.value)` turns an emptied box into `0`, and React writes
 * that `0` back into it — so the next digits land beside it ("0300") and the
 * user can never type into a clean box. This keeps what was typed as text
 * for as long as it still reads as the form's number, shows zero as an empty
 * box over a grey "0", and tidies the text ("0300" → "300") on leaving it.
 */
export function NumberInput({
  value,
  onValueChange,
  allowNegative = true,
  placeholder = "0",
  onBlur,
  onKeyDown,
  ...rest
}: NumberInputProps) {
  const [draft, setDraft] = useState(() => toText(value));
  const shown = toNumber(draft) === value ? draft : toText(value);

  return (
    <input
      inputMode="decimal"
      {...rest}
      type="number"
      placeholder={placeholder}
      value={shown}
      onChange={(event) => {
        const typed = allowNegative
          ? event.target.value
          : event.target.value.replace(/-/g, "");
        setDraft(typed);
        onValueChange(toNumber(typed));
      }}
      onKeyDown={(event) => {
        if (!allowNegative && event.key === "-") event.preventDefault();
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        setDraft(toText(value));
        onBlur?.(event);
      }}
    />
  );
}
