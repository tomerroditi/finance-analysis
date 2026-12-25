import {
    Plus,
    Trash2,
    CornerDownRight,
    Layers,
    FileText
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ConditionNode, ConditionType, Operator } from "../../services/api";
import { SelectDropdown } from "../common/SelectDropdown";

interface RuleBuilderProps {
    value: ConditionNode;
    onChange: (value: ConditionNode) => void;
    depth?: number;
    onRemove?: () => void;
    /**
     * Nodes to mark as the change, e.g. the branch the "Add to Rule" quick
     * action just added to an existing rule. Matched by identity; editing a
     * marked node hands its mark to the replacement, so the badge survives the
     * user correcting the value it was seeded with.
     */
    highlighted?: WeakSet<ConditionNode>;
}

const FIELDS = [
    { value: "description", labelKey: "description", type: "text" },
    { value: "amount", labelKey: "amount", type: "number" },
    { value: "provider", labelKey: "provider", type: "text" },
    { value: "account_name", labelKey: "accountName", type: "text" },
    { value: "service", labelKey: "service", type: "service" },
];

const OPERATORS: Record<string, { value: string; labelKey: string }[]> = {
    text: [
        { value: "contains", labelKey: "contains" },
        { value: "not_contains", labelKey: "notContains" },
        { value: "equals", labelKey: "equals" },
        { value: "not_equals", labelKey: "notEquals" },
        { value: "starts_with", labelKey: "startsWith" },
        { value: "ends_with", labelKey: "endsWith" },
    ],
    number: [
        { value: "equals", labelKey: "equals" },
        { value: "gt", labelKey: "greaterThan" },
        { value: "lt", labelKey: "lessThan" },
        { value: "gte", labelKey: "greaterOrEqual" },
        { value: "lte", labelKey: "lessOrEqual" },
        { value: "between", labelKey: "between" },
    ],
    // The backend only acts on the `service` field when the operator is
    // `equals` (see tagging_rules_service.py `_collect_services`), so don't
    // offer operators the rule engine silently ignores.
    service: [
        { value: "equals", labelKey: "equals" },
    ],
};

// Controlled type="number" inputs silently drop a lone "-" between keystrokes
// (browsers omit it from e.target.value), making it impossible to type negative
// numbers. Use type="text" with inputMode="decimal" for the mobile keypad, and
// keep the raw string for partial input ("", "-", "12.", "-12.0") so the user
// can finish typing — convert to Number only once the string round-trips.
const parseNumericInput = (raw: string): string | number => {
    if (raw === "" || raw === "-") return raw;
    const num = Number(raw);
    if (isNaN(num)) return raw;
    if (String(num) !== raw) return raw;
    return num;
};

const flipSign = (raw: string): string => (raw.startsWith("-") ? raw.slice(1) : `-${raw}`);

interface SignedNumberInputProps {
    value: string | number;
    onChange: (value: string | number) => void;
    placeholder: string;
    className?: string;
}

// Android's decimal keypad (Gboard, Samsung) has no minus key, and an amount
// rule is usually about an expense — a negative number. The ± button flips
// the sign so a negative value can be entered from any keyboard.
function SignedNumberInput({ value, onChange, placeholder, className = "" }: SignedNumberInputProps) {
    const { t } = useTranslation();
    const raw = String(value ?? "");
    return (
        <div
            dir="ltr"
            className={`flex items-stretch bg-[var(--surface)] border border-[var(--surface-light)] rounded focus-within:border-[var(--primary)] ${className}`}
        >
            <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChange(parseNumericInput(flipSign(raw)))}
                aria-label={t("ruleBuilder.toggleSign")}
                title={t("ruleBuilder.toggleSign")}
                aria-pressed={raw.startsWith("-")}
                className={`shrink-0 px-2.5 border-e border-[var(--surface-light)] text-sm font-bold transition-colors ${
                    raw.startsWith("-") ? "text-red-400" : "text-[var(--text-muted)]"
                } hover:bg-[var(--surface-light)]/50`}
            >
                ±
            </button>
            <input
                type="text"
                inputMode="decimal"
                placeholder={placeholder}
                value={raw}
                onChange={(e) => onChange(parseNumericInput(e.target.value))}
                className="flex-1 min-w-0 w-full bg-transparent px-2 py-1.5 text-sm @min-[28rem]:text-xs outline-none"
            />
        </div>
    );
}

export function RuleBuilder({ value, onChange, depth = 0, onRemove, highlighted }: RuleBuilderProps) {
    const { t } = useTranslation();
    const isGroup = value.type === "AND" || value.type === "OR";

    const handleFieldChange = (field: string) => {
        // Reset operator and value when field type changes. Number and service
        // fields default to `equals` (service only supports equals); text
        // fields default to `contains`.
        const fieldDef = FIELDS.find(f => f.value === field);
        const defaultOp =
            fieldDef?.type === "number" || fieldDef?.type === "service"
                ? "equals"
                : "contains";
        onChange({ ...value, field, operator: defaultOp as Operator, value: "" });
    };

    // A range holds two numbers and every other operator one, so switching
    // carries the number over as the range's minimum, and back.
    const handleOperatorChange = (operator: Operator) => {
        const current = value.value;
        let next = current;
        if (operator !== "between") {
            if (Array.isArray(current)) next = current[0] ?? "";
        } else if (!Array.isArray(current)) {
            next = [typeof current === "string" || typeof current === "number" ? current : "", ""];
        }
        onChange({ ...value, operator, value: next });
    };

    const addSubCondition = (type: ConditionType) => {
        const newNode: ConditionNode = type === "CONDITION"
            ? { type: "CONDITION", field: "description", operator: "contains", value: "" }
            : { type, subconditions: [] };

        onChange({
            ...value,
            subconditions: [newNode, ...(value.subconditions || [])]
        });
    };

    const updateSubCondition = (index: number, newSub: ConditionNode) => {
        const newSubs = [...(value.subconditions || [])];
        if (highlighted?.has(newSubs[index])) highlighted.add(newSub);
        newSubs[index] = newSub;
        onChange({ ...value, subconditions: newSubs });
    };

    const removeSubCondition = (index: number) => {
        const newSubs = (value.subconditions || []).filter((_, i) => i !== index);
        onChange({ ...value, subconditions: newSubs });
    };

    if (isGroup) {
        return (
            <div className={`
              rounded-xl border border-[var(--surface-light)] 
              ${depth === 0 ? 'bg-[var(--surface-base)]' : 'bg-[var(--surface)] mt-2'}
              overflow-hidden transition-all
          `}>
                {/* Group Header */}
                <div className="flex flex-wrap items-center gap-2 p-2 bg-[var(--surface-light)]/20 border-b border-[var(--surface-light)]">
                    <div className="flex items-center gap-1 flex-1 min-w-0">
                        <Layers size={14} className="text-[var(--primary-text)] shrink-0" />
                        <div className="flex-1 min-w-0 max-w-[180px]">
                        <SelectDropdown
                            options={[
                                { label: t("ruleBuilder.andAllMatch"), value: "AND" },
                                { label: t("ruleBuilder.orAnyMatch"), value: "OR" },
                            ]}
                            value={value.type}
                            onChange={(val) => onChange({ ...value, type: val as "AND" | "OR" })}
                            size="sm"
                        />
                        </div>
                    </div>

                    <div className="flex gap-1 shrink-0">
                        <button
                            onClick={() => addSubCondition("CONDITION")}
                            className="flex items-center gap-1 px-2 py-1.5 rounded bg-[var(--surface)] hover:bg-[var(--surface-light)] text-2xs font-bold border border-[var(--surface-light)]"
                        >
                            <Plus size={10} /> {t("ruleBuilder.condition")}
                        </button>
                        <button
                            onClick={() => addSubCondition("OR")}
                            className="flex items-center gap-1 px-2 py-1.5 rounded bg-[var(--surface)] hover:bg-[var(--surface-light)] text-2xs font-bold border border-[var(--surface-light)]"
                        >
                            <Plus size={10} /> {t("ruleBuilder.group")}
                        </button>
                        {depth > 0 && onRemove && (
                            <button
                                onClick={onRemove}
                                className="p-1.5 rounded hover:bg-red-500/10 text-red-400"
                                title={t("ruleBuilder.deleteGroup")}
                                aria-label={t("ruleBuilder.deleteGroup")}
                            >
                                <Trash2 size={12} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Group Content */}
                <div className="p-3 ps-2 space-y-2">
                    {(!value.subconditions || value.subconditions.length === 0) && (
                        <div className="text-center py-4 text-xs text-[var(--text-muted)] italic border border-dashed border-[var(--surface-light)] rounded-lg">
                            {t("ruleBuilder.emptyGroup")}
                        </div>
                    )}
                    {value.subconditions?.map((sub, idx) => (
                        <div key={idx} className="flex gap-2">
                            <div className="flex flex-col items-center pt-2">
                                <CornerDownRight size={14} className="text-[var(--text-muted)] rtl:-scale-x-100" />
                                {idx < (value.subconditions?.length || 0) - 1 && (
                                    <div className="w-px h-full bg-[var(--surface-light)] my-1" />
                                )}
                            </div>
                            <div className="flex-1 min-w-0">
                                <RuleBuilder
                                    value={sub}
                                    onChange={(newSub) => updateSubCondition(idx, newSub)}
                                    depth={depth + 1}
                                    onRemove={() => removeSubCondition(idx)}
                                    highlighted={highlighted}
                                />
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    // Single Condition View
    const fieldDef = FIELDS.find(f => f.value === value.field) || FIELDS[0];
    const isNumberField = fieldDef.type === "number";
    const operators = OPERATORS[fieldDef.type] || OPERATORS.text;
    const isHighlighted = !!highlighted?.has(value);

    // The row lays out on its own width, not the viewport's: the editor's
    // desktop split pane can be narrower than a phone on a tablet-sized
    // window, and every nested group takes another indent off it.
    return (
        <div className="@container">
            <div
                data-new-condition={isHighlighted || undefined}
                className={`relative grid grid-cols-[auto_1fr_auto] @min-[28rem]:flex @min-[28rem]:items-center gap-2 p-2 rounded-lg border transition-all ${
                    isHighlighted
                        ? "bg-[var(--primary)]/10 border-[var(--primary)] ring-1 ring-[var(--primary)]/40"
                        : "bg-[var(--surface-base)] border-[var(--surface-light)] hover:border-[var(--primary)]/30"
                }`}
            >
                {isHighlighted && (
                    <span
                        className="absolute -top-2.5 end-10 @min-[28rem]:end-2 px-1.5 rounded-full bg-[var(--primary-solid)] text-white text-2xs font-bold leading-4"
                        title={t("ruleBuilder.newConditionHint")}
                    >
                        {t("ruleBuilder.newCondition")}
                    </span>
                )}
                <div className={`p-1.5 rounded self-start @min-[28rem]:self-auto ${
                    isHighlighted ? "bg-[var(--primary)]/20 text-[var(--primary-text)]" : "bg-[var(--surface)] text-[var(--text-muted)]"
                }`}>
                    <FileText size={14} />
                </div>

                <div className="min-w-0 @min-[28rem]:w-32">
                <SelectDropdown
                    options={FIELDS.map(f => ({ label: t(`ruleBuilder.${f.labelKey}`), value: f.value }))}
                    value={value.field || "description"}
                    onChange={(val) => handleFieldChange(val)}
                    size="sm"
                />
                </div>

                <div className="row-start-2 col-span-3 @min-[28rem]:row-auto @min-[28rem]:col-span-1 @min-[28rem]:w-32">
                <SelectDropdown
                    options={operators.map(op => ({ label: t(`ruleBuilder.${op.labelKey}`), value: op.value }))}
                    value={value.operator || "contains"}
                    onChange={(val) => handleOperatorChange(val as Operator)}
                    size="sm"
                />
                </div>

                {value.operator === "between" ? (
                    <div className="row-start-3 col-span-3 @min-[28rem]:row-auto @min-[28rem]:col-span-1 flex items-center gap-1 @min-[28rem]:flex-1">
                        <SignedNumberInput
                            placeholder={t("ruleBuilder.min")}
                            value={Array.isArray(value.value) ? value.value[0] : ""}
                            onChange={(next) => onChange({
                                ...value,
                                value: [next, Array.isArray(value.value) ? value.value[1] : ""]
                            })}
                            className="flex-1 min-w-0 @min-[28rem]:w-24 @min-[28rem]:flex-initial"
                        />
                        <span className="text-xs text-[var(--text-muted)]">-</span>
                        <SignedNumberInput
                            placeholder={t("ruleBuilder.max")}
                            value={Array.isArray(value.value) ? value.value[1] : ""}
                            onChange={(next) => onChange({
                                ...value,
                                value: [Array.isArray(value.value) ? value.value[0] : "", next]
                            })}
                            className="flex-1 min-w-0 @min-[28rem]:w-24 @min-[28rem]:flex-initial"
                        />
                    </div>
                ) : isNumberField ? (
                    <SignedNumberInput
                        placeholder={t("ruleBuilder.value")}
                        value={typeof value.value === "string" || typeof value.value === "number" ? value.value : ""}
                        onChange={(next) => onChange({ ...value, value: next })}
                        className="row-start-3 col-span-3 @min-[28rem]:row-auto @min-[28rem]:col-span-1 @min-[28rem]:flex-1 @min-[28rem]:min-w-20"
                    />
                ) : (
                    <input
                        type="text"
                        placeholder={t("ruleBuilder.value")}
                        value={value.value != null && typeof value.value !== "boolean" && !Array.isArray(value.value) ? value.value : ""}
                        onChange={(e) => onChange({ ...value, value: e.target.value })}
                        className="row-start-3 col-span-3 @min-[28rem]:row-auto @min-[28rem]:col-span-1 @min-[28rem]:flex-1 @min-[28rem]:min-w-20 bg-[var(--surface)] border border-[var(--surface-light)] rounded px-2 py-1.5 text-sm @min-[28rem]:text-xs outline-none focus:border-[var(--primary)]"
                    />
                )}

                {onRemove && (
                    <button
                        onClick={onRemove}
                        className="row-start-1 col-start-3 @min-[28rem]:row-auto @min-[28rem]:col-start-auto p-1.5 rounded hover:bg-red-500/10 text-red-400 transition-colors self-start @min-[28rem]:self-auto justify-self-end"
                        aria-label={t("common.delete")}
                    >
                        <Trash2 size={14} />
                    </button>
                )}
            </div>
        </div>
    );
}
