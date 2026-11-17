import React, { useEffect, useMemo, useState } from 'react';
import { ITEMS, MAX_STACK, type GameMode, type Language } from '../game/constants';
import { getCategoryLabel, getItemDescription, getItemName, getUI } from '../game/i18n';
import {
  addItemToInventory,
  cloneSlots,
  getDurabilityInfo,
  handleSlotInteraction,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';

interface ChestModalProps {
  chestSlots: SlotArray;
  playerSlots: SlotArray;
  icons: Record<string, string>;
  mode: GameMode;
  language: Language;
  onUpdateChest: (next: SlotArray) => void;
  onUpdatePlayerSlots: (next: SlotArray) => void;
  onPlayLootSound?: () => void;
  onClose: () => void;
}

export const ChestModal: React.FC<ChestModalProps> = ({
  chestSlots,
  playerSlots,
  icons,
  mode,
  language,
  onUpdateChest,
  onUpdatePlayerSlots,
  onPlayLootSound,
  onClose,
}) => {
  const ui = getUI(language);
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);

  const inspectedSlot = hoverSlot ?? cursor;
  const inspectedItem = inspectedSlot ? ITEMS[inspectedSlot.itemId] : null;
  const isEmpty = useMemo(() => chestSlots.every((s) => s === null), [chestSlots]);

  const handleClose = () => {
    if (cursor) {
      const added = addItemToInventory(
        playerSlots,
        cursor.itemId,
        cursor.count,
        cursor.durability,
        cursor.treasureTarget
      );
      onUpdatePlayerSlots(added.slots);
    }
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

  const handleChestMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    const target = chestSlots[index];
    if (e.shiftKey && target) {
      const added = addItemToInventory(
        playerSlots,
        target.itemId,
        target.count,
        target.durability,
        target.treasureTarget
      );
      if (added.remaining < target.count) {
        const nextChest = cloneSlots(chestSlots);
        nextChest[index] =
          added.remaining > 0 ? { ...target, count: added.remaining } : null;
        onUpdateChest(nextChest);
        onUpdatePlayerSlots(added.slots);
        onPlayLootSound?.();
      }
      return;
    }
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(chestSlots, cursor, index, button, false);
    onUpdateChest(res.slots);
    setCursor(res.cursor);
  };

  const handlePlayerMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    const target = playerSlots[index];
    if (e.shiftKey && target) {
      // Transfer from player inventory into chest slots
      const nextChest = cloneSlots(chestSlots);
      const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
      let rem = target.count;
      for (let i = 0; i < nextChest.length && rem > 0; i++) {
        const cur = nextChest[i];
        if (cur && cur.itemId === target.itemId && cur.count < maxStack && !target.durability && !target.treasureTarget) {
          const move = Math.min(rem, maxStack - cur.count);
          nextChest[i] = { ...cur, count: cur.count + move };
          rem -= move;
        }
      }
      for (let i = 0; i < nextChest.length && rem > 0; i++) {
        if (!nextChest[i]) {
          const move = Math.min(rem, maxStack);
          nextChest[i] = { ...target, count: move };
          rem -= move;
        }
      }
      if (rem < target.count) {
        const nextPlayer = cloneSlots(playerSlots);
        nextPlayer[index] = rem > 0 ? { ...target, count: rem } : null;
        onUpdateChest(nextChest);
        onUpdatePlayerSlots(nextPlayer);
      }
      return;
    }

    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(playerSlots, cursor, index, button, false);
    onUpdatePlayerSlots(res.slots);
    setCursor(res.cursor);
  };

  const handleTakeAll = () => {
    let nextPlayer = cloneSlots(playerSlots);
    const nextChest = cloneSlots(chestSlots);
    let movedAny = false;
    for (let i = 0; i < nextChest.length; i++) {
      const s = nextChest[i];
      if (!s) continue;
      const added = addItemToInventory(nextPlayer, s.itemId, s.count, s.durability, s.treasureTarget);
      if (added.remaining < s.count) {
        movedAny = true;
        nextPlayer = added.slots;
        nextChest[i] = added.remaining > 0 ? { ...s, count: added.remaining } : null;
      }
    }
    if (movedAny) {
      onUpdateChest(nextChest);
      onUpdatePlayerSlots(nextPlayer);
      onPlayLootSound?.();
    }
  };

  const renderSlotBtn = (
    slot: InventorySlot | null,
    key: string,
    label: string,
    onMouseDown: (e: React.MouseEvent) => void,
    hotbarNum?: number
  ) => {
    const def = slot ? ITEMS[slot.itemId] : null;
    const dur = getDurabilityInfo(slot);
    const iconUrl = slot ? icons[slot.itemId] : undefined;
    const itemName = slot ? getItemName(slot.itemId, language) : '';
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
        onMouseEnter={() => setHoverSlot(slot)}
        onMouseLeave={() => setHoverSlot(null)}
        aria-label={`${label}${def ? `: ${itemName} (${slot?.count})` : ''}`}
        className={`w-12 h-12 rounded-lg flex items-center justify-center relative transition-all duration-150 cursor-pointer
          bg-[#0b1017]/95 shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.06)]
          border ${
            isRare
              ? 'border-amber-400/55 hover:border-amber-300 shadow-[inset_0_0_12px_rgba(245,158,11,0.18)]'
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
            alt={itemName}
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
      <div className="glass-panel rounded-2xl p-5 md:p-6 w-full max-w-3xl text-slate-100 relative border border-amber-400/30">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-amber-100">{ui.chestTitle}</h2>
            <p className="text-xs text-slate-400 mt-0.5">{ui.chestSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isEmpty}
              onClick={handleTakeAll}
              className={`game-btn px-3.5 py-1.5 text-xs ${isEmpty ? 'opacity-45 cursor-not-allowed' : 'game-btn-primary'}`}
            >
              {ui.chestTakeAll}
            </button>
            <button type="button" onClick={handleClose} className="game-btn px-3.5 py-1.5 text-xs">
              {ui.close} (E)
            </button>
          </div>
        </div>

        {/* 3x9 Chest Inventory */}
        <div className="rounded-xl bg-gradient-to-b from-amber-950/20 to-[#0b1017]/85 border border-amber-400/25 p-3.5 mb-4">
          {isEmpty ? (
            <div className="py-10 text-center text-xs text-slate-400">{ui.chestEmpty}</div>
          ) : (
            <div className="grid grid-cols-9 gap-1.5 justify-items-center">
              {chestSlots.slice(0, 27).map((slot, i) =>
                renderSlotBtn(slot, `c-slot-${i}`, `${ui.chestTitle} ${i + 1}`, (e) => handleChestMouseDown(i, e))
              )}
            </div>
          )}
        </div>

        {/* Player 3x9 Bag */}
        <div className="rounded-xl bg-[#0b1017]/65 border border-white/8 p-3.5 mb-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              {mode === 'creative' ? ui.modeCreative : ui.modeSurvival}
            </span>
            <span className="text-[11px] text-slate-400">{ui.clickToTake}</span>
          </div>
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {playerSlots.slice(9, 36).map((slot, i) =>
              renderSlotBtn(slot, `c-inv-${i}`, `Bag ${i + 1}`, (e) => handlePlayerMouseDown(i + 9, e))
            )}
          </div>
        </div>

        {/* Hotbar */}
        <div className="rounded-xl bg-[#0b1017]/80 border border-amber-400/20 p-3.5 mb-3">
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {playerSlots.slice(0, 9).map((slot, i) =>
              renderSlotBtn(slot, `c-hb-${i}`, `Hotbar ${i + 1}`, (e) => handlePlayerMouseDown(i, e), i + 1)
            )}
          </div>
        </div>

        {/* Inspector Strip */}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[#080c12]/90 border border-white/10 px-3.5 py-2 min-h-[42px]">
          {inspectedItem && inspectedSlot ? (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                {icons[inspectedItem.id] && (
                  <img src={icons[inspectedItem.id]} alt="" className="w-6 h-6 object-contain shrink-0" />
                )}
                <span className="text-xs font-semibold text-amber-100 shrink-0">
                  {getItemName(inspectedItem.id, language)}
                </span>
                <span className="text-[11px] text-slate-400 truncate">
                  {getCategoryLabel(inspectedItem.category, language)} ·{' '}
                  {getItemDescription(inspectedItem.id, language)}
                </span>
              </div>
              {inspectedSlot.treasureTarget && (
                <span className="text-[11px] font-mono-tabular text-amber-300 shrink-0">
                  X: {inspectedSlot.treasureTarget.x} · Z: {inspectedSlot.treasureTarget.z}
                </span>
              )}
            </>
          ) : (
            <div className="text-xs text-slate-500">{ui.clickToTake}</div>
          )}
        </div>
      </div>

      {cursor && icons[cursor.itemId] && (
        <div
          className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{ left: mousePos.x, top: mousePos.y }}
        >
          <div className="relative w-11 h-11 flex items-center justify-center">
            <img
              src={icons[cursor.itemId]}
              alt=""
              className="w-10 h-10 object-contain drop-shadow-[0_4px_6px_rgba(0,0,0,0.85)]"
            />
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
