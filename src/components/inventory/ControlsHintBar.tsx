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
}

/** Unified bottom strip pairing a live item inspector with concise keycap hints. */
export const ControlsHintBar: React.FC<ControlsHintBarProps> = ({
  inspectedItem,
  inspectedSlot,
  icons,
  language,
  keyBindings = DEFAULT_KEY_BINDINGS,
  idleText,
}) => {
  const ui = getUI(language);
  const invKey = formatKeyCode(keyBindings.inventory, language);
  const dropKey = formatKeyCode(keyBindings.dropItem, language);
  const matchingSlot =
    inspectedSlot && inspectedItem && inspectedSlot.itemId === inspectedItem.id ? inspectedSlot : null;

  return (
    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-[#070a0f]/92 border border-white/10 px-3 py-1.5 min-h-[38px] shrink-0">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {inspectedItem ? (
          <>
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
            <span className="text-[11px] font-mono-tabular text-amber-300/90 shrink-0 hidden sm:inline">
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
          <span className="text-[11px] text-slate-400">{idleText ?? ui.clickToTake}</span>
        )}
      </div>

      <div className="hidden md:flex items-center gap-3 shrink-0 text-[10px] text-slate-400">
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
    </div>
  );
};
