import React, { useEffect, useMemo, useState } from 'react';
import {
  FUEL_BURN_TIMES,
  ITEMS,
  MAX_STACK,
  SMELTING_RECIPES,
  type GameMode,
  type ItemDef,
} from '../game/constants';
import {
  addItemToInventory,
  cloneSlots,
  createSlotItem,
  getDurabilityInfo,
  handleSlotInteraction,
  isValidFuel,
  type FurnaceState,
  type InventorySlot,
  type SlotArray,
} from '../game/rules';

interface FurnaceModalProps {
  slots: SlotArray;
  furnace: FurnaceState;
  icons: Record<string, string>;
  mode: GameMode;
  onUpdateSlots: (next: SlotArray) => void;
  onUpdateFurnace: (next: FurnaceState) => void;
  onPlayCraftSound?: () => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<ItemDef['category'], string> = {
  block: 'Baublock',
  tool: 'Werkzeug',
  material: 'Material',
  food: 'Nahrung',
};

export const FurnaceModal: React.FC<FurnaceModalProps> = ({
  slots,
  furnace,
  icons,
  mode,
  onUpdateSlots,
  onUpdateFurnace,
  onPlayCraftSound,
  onClose,
}) => {
  const [cursor, setCursor] = useState<InventorySlot | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<InventorySlot | null>(null);

  const usedSlots = useMemo(() => slots.filter((s) => s !== null).length, [slots]);
  const inspectedItem = (hoverItemId ? ITEMS[hoverItemId] : null) ?? (cursor ? ITEMS[cursor.itemId] : null);

  const handleClose = () => {
    if (cursor) {
      const added = addItemToInventory(slots, cursor.itemId, cursor.count, cursor.durability);
      onUpdateSlots(added.slots);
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

  const handleInventoryMouseDown = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    const button = e.button === 2 ? 'right' : 'left';
    const target = slots[index];

    // Smart Shift+Click into Furnace Input or Fuel slot
    if (e.shiftKey && target) {
      if (SMELTING_RECIPES[target.itemId]) {
        const curIn = furnace.input;
        const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
        if (!curIn) {
          const nextSlots = cloneSlots(slots);
          nextSlots[index] = null;
          onUpdateSlots(nextSlots);
          onUpdateFurnace({ ...furnace, input: { ...target } });
          return;
        }
        if (curIn.itemId === target.itemId && curIn.count < maxStack) {
          const move = Math.min(target.count, maxStack - curIn.count);
          const nextSlots = cloneSlots(slots);
          const rem = target.count - move;
          nextSlots[index] = rem > 0 ? { ...target, count: rem } : null;
          onUpdateSlots(nextSlots);
          onUpdateFurnace({ ...furnace, input: { ...curIn, count: curIn.count + move } });
          return;
        }
      }
      if (isValidFuel(target.itemId)) {
        const curFuel = furnace.fuel;
        const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
        if (!curFuel) {
          const nextSlots = cloneSlots(slots);
          nextSlots[index] = null;
          onUpdateSlots(nextSlots);
          onUpdateFurnace({ ...furnace, fuel: { ...target } });
          return;
        }
        if (curFuel.itemId === target.itemId && curFuel.count < maxStack) {
          const move = Math.min(target.count, maxStack - curFuel.count);
          const nextSlots = cloneSlots(slots);
          const rem = target.count - move;
          nextSlots[index] = rem > 0 ? { ...target, count: rem } : null;
          onUpdateSlots(nextSlots);
          onUpdateFurnace({ ...furnace, fuel: { ...curFuel, count: curFuel.count + move } });
          return;
        }
      }
    }

    const res = handleSlotInteraction(slots, cursor, index, button, e.shiftKey);
    onUpdateSlots(res.slots);
    setCursor(res.cursor);
  };

  const handleFurnaceChamberMouseDown = (field: 'input' | 'fuel', e: React.MouseEvent) => {
    e.preventDefault();
    const current = furnace[field];
    if (e.shiftKey && current) {
      const added = addItemToInventory(slots, current.itemId, current.count, current.durability);
      onUpdateSlots(added.slots);
      onUpdateFurnace({
        ...furnace,
        [field]:
          added.remaining > 0 ? createSlotItem(current.itemId, added.remaining, current.durability) : null,
      });
      return;
    }

    const button = e.button === 2 ? 'right' : 'left';
    const res = handleSlotInteraction([current], cursor, 0, button, false);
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
      const added = addItemToInventory(slots, out.itemId, out.count, out.durability);
      if (added.remaining < out.count) {
        onUpdateSlots(added.slots);
        onUpdateFurnace({
          ...furnace,
          output: added.remaining > 0 ? { ...out, count: added.remaining } : null,
        });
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

  const renderSlotBtn = (
    slot: InventorySlot | null,
    key: string | number,
    label: string,
    onMouseDown: (e: React.MouseEvent) => void,
    hotbarNum?: number,
    highlightClass?: string
  ) => {
    const def = slot ? ITEMS[slot.itemId] : null;
    const dur = getDurabilityInfo(slot);
    const iconUrl = slot ? icons[slot.itemId] : undefined;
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
        onMouseEnter={() => {
          setHoverItemId(slot ? slot.itemId : null);
          setHoverSlot(slot);
        }}
        onMouseLeave={() => {
          setHoverItemId(null);
          setHoverSlot(null);
        }}
        aria-label={`${label}${def ? `: ${def.name} (${slot?.count})` : ' (leer)'}`}
        className={`w-12 h-12 rounded-lg flex items-center justify-center relative transition-all duration-150 cursor-pointer
          bg-[#0b1017]/95 shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.06)]
          border ${
            highlightClass ??
            (isRare
              ? 'border-amber-400/50 hover:border-amber-300 shadow-[inset_0_0_12px_rgba(245,158,11,0.16)]'
              : hotbarNum !== undefined
              ? 'border-amber-500/25 hover:border-amber-400/80'
              : 'border-white/12 hover:border-amber-400/75')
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
            alt={def?.name ?? ''}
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

  const isLit = furnace.burnRemaining > 0;
  const burnRatio =
    furnace.burnDuration > 0 ? Math.max(0, Math.min(1, furnace.burnRemaining / furnace.burnDuration)) : 0;
  const cookRatio =
    furnace.cookDuration > 0 ? Math.max(0, Math.min(1, furnace.cookProgress / furnace.cookDuration)) : 0;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#06090e]/75 p-4"
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="glass-panel rounded-2xl p-5 md:p-6 w-full max-w-4xl text-slate-100 relative border border-orange-400/25">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-amber-100 flex items-center gap-2.5">
              <span>Ofen · Braten &amp; Schmelzen</span>
              <span
                className={`text-[11px] font-sans font-semibold px-2 py-0.5 rounded border ${
                  isLit
                    ? 'bg-orange-500/20 border-orange-400/50 text-orange-200'
                    : 'bg-slate-800/80 border-white/10 text-slate-400'
                }`}
              >
                {isLit ? `Glut aktiv · ${furnace.burnRemaining.toFixed(1)}s` : 'Bereit'}
              </span>
            </h2>
            <div className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {mode === 'creative' ? 'Kreativ-Modus' : 'Überlebens-Modus'} · {usedSlots} / 36 Plätze belegt
            </div>
          </div>

          <button type="button" onClick={handleClose} className="game-btn px-3.5 py-1.5 text-xs">
            Schließen (E)
          </button>
        </div>

        {/* Furnace Chamber + Recipe Reference */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-5">
          {/* Chamber */}
          <div className="md:col-span-5 rounded-xl bg-[#0b1017]/80 border border-white/10 p-4 flex items-center justify-center gap-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="flex flex-col items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Rohgut</span>
              {renderSlotBtn(
                furnace.input,
                'furnace-input',
                'Input-Slot',
                (e) => handleFurnaceChamberMouseDown('input', e),
                undefined,
                'border-amber-400/35 hover:border-amber-300'
              )}

              {/* Flame Burn Meter */}
              <div className="flex items-center gap-2 my-0.5" aria-label={`Brennstoff-Glut ${Math.round(burnRatio * 100)}%`}>
                <div className="w-7 h-7 rounded-md bg-[#070a0f] border border-white/10 flex items-center justify-center relative overflow-hidden">
                  <div
                    className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-orange-600/75 to-amber-400/75 transition-all duration-150"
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
                <span className="text-[10px] font-mono-tabular text-slate-400 w-10">
                  {isLit ? `${furnace.burnRemaining.toFixed(0)}s` : '0s'}
                </span>
              </div>

              {renderSlotBtn(
                furnace.fuel,
                'furnace-fuel',
                'Brennstoff-Slot',
                (e) => handleFurnaceChamberMouseDown('fuel', e),
                undefined,
                'border-orange-500/35 hover:border-orange-400'
              )}
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Brennstoff</span>
            </div>

            {/* Cook Progress Arrow */}
            <div className="flex flex-col items-center gap-1.5 min-w-[84px]">
              <div className="w-20 h-2.5 rounded-full bg-[#070a0f] border border-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-amber-300 transition-all duration-100"
                  style={{ width: `${cookRatio * 100}%` }}
                />
              </div>
              <svg
                className={`w-7 h-7 transition-colors ${
                  cookRatio > 0 ? 'text-amber-300' : 'text-slate-600'
                }`}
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
              <span className="text-[10px] font-mono-tabular text-slate-400">
                {Math.round(cookRatio * 100)}%
              </span>
            </div>

            {/* Output Slot */}
            <div className="flex flex-col items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-200/85">Ausgabe</span>
              <button
                type="button"
                onMouseDown={handleOutputMouseDown}
                onContextMenu={(e) => e.preventDefault()}
                onMouseEnter={() => {
                  setHoverItemId(furnace.output ? furnace.output.itemId : null);
                  setHoverSlot(furnace.output);
                }}
                onMouseLeave={() => {
                  setHoverItemId(null);
                  setHoverSlot(null);
                }}
                aria-label={`Ausgabe-Slot${
                  furnace.output && ITEMS[furnace.output.itemId]
                    ? `: ${ITEMS[furnace.output.itemId].name} (${furnace.output.count})`
                    : ' (leer)'
                }`}
                className={`w-16 h-16 rounded-xl border-2 flex items-center justify-center relative transition-all cursor-pointer ${
                  furnace.output
                    ? 'bg-gradient-to-b from-amber-500/20 to-orange-700/20 border-amber-400 hover:border-amber-300 hover:scale-105 shadow-[0_0_20px_rgba(245,158,11,0.22)]'
                    : 'bg-[#070a0f]/85 border-white/10'
                }`}
              >
                {furnace.output && icons[furnace.output.itemId] && (
                  <img
                    src={icons[furnace.output.itemId]}
                    alt={ITEMS[furnace.output.itemId]?.name ?? ''}
                    className="w-11 h-11 object-contain pointer-events-none drop-shadow-[0_3px_5px_rgba(0,0,0,0.75)]"
                  />
                )}
                {furnace.output && furnace.output.count > 1 && (
                  <span className="absolute bottom-1 right-1.5 text-xs font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                    {furnace.output.count}
                  </span>
                )}
              </button>
              <span className="text-[10px] text-slate-400">Shift-Klick nimmt alles</span>
            </div>
          </div>

          {/* Smelting & Fuel Guide */}
          <div className="md:col-span-7 rounded-xl bg-[#0b1017]/75 border border-white/10 p-3.5 flex flex-col justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-200/85 mb-2">
                Braten &amp; Schmelzen
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {Object.values(SMELTING_RECIPES).map((rec) => {
                  const inItem = ITEMS[rec.inputItemId];
                  const outItem = ITEMS[rec.outputItemId];
                  if (!inItem || !outItem) return null;
                  return (
                    <div
                      key={rec.inputItemId}
                      className="flex items-center justify-between gap-2 text-[11px] rounded-md bg-slate-900/70 border border-white/8 px-2.5 py-1"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {icons[inItem.id] && <img src={icons[inItem.id]} alt="" className="w-4 h-4 object-contain shrink-0" />}
                        <span className="text-slate-300 whitespace-nowrap">{inItem.name}</span>
                      </div>
                      <span className="text-amber-400 shrink-0">→</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {icons[outItem.id] && <img src={icons[outItem.id]} alt="" className="w-4 h-4 object-contain shrink-0" />}
                        <span className="text-amber-100 font-medium whitespace-nowrap">{outItem.name}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-2.5 pt-2 border-t border-white/10 text-[10px] text-slate-400 leading-relaxed">
              <span className="text-orange-300 font-semibold">Brennstoffe:</span> Holzkohle ({FUEL_BURN_TIMES.charcoal}s),
              Holz ({FUEL_BURN_TIMES.wood}s), Bretter ({FUEL_BURN_TIMES.planks}s), Stöcke ({FUEL_BURN_TIMES.sticks}s).
              <span className="block text-slate-500 mt-0.5">Erze-Schmelzen wird automatisch unterstützt.</span>
            </div>
          </div>
        </div>

        {/* Main 3x9 Inventory Bag */}
        <div className="rounded-xl bg-[#0b1017]/65 border border-white/8 p-3.5 mb-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">Rucksack</span>
            <span className="text-[11px] text-slate-400">
              Shift+Klick füllt Rohgut bzw. Brennstoff direkt ein
            </span>
          </div>
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {slots.slice(9, 36).map((slot, i) =>
              renderSlotBtn(slot, `f-inv-${i}`, `Inventar-Slot ${i + 1}`, (e) => handleInventoryMouseDown(i + 9, e))
            )}
          </div>
        </div>

        {/* Hotbar Row */}
        <div className="rounded-xl bg-gradient-to-b from-amber-950/25 to-[#0b1017]/80 border border-amber-400/25 p-3.5 mb-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-200/90 mb-2">
            Schnellleiste (Tasten 1–9)
          </div>
          <div className="grid grid-cols-9 gap-1.5 justify-items-center">
            {slots.slice(0, 9).map((slot, i) =>
              renderSlotBtn(
                slot,
                `f-hb-${i}`,
                `Schnellleiste ${i + 1}`,
                (e) => handleInventoryMouseDown(i, e),
                i + 1
              )
            )}
          </div>
        </div>

        {/* Live Item Inspector Strip */}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[#080c12]/90 border border-white/10 px-3.5 py-2 min-h-[42px]">
          {inspectedItem ? (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                {icons[inspectedItem.id] && (
                  <img src={icons[inspectedItem.id]} alt="" className="w-6 h-6 object-contain shrink-0" />
                )}
                <span className="text-xs font-semibold text-amber-100 shrink-0">{inspectedItem.name}</span>
                <span className="text-[11px] text-slate-400 truncate">
                  {CATEGORY_LABELS[inspectedItem.category]} · {inspectedItem.description}
                </span>
              </div>
              <div className="text-[11px] font-mono-tabular text-amber-300/90 shrink-0">
                {inspectedItem.hungerRestore ? `+${inspectedItem.hungerRestore} Hunger` : ''}
                {FUEL_BURN_TIMES[inspectedItem.id]
                  ? `${inspectedItem.hungerRestore ? ' · ' : ''}Brenndauer ${FUEL_BURN_TIMES[inspectedItem.id]}s`
                  : ''}
                {inspectedItem.maxDurability && hoverSlot && hoverSlot.itemId === inspectedItem.id
                  ? ` · Haltbarkeit ${hoverSlot.durability ?? inspectedItem.maxDurability}/${inspectedItem.maxDurability}`
                  : ''}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">
              Lege rohes Fleisch oder Holz oben ein und Brennstoff darunter.
            </div>
          )}
        </div>
      </div>

      {/* Floating Cursor Stack */}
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
