import React from 'react';
import { FUEL_BURN_TIMES, ITEMS, type Language } from '../../game/constants';
import { getCategoryLabel, getItemDescription, getItemName, getUI } from '../../game/i18n';
import type { InventorySlot } from '../../game/rules';

interface ItemTooltipProps {
  itemId: string | null;
  slot: InventorySlot | null;
  mousePos: { x: number; y: number };
  language: Language;
  visible: boolean;
}

/** Viewport-clamped hover tooltip displaying item lore, durability, combat & fuel stats. */
export const ItemTooltip: React.FC<ItemTooltipProps> = ({
  itemId,
  slot,
  mousePos,
  language,
  visible,
}) => {
  if (!visible || !itemId || !ITEMS[itemId]) return null;
  const item = ITEMS[itemId];
  const ui = getUI(language);

  const tipW = 240;
  const tipH = 148;
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left =
    mousePos.x + 16 + tipW > winW
      ? Math.max(8, mousePos.x - tipW - 12)
      : mousePos.x + 14;
  const top =
    mousePos.y + 16 + tipH > winH
      ? Math.max(8, mousePos.y - tipH - 8)
      : mousePos.y + 14;

  const activeSlot = slot && slot.itemId === itemId ? slot : null;
  const curDur = item.maxDurability ? (activeSlot?.durability ?? item.maxDurability) : null;
  const burnSec = FUEL_BURN_TIMES[itemId];

  return (
    <div
      className="tooltip-fade fixed z-50 w-60 rounded-xl p-2.5 pointer-events-none bg-[#090e15]/98 border border-amber-400/35 shadow-[0_16px_38px_rgba(0,0,0,0.88)]"
      style={{ left, top }}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-xs font-semibold leading-tight ${item.rareGlow ? 'text-amber-200' : 'text-slate-100'}`}>
          {getItemName(itemId, language)}
        </span>
        <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800/90 border border-white/10 text-slate-300">
          {getCategoryLabel(item.category, language)}
        </span>
      </div>

      <p className="text-[11px] text-slate-300/90 leading-snug mt-1">
        {getItemDescription(itemId, language)}
      </p>

      <div className="flex flex-wrap gap-1.5 mt-2 empty:hidden">
        {item.armorDefense && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-sky-200">
            +{item.armorDefense} {ui.defensePoints}
          </span>
        )}
        {item.attackDamage && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/30 text-rose-200">
            {item.attackDamage} {language === 'en' ? 'DMG' : 'Schaden'}
          </span>
        )}
        {item.miningMultiplier && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200">
            ×{item.miningMultiplier.toFixed(1)} {language === 'en' ? 'Speed' : 'Tempo'}
          </span>
        )}
        {item.hungerRestore && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
            +{item.hungerRestore} Hunger
          </span>
        )}
        {item.healRestore && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/30 text-rose-200">
            +{item.healRestore} HP
          </span>
        )}
        {burnSec && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-orange-500/15 border border-orange-400/30 text-orange-200">
            {burnSec}s {ui.furnaceFuel}
          </span>
        )}
        {activeSlot?.treasureTarget && (
          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200">
            X:{activeSlot.treasureTarget.x} · Z:{activeSlot.treasureTarget.z}
          </span>
        )}
      </div>

      {item.maxDurability && curDur !== null && (
        <div className="mt-2 pt-1.5 border-t border-white/10">
          <div className="flex items-center justify-between text-[10px] font-mono-tabular text-emerald-300 mb-1">
            <span>{language === 'en' ? 'Durability' : 'Haltbarkeit'}</span>
            <span>
              {curDur} / {item.maxDurability}
            </span>
          </div>
          <div className="h-1 rounded-full bg-black/75 overflow-hidden">
            <div
              className="h-full bg-emerald-400"
              style={{ width: `${Math.max(4, (curDur / item.maxDurability) * 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
