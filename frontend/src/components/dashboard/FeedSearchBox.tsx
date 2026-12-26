import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";

interface FeedSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
}

/**
 * The transactions feed's search (dashboard card and budget lists): a small box
 * at the end of the filters row that spreads over the filters while the user is
 * in it.
 *
 * It must be the last child of a `relative` row inside a `@container`. The slot
 * keeps the resting width in the row's flow, so nothing moves when the box,
 * positioned against the row, widens over its siblings (where the row wraps,
 * over its last line). In a narrow card it rests as only the icon, tinted when
 * a search is on.
 */
export function FeedSearchBox({ value, onChange }: FeedSearchBoxProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="ms-auto h-[30px] w-8 shrink-0 @2xl:w-32">
      <label
        data-testid="recent-tx-search"
        className={`group absolute bottom-0 end-0 z-10 flex h-[30px] w-8 cursor-text items-center overflow-hidden rounded-lg border bg-[var(--surface-base)] transition-[width] duration-200 focus-within:w-full focus-within:border-[var(--primary)] motion-reduce:transition-none @2xl:w-32 @2xl:focus-within:w-full ${
          value
            ? "border-[var(--primary)] text-[var(--primary-text)]"
            : "border-[var(--surface-light)] text-[var(--text-muted)]"
        }`}
      >
        <Search
          size={13}
          className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2"
        />
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onChange("");
            if (e.key === "Escape" || e.key === "Enter") inputRef.current?.blur();
          }}
          placeholder={t("common.search")}
          aria-label={t("transactions.filters.search")}
          className="h-full w-full min-w-0 bg-transparent pe-2 ps-8 text-xs text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
        />
        {value && (
          <button
            type="button"
            // Keeps the focus where it is: in the box while searching, and
            // out of it when clearing a box at rest.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.preventDefault();
              onChange("");
            }}
            aria-label={t("common.clearSearch")}
            title={t("common.clearSearch")}
            className="hidden h-full shrink-0 items-center px-2 text-[var(--text-muted)] hover:text-[var(--text)] group-focus-within:flex @2xl:flex"
          >
            <X size={13} />
          </button>
        )}
      </label>
    </div>
  );
}
