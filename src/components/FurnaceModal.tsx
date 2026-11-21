import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_KEY_BINDINGS,
  ITEMS,
  MAX_STACK,
  SMELTING_RECIPES,
  type GameMode,
  type KeyBindings,
  type Language,
} from '../game/constants';
import { getItemName, getUI } from '../game/i18n';
import { formatKeyCode, matchesAction, matchesInventoryCloseKey } from '../game/keybindings';
import {
  addItemToInventory,
  cloneSlots,
  extractDropFromSlot,
  handleSlotInteraction,
  quickTransferFurnaceSlot,
  type FurnaceState,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';
import { ControlsHintBar } from './inventory/ControlsHintBar';
import { FloatingCursorItem } from './inventory/FloatingCursorItem';
import { ItemSlot } from './inventory/ItemSlot';
import { ItemTooltip } from './inventory/ItemTooltip';
import { PlayerStorageGrid } from './inventory/PlayerStorageGrid';

interface FurnaceModalProps {
  slots: SlotArray;
  furnace: FurnaceState;
  icons: Record<string, string>;
  mode: GameMode;
  language: Language;
  activeHotbarIndex?: number;
  keyBindings?: KeyBindings;
  onUpdateSlots: (next: SlotArray) => void;
  onUpdateFurnace: (next: FurnaceState) => void;
  onDropItem?: (slot: InventorySlot) => void;
  onPlayCraftSound?: () => void;
  onClose: () => void;
}

type FurnaceHoveredTarget =
  | { kind: 'player'; index: number }
  | { kind: 'input' }
  | { kind: 'fuel' }
  | { kind: 'output' }
  | null;

export const FurnaceModal: React.FC<FurnaceModalProps> = ({
  slots,
  furnace,
  icons,
  mode,
  language,
  activeHotbarIndex = 0,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onUpdateSlots,
  onUpdateFurnace,
  onDropItem,
  onPlayCraftSound,
  onClose,
}) => {
  const ui = getUI(language);
  const invKeyLabel = formatKeyCode(keyBindings.inventory, language);
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<FurnaceHoveredTarget>(null);
  const [tooltipItemId, setTooltipItemId] = useState<string | null>(null);

  const liveHoveredSlot: InventorySlot | null =
    hoveredTarget?.kind === 'player'
      ? slots[hoveredTarget.index] ?? null
      : hoveredTarget?.kind === 'input'
      ? furnace.input
      : hoveredTarget?.kind === 'fuel'
      ? furnace.fuel
      : hoveredTarget?.kind === 'output'
      ? furnace.output
      : hoverSlot;
  const effectiveHoverItemId = hoveredTarget ? liveHoveredSlot?.itemId ?? null : hoverItemId;

  useEffect(() => {
    if (!effectiveHoverItemId) {
      setTooltipItemId(null);
      return;
    }
    const t = window.setTimeout(() => setTooltipItemId(effectiveHoverItemId), 280);
    return () => window.clearTimeout(t);
  }, [effectiveHoverItemId]);

  const usedSlots = useMemo(() => slots.filter((s) => s !== null).length, [slots]);
  const inspectedItem =
    (effectiveHoverItemId ? ITEMS[effectiveHoverItemId] : null) ??
    (cursor ? ITEMS[cursor.itemId] : null);
  const inspectedSlot = liveHoveredSlot ?? cursor;

  const handleClose = () => {
    if (cursor) {
      const added = addItemToInventory(
        slots,
        cursor.itemId,
        cursor.count,
        cursor.durability,
        cursor.treasureTarget
      );
      onUpdateSlots(added.slots);
    }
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
    if (hoveredTarget.kind === 'player') {
      const src = slots[hoveredTarget.index];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const nextSlots = cloneSlots(slots);
        nextSlots[hoveredTarget.index] = remaining;
        onUpdateSlots(nextSlots);
        onDropItem(dropped);
      }
    } else {
      const field = hoveredTarget.kind;
      const src = furnace[field];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        onUpdateFurnace({ ...furnace, [field]: remaining });
        onDropItem(dropped);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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

  const handleInventoryMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    const button = e.button === 2 ? 'right' : 'left';
    if (e.shiftKey && slots[index]) {
      const res = quickTransferFurnaceSlot(furnace, slots, 'player', index);
      if (res.moved) {
        onUpdateSlots(res.playerSlots);
        if (res.furnace !== furnace) {
          onUpdateFurnace(res.furnace);
        }
        onPlayCraftSound?.();
      }
      return;
    }

    const res = handleSlotInteraction(slots, cursor, index, button, false);
    onUpdateSlots(res.slots);
    setCursor(res.cursor);
  };

  const handleFurnaceChamberMouseDown = (field: 'input' | 'fuel', e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && furnace[field]) {
      const res = quickTransferFurnaceSlot(furnace, slots, field);
      if (res.moved) {
        onUpdateSlots(res.playerSlots);
        onUpdateFurnace(res.furnace);
        onPlayCraftSound?.();
      }
      return;
    }

    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction([furnace[field]], cursor, 0, button, false);
    onUpdateFurnace({
      ...furnace,
      [field]: res.slots[0],
    });
    setCursor(res.cursor);
  };

  const handleOutputMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const out = furnace.output;
    if (!out) return;

    if (e.shiftKey) {
      const res = quickTransferFurnaceSlot(furnace, slots, 'output');
      if (res.moved) {
        onUpdateSlots(res.playerSlots);
        onUpdateFurnace(res.furnace);
        onPlayCraftSound?.();
      }
      return;
    }

    if (!cursor) {
      setCursor({ ...out });
      onUpdateFurnace({ ...furnace, output: null });
      onPlayCraftSound?.();
    } else if (cursor.itemId === out.itemId) {
      const maxStack = ITEMS[cursor.itemId]?.maxStack ?? MAX_STACK;
      const space = maxStack - cursor.count;
      if (space > 0) {
        const move = Math.min(space, out.count);
        setCursor({ ...cursor, count: cursor.count + move });
        const rem = out.count - move;
        onUpdateFurnace({ ...furnace, output: rem > 0 ? { ...out, count: rem } : null });
        onPlayCraftSound?.();
      }
    }
  };

  const isLit = furnace.burnRemaining > 0;
  const burnRatio =
    furnace.burnDuration > 0 ? Math.max(0, Math.min(1, furnace.burnRemaining / furnace.burnDuration)) : 0;
  const cookRatio =
    furnace.cookDuration > 0 ? Math.max(0, Math.min(1, furnace.cookProgress / furnace.cookDuration)) : 0;

  return (
    <div
      data-ui-modal="furnace"
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#05070b]/78 p-3 sm:p-4"
      onMouseDown={handleBackdropMouseDown}
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="glass-panel rounded-2xl p-4 sm:p-5 w-full max-w-[780px] text-slate-100 relative border border-orange-400/25 max-h-[95vh] overflow-y-auto voxel-scroll">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 mb-3 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-amber-100 flex items-center gap-2.5">
              <span>{ui.furnaceTitle}</span>
              <span
                className={`text-[11px] font-sans font-semibold px-2 py-0.5 rounded border ${
                  isLit
                    ? 'bg-orange-500/20 border-orange-400/50 text-orange-200'
                    : 'bg-slate-800/80 border-white/10 text-slate-400'
                }`}
              >
                {isLit ? `${ui.furnaceLit} · ${furnace.burnRemaining.toFixed(1)}s` : ui.furnaceIdle}
              </span>
            </h2>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              {mode === 'creative' ? ui.modeCreative : ui.modeSurvival} · {usedSlots} / 36 Slots
            </div>
          </div>

          <button type="button" onClick={handleClose} className="game-btn px-3 py-1.5 text-xs">
            {ui.close} ({invKeyLabel})
          </button>
        </div>

        {/* Furnace Chamber + Recipe Reference */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mb-3">
          {/* Chamber */}
          <div className="md:col-span-6 voxel-card-inset rounded-xl p-3.5 flex items-center justify-center gap-4">
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 text-center">
                {ui.furnaceInput}
              </span>
              <ItemSlot
                slot={furnace.input}
                icons={icons}
                language={language}
                label={ui.furnaceInput}
                highlightClass="border-amber-400/35 hover:border-amber-300"
                onMouseDown={(e) => handleFurnaceChamberMouseDown('input', e)}
                onHoverChange={(s, id) => {
                  handleSlotHover(s, id);
                  setHoveredTarget(s !== null || id !== null ? { kind: 'input' } : null);
                }}
              />

              {/* Flame Burn Meter */}
              <div className="flex items-center gap-2 my-0.5">
                <div className="w-7 h-7 rounded-md bg-[#06090e] border border-white/10 flex items-center justify-center relative overflow-hidden">
                  <div
                    className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-orange-600/80 to-amber-400/80 transition-all duration-150"
                    style={{ height: `${burnRatio * 100}%` }}
                  />
                  <svg
                    className={`w-4 h-4 relative z-10 ${isLit ? 'text-amber-100' : 'text-slate-600'}`}
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M12 2c1.5 3.4 4.8 5.2 4.8 9.2A4.8 4.8 0 0 1 12 16a4.8 4.8 0 0 1-4.8-4.8c0-2 .8-3.6 1.8-5.1-.1 1.6.6 2.8 1.8 3.3C10.5 6.9 11.4 4.3 12 2Zm0 15.8c3.6 0 6.5-2.6 6.5-6.1 0-.9-.2-1.8-.5-2.6 1.6 1.4 2.5 3.3 2.5 5.4 0 4.2-3.7 7.5-8.5 7.5s-8.5-3.3-8.5-7.5c0-2.5 1.2-4.8 3.2-6.2-.5 1.1-.7 2.2-.7 3.4 0 3.5 2.7 6.1 6 6.1Z" />
                  </svg>
                </div>
                <span className="text-[10px] font-mono-tabular text-slate-400 w-9">
                  {isLit ? `${furnace.burnRemaining.toFixed(0)}s` : '0s'}
                </span>
              </div>

              <ItemSlot
                slot={furnace.fuel}
                icons={icons}
                language={language}
                label={ui.furnaceFuel}
                highlightClass="border-orange-500/35 hover:border-orange-400"
                onMouseDown={(e) => handleFurnaceChamberMouseDown('fuel', e)}
                onHoverChange={(s, id) => {
                  handleSlotHover(s, id);
                  setHoveredTarget(s !== null || id !== null ? { kind: 'fuel' } : null);
                }}
              />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {ui.furnaceFuel}
              </span>
            </div>

            {/* Cook Progress Arrow */}
            <div className="flex flex-col items-center gap-1.5 min-w-[76px]">
              <div className="w-20 h-2 rounded-full bg-[#06090e] border border-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-amber-300 transition-all duration-100"
                  style={{ width: `${cookRatio * 100}%` }}
                />
              </div>
              <svg
                className={`w-6 h-6 transition-colors ${cookRatio > 0 ? 'text-amber-300' : 'text-slate-600'}`}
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
              <span className="text-[10px] font-mono-tabular text-slate-400">{Math.round(cookRatio * 100)}%</span>
            </div>

            {/* Output Slot */}
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-200/85">
                {ui.furnaceResult}
              </span>
              <button
                type="button"
                onMouseDown={handleOutputMouseDown}
                onContextMenu={(e) => e.preventDefault()}
                onMouseEnter={() => {
                  handleSlotHover(furnace.output, furnace.output ? furnace.output.itemId : null);
                  setHoveredTarget(furnace.output ? { kind: 'output' } : null);
                }}
                onMouseLeave={() => {
                  handleSlotHover(null, null);
                  setHoveredTarget(null);
                }}
                aria-label={`${ui.furnaceResult}${
                  furnace.output ? `: ${getItemName(furnace.output.itemId, language)}` : ''
                }`}
                className={`w-14 h-14 rounded-xl border-2 flex items-center justify-center relative transition-all cursor-pointer ${
                  furnace.output
                    ? 'bg-gradient-to-b from-amber-500/20 to-orange-700/20 border-amber-400 hover:border-amber-300 hover:scale-105 shadow-[0_0_20px_rgba(245,158,11,0.25)]'
                    : 'bg-[#06090e]/85 border-white/10'
                }`}
              >
                {furnace.output && icons[furnace.output.itemId] && (
                  <img
                    src={icons[furnace.output.itemId]}
                    alt={getItemName(furnace.output.itemId, language)}
                    className="w-10 h-10 object-contain pointer-events-none drop-shadow-[0_3px_5px_rgba(0,0,0,0.75)]"
                  />
                )}
                {furnace.output && furnace.output.count > 1 && (
                  <span className="absolute bottom-0.5 right-1.5 text-xs font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                    {furnace.output.count}
                  </span>
                )}
              </button>
              <span className="text-[10px] text-slate-400 text-center">
                {language === 'en' ? 'Shift-Click takes all' : 'Shift-Klick nimmt alles'}
              </span>
            </div>
          </div>

          {/* Smelting & Fuel Guide */}
          <div className="md:col-span-6 voxel-card-inset rounded-xl p-3 flex flex-col justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/85 mb-2">
                {ui.furnaceGuide}
              </div>
              <div className="voxel-scroll space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {Object.values(SMELTING_RECIPES).map((rec) => {
                  const inItem = ITEMS[rec.inputItemId];
                  const outItem = ITEMS[rec.outputItemId];
                  if (!inItem || !outItem) return null;
                  return (
                    <div
                      key={rec.inputItemId}
                      className="flex items-center justify-between gap-2 text-[11px] rounded-lg bg-slate-900/75 border border-white/8 px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {icons[inItem.id] && (
                          <img src={icons[inItem.id]} alt="" className="w-4 h-4 object-contain shrink-0" />
                        )}
                        <span className="text-slate-300 truncate">{getItemName(inItem.id, language)}</span>
                      </div>
                      <span className="text-amber-400 shrink-0">→</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {icons[outItem.id] && (
                          <img src={icons[outItem.id]} alt="" className="w-4 h-4 object-contain shrink-0" />
                        )}
                        <span className="text-amber-100 font-medium truncate">
                          {getItemName(outItem.id, language)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-2 pt-2 border-t border-white/10 text-[10px] text-slate-400 leading-relaxed">
              {ui.furnaceValidFuels}
            </div>
          </div>
        </div>

        {/* Unified Backpack + Hotbar */}
        <PlayerStorageGrid
          slots={slots}
          icons={icons}
          language={language}
          activeHotbarIndex={activeHotbarIndex}
          onSlotMouseDown={handleInventoryMouseDown}
          onHoverChange={handleSlotHover}
          onSlotHoverIndex={(idx) =>
            setHoveredTarget(idx !== null ? { kind: 'player', index: idx } : null)
          }
        />

        <ControlsHintBar
          inspectedItem={inspectedItem}
          inspectedSlot={inspectedSlot}
          icons={icons}
          language={language}
          keyBindings={keyBindings}
          idleText={ui.furnaceIdle}
          stacked
        />

        <ItemTooltip
          itemId={effectiveHoverItemId ? tooltipItemId : null}
          slot={liveHoveredSlot}
          mousePos={mousePos}
          language={language}
          visible={!cursor && Boolean(effectiveHoverItemId && tooltipItemId)}
        />
      </div>

      <FloatingCursorItem cursor={cursor} icons={icons} mousePos={mousePos} />
    </div>
  );
};
