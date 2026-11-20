import React from 'react';
import {
  DEFAULT_KEY_BINDINGS,
  FUEL_BURN_TIMES,
  type ItemDef,
  type KeyBindings,
  type Language,
} from '../../game/constants';
import { getCategoryLabel, getItemDescription, getItemName, getUI } from '../../game/i18n';
import { formatKeyCode } from '../../game/keybindings';
import type { InventorySlot } from '../../game/rules';

interface ControlsHintBarProps {
  inspectedItem: ItemDef | null;
  inspectedSlot: InventorySlot | null;
  icons: Record<string, string>;
  language: Language;
  keyBindings?: KeyBindings;
  idleText?: string;
  /** Use fixed two-row layout for narrow modals (Chest/Furnace) so hovering never wraps or shifts layout height. */
  stacked?: boolean;
}

/** Unified bottom strip pairing a live item inspector with concise keycap hints (strictly constant height). */
export const ControlsHintBar: React.FC<ControlsHintBarProps> = ({
  inspectedItem,
  inspectedSlot,
  icons,
  language,
  keyBindings = DEFAULT_KEY_BINDINGS,
  idleText,
  stacked = false,
}) => {
  const ui = getUI(language);
  const invKey = formatKeyCode(keyBindings.inventory, language);
  const dropKey = formatKeyCode(keyBindings.dropItem, language);
  const matchingSlot =
    inspectedSlot && inspectedItem && inspectedSlot.itemId === inspectedItem.id ? inspectedSlot : null;

  const inspectorContent = (
    <div className="flex items-center gap-2 min-w-0 flex-1 h-[26px] overflow-hidden">
      {inspectedItem ? (
        <>
          {icons[inspectedItem.id] && (
            <img src={icons[inspectedItem.id]} alt="" className="w-5 h-5 object-contain shrink-0" />
          )}
          <span className="text-xs font-semibold text-amber-100 shrink-0 whitespace-nowrap">
            {getItemName(inspectedItem.id, language)}
          </span>
          <span className="text-[11px] text-slate-400 truncate min-w-0">
            {getCategoryLabel(inspectedItem.category, language)} ·{' '}
            {getItemDescription(inspectedItem.id, language)}
          </span>
          <span className="text-[11px] font-mono-tabular text-amber-300/90 shrink-0 whitespace-nowrap hidden sm:inline">
            {inspectedItem.armorDefense ? `+${inspectedItem.armorDefense} ${ui.defensePoints}` : ''}
            {inspectedItem.attackDamage
              ? `${inspectedItem.armorDefense ? ' · ' : ''}${inspectedItem.attackDamage} ${
                  language === 'en' ? 'DMG' : 'Schaden'
                }`
              : ''}
            {inspectedItem.miningMultiplier ? ` · ×${inspectedItem.miningMultiplier.toFixed(1)}` : ''}
            {inspectedItem.maxDurability
              ? ` · ${matchingSlot?.durability ?? inspectedItem.maxDurability}/${inspectedItem.maxDurability}`
              : ''}
            {inspectedItem.hungerRestore ? `+${inspectedItem.hungerRestore} Hunger` : ''}
            {FUEL_BURN_TIMES[inspectedItem.id] ? ` · ${FUEL_BURN_TIMES[inspectedItem.id]}s` : ''}
            {matchingSlot?.treasureTarget
              ? ` · X:${matchingSlot.treasureTarget.x} Z:${matchingSlot.treasureTarget.z}`
              : ''}
          </span>
        </>
      ) : (
        <span className="text-[11px] text-slate-400 truncate">{idleText ?? ui.clickToTake}</span>
      )}
    </div>
  );

  const keycapStrip = (
    <div
      className={`${
        stacked ? 'flex items-center justify-between border-t border-white/8 pt-1' : 'hidden md:flex items-center'
      } gap-2.5 shrink-0 text-[10px] text-slate-400 h-[18px] overflow-hidden whitespace-nowrap`}
    >
      <span className="inline-flex items-center gap-1">
        <span className="voxel-keycap">LMB</span>
        <span>{ui.hintTake}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="voxel-keycap">RMB</span>
        <span>{ui.hintSplit}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="voxel-keycap">Shift</span>
        <span>{ui.hintQuick}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="voxel-keycap">{dropKey}</span>
        <span>{ui.hintDrop}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="voxel-keycap">{invKey}</span>
        <span>{ui.close}</span>
      </span>
    </div>
  );

  if (stacked) {
    return (
      <div className="mt-2.5 flex flex-col justify-center gap-1 rounded-xl bg-[#070a0f]/92 border border-white/10 px-3 py-1.5 h-[58px] shrink-0 overflow-hidden">
        {inspectorContent}
        {keycapStrip}
      </div>
    );
  }

  return (
    <div className="mt-2.5 flex flex-nowrap items-center justify-between gap-2.5 rounded-xl bg-[#070a0f]/92 border border-white/10 px-3 py-1.5 h-[40px] shrink-0 overflow-hidden">
      {inspectorContent}
      {keycapStrip}
    </div>
  );
};
