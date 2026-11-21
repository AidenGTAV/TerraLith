import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Eraser, Shield } from 'lucide-react';
import {
  DEFAULT_KEY_BINDINGS,
  ITEMS,
  type ArmorSlot,
  type GameMode,
  type KeyBindings,
  type Language,
  type RecipeDef,
} from '../game/constants';
import { getItemName, getRecipeName, getUI } from '../game/i18n';
import { formatKeyCode, matchesAction, matchesInventoryCloseKey } from '../game/keybindings';
import type { PlayerPreviewRenderOpts } from '../game/models';
import {
  addItemToInventory,
  ARMOR_SLOT_ORDER,
  cloneArmorSlots,
  cloneSlots,
  computeArmorDamageReductionPercent,
  computeArmorDefense,
  craftFromGrid,
  equipArmorFromSlot,
  executeQuickCraft,
  extractDropFromSlot,
  handleArmorSlotClick,
  handleSlotInteraction,
  matchCraftingRecipe,
  quickTransferCraftGridSlot,
  returnGridItemsToInventory,
  type ArmorSlots,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';
import { ControlsHintBar } from './inventory/ControlsHintBar';
import { FloatingCursorItem } from './inventory/FloatingCursorItem';
import { ItemSlot } from './inventory/ItemSlot';
import { ItemTooltip } from './inventory/ItemTooltip';
import { PlayerPreviewCanvas } from './inventory/PlayerPreviewCanvas';
import { PlayerStorageGrid } from './inventory/PlayerStorageGrid';
import { RecipeBookPanel } from './inventory/RecipeBookPanel';

interface InventoryModalProps {
  slots: SlotArray;
  armor: ArmorSlots;
  unlockedRecipes: string[];
  icons: Record<string, string>;
  mode: GameMode;
  language: Language;
  gridSize?: 2 | 3;
  activeHotbarIndex?: number;
  keyBindings?: KeyBindings;
  onRenderCharacterPreview?: (canvas: HTMLCanvasElement, opts: PlayerPreviewRenderOpts) => void;
  onUpdateSlots: (next: SlotArray) => void;
  onUpdateArmor: (next: ArmorSlots) => void;
  onDiscoverItems?: (itemIds: string[], craftedRecipeIds?: string[]) => void;
  onDropItem?: (slot: InventorySlot) => void;
  onPlayCraftSound?: () => void;
  onClose: () => void;
}

type HoveredTarget =
  | { kind: 'inventory'; index: number }
  | { kind: 'craft'; index: number }
  | { kind: 'armor'; armorKey: ArmorSlot }
  | null;

export const InventoryModal: React.FC<InventoryModalProps> = ({
  slots,
  armor,
  unlockedRecipes,
  icons,
  mode,
  language,
  gridSize = 2,
  activeHotbarIndex = 0,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onRenderCharacterPreview,
  onUpdateSlots,
  onUpdateArmor,
  onDiscoverItems,
  onDropItem,
  onPlayCraftSound,
  onClose,
}) => {
  const ui = getUI(language);
  const invKeyLabel = formatKeyCode(keyBindings.inventory, language);
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [craftGrid, setCraftGrid] = useState<(InventorySlot | null)[]>(() =>
    new Array(gridSize * gridSize).fill(null)
  );
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<HoveredTarget>(null);
  const [tooltipItemId, setTooltipItemId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<'recipes' | 'catalog'>('recipes');
  const [mobilePane, setMobilePane] = useState<'main' | 'drawer'>('main');

  useEffect(() => {
    setCraftGrid(new Array(gridSize * gridSize).fill(null));
    setDrawerTab('recipes');
    setMobilePane('main');
  }, [gridSize]);

  useEffect(() => {
    if (!hoverItemId) {
      setTooltipItemId(null);
      return;
    }
    const t = window.setTimeout(() => setTooltipItemId(hoverItemId), 280);
    return () => window.clearTimeout(t);
  }, [hoverItemId]);

  const matchedRecipe = matchCraftingRecipe(craftGrid, gridSize);
  const usedSlots = useMemo(() => slots.filter((s) => s !== null).length, [slots]);
  const totalDefense = useMemo(() => computeArmorDefense(armor), [armor]);
  const damageReductionPct = useMemo(
    () => computeArmorDamageReductionPercent(totalDefense),
    [totalDefense]
  );
  const hasCraftItems = useMemo(() => craftGrid.some((c) => c !== null), [craftGrid]);
  const heldItemId = slots[activeHotbarIndex]?.itemId ?? null;

  const liveHoveredSlot: InventorySlot | null =
    hoveredTarget?.kind === 'inventory'
      ? slots[hoveredTarget.index] ?? null
      : hoveredTarget?.kind === 'craft'
      ? craftGrid[hoveredTarget.index] ?? null
      : hoveredTarget?.kind === 'armor'
      ? armor[hoveredTarget.armorKey] ?? null
      : hoverSlot;
  const effectiveHoverItemId = hoveredTarget ? liveHoveredSlot?.itemId ?? null : hoverItemId;

  const inspectedItem =
    (effectiveHoverItemId ? ITEMS[effectiveHoverItemId] : null) ??
    (cursor ? ITEMS[cursor.itemId] : null);
  const inspectedSlot = liveHoveredSlot ?? cursor;

  const handleClose = () => {
    let next = slots;
    if (cursor) {
      next = addItemToInventory(
        next,
        cursor.itemId,
        cursor.count,
        cursor.durability,
        cursor.treasureTarget
      ).slots;
    }
    next = returnGridItemsToInventory(next, craftGrid).slots;
    onUpdateSlots(next);
    onClose();
  };

  const handleDropActiveOrHovered = (dropWholeStack: boolean) => {
    if (!onDropItem) return;
    if (cursor) {
      const { dropped, remaining } = extractDropFromSlot(cursor, dropWholeStack);
      if (dropped) {
        setCursor(remaining);
        onDropItem(dropped);
      }
      return;
    }
    if (!hoveredTarget) return;
    if (hoveredTarget.kind === 'inventory') {
      const src = slots[hoveredTarget.index];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const next = cloneSlots(slots);
        next[hoveredTarget.index] = remaining;
        onUpdateSlots(next);
        onDropItem(dropped);
      }
    } else if (hoveredTarget.kind === 'craft') {
      const src = craftGrid[hoveredTarget.index];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const nextGrid = cloneSlots(craftGrid);
        nextGrid[hoveredTarget.index] = remaining;
        setCraftGrid(nextGrid);
        onDropItem(dropped);
      }
    } else if (hoveredTarget.kind === 'armor') {
      const src = armor[hoveredTarget.armorKey];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const nextArmor = cloneArmorSlots(armor);
        nextArmor[hoveredTarget.armorKey] = remaining;
        onUpdateArmor(nextArmor);
        onDropItem(dropped);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow typing inside recipe/catalog search inputs without closing or dropping
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.code === 'Escape') {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
        return;
      }
      if (matchesInventoryCloseKey(e.code, keyBindings)) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }
      if (matchesAction(e.code, 'dropItem', keyBindings)) {
        e.preventDefault();
        e.stopPropagation();
        handleDropActiveOrHovered(e.ctrlKey);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const handleBackdropMouseDown = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget || !cursor || !onDropItem) return;
    e.preventDefault();
    const dropWholeStack = e.button !== 2;
    const { dropped, remaining } = extractDropFromSlot(cursor, dropWholeStack);
    if (dropped) {
      setCursor(remaining);
      onDropItem(dropped);
    }
  };

  const handleSlotHover = (slot: InventorySlot | null, itemId: string | null) => {
    setHoverSlot(slot);
    setHoverItemId(itemId);
  };

  const handleSlotMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    // Shift+Click armor item in bag/hotbar equips it immediately
    if (e.shiftKey && !cursor) {
      const src = slots[index];
      if (src && ITEMS[src.itemId]?.category === 'armor') {
        const res = equipArmorFromSlot(slots, armor, index);
        if (res.equipped) {
          onUpdateSlots(res.slots);
          onUpdateArmor(res.armor);
          onPlayCraftSound?.();
          return;
        }
      }
    }
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(slots, cursor, index, button, e.shiftKey);
    onUpdateSlots(res.slots);
    setCursor(res.cursor);
  };

  const handleArmorMouseDown = (armorKey: ArmorSlot, e: React.MouseEvent) => {
    e.preventDefault();
    const curPiece = armor[armorKey];
    if (e.shiftKey && curPiece && !cursor) {
      const added = addItemToInventory(slots, curPiece.itemId, 1, curPiece.durability);
      if (added.remaining === 0) {
        const nextArmor = cloneArmorSlots(armor);
        nextArmor[armorKey] = null;
        onUpdateSlots(added.slots);
        onUpdateArmor(nextArmor);
      }
      return;
    }
    const res = handleArmorSlotClick(armor, armorKey, cursor);
    if (res.armor !== armor || res.cursor !== cursor) {
      onUpdateArmor(res.armor);
      setCursor(res.cursor);
      if (res.armor[armorKey]) onPlayCraftSound?.();
    }
  };

  const handleGridMouseDown = (gridIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && craftGrid[gridIdx]) {
      const res = quickTransferCraftGridSlot(craftGrid, slots, gridIdx);
      if (res.moved) {
        setCraftGrid(res.craftGrid);
        onUpdateSlots(res.playerSlots);
        onPlayCraftSound?.();
      }
      return;
    }
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(craftGrid, cursor, gridIdx, button, false);
    setCraftGrid(res.slots);
    setCursor(res.cursor);
  };

  const handleClearCraftGrid = () => {
    if (!hasCraftItems) return;
    const res = returnGridItemsToInventory(slots, craftGrid);
    if (res.returnedAny) {
      onUpdateSlots(res.slots);
      setCraftGrid(res.grid);
    }
  };

  const handleCraftOutput = (e: React.MouseEvent) => {
    const activeMatched = matchedRecipe;
    if (e.shiftKey) {
      let curGrid = craftGrid;
      let curSlots = slots;
      let craftedAny = false;
      const craftedItemIds = new Set<string>();
      const craftedRecipeIds = new Set<string>();
      for (let i = 0; i < 64; i++) {
        const currentMatch = matchCraftingRecipe(curGrid, gridSize);
        const step = craftFromGrid(curGrid, gridSize);
        if (!step.output) break;
        const added = addItemToInventory(
          curSlots,
          step.output.itemId,
          step.output.count,
          step.output.durability
        );
        if (added.remaining > 0) break;
        curGrid = step.grid;
        curSlots = added.slots;
        craftedItemIds.add(step.output.itemId);
        if (currentMatch) craftedRecipeIds.add(currentMatch.id);
        craftedAny = true;
      }
      if (craftedAny) {
        setCraftGrid(curGrid);
        onUpdateSlots(curSlots);
        onDiscoverItems?.(Array.from(craftedItemIds), Array.from(craftedRecipeIds));
        onPlayCraftSound?.();
      }
      return;
    }

    const res = craftFromGrid(craftGrid, gridSize);
    if (!res.output) return;
    if (!cursor) {
      setCraftGrid(res.grid);
      setCursor(res.output);
      onDiscoverItems?.([res.output.itemId], activeMatched ? [activeMatched.id] : undefined);
      onPlayCraftSound?.();
    } else if (cursor.itemId === res.output.itemId) {
      const maxStack = ITEMS[cursor.itemId]?.maxStack ?? 64;
      if (cursor.count + res.output.count <= maxStack) {
        setCraftGrid(res.grid);
        setCursor({ itemId: cursor.itemId, count: cursor.count + res.output.count });
        onDiscoverItems?.([res.output.itemId], activeMatched ? [activeMatched.id] : undefined);
        onPlayCraftSound?.();
      }
    } else {
      const added = addItemToInventory(
        slots,
        res.output.itemId,
        res.output.count,
        res.output.durability
      );
      if (added.remaining === 0) {
        setCraftGrid(res.grid);
        onUpdateSlots(added.slots);
        onDiscoverItems?.([res.output.itemId], activeMatched ? [activeMatched.id] : undefined);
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

  const armorSlotLabels: Record<ArmorSlot, string> = {
    helmet: ui.slotHelmet,
    chestplate: ui.slotChest,
    leggings: ui.slotLegs,
    boots: ui.slotBoots,
  };

  return (
    <div
      data-ui-modal="inventory"
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#05070b]/78 p-2.5 sm:p-4"
      onMouseDown={handleBackdropMouseDown}
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="glass-panel rounded-2xl p-3.5 sm:p-4 w-full max-w-[960px] text-slate-100 relative border border-amber-400/22 max-h-[95vh] flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 mb-2.5 border-b border-white/10 shrink-0">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-amber-100 leading-tight">
              {gridSize === 3 ? ui.crafting3x3 : ui.inventoryTitle}
            </h2>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular flex flex-wrap items-center gap-x-2">
              <span>{mode === 'creative' ? ui.modeCreative : ui.modeSurvival}</span>
              <span className="text-slate-600">·</span>
              <span>{usedSlots} / 36 Slots</span>
              <span className="text-slate-600">·</span>
              <span className="text-sky-300">
                {ui.defensePoints}: {totalDefense}/20
                {damageReductionPct > 0 ? ` (-${damageReductionPct}% ${ui.damageReductionShort})` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'creative' && (
              <div className="flex rounded-lg bg-[#070a0f] p-0.5 border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab('recipes');
                    setMobilePane('drawer');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    drawerTab === 'recipes'
                      ? 'bg-amber-600/85 text-amber-50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {ui.recipesShortTitle}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab('catalog');
                    setMobilePane('drawer');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    drawerTab === 'catalog'
                      ? 'bg-amber-600/85 text-amber-50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {ui.modeCreativeShort}
                </button>
              </div>
            )}

            <button type="button" onClick={handleClose} className="game-btn px-3 py-1.5 text-xs">
              {ui.close} ({invKeyLabel})
            </button>
          </div>
        </div>

        {/* Mobile / Narrow Viewport Switcher */}
        <div className="flex lg:hidden gap-1.5 mb-2.5">
          <button
            type="button"
            onClick={() => setMobilePane('main')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
              mobilePane === 'main'
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                : 'bg-[#070a0f] border-white/10 text-slate-400'
            }`}
          >
            {ui.backpackTitle} &amp; Crafting
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('drawer')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
              mobilePane === 'drawer'
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                : 'bg-[#070a0f] border-white/10 text-slate-400'
            }`}
          >
            {drawerTab === 'catalog' ? ui.modeCreativeShort : ui.recipesShortTitle}
          </button>
        </div>

        {/* Main 2-Column Content */}
        <div className="grid grid-cols-1 lg:grid-cols-[516px_1fr] gap-2.5 items-stretch min-h-0 flex-1 overflow-y-auto voxel-scroll">
          {/* LEFT COLUMN: Character/Armor + Crafting + Unified Backpack/Hotbar */}
          <div className={`${mobilePane === 'main' ? 'flex' : 'hidden lg:flex'} flex-col gap-2.5`}>
            {/* Top Row: Character & Armor + Crafting */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Character & Armor Card */}
              <section className="voxel-card-inset rounded-xl p-2.5 border-sky-400/20 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-200/90 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-sky-300" />
                    {ui.armorEquipTitle}
                  </span>
                  <span className="text-[11px] font-mono-tabular font-bold text-sky-300">
                    +{totalDefense}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex flex-col gap-1">
                    {ARMOR_SLOT_ORDER.map((aKey) => (
                      <ItemSlot
                        key={aKey}
                        slot={armor[aKey]}
                        icons={icons}
                        language={language}
                        label={armorSlotLabels[aKey]}
                        armorPlaceholder={aKey}
                        size="sm"
                        onMouseDown={(e) => handleArmorMouseDown(aKey, e)}
                        onHoverChange={(s, id) => {
                          handleSlotHover(s, id);
                          setHoveredTarget(s !== null || id !== null ? { kind: 'armor', armorKey: aKey } : null);
                        }}
                      />
                    ))}
                  </div>

                  <PlayerPreviewCanvas
                    armor={armor}
                    heldItemId={heldItemId}
                    language={language}
                    onRenderCharacterPreview={onRenderCharacterPreview}
                  />
                </div>

                {/* Defense Progress Strip */}
                <div className="mt-1.5 pt-1.5 border-t border-white/8">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                    <span>{ui.shiftClickArmor}</span>
                    <span className="font-mono-tabular text-sky-300">
                      -{damageReductionPct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#06090e] border border-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-all duration-200"
                      style={{ width: `${Math.min(100, (totalDefense / 20) * 100)}%` }}
                    />
                  </div>
                </div>
              </section>

              {/* Crafting Field Card */}
              <section className="voxel-card-inset rounded-xl p-2.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/90">
                    {gridSize === 3 ? ui.crafting3x3 : ui.crafting2x2}
                  </span>
                  {hasCraftItems && (
                    <button
                      type="button"
                      onClick={handleClearCraftGrid}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700/80 border border-white/10 text-[10px] text-slate-300 hover:text-amber-200 transition-colors cursor-pointer"
                    >
                      <Eraser className="w-3 h-3" />
                      {ui.clearCraftGrid}
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-center gap-2.5 my-auto py-1">
                  <div
                    className={`grid ${
                      gridSize === 3 ? 'grid-cols-3' : 'grid-cols-2'
                    } gap-1.5 p-2 rounded-xl bg-[#05080d]/95 border border-white/8`}
                  >
                    {craftGrid.map((c, idx) => (
                      <ItemSlot
                        key={`craft-${idx}`}
                        slot={c}
                        icons={icons}
                        language={language}
                        label={`Craft ${idx + 1}`}
                        size={gridSize === 3 ? 'md' : 'lg'}
                        onMouseDown={(e) => handleGridMouseDown(idx, e)}
                        onHoverChange={(s, id) => {
                          handleSlotHover(s, id);
                          setHoveredTarget(s !== null || id !== null ? { kind: 'craft', index: idx } : null);
                        }}
                      />
                    ))}
                  </div>

                  <ArrowRight
                    className={`w-5 h-5 shrink-0 transition-all duration-200 ${
                      matchedRecipe
                        ? 'text-amber-400 scale-110 drop-shadow-[0_0_8px_rgba(245,158,11,0.65)]'
                        : 'text-slate-600'
                    }`}
                  />

                  <button
                    type="button"
                    onClick={handleCraftOutput}
                    onMouseEnter={() =>
                      handleSlotHover(
                        matchedRecipe
                          ? { itemId: matchedRecipe.output.itemId, count: matchedRecipe.output.count }
                          : null,
                        matchedRecipe ? matchedRecipe.output.itemId : null
                      )
                    }
                    onMouseLeave={() => handleSlotHover(null, null)}
                    aria-label={
                      matchedRecipe ? getRecipeName(matchedRecipe.id, language) : ui.outputLabel
                    }
                    className={`w-14 h-14 shrink-0 rounded-xl border-2 flex items-center justify-center relative transition-all cursor-pointer ${
                      matchedRecipe
                        ? 'bg-gradient-to-b from-amber-500/25 to-amber-700/20 border-amber-400 hover:border-amber-300 hover:scale-105 shadow-[0_0_20px_rgba(245,158,11,0.28)]'
                        : 'bg-[#06090e]/90 border-white/10'
                    }`}
                  >
                    {matchedRecipe && icons[matchedRecipe.output.itemId] && (
                      <img
                        src={icons[matchedRecipe.output.itemId]}
                        alt={getRecipeName(matchedRecipe.id, language)}
                        className="w-10 h-10 object-contain pointer-events-none drop-shadow-[0_3px_5px_rgba(0,0,0,0.8)]"
                      />
                    )}
                    {matchedRecipe && matchedRecipe.output.count > 1 && (
                      <span className="absolute bottom-0.5 right-1.5 text-[11px] font-bold font-mono-tabular text-amber-100 drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                        ×{matchedRecipe.output.count}
                      </span>
                    )}
                  </button>
                </div>

                <div className="mt-2 pt-1.5 border-t border-white/8 text-[10px] text-center truncate">
                  {matchedRecipe ? (
                    <span className="font-semibold text-amber-300">
                      {getRecipeName(matchedRecipe.id, language)}
                    </span>
                  ) : (
                    <span className="text-slate-400">
                      {gridSize === 3
                        ? language === 'en'
                          ? '3×3 table unlocked: armor, tools & furnace'
                          : '3×3 Werkbank aktiv: Rüstung, Werkzeuge & Ofen'
                        : language === 'en'
                        ? '2×2 grid · Craft Table for tools & armor'
                        : '2×2 Feld · Werkbank für Werkzeuge & Rüstung'}
                    </span>
                  )}
                </div>
              </section>
            </div>

            {/* Unified Storage Card: Backpack (3x9) + Hotbar (1x9) */}
            <PlayerStorageGrid
              slots={slots}
              icons={icons}
              language={language}
              activeHotbarIndex={activeHotbarIndex}
              onSlotMouseDown={handleSlotMouseDown}
              onHoverChange={handleSlotHover}
              onSlotHoverIndex={(idx) =>
                setHoveredTarget(idx !== null ? { kind: 'inventory', index: idx } : null)
              }
            />
          </div>

          {/* RIGHT COLUMN: Full-Height Recipe Book / Creative Catalog */}
          <div className={`${mobilePane === 'drawer' ? 'flex' : 'hidden lg:flex'} flex-col min-h-0`}>
            <RecipeBookPanel
              mode={mode}
              language={language}
              gridSize={gridSize}
              slots={slots}
              unlockedRecipes={unlockedRecipes}
              icons={icons}
              drawerTab={mode === 'creative' ? drawerTab : 'recipes'}
              onQuickCraft={handleQuickCraft}
              onGiveCatalogItem={handleGiveCatalogItem}
              onHoverItem={(itemId) => {
                setHoveredTarget(null);
                setHoverItemId(itemId);
                setHoverSlot(null);
              }}
            />
          </div>
        </div>

        {/* Footer: Item Inspector + Keycap Bar */}
        <ControlsHintBar
          inspectedItem={inspectedItem}
          inspectedSlot={inspectedSlot}
          icons={icons}
          language={language}
          keyBindings={keyBindings}
          idleText={effectiveHoverItemId === null && !cursor ? ui.clickToTake : undefined}
        />

        {/* Viewport-Clamped Hover Tooltip */}
        <ItemTooltip
          itemId={effectiveHoverItemId ? tooltipItemId : null}
          slot={liveHoveredSlot}
          mousePos={mousePos}
          language={language}
          visible={!cursor && Boolean(effectiveHoverItemId && tooltipItemId)}
        />
      </div>

      {/* Floating Cursor Item Stack */}
      <FloatingCursorItem cursor={cursor} icons={icons} mousePos={mousePos} />
    </div>
  );
};
