import React, { useMemo, useState } from 'react';
import { BookOpen, Check, Lock, Search, Sparkles, X } from 'lucide-react';
import {
  ITEMS,
  RECIPES,
  type GameMode,
  type ItemCategory,
  type Language,
  type RecipeDef,
} from '../../game/constants';
import {
  getCategoryLabel,
  getItemName,
  getRecipeName,
  getUI,
} from '../../game/i18n';
import {
  canCraftQuickRecipe,
  countInventoryItems,
  isRecipeVisibleInBook,
  type SlotArray,
} from '../../game/rules';

type RecipeFilter = 'all' | 'tool' | 'armor' | 'base';
type CatalogFilter = 'all' | ItemCategory;

interface RecipeBookPanelProps {
  mode: GameMode;
  language: Language;
  gridSize: 2 | 3;
  slots: SlotArray;
  unlockedRecipes: string[];
  icons: Record<string, string>;
  drawerTab: 'recipes' | 'catalog';
  onQuickCraft: (recipe: RecipeDef) => void;
  onGiveCatalogItem: (itemId: string, e: React.MouseEvent) => void;
  onHoverItem: (itemId: string | null) => void;
}

/** Builds a 2x2 or 3x3 visual cell array for hovering a recipe's grid placement. */
function buildPreviewGrid(recipe: RecipeDef): { dim: 2 | 3; cells: (string | null)[] } {
  const dim: 2 | 3 =
    recipe.requiresTable || recipe.patternCols > 2 || recipe.patternRows > 2 ? 3 : 2;
  const cells: (string | null)[] = new Array(dim * dim).fill(null);

  if (recipe.shapeless && recipe.ingredients) {
    let idx = 0;
    for (const [id, qty] of Object.entries(recipe.ingredients)) {
      for (let q = 0; q < qty && idx < cells.length; q++) {
        cells[idx++] = id;
      }
    }
    return { dim, cells };
  }

  const colOffset = recipe.patternCols === 1 && dim === 3 ? 1 : 0;
  const rowOffset = recipe.patternRows === 2 && dim === 3 ? 0 : 0;
  for (let r = 0; r < recipe.patternRows; r++) {
    for (let c = 0; c < recipe.patternCols; c++) {
      const targetIdx = (r + rowOffset) * dim + (c + colOffset);
      if (targetIdx >= 0 && targetIdx < cells.length) {
        cells[targetIdx] = recipe.pattern[r * recipe.patternCols + c] ?? null;
      }
    }
  }
  return { dim, cells };
}

/** Full-height side drawer housing the searchable Recipe Book (with pattern preview) and Creative Catalog. */
export const RecipeBookPanel: React.FC<RecipeBookPanelProps> = ({
  mode,
  language,
  gridSize,
  slots,
  unlockedRecipes,
  icons,
  drawerTab,
  onQuickCraft,
  onGiveCatalogItem,
  onHoverItem,
}) => {
  const ui = getUI(language);
  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeFilter, setRecipeFilter] = useState<RecipeFilter>('all');
  const [craftableOnly, setCraftableOnly] = useState(false);
  const [hoveredRecipe, setHoveredRecipe] = useState<RecipeDef | null>(null);

  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');

  const ownedCounts = useMemo(() => countInventoryItems(slots), [slots]);
  const unlockedSet = useMemo(() => new Set(unlockedRecipes), [unlockedRecipes]);
  const totalRecipeCount = RECIPES.length;
  const discoveredCount = useMemo(() => {
    if (mode === 'creative') return totalRecipeCount;
    let count = 0;
    for (const r of RECIPES) {
      if (unlockedSet.has(r.id)) count++;
    }
    return count;
  }, [mode, totalRecipeCount, unlockedSet]);

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    return RECIPES.filter((r) => {
      if (!isRecipeVisibleInBook(r.id, mode, unlockedSet)) return false;
      const outDef = ITEMS[r.output.itemId];
      if (!outDef) return false;
      if (recipeFilter === 'armor' && outDef.category !== 'armor') return false;
      if (recipeFilter === 'tool' && outDef.category !== 'tool') return false;
      if (recipeFilter === 'base' && (outDef.category === 'tool' || outDef.category === 'armor')) {
        return false;
      }

      const needsTableHere = mode !== 'creative' && Boolean(r.requiresTable) && gridSize < 3;
      const craftable = mode === 'creative' || (!needsTableHere && canCraftQuickRecipe(slots, r));
      if (craftableOnly && !craftable) return false;

      if (q) {
        const recName = getRecipeName(r.id, language).toLowerCase();
        const itemName = getItemName(r.output.itemId, language).toLowerCase();
        const ingNames = Object.keys(r.ingredients ?? {})
          .map((id) => getItemName(id, language).toLowerCase())
          .join(' ');
        if (!recName.includes(q) && !itemName.includes(q) && !ingNames.includes(q)) return false;
      }
      return true;
    });
  }, [recipeFilter, craftableOnly, recipeSearch, mode, gridSize, slots, language, unlockedSet]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return Object.values(ITEMS).filter((item) => {
      if (catalogFilter !== 'all' && item.category !== catalogFilter) return false;
      if (q && !getItemName(item.id, language).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalogFilter, catalogSearch, language]);

  const activeHoveredRecipe =
    hoveredRecipe && filteredRecipes.some((r) => r.id === hoveredRecipe.id) ? hoveredRecipe : null;
  const previewTarget = activeHoveredRecipe ?? filteredRecipes[0] ?? null;
  const previewGrid = useMemo(
    () => (previewTarget ? buildPreviewGrid(previewTarget) : null),
    [previewTarget]
  );

  if (drawerTab === 'catalog' && mode === 'creative') {
    const catalogTabs: [CatalogFilter, string][] = [
      ['all', ui.allFilter],
      ['block', getCategoryLabel('block', language)],
      ['tool', getCategoryLabel('tool', language)],
      ['armor', getCategoryLabel('armor', language)],
      ['food', getCategoryLabel('food', language)],
      ['material', getCategoryLabel('material', language)],
      ['vehicle', getCategoryLabel('vehicle', language)],
    ];

    return (
      <div className="voxel-card-inset rounded-xl p-3 flex flex-col h-[460px] lg:h-0 lg:min-h-full overflow-hidden">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/90 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            {ui.modeCreativeShort}
          </span>
          <span className="text-[10px] text-slate-400">
            {language === 'en' ? 'Click +16 · Shift Stack' : 'Klick +16 · Shift Stapel'}
          </span>
        </div>

        {/* Search */}
        <div className="relative mb-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            placeholder={ui.catalogSearchPlaceholder}
            className="w-full rounded-lg bg-[#06090e] border border-white/12 pl-8 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/70"
          />
          {catalogSearch && (
            <button
              type="button"
              onClick={() => setCatalogSearch('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Categories */}
        <div className="flex flex-wrap gap-1 mb-2.5">
          {catalogTabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCatalogFilter(id)}
              className={`px-2 py-0.5 text-[10px] font-semibold rounded-md border transition-colors cursor-pointer ${
                catalogFilter === id
                  ? 'bg-amber-500/25 border-amber-400/65 text-amber-100'
                  : 'bg-slate-900/75 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Scrollable Item Grid */}
        <div className="voxel-scroll flex-1 overflow-y-auto pr-1">
          {filteredCatalog.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">{ui.noCatalogItemsFound}</div>
          ) : (
            <div className="grid grid-cols-5 sm:grid-cols-6 gap-1.5">
              {filteredCatalog.map((item) => {
                const name = getItemName(item.id, language);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => onGiveCatalogItem(item.id, e)}
                    onMouseEnter={() => onHoverItem(item.id)}
                    onMouseLeave={() => onHoverItem(null)}
                    title={name}
                    aria-label={name}
                    className={`h-12 rounded-lg bg-[#070a0f] border flex items-center justify-center transition-all hover:-translate-y-0.5 hover:bg-slate-800/80 cursor-pointer ${
                      item.rareGlow
                        ? 'border-amber-400/45 hover:border-amber-300'
                        : 'border-white/10 hover:border-amber-400/75'
                    }`}
                  >
                    {icons[item.id] && (
                      <img
                        src={icons[item.id]}
                        alt={name}
                        className="w-8 h-8 object-contain pointer-events-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.75)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const filterTabs: [RecipeFilter, string][] = [
    ['all', ui.allFilter],
    ['tool', getCategoryLabel('tool', language)],
    ['armor', getCategoryLabel('armor', language)],
    ['base', language === 'en' ? 'Base' : 'Basis'],
  ];

  return (
    <div className="voxel-card-inset rounded-xl p-3 flex flex-col h-[460px] lg:h-0 lg:min-h-full overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/90">
            {ui.recipesShortTitle}
          </span>
          {mode !== 'creative' && (
            <span
              data-testid="recipe-progress-counter"
              aria-label={`${ui.recipesDiscoveredLabel}: ${discoveredCount} / ${totalRecipeCount}`}
              className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] font-mono-tabular font-semibold text-amber-200 leading-none"
            >
              {discoveredCount} / {totalRecipeCount}
            </span>
          )}
        </div>
        <span className="text-[10px] text-slate-400 shrink-0">{ui.quickCraftHint}</span>
      </div>

      {/* Search + Craftable Toggle */}
      <div className="flex items-center gap-1.5 mb-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={recipeSearch}
            onChange={(e) => setRecipeSearch(e.target.value)}
            placeholder={ui.recipeSearchPlaceholder}
            className="w-full rounded-lg bg-[#06090e] border border-white/12 pl-8 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/70"
          />
          {recipeSearch && (
            <button
              type="button"
              onClick={() => setRecipeSearch('')}
              aria-label="Clear recipe search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {mode !== 'creative' && (
          <button
            type="button"
            onClick={() => setCraftableOnly((v) => !v)}
            className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
              craftableOnly
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                : 'bg-[#06090e] border-white/12 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Check className="w-3 h-3" />
            <span>{ui.craftableOnly}</span>
          </button>
        )}
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1 mb-2.5">
        {filterTabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setRecipeFilter(id)}
            className={`px-2.5 py-0.5 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
              recipeFilter === id
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                : 'bg-slate-900/75 border-white/10 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scrollable Recipe List */}
      <div
        data-testid="recipe-book-scroll"
        className="voxel-scroll flex-1 overflow-y-auto pr-1 space-y-1.5"
      >
        {filteredRecipes.length === 0 ? (
          mode !== 'creative' && discoveredCount === 0 ? (
            <div
              data-testid="recipe-empty-survival"
              className="h-full flex flex-col items-center justify-center text-center px-4 py-10"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-400/25 flex items-center justify-center mb-2.5 text-amber-300/80">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="text-xs font-semibold text-slate-200">
                {ui.noUnlockedRecipesTitle}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 max-w-[240px] leading-relaxed">
                {ui.noUnlockedRecipesHint}
              </p>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500">{ui.noRecipesFound}</div>
          )
        ) : (
          filteredRecipes.map((r) => {
            const needsTableHere = mode !== 'creative' && Boolean(r.requiresTable) && gridSize < 3;
            const craftable = mode === 'creative' || (!needsTableHere && canCraftQuickRecipe(slots, r));
            const recName = getRecipeName(r.id, language);
            const entries = Object.entries(r.ingredients ?? {});

            return (
              <button
                key={r.id}
                type="button"
                aria-disabled={!craftable}
                onClick={() => {
                  if (craftable) onQuickCraft(r);
                }}
                onMouseEnter={() => {
                  setHoveredRecipe(r);
                  onHoverItem(r.output.itemId);
                }}
                onMouseLeave={() => {
                  setHoveredRecipe(null);
                  onHoverItem(null);
                }}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl border text-left transition-all ${
                  craftable
                    ? 'bg-slate-800/65 border-amber-400/35 hover:border-amber-300 hover:bg-slate-700/75 active:scale-[0.99] cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'bg-[#070a0f]/75 border-white/8 hover:border-white/25 opacity-70 cursor-not-allowed'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-[#06090e] border border-white/10 flex items-center justify-center shrink-0 relative">
                  {icons[r.output.itemId] && (
                    <img
                      src={icons[r.output.itemId]}
                      alt=""
                      className="w-7 h-7 object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.75)]"
                    />
                  )}
                  {r.output.count > 1 && (
                    <span className="absolute -bottom-0.5 right-1 text-[10px] font-bold font-mono-tabular text-amber-200 drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                      ×{r.output.count}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 leading-tight">{recName}</span>
                    {r.requiresTable && gridSize < 3 && (
                      <span className="shrink-0 inline-flex items-center gap-0.5 text-[9px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200 leading-none">
                        <Lock className="w-2.5 h-2.5" />
                        3×3
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 mt-1">
                    {entries.map(([ingId, req]) => {
                      const have =
                        ingId === 'planks'
                          ? (ownedCounts.planks ?? 0) + (ownedCounts.spruce_planks ?? 0) + (ownedCounts.birch_planks ?? 0)
                          : (ownedCounts[ingId] ?? 0);
                      const enough = mode === 'creative' || have >= req;
                      return (
                        <span
                          key={ingId}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border ${
                            enough
                              ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                              : 'bg-slate-900/90 border-white/10 text-slate-400'
                          }`}
                        >
                          {icons[ingId] && (
                            <img src={icons[ingId]} alt="" className="w-3 h-3 object-contain shrink-0" />
                          )}
                          <span>
                            {req}× {getItemName(ingId, language)}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Pattern Blueprint Preview Strip */}
      {previewTarget && previewGrid && (
        <div className="mt-2.5 pt-2.5 border-t border-white/10 flex items-center gap-3">
          <div
            className={`grid ${
              previewGrid.dim === 3 ? 'grid-cols-3' : 'grid-cols-2'
            } gap-1 p-1.5 rounded-lg bg-[#06090e] border border-white/10 shrink-0`}
          >
            {previewGrid.cells.map((cellId, idx) => (
              <div
                key={idx}
                className="w-6 h-6 rounded bg-slate-900/90 border border-white/8 flex items-center justify-center"
              >
                {cellId && icons[cellId] && (
                  <img
                    src={icons[cellId]}
                    alt={getItemName(cellId, language)}
                    className="w-4 h-4 object-contain"
                  />
                )}
              </div>
            ))}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              {ui.patternPreviewTitle}
            </div>
            <div className="text-xs font-semibold text-amber-200 truncate">
              {getRecipeName(previewTarget.id, language)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {previewTarget.shapeless
                ? ui.shapelessRecipeLabel
                : previewTarget.requiresTable && gridSize < 3
                ? ui.recipeReqTable
                : ui.quickCraftHint}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
