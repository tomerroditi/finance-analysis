import { useTranslation } from "react-i18next";

/** The app's mark and name, as one lockup. */
export function Brand({
  className,
  markClassName,
}: {
  className: string;
  markClassName: string;
}) {
  const { t } = useTranslation();
  return (
    <span data-testid="brand" className={`flex items-center gap-2 font-bold ${className}`}>
      <img src="/logo.svg" alt="" className={`shrink-0 ${markClassName}`} />
      {t("sidebar.logo")}
    </span>
  );
}
