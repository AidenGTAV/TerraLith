import React, { useEffect, useMemo, useState } from 'react';
import { ITEMS, RECIPES, type GameMode, type ItemDef, type RecipeDef } from '../game/constants';
import {
  addItemToInventory,
  canCraftQuickRecipe,
  craftFromGrid,
  executeQuickCraft,
  getDurabilityInfo,
  handleSlotInteraction,
  matchCraftingRecipe,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';

interface InventoryModalProps {
  slots: SlotArray;
  icons: Record<string, string>;
  mode: GameMode;
  gridSize?: 2 | 3;
  onUpdateSlots: (next: SlotArray) => void;
  onPlayCraftSound?: () => void;
  onClose: () => void;
}

type RecipeFilter = 'all' | 'tools' | 'base';

const CATEGORY_LABELS: Record<ItemDef['category'], string> = {
  block: 'Baublock',
  tool: 'Werkzeug',
  material: 'Material',
  food: 'Nahrung',
};

export const InventoryModal: React.FC<InventoryModalProps> = ({
  slots,
  icons,
  mode,
  gridSize = 2,
  onUpdateSlots,
  onPlayCraftSound,
  onClose,
}) => {
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [craftGrid, setCraftGrid] = useState<(InventorySlot | null)[]>(() =>
    new Array(gridSize * gridSize).fill(null)
  );
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);
  const [tooltipItemId, setTooltipItemId] = useState<string | null>(null);
  const [recipeFilter, setRecipeFilter] = useState<RecipeFilter>('all');
  const [activeTab, setActiveTab] = useState<'workbench' | 'catalog'>('workbench');

  useEffect(() => {
    setCraftGrid(new Array(gridSize * gridSize).fill(null));
    setActiveTab('workbench');
  }, [gridSize]);

  useEffect(() => {
    if (!hoverItemId) {
      setTooltipItemId(null);
      return;
    }
    const t = window.setTimeout(() => setTooltipItemId(hoverItemId), 350);
    return () => window.clearTimeout(t);
  }, [hoverItemId]);

  const matchedRecipe = matchCraftingRecipe(craftGrid, gridSize);
  const usedSlots = useMemo(() => slots.filter((s) => s !== null).length, [slots]);

  const filteredRecipes = useMemo(() => {
    return RECIPES.filter((r) => {
      const outDef = ITEMS[r.output.itemId];
      if (recipeFilter === 'tools') return outDef?.category === 'tool';
      if (recipeFilter === 'base') return outDef?.category !== 'tool';
      return true;
    });
  }, [recipeFilter]);

  const inspectedItem = (hoverItemId ? ITEMS[hoverItemId] : null) ?? (cursor ? ITEMS[cursor.itemId] : null);

  const handleClose = () => {
    let next = slots;
    if (cursor) {
      next = addItemToInventory(next, cursor.itemId, cursor.count, cursor.durability).slots;
    }
    for (const c of craftGrid) {
      if (c) {
        next = addItemToInventory(next, c.itemId, c.count, c.durability).slots;
      }
    }
    onUpdateSlots(next);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyE') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const handleSlotMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(slots, cursor, index, button, e.shiftKey);
    onUpdateSlots(res.slots);
    setCursor(res.cursor);
  };

  const handleGridMouseDown = (gridIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(craftGrid, cursor, gridIdx, button, false);
    setCraftGrid(res.slots);
    setCursor(res.cursor);
  };

  const handleCraftOutput = () => {
    const res = craftFromGrid(craftGrid, gridSize);
    if (!res.output) return;
    if (!cursor) {
      setCraftGrid(res.grid);
      setCursor(res.output);
      onPlayCraftSound?.();
    } else if (cursor.itemId === res.output.itemId) {
      const maxStack = ITEMS[cursor.itemId]?.maxStack ?? 64;
      if (cursor.count + res.output.count <= maxStack) {
        setCraftGrid(res.grid);
        setCursor({ itemId: cursor.itemId, count: cursor.count + res.output.count });
        onPlayCraftSound?.();
      }
    } else {
      const added = addItemToInventory(slots, res.output.itemId, res.output.count, res.output.durability);
      if (added.remaining === 0) {
        setCraftGrid(res.grid);
        onUpdateSlots(added.slots);
        onPlayCraftSound?.();
      }
    }
  };

  const handleQuickCraft = (recipe: RecipeDef) => {
    if (mode === 'creative') {
      const added = addItemToInventory(slots, recipe.output.itemId, recipe.output.count);
      onUpdateSlots(added.slots);
      onPlayCraftSound?.();
      return;
    }
    if (recipe.requiresTable && gridSize < 3) return;
    const res = executeQuickCraft(slots, recipe);
    if (res.crafted) {
      onUpdateSlots(res.slots);
      onPlayCraftSound?.();
    }
  };

  const handleGiveCatalogItem = (itemId: string, e: React.MouseEvent) => {
    e.preventDefault();
    const def = ITEMS[itemId];
    if (!def) return;
    const giveCount = e.shiftKey ? def.maxStack : def.maxStack > 1 ? 16 : 1;
    const added = addItemToInventory(slots, itemId, giveCount);
    onUpdateSlots(added.slots);
    onPlayCraftSound?.();
  };

  const renderSlotBtn = (
    slot: InventorySlot | null,
    key: string | number,
    label: string,
    onMouseDown: (e: React.MouseEvent) => void,
    hotbarNum?: number
  ) => {
    const def = slot ? ITEMS[slot.itemId] : null;
    const dur = getDurabilityInfo(slot);
    const iconUrl = slot ? icons[slot.itemId] : undefined;
    const isRare = def?.rareGlow;
    const durColor = dur
      ? dur.ratio > 0.55
        ? 'bg-emerald-400'
        : dur.ratio > 0.25
        ? 'bg-amber-400'
        : 'bg-rose-500'
      : '';
    return (
      <button
        key={key}
        type="button"
        onMouseDown={onMouseDown}
        onContextMenu={(e) => e.preventDefault()}
        onMouseEnter={() => {
          setHoverItemId(slot ? slot.itemId : null);
          setHoverSlot(slot);
        }}
        onMouseLeave={() => {
          setHoverItemId(null);
          setHoverSlot(null);
        }}
        aria-label={`${label}${def ? `: ${def.name} (${slot?.count})` : ' (leer)'}`}
        className={`w-12 h-12 rounded-lg flex items-center justify-center relative transition-all duration-150 cursor-pointer
          bg-[#0b1017]/95 shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.06)]
          border ${
            isRare
              ? 'border-amber-400/50 hover:border-amber-300 shadow-[inset_0_0_12px_rgba(245,158,11,0.16)]'
              : hotbarNum !== undefined
              ? 'border-amber-500/25 hover:border-amber-400/80'
              : 'border-white/12 hover:border-amber-400/75'
          } hover:-translate-y-0.5 hover:bg-slate-800/90`}
      >
        {hotbarNum !== undefined && (
          <span className="absolute top-0.5 left-1 text-[9px] font-mono-tabular font-semibold text-amber-300/60 pointer-events-none">
            {hotbarNum}
          </span>
        )}
        {iconUrl && (
          <img
            src={iconUrl}
            alt={def?.name ?? ''}
            className={`w-9 h-9 object-contain pointer-events-none drop-shadow-[0_3px_4px_rgba(0,0,0,0.65)] ${
              dur ? 'mb-0.5' : ''
            }`}
          />
        )}
        {slot && slot.count > 1 && (
          <span className="absolute bottom-0.5 right-1 text-[11px] font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
            {slot.count}
          </span>
        )}
        {dur && (
          <div className="absolute bottom-1 left-1.5 right-1.5 h-[3px] rounded-full bg-black/85 overflow-hidden border border-white/10 pointer-events-none">
            <div
              className={`h-full transition-all duration-150 ${durColor}`}
              style={{ width: `${Math.max(4, dur.ratio * 100)}%` }}
            />
          </div>
        )}
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#06090e]/75 p-4"
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className={`glass-panel rounded-2xl p-5 md:p-6 w-full ${
          gridSize === 3 ? 'max-w-4xl' : 'max-w-3xl'
        } text-slate-100 relative border border-amber-400/20`}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-amber-100">
              {gridSize === 3 ? 'Werkbank · 3×3-Handwerk' : 'Inventar & Handwerk'}
            </h2>
            <div className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {mode === 'creative' ? 'Kreativ-Modus' : 'Überlebens-Modus'} · {usedSlots} / 36 Plätze belegt
            </div>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'creative' && (
              <div className="flex rounded-lg bg-[#0b1017]/90 p-0.5 border border-white/10">
                <button
                  type="button"
                  onClick={() => setActiveTab('workbench')}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    activeTab === 'workbench'
                      ? 'bg-amber-600/85 text-amber-50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Handwerk
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    activeTab === 'catalog'
                      ? 'bg-amber-600/85 text-amber-50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Kreativ-Vorrat
                </button>
              </div>
            )}
            <button type="button" onClick={handleClose} className="game-btn px-3.5 py-1.5 text-xs">
              Schließen (E)
            </button>
          </div>
        </div>

        {/* Top Area: Workbench OR Creative Item Catalog */}
        {activeTab === 'workbench' ? (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-5">
            {/* 2x2 or 3x3 Crafting Field Card */}
            <div
              className={`${
                gridSize === 3 ? 'md:col-span-6' : 'md:col-span-5'
              } rounded-xl bg-[#0b1017]/75 border border-white/10 p-4 flex flex-col justify-between shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]`}
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-amber-200/85">
                  {gridSize === 3 ? '3×3 Handwerksfeld' : '2×2 Handwerksfeld'}
                </span>
                {matchedRecipe && (
                  <span className="text-[11px] font-semibold text-amber-300">
                    Bereit: {matchedRecipe.name}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-center gap-3.5 my-auto py-1">
                <div
                  className={`grid ${
                    gridSize === 3 ? 'grid-cols-3' : 'grid-cols-2'
                  } gap-1.5 p-2 rounded-xl bg-[#070a0f]/90 border border-white/8`}
                >
                  {craftGrid.map((c, idx) =>
                    renderSlotBtn(c, `craft-${idx}`, `Handwerksfeld ${idx + 1}`, (e) => handleGridMouseDown(idx, e))
                  )}
                </div>

                {/* Tactile Craft Arrow */}
                <svg
                  className={`w-7 h-7 shrink-0 transition-all duration-200 ${
                    matchedRecipe ? 'text-amber-400 scale-110 drop-shadow-[0_0_8px_rgba(245,158,11,0.55)]' : 'text-slate-600'
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12h14" />
                  <path d="m13 6 6 6-6 6" />
                </svg>

                {/* Result Slot */}
                <button
                  type="button"
                  onClick={handleCraftOutput}
                  onMouseEnter={() => setHoverItemId(matchedRecipe ? matchedRecipe.output.itemId : null)}
                  onMouseLeave={() => setHoverItemId(null)}
                  aria-label={matchedRecipe ? `Herstellen: ${matchedRecipe.name}` : 'Handwerksergebnis (leer)'}
                  className={`w-16 h-16 shrink-0 rounded-xl border-2 flex items-center justify-center relative transition-all cursor-pointer ${
                    matchedRecipe
                      ? 'bg-gradient-to-b from-amber-500/25 to-amber-700/20 border-amber-400 hover:border-amber-300 hover:scale-105 shadow-[0_0_20px_rgba(245,158,11,0.25)]'
                      : 'bg-[#070a0f]/85 border-white/10'
                  }`}
                >
                  {matchedRecipe && icons[matchedRecipe.output.itemId] && (
                    <img
                      src={icons[matchedRecipe.output.itemId]}
                      alt={matchedRecipe.name}
                      className="w-11 h-11 object-contain pointer-events-none drop-shadow-[0_3px_5px_rgba(0,0,0,0.75)]"
                    />
                  )}
                  {matchedRecipe && matchedRecipe.output.count > 1 && (
                    <span className="absolute bottom-1 right-1.5 text-xs font-bold font-mono-tabular text-amber-100 drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                      ×{matchedRecipe.output.count}
                    </span>
                  )}
                </button>
              </div>

              <div className="text-[11px] text-slate-400 text-center mt-2">
                {gridSize === 3
                  ? 'Werkzeuge, Ofen & Basisrezepte im 3×3-Muster anordnen'
                  : 'Basisbau im 2×2-Feld · Werkzeuge & Ofen brauchen eine Werkbank'}
              </div>
            </div>

            {/* Recipe Cards Book */}
            <div
              className={`${
                gridSize === 3 ? 'md:col-span-6' : 'md:col-span-7'
              } rounded-xl bg-[#0b1017]/75 border border-white/10 p-4 flex flex-col`}
            >
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-amber-200/85">
                  Rezepte (Schnellbau)
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['all', 'Alle'],
                      ['tools', 'Werkzeuge'],
                      ['base', 'Basis'],
                    ] as [RecipeFilter, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setRecipeFilter(id)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                        recipeFilter === id
                          ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                          : 'bg-slate-900/70 border-white/10 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {filteredRecipes.map((r) => {
                  const needsTableHere = mode !== 'creative' && Boolean(r.requiresTable) && gridSize < 3;
                  const craftable = mode === 'creative' || (!needsTableHere && canCraftQuickRecipe(slots, r));
                  const reqText = Object.entries(r.ingredients ?? {})
                    .map(([id, qty]) => `${qty}× ${ITEMS[id]?.name ?? id}`)
                    .join(' · ');
                  return (
                    <button
                      key={r.id}
                      type="button"
                      disabled={!craftable}
                      onClick={() => handleQuickCraft(r)}
                      onMouseEnter={() => setHoverItemId(r.output.itemId)}
                      onMouseLeave={() => setHoverItemId(null)}
                      title={
                        needsTableHere
                          ? `${r.name} benötigt eine platzierte Werkbank (3×3)`
                          : `${r.name}: ${reqText}`
                      }
                      className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-all cursor-pointer ${
                        craftable
                          ? 'bg-slate-800/75 border-amber-400/35 hover:border-amber-300 hover:bg-slate-700/85 active:scale-[0.99]'
                          : 'bg-slate-950/60 border-white/8 opacity-50 cursor-not-allowed'
                      }`}
                    >
                      <div className="w-9 h-9 rounded-md bg-[#080c12] border border-white/10 flex items-center justify-center shrink-0 relative">
                        {icons[r.output.itemId] && (
                          <img src={icons[r.output.itemId]} alt="" className="w-7 h-7 object-contain" />
                        )}
                        {r.output.count > 1 && (
                          <span className="absolute -bottom-0.5 right-0.5 text-[10px] font-bold font-mono-tabular text-amber-200">
                            {r.output.count}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-slate-100 truncate">{r.name}</span>
                          {r.requiresTable && gridSize < 3 && (
                            <span className="shrink-0 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200">
                              Werkbank
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{reqText}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* Creative Mode Full Item Catalog */
          <div className="rounded-xl bg-[#0b1017]/75 border border-white/10 p-4 mb-5">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-amber-200/85">
                Alle Blöcke, Werkzeuge &amp; Gegenstände
              </span>
              <span className="text-[11px] text-slate-400">Klick: +16 / Werkzeug · Shift+Klick: Voller Stapel</span>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-9 gap-2 max-h-44 overflow-y-auto pr-1">
              {Object.values(ITEMS).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => handleGiveCatalogItem(item.id, e)}
                  onMouseEnter={() => setHoverItemId(item.id)}
                  onMouseLeave={() => setHoverItemId(null)}
                  className="h-13 rounded-lg bg-[#080c12] border border-white/12 hover:border-amber-400 flex flex-col items-center justify-center gap-0.5 transition-all hover:-translate-y-0.5 cursor-pointer"
                  title={item.name}
                >
                  {icons[item.id] && (
                    <img src={icons[item.id]} alt={item.name} className="w-8 h-8 object-contain" />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Main 3x9 Inventory Bag */}
        <div className="rounded-xl bg-[#0b1017]/65 border border-white/8 p-3.5 mb-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">Rucksack</span>
            <span className="text-[11px] text-slate-400">
              Links: Nehmen · Rechts: Teilen · Shift: Schnelltransfer
            </span>
          </div>
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {slots.slice(9, 36).map((slot, i) =>
              renderSlotBtn(slot, `inv-${i}`, `Inventar-Slot ${i + 1}`, (e) => handleSlotMouseDown(i + 9, e))
            )}
          </div>
        </div>

        {/* Hotbar Row */}
        <div className="rounded-xl bg-gradient-to-b from-amber-950/25 to-[#0b1017]/80 border border-amber-400/25 p-3.5 mb-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-200/90 mb-2">
            Schnellleiste (Tasten 1–9)
          </div>
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {slots.slice(0, 9).map((slot, i) =>
              renderSlotBtn(slot, `hb-${i}`, `Schnellleiste ${i + 1}`, (e) => handleSlotMouseDown(i, e), i + 1)
            )}
          </div>
        </div>

        {/* Live Item Inspector Strip */}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[#080c12]/90 border border-white/10 px-3.5 py-2 min-h-[42px]">
          {inspectedItem ? (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                {icons[inspectedItem.id] && (
                  <img src={icons[inspectedItem.id]} alt="" className="w-6 h-6 object-contain shrink-0" />
                )}
                <span className="text-xs font-semibold text-amber-100 shrink-0">{inspectedItem.name}</span>
                <span className="text-[11px] text-slate-400 truncate">
                  {CATEGORY_LABELS[inspectedItem.category]} · {inspectedItem.description}
                </span>
              </div>
              <div className="text-[11px] font-mono-tabular text-amber-300/90 shrink-0">
                {inspectedItem.attackDamage ? `Schaden ${inspectedItem.attackDamage}` : ''}
                {inspectedItem.attackDamage && inspectedItem.miningMultiplier ? ' · ' : ''}
                {inspectedItem.miningMultiplier ? `Abbau ×${inspectedItem.miningMultiplier.toFixed(1)}` : ''}
                {inspectedItem.maxDurability
                  ? ` · Haltbarkeit ${
                      hoverSlot && hoverSlot.itemId === inspectedItem.id
                        ? `${hoverSlot.durability ?? inspectedItem.maxDurability}/${inspectedItem.maxDurability}`
                        : inspectedItem.maxDurability
                    }`
                  : ''}
                {inspectedItem.hungerRestore ? `+${inspectedItem.hungerRestore} Hunger` : ''}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">
              Fahre über einen Gegenstand oder ein Rezept für Details &amp; Werte.
            </div>
          )}
        </div>

        {/* Delayed Cursor Tooltip */}
        {tooltipItemId && ITEMS[tooltipItemId] && !cursor && (
          <div
            className="tooltip-fade glass-panel fixed z-50 w-56 rounded-lg p-2.5 pointer-events-none border border-amber-400/25"
            style={{ left: mousePos.x + 14, top: mousePos.y + 14 }}
          >
            <div className="text-xs font-semibold text-amber-200">{ITEMS[tooltipItemId].name}</div>
            <div className="text-[11px] text-slate-300 leading-snug mt-0.5">{ITEMS[tooltipItemId].description}</div>
            {ITEMS[tooltipItemId].maxDurability && (
              <div className="text-[10px] font-mono-tabular text-emerald-300 mt-1">
                Haltbarkeit:{' '}
                {hoverSlot && hoverSlot.itemId === tooltipItemId
                  ? `${hoverSlot.durability ?? ITEMS[tooltipItemId].maxDurability} / ${ITEMS[tooltipItemId].maxDurability}`
                  : `${ITEMS[tooltipItemId].maxDurability} / ${ITEMS[tooltipItemId].maxDurability}`}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Cursor Stack */}
      {cursor && icons[cursor.itemId] && (
        <div
          className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{ left: mousePos.x, top: mousePos.y }}
        >
          <div className="relative w-11 h-11 flex items-center justify-center">
            <img src={icons[cursor.itemId]} alt="" className="w-10 h-10 object-contain drop-shadow-[0_4px_6px_rgba(0,0,0,0.85)]" />
            {cursor.count > 1 && (
              <span className="absolute bottom-0 right-0 text-xs font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                {cursor.count}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
