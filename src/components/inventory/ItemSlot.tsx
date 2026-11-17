import React from 'react';
import { ITEMS, type ArmorSlot, type Language } from '../../game/constants';
import { getItemName } from '../../game/i18n';
import { getDurabilityInfo, type InventorySlot } from '../../game/rules';
import { ArmorSilhouetteIcon } from './SlotIcons';

export interface ItemSlotProps {
  slot: InventorySlot | null;
  icons: Record<string, string>;
  language: Language;
  label: string;
  onMouseDown: (e: React.MouseEvent) => void;
  onHoverChange?: (slot: InventorySlot | null, itemId: string | null) => void;
  hotbarNum?: number;
  isActiveHotbar?: boolean;
  armorPlaceholder?: ArmorSlot;
  size?: 'sm' | 'md' | 'lg';
  highlightClass?: string;
}

const SIZE_CLASSES: Record<NonNullable<ItemSlotProps['size']>, { btn: string; icon: string }> = {
  sm: { btn: 'w-10 h-10 rounded-md', icon: 'w-7 h-7' },
  md: { btn: 'w-11 h-11 rounded-lg', icon: 'w-8 h-8' },
  lg: { btn: 'w-12 h-12 rounded-lg', icon: 'w-9 h-9' },
};

/** Unified tactile item slot shared across Inventory, Chest, and Furnace modals. */
export const ItemSlot: React.FC<ItemSlotProps> = ({
  slot,
  icons,
  language,
  label,
  onMouseDown,
  onHoverChange,
  hotbarNum,
  isActiveHotbar = false,
  armorPlaceholder,
  size = 'lg',
  highlightClass,
}) => {
  const def = slot ? ITEMS[slot.itemId] : null;
  const dur = getDurabilityInfo(slot);
  const iconUrl = slot ? icons[slot.itemId] : undefined;
  const itemName = slot ? getItemName(slot.itemId, language) : '';
  const isRare = Boolean(def?.rareGlow);
  const dims = SIZE_CLASSES[size];

  const durColor = dur
    ? dur.ratio > 0.55
      ? 'bg-emerald-400'
      : dur.ratio > 0.25
      ? 'bg-amber-400'
      : 'bg-rose-500'
    : '';

  const borderClasses =
    highlightClass ??
    (isActiveHotbar
      ? 'border-amber-400/85 bg-amber-500/12 shadow-[inset_0_0_12px_rgba(245,158,11,0.2),0_0_10px_rgba(245,158,11,0.2)]'
      : isRare
      ? 'border-amber-400/50 hover:border-amber-300 shadow-[inset_0_0_12px_rgba(245,158,11,0.16)]'
      : armorPlaceholder
      ? 'border-sky-400/25 hover:border-sky-300/75'
      : hotbarNum !== undefined
      ? 'border-amber-500/25 hover:border-amber-400/80'
      : 'border-white/12 hover:border-amber-400/75');

  return (
    <button
      type="button"
      onMouseDown={onMouseDown}
      onContextMenu={(e) => e.preventDefault()}
      onMouseEnter={() => onHoverChange?.(slot, slot ? slot.itemId : null)}
      onMouseLeave={() => onHoverChange?.(null, null)}
      aria-label={`${label}${def ? `: ${itemName} (${slot?.count})` : ''}`}
      className={`${dims.btn} shrink-0 flex items-center justify-center relative transition-all duration-150 cursor-pointer
        bg-[#080c12]/95 shadow-[inset_0_2px_6px_rgba(0,0,0,0.88),0_1px_0_rgba(255,255,255,0.06)]
        border ${borderClasses} hover:-translate-y-0.5 hover:bg-slate-800/90
        focus-visible:outline-2 focus-visible:outline-amber-400 focus-visible:outline-offset-1`}
    >
      {hotbarNum !== undefined && (
        <span
          className={`absolute top-0.5 left-1 text-[9px] font-mono-tabular font-semibold pointer-events-none ${
            isActiveHotbar ? 'text-amber-300' : 'text-amber-300/55'
          }`}
        >
          {hotbarNum}
        </span>
      )}

      {!slot && armorPlaceholder && <ArmorSilhouetteIcon slot={armorPlaceholder} />}

      {iconUrl && (
        <img
          src={iconUrl}
          alt={itemName}
          className={`${dims.icon} object-contain pointer-events-none drop-shadow-[0_3px_4px_rgba(0,0,0,0.7)] ${
            dur ? 'mb-0.5' : ''
          }`}
        />
      )}

      {slot && slot.count > 1 && (
        <span className="absolute bottom-0.5 right-1 text-[11px] font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)] pointer-events-none">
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

      {isActiveHotbar && (
        <span
          aria-hidden="true"
          className="absolute -bottom-[1px] left-3 right-3 h-[2px] rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)] pointer-events-none"
        />
      )}
    </button>
  );
};
