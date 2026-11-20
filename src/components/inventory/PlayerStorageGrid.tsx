import React from 'react';
import type { Language } from '../../game/constants';
import { getUI } from '../../game/i18n';
import type { InventorySlot, SlotArray } from '../../game/rules';
import { ItemSlot } from './ItemSlot';

interface PlayerStorageGridProps {
  slots: SlotArray;
  icons: Record<string, string>;
  language: Language;
  activeHotbarIndex?: number;
  title?: string;
  onSlotMouseDown: (slotIndex: number, e: React.MouseEvent) => void;
  onHoverChange: (slot: InventorySlot | null, itemId: string | null) => void;
  onSlotHoverIndex?: (slotIndex: number | null) => void;
}

/** Unified 3x9 Backpack + 1x9 Hotbar grid shared by Inventory, Chest, and Furnace modals. */
export const PlayerStorageGrid: React.FC<PlayerStorageGridProps> = ({
  slots,
  icons,
  language,
  activeHotbarIndex = 0,
  title,
  onSlotMouseDown,
  onHoverChange,
  onSlotHoverIndex,
}) => {
  const ui = getUI(language);

  const handleItemHover = (slotIndex: number, slot: InventorySlot | null, itemId: string | null) => {
    onHoverChange(slot, itemId);
    onSlotHoverIndex?.(slot !== null || itemId !== null ? slotIndex : null);
  };

  return (
    <section className="voxel-card-inset rounded-xl p-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          {title ?? ui.backpackTitle}
        </span>
        <span className="text-[10px] font-mono-tabular text-slate-400">
          {slots.slice(9, 36).filter(Boolean).length} / 27
        </span>
      </div>

      <div className="grid grid-cols-9 gap-1.5 w-fit mx-auto">
        {slots.slice(9, 36).map((slot, i) => (
          <ItemSlot
            key={`inv-${i}`}
            slot={slot}
            icons={icons}
            language={language}
            label={`Bag ${i + 1}`}
            onMouseDown={(e) => onSlotMouseDown(i + 9, e)}
            onHoverChange={(s, id) => handleItemHover(i + 9, s, id)}
          />
        ))}
      </div>

      <div className="flex items-center gap-2 my-1.5">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-amber-400/25 to-transparent" />
        <span className="text-[9px] font-semibold uppercase tracking-widest text-amber-300/80">
          Hotbar (1–9)
        </span>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-amber-400/25 to-transparent" />
      </div>

      <div className="grid grid-cols-9 gap-1.5 w-fit mx-auto">
        {slots.slice(0, 9).map((slot, i) => (
          <ItemSlot
            key={`hb-${i}`}
            slot={slot}
            icons={icons}
            language={language}
            label={`Hotbar ${i + 1}`}
            hotbarNum={i + 1}
            isActiveHotbar={i === activeHotbarIndex}
            onMouseDown={(e) => onSlotMouseDown(i, e)}
            onHoverChange={(s, id) => handleItemHover(i, s, id)}
          />
        ))}
      </div>
    </section>
  );
};
