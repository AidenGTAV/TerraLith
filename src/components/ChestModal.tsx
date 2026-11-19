import React, { useEffect, useMemo, useState } from 'react';
import { ITEMS, MAX_STACK, type GameMode, type Language } from '../game/constants';
import { getUI } from '../game/i18n';
import {
  addItemToInventory,
  cloneSlots,
  handleSlotInteraction,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';
import { ControlsHintBar } from './inventory/ControlsHintBar';
import { FloatingCursorItem } from './inventory/FloatingCursorItem';
import { ItemSlot } from './inventory/ItemSlot';
import { ItemTooltip } from './inventory/ItemTooltip';
import { PlayerStorageGrid } from './inventory/PlayerStorageGrid';

interface ChestModalProps {
  chestSlots: SlotArray;
  playerSlots: SlotArray;
  icons: Record<string, string>;
  mode: GameMode;
  language: Language;
  activeHotbarIndex?: number;
  inventoryKeyCode?: string;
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
  activeHotbarIndex = 0,
  inventoryKeyCode = 'KeyE',
  onUpdateChest,
  onUpdatePlayerSlots,
  onPlayLootSound,
  onClose,
}) => {
  const ui = getUI(language);
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [tooltipItemId, setTooltipItemId] = useState<string | null>(null);

  useEffect(() => {
    if (!hoverItemId) {
      setTooltipItemId(null);
      return;
    }
    const t = window.setTimeout(() => setTooltipItemId(hoverItemId), 280);
    return () => window.clearTimeout(t);
  }, [hoverItemId]);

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
      if (e.code === 'Escape' || e.code === inventoryKeyCode) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const handleSlotHover = (slot: InventorySlot | null, itemId: string | null) => {
    setHoverSlot(slot);
    setHoverItemId(itemId);
  };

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
        if (
          cur &&
          cur.itemId === target.itemId &&
          cur.count < maxStack &&
          !target.durability &&
          !target.treasureTarget
        ) {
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
      const added = addItemToInventory(
        nextPlayer,
        s.itemId,
        s.count,
        s.durability,
        s.treasureTarget
      );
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

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#05070b]/78 p-3 sm:p-4"
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="glass-panel rounded-2xl p-4 sm:p-5 w-full max-w-[548px] text-slate-100 relative border border-amber-400/30 max-h-[95vh] overflow-y-auto voxel-scroll">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 mb-3 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-amber-100">
              {ui.chestTitle}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">{ui.chestSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isEmpty}
              onClick={handleTakeAll}
              className={`game-btn px-3 py-1.5 text-xs ${
                isEmpty ? 'opacity-45 cursor-not-allowed' : 'game-btn-primary'
              }`}
            >
              {ui.chestTakeAll}
            </button>
            <button type="button" onClick={handleClose} className="game-btn px-3 py-1.5 text-xs">
              {ui.close} (E)
            </button>
          </div>
        </div>

        {/* 3x9 Chest Inventory */}
        <div className="rounded-xl bg-gradient-to-b from-amber-950/25 to-[#070a0f]/90 border border-amber-400/25 p-3 mb-3">
          {isEmpty ? (
            <div className="py-10 text-center text-xs text-slate-400">{ui.chestEmpty}</div>
          ) : (
            <div className="grid grid-cols-9 gap-1.5 w-fit mx-auto">
              {chestSlots.slice(0, 27).map((slot, i) => (
                <ItemSlot
                  key={`c-slot-${i}`}
                  slot={slot}
                  icons={icons}
                  language={language}
                  label={`${ui.chestTitle} ${i + 1}`}
                  onMouseDown={(e) => handleChestMouseDown(i, e)}
                  onHoverChange={handleSlotHover}
                />
              ))}
            </div>
          )}
        </div>

        {/* Unified Player Bag + Hotbar */}
        <PlayerStorageGrid
          slots={playerSlots}
          icons={icons}
          language={language}
          activeHotbarIndex={activeHotbarIndex}
          title={`${ui.backpackTitle} (${mode === 'creative' ? ui.modeCreativeShort : ui.modeSurvivalShort})`}
          onSlotMouseDown={handlePlayerMouseDown}
          onHoverChange={handleSlotHover}
        />

        <ControlsHintBar
          inspectedItem={inspectedItem}
          inspectedSlot={inspectedSlot}
          icons={icons}
          language={language}
          idleText={ui.clickToTake}
        />

        <ItemTooltip
          itemId={tooltipItemId}
          slot={hoverSlot}
          mousePos={mousePos}
          language={language}
          visible={!cursor && Boolean(tooltipItemId)}
        />
      </div>

      <FloatingCursorItem cursor={cursor} icons={icons} mousePos={mousePos} />
    </div>
  );
};
