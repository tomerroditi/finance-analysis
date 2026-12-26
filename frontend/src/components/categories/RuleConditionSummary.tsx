import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ConditionNode } from "../../services/api";
import { formatCurrency } from "../../utils/numberFormatting";

const FIELD_LABELS: Record<string, string> = {
  description: "description",
  amount: "amount",
  provider: "provider",
  account_name: "accountName",
  service: "service",
};

const OPERATOR_LABELS: Record<string, string> = {
  contains: "contains",
  not_contains: "notContains",
  equals: "equals",
  not_equals: "notEquals",
  starts_with: "startsWith",
  ends_with: "endsWith",
  gt: "greaterThan",
  lt: "lessThan",
  gte: "greaterOrEqual",
  lte: "lessOrEqual",
  between: "between",
};

const isPlain = (node: ConditionNode) =>
  node.field === "description" && node.operator === "contains";

const isNegative = (node: ConditionNode) => !!node.operator?.startsWith("not_");

const sameTest = (a: ConditionNode, b: ConditionNode) =>
  a.field === b.field && a.operator === b.operator;

/**
 * What a rule matches, on one readable line: "SHUFERSAL or RAMI LEVY",
 * "GAN and amount less than -1,000". A description text is the usual case, so
 * "description contains" is left unsaid unless another kind of test came just
 * before it, and a test repeated across "or" is named once.
 */
export function RuleConditionSummary({ node }: { node: ConditionNode }) {
  const { t } = useTranslation();

  const renderValue = ({ field, value }: ConditionNode): ReactNode => {
    const show = (part: unknown) => {
      const isAmount = field === "amount" && part !== "" && Number.isFinite(Number(part));
      return (
        <bdi className="text-[var(--text)] break-words" dir={isAmount ? "ltr" : undefined}>
          {isAmount ? formatCurrency(Number(part), 2) : String(part ?? "")}
        </bdi>
      );
    };
    if (!Array.isArray(value)) return show(value);
    return (
      <>
        {show(value[0])} {t("transactions.autoTagging.rangeAnd")} {show(value[1])}
      </>
    );
  };

  const renderCondition = (
    condition: ConditionNode,
    previous: ConditionNode | undefined,
    joinedByOr: boolean,
  ): ReactNode => {
    const unsaid = previous
      ? sameTest(previous, condition) &&
        (isPlain(condition) || (joinedByOr && !isNegative(condition)))
      : isPlain(condition);
    if (unsaid) return renderValue(condition);

    const field = condition.field ?? "";
    const operator = condition.operator ?? "";
    const namesField = field !== "description" || (!!previous && previous.field !== field);
    const words = [
      namesField && (FIELD_LABELS[field] ? t(`ruleBuilder.${FIELD_LABELS[field]}`) : field),
      OPERATOR_LABELS[operator]
        ? t(`ruleBuilder.${OPERATOR_LABELS[operator]}`)
        : operator.replace(/_/g, " "),
    ].filter(Boolean);
    return (
      <>
        {words.join(" ").toLowerCase()} {renderValue(condition)}
      </>
    );
  };

  const renderNode = (current: ConditionNode, nested: boolean): ReactNode => {
    if (current.type === "CONDITION") return renderCondition(current, undefined, false);
    const parts = current.subconditions ?? [];
    const joinedByOr = current.type === "OR";
    const joiner = t(joinedByOr ? "transactions.autoTagging.or" : "transactions.autoTagging.and");
    const bracketed = nested && parts.length > 1;
    return (
      <>
        {bracketed && "("}
        {parts.map((part, index) => {
          const before = parts[index - 1];
          return (
            <span key={index}>
              {index > 0 && ` ${joiner} `}
              {part.type === "CONDITION"
                ? renderCondition(part, before?.type === "CONDITION" ? before : undefined, joinedByOr)
                : renderNode(part, true)}
            </span>
          );
        })}
        {bracketed && ")"}
      </>
    );
  };

  return <>{renderNode(node, false)}</>;
}
