import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_KEY_BINDINGS,
  ITEMS,
  type GameMode,
  type KeyBindings,
  type Language,
} from '../game/constants';
import { getUI } from '../game/i18n';
import { formatKeyCode, matchesAction, matchesInventoryCloseKey } from '../game/keybindings';
import {
  addItemToInventory,
  cloneSlots,
  extractDropFromSlot,
  handleSlotInteraction,
  quickTransferChestSlot,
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
  chestKind?: 'treasure' | 'storage';
  activeHotbarIndex?: number;
  keyBindings?: KeyBindings;
  onUpdateChest: (next: SlotArray) => void;
  onUpdatePlayerSlots: (next: SlotArray) => void;
  onDropItem?: (slot: InventorySlot) => void;
  onPlayLootSound?: () => void;
  onClose: () => void;
}

type ChestHoveredTarget =
  | { kind: 'chest'; index: number }
  | { kind: 'player'; index: number }
  | null;

export const ChestModal: React.FC<ChestModalProps> = ({
  chestSlots,
  playerSlots,
  icons,
  mode,
  language,
  chestKind = 'treasure',
  activeHotbarIndex = 0,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onUpdateChest,
  onUpdatePlayerSlots,
  onDropItem,
  onPlayLootSound,
  onClose,
}) => {
  const ui = getUI(language);
  const invKeyLabel = formatKeyCode(keyBindings.inventory, language);
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<ChestHoveredTarget>(null);
  const [tooltipItemId, setTooltipItemId] = useState<string | null>(null);

  const chestCapacity = chestSlots.length >= 54 ? 54 : 27;
  const isDouble = chestCapacity === 54;
  const normalizedChest = useMemo<SlotArray>(
    () => Array.from({ length: chestCapacity }, (_, i) => chestSlots[i] ?? null),
    [chestSlots, chestCapacity]
  );

  const liveHoveredSlot: InventorySlot | null =
    hoveredTarget?.kind === 'chest'
      ? normalizedChest[hoveredTarget.index] ?? null
      : hoveredTarget?.kind === 'player'
      ? playerSlots[hoveredTarget.index] ?? null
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

  const inspectedSlot = liveHoveredSlot ?? cursor;
  const inspectedItem = inspectedSlot ? ITEMS[inspectedSlot.itemId] : null;
  const isEmpty = useMemo(() => normalizedChest.every((s) => s === null), [normalizedChest]);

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
    if (hoveredTarget.kind === 'chest') {
      const src = normalizedChest[hoveredTarget.index];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const nextChest = cloneSlots(normalizedChest);
        nextChest[hoveredTarget.index] = remaining;
        onUpdateChest(nextChest);
        onDropItem(dropped);
      }
    } else if (hoveredTarget.kind === 'player') {
      const src = playerSlots[hoveredTarget.index];
      const { dropped, remaining } = extractDropFromSlot(src, dropWholeStack);
      if (dropped) {
        const nextPlayer = cloneSlots(playerSlots);
        nextPlayer[hoveredTarget.index] = remaining;
        onUpdatePlayerSlots(nextPlayer);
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

  const handleChestMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && normalizedChest[index]) {
      const res = quickTransferChestSlot(normalizedChest, playerSlots, 'chest', index);
      if (res.moved) {
        onUpdateChest(res.chestSlots);
        onUpdatePlayerSlots(res.playerSlots);
        onPlayLootSound?.();
      }
      return;
    }
    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction(normalizedChest, cursor, index, button, false);
    onUpdateChest(res.slots);
    setCursor(res.cursor);
  };

  const handlePlayerMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && playerSlots[index]) {
      const res = quickTransferChestSlot(normalizedChest, playerSlots, 'player', index);
      if (res.moved) {
        onUpdateChest(res.chestSlots);
        onUpdatePlayerSlots(res.playerSlots);
        onPlayLootSound?.();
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
    const nextChest = cloneSlots(normalizedChest);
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
      data-ui-modal="chest"
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#05070b]/78 p-3 sm:p-4"
      onMouseDown={handleBackdropMouseDown}
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="glass-panel rounded-2xl p-4 sm:p-5 w-full max-w-[548px] text-slate-100 relative border border-amber-400/30 max-h-[95vh] overflow-y-auto voxel-scroll">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 mb-3 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-wide text-amber-100">
              {isDouble
                ? ui.doubleChestTitle
                : chestKind === 'storage'
                ? ui.storageChestTitle
                : ui.chestTitle}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {isEmpty
                ? ui.chestEmpty
                : isDouble
                ? ui.doubleChestSubtitle
                : chestKind === 'storage'
                ? ui.storageChestSubtitle
                : ui.chestSubtitle}
            </p>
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
              {ui.close} ({invKeyLabel})
            </button>
          </div>
        </div>

        {/* 3x9 Chest Inventory (always interactive so items can be placed even when empty) */}
        <div className="rounded-xl bg-gradient-to-b from-amber-950/25 to-[#070a0f]/90 border border-amber-400/25 p-3 mb-3">
          <div className="grid grid-cols-9 gap-1.5 w-fit mx-auto">
            {normalizedChest.map((slot, i) => (
              <ItemSlot
                key={`c-slot-${i}`}
                slot={slot}
                icons={icons}
                language={language}
                label={`${ui.chestTitle} ${i + 1}`}
                onMouseDown={(e) => handleChestMouseDown(i, e)}
                onHoverChange={(s, id) => {
                  handleSlotHover(s, id);
                  setHoveredTarget(s !== null || id !== null ? { kind: 'chest', index: i } : null);
                }}
              />
            ))}
          </div>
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
          idleText={ui.clickToTake}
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
