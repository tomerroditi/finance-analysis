import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { taggingApi } from "../services/api";
import { Skeleton } from "../components/common/Skeleton";
import { Modal } from "../components/common/Modal";
import { PendingButton } from "../components/common/PendingButton";
import { useCategories, useCategoryUsage } from "../hooks/useCategories";
import { CategoryDetailPanel } from "../components/categories/CategoryDetailPanel";
import { RulesSection } from "../components/categories/RulesSection";
import { CategoryCard } from "../components/categories/CategoryCard";
import { UnusedCategoriesSection } from "../components/categories/UnusedCategoriesSection";
import { useEntryState } from "../hooks/useEntryState";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { useCategoryTagCreate } from "../hooks/useCategoryTagCreate";

export function Categories() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const { createCategory, isCreating } = useCategoryTagCreate();

  const [searchQuery, setSearchQuery] = useEntryState("categories.search", "");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  // What the New Category dialog holds; null while it is closed.
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [unusedExpanded, setUnusedExpanded] = useEntryState("categories.unused", false);
  const { data: categories, isLoading } = useCategories();
  const { data: icons } = useQuery({
    queryKey: qk.tagging.icons(),
    queryFn: () => taggingApi.getIcons().then((res) => res.data),
  });
  const { data: usage } = useCategoryUsage();

  // The new category lands in the grid at once; only the categories map,
  // its usage and the project picker refetch after. A dialog closed and opened
  // again for another name is not the one this answer closes.
  const addCategory = () => {
    if (!newCategory?.trim() || isCreating) return;
    createCategory(newCategory).then(
      () => setNewCategory((current) => (current === newCategory ? null : current)),
      () => undefined,
    );
  };

  const categoriesRecord = categories as Record<string, string[]> | undefined;

  const { activeEntries, unusedEntries } = useMemo(() => {
    if (!categoriesRecord) return { activeEntries: [], unusedEntries: [] };
    const allEntries = Object.entries(categoriesRecord).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    const query = searchQuery.toLowerCase().trim();
    const matching = query
      ? allEntries.filter(
          ([category, tags]) =>
            category.toLowerCase().includes(query) ||
            tags.some((tagName) => tagName.toLowerCase().includes(query)),
        )
      : allEntries;
    // Until the usage query resolves, every category renders in the main grid
    // — the page degrades to its previous behavior rather than flashing cards
    // in and out of the collapsed section.
    return {
      activeEntries: matching.filter(([category]) => !usage?.[category]?.unused),
      unusedEntries: matching.filter(([category]) => usage?.[category]?.unused),
    };
  }, [categoriesRecord, searchQuery, usage]);

  if (isLoading)
    return (
      <div className="space-y-1.5">
        <Skeleton variant="text" lines={2} className="w-full md:w-64" />
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} variant="card" className="h-28" />
          ))}
        </div>
      </div>
    );

  const selectedTags = selectedCategory ? (categoriesRecord?.[selectedCategory] ?? []) : [];

  return (
    <div className="space-y-1.5">
      {/* Auto-Tagging Rules */}
      <RulesSection />

      {/* Search Bar + Add Category */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search size={16} className="absolute start-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            type="text"
            placeholder={t("categories.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => {
              // A *new* search (the query going from empty to non-empty) always
              // forces the unused section open, so a match is never silently
              // unfindable. Once open, the user's own chevron click is
              // authoritative — continuing to edit the same search must not
              // re-force it back open and override a manual collapse.
              const next = e.target.value;
              if (next.trim() && !searchQuery.trim()) setUnusedExpanded(true);
              setSearchQuery(next);
            }}
            className="w-full bg-[var(--surface)] border border-[var(--surface-light)] rounded-xl ps-11 pe-4 py-2 text-sm outline-none focus:border-[var(--primary)] transition-all"
          />
        </div>
        <button
          onClick={() => setNewCategory("")}
          className="flex items-center justify-center gap-2 px-4 md:px-6 py-2.5 bg-[var(--primary-solid)] text-white rounded-xl font-bold shadow-lg shadow-[var(--primary)]/20 hover:bg-[var(--primary-solid-hover)] transition-all text-sm shrink-0"
        >
          <Plus size={18} /> {t("categories.newCategory")}
        </button>
      </div>

      {/* Category Grid */}
      {activeEntries.length > 0 ? (
        <div className="grid grid-cols-4 lg:grid-cols-5 gap-1.5">
          {activeEntries.map(([category, tags]) => (
            <CategoryCard
              key={category}
              category={category}
              icon={icons?.[category]}
              subtitle={t("categories.tagsCount", { count: tags.length })}
              onClick={() => setSelectedCategory(category)}
            />
          ))}
        </div>
      ) : (
        searchQuery.trim() &&
        activeEntries.length === 0 &&
        unusedEntries.length === 0 && (
          <div className="text-center py-12 text-[var(--text-muted)]">
            <Search size={40} className="mx-auto mb-3 opacity-30" />
            <p className="font-bold">{t("categories.noResults")}</p>
            <p className="text-sm mt-1">{t("categories.noResultsHint")}</p>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="mt-2 rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/10"
            >
              {t("common.clearSearch")}
            </button>
          </div>
        )
      )}

      <UnusedCategoriesSection
        entries={unusedEntries}
        icons={icons ?? {}}
        usage={usage ?? {}}
        expanded={unusedExpanded}
        onToggle={() => setUnusedExpanded((prev) => !prev)}
        onSelect={setSelectedCategory}
      />

      {/* Detail Panel */}
      {selectedCategory && (
        <CategoryDetailPanel
          category={selectedCategory}
          tags={selectedTags}
          icon={icons?.[selectedCategory]}
          allCategories={Object.keys(categoriesRecord ?? {})}
          allIcons={icons ?? {}}
          onClose={() => setSelectedCategory(null)}
          onRenameCategory={(newName) => setSelectedCategory(newName)}
        />
      )}

      {/* Create Category Modal */}
      <Modal
        isOpen={newCategory !== null}
        onClose={() => setNewCategory(null)}
        title={t("categories.createNewCategory")}
        maxWidth="sm"
      >
        <div className="p-4 md:p-6">
          <input
            autoFocus
            type="text"
            placeholder={t("categories.categoryName")}
            value={newCategory ?? ""}
            readOnly={isCreating}
            onChange={(e) => setNewCategory(e.target.value)}
            className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] mb-6 transition-all"
            onKeyDown={(e) => {
              if (e.key === "Enter") addCategory();
            }}
          />
          <div className="flex gap-3">
            <button
              onClick={() => setNewCategory(null)}
              className="flex-1 py-2 text-sm font-bold hover:text-white transition-colors"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={isCreating}
              disabled={!newCategory?.trim()}
              onClick={addCategory}
              className="flex-1 py-2 bg-[var(--primary-solid)] rounded-xl text-white font-bold hover:bg-[var(--primary-solid-hover)] transition-all disabled:opacity-50"
            >
              {t("categories.create")}
            </PendingButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
