import React, { useEffect, useState } from 'react';
import { DEFAULT_KEY_BINDINGS, ITEMS, type KeyBindings, type Language } from '../game/constants';
import { type EngineTelemetry } from '../game/engine';
import { getItemDescription, getItemName, getQualityLabel, getUI } from '../game/i18n';
import { formatKeyCode, formatPointerLockPrompt } from '../game/keybindings';
import { getDurabilityInfo, getVitalIconState } from '../game/rules';
import { AirBubbleIcon, ArmorIcon, DirectorSectorRadar, HeartIcon, HungerIcon } from './HudIcons';
import { TreasureMapSheet } from './TreasureMapSheet';

interface HUDProps {
  telemetry: EngineTelemetry;
  icons: Record<string, string>;
  language: Language;
  keyBindings?: KeyBindings;
  hudHidden: boolean;
  showF3: boolean;
  showF6: boolean;
  onSelectHotbar: (idx: number) => void;
  onRequestLock: () => void;
  onOpenPause: () => void;
  onOpenInventory: () => void;
}

function formatClock(timeOfDay: number): string {
  const hours = Math.floor(((timeOfDay + 0.25) % 1) * 24);
  const mins = Math.floor((((timeOfDay + 0.25) % 1) * 24 - hours) * 60);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export const HUD: React.FC<HUDProps> = ({
  telemetry,
  icons,
  language,
  keyBindings = DEFAULT_KEY_BINDINGS,
  hudHidden,
  showF3,
  showF6,
  onSelectHotbar,
  onRequestLock,
  onOpenPause,
  onOpenInventory,
}) => {
  const ui = getUI(language);
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [tooltipSlot, setTooltipSlot] = useState<number | null>(null);

  const perspectiveKey = formatKeyCode(keyBindings.togglePerspective, language);
  const inventoryKey = formatKeyCode(keyBindings.inventory, language);
  const debugKey = formatKeyCode(keyBindings.toggleDebug, language);
  const aiDebugKey = formatKeyCode(keyBindings.toggleAiDebug, language);
  const pointerLockHint = formatPointerLockPrompt(keyBindings, language);

  useEffect(() => {
    if (hoverSlot === null) {
      setTooltipSlot(null);
      return;
    }
    const id = window.setTimeout(() => setTooltipSlot(hoverSlot), 350);
    return () => window.clearTimeout(id);
  }, [hoverSlot]);

  if (hudHidden) return null;

  const activeItem = telemetry.slots[telemetry.hotbarIndex] ?? null;
  const activeDef = activeItem ? ITEMS[activeItem.itemId] : null;
  const activeDur = getDurabilityInfo(activeItem);
  const ai = telemetry.aiDebug;
  const treasure = telemetry.activeTreasureMap;

  const cameraLabel =
    telemetry.cameraMode === 0
      ? null
      : telemetry.cameraMode === 1
      ? ui.cameraThirdBack
      : ui.cameraThirdFront;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {/* Subtle Underwater Aqua Vignette */}
      {telemetry.eyesUnderwater && (
        <div
          aria-hidden="true"
          className="fixed inset-0 pointer-events-none transition-opacity duration-200"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(14, 116, 144, 0.16) 0%, rgba(8, 51, 68, 0.42) 100%)',
          }}
        />
      )}

      {/* Smooth Bed Sleep Veil (opacity-only over WebGL, no backdrop-filter) */}
      {(telemetry.isSleeping || telemetry.sleepFadeOpacity > 0.005) && (
        <div
          data-testid="sleep-overlay"
          aria-live="polite"
          className="fixed inset-0 z-40 pointer-events-none bg-slate-950 flex items-center justify-center motion-reduce:transition-none"
          style={{ opacity: Math.min(0.92, Math.max(0, telemetry.sleepFadeOpacity)) }}
        >
          <div className="px-5 py-2.5 rounded-lg border border-white/15 bg-slate-900/90 text-slate-100 text-sm font-medium tracking-wide shadow-xl">
            {ui.sleepOverlayHint}
          </div>
        </div>
      )}

      {/* Crosshair & Context Interaction Hint */}
      {telemetry.cameraMode !== 2 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative w-5 h-5 flex items-center justify-center">
            <div className="w-4 h-[2px] bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
            <div className="absolute h-4 w-[2px] bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
          </div>
        </div>
      )}
      {telemetry.eatProgress > 0 && (
        <div
          role="progressbar"
          aria-label={ui.eatingLabel}
          aria-valuenow={Math.round(telemetry.eatProgress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-4 pointer-events-none flex flex-col items-center gap-1"
        >
          <div className="w-24 h-1.5 rounded-full bg-slate-950/85 border border-amber-300/35 overflow-hidden shadow-md">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-amber-300 transition-[width] duration-75"
              style={{ width: `${Math.min(100, Math.round(telemetry.eatProgress * 100))}%` }}
            />
          </div>
        </div>
      )}
      {telemetry.bowDrawProgress > 0 && telemetry.eatProgress <= 0 && (
        <div
          role="progressbar"
          aria-label={ui.bowDrawLabel}
          aria-valuenow={Math.round(telemetry.bowDrawProgress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-4 pointer-events-none flex flex-col items-center gap-1"
        >
          <div
            className={`w-24 h-1.5 rounded-full bg-slate-950/85 border overflow-hidden shadow-md ${
              telemetry.bowDrawProgress >= 0.92 ? 'border-emerald-300/75' : 'border-amber-300/40'
            }`}
          >
            <div
              className={`h-full transition-[width] duration-75 ${
                telemetry.bowDrawProgress >= 0.92
                  ? 'bg-gradient-to-r from-emerald-500 to-lime-300'
                  : 'bg-gradient-to-r from-amber-500 to-yellow-300'
              }`}
              style={{ width: `${Math.min(100, Math.round(telemetry.bowDrawProgress * 100))}%` }}
            />
          </div>
        </div>
      )}
      {telemetry.isBlockingShield && telemetry.eatProgress <= 0 && telemetry.bowDrawProgress <= 0 && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-6 pointer-events-none">
          <div className="glass-hud px-2.5 py-1 rounded text-[11px] font-semibold text-sky-200 border border-sky-400/45 shadow-md flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-sky-300 animate-pulse" />
            {ui.shieldBlockingLabel}
          </div>
        </div>
      )}
      {telemetry.targetInteractionHint && !telemetry.isBlockingShield && telemetry.eatProgress <= 0 && telemetry.bowDrawProgress <= 0 && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-6 pointer-events-none">
          <div className="glass-hud px-2.5 py-1 rounded text-[11px] font-medium text-amber-200 border border-amber-400/25 shadow-md">
            {telemetry.targetInteractionHint}
          </div>
        </div>
      )}

      {/* Real Cartographic Parchment Treasure Map (in 3rd-person, since 1st-person holds the live 3D parchment map in hand) */}
      {treasure && telemetry.cameraMode !== 0 && (
        <TreasureMapSheet
          seed={telemetry.seed}
          targetX={treasure.x}
          targetZ={treasure.z}
          playerX={telemetry.pos[0]}
          playerZ={telemetry.pos[2]}
          playerYaw={treasure.playerYaw}
          nearTarget={treasure.nearTarget}
          language={language}
          expanded={treasure.inspectOpen}
        />
      )}

      {/* Subtle Top-Right Environment + Quick Menu Controls */}
      <div className="absolute top-3 right-3 flex items-center gap-2 pointer-events-auto">
        {cameraLabel && (
          <div className="glass-hud rounded-lg px-2.5 py-1.5 text-[11px] text-sky-200 border border-sky-400/30 font-mono-tabular">
            {perspectiveKey} · {cameraLabel}
          </div>
        )}
        <div className="glass-hud rounded-lg px-3 py-1.5 text-xs flex items-center gap-2.5 text-slate-200 font-mono-tabular">
          <span className="text-amber-300 font-semibold">{formatClock(telemetry.timeOfDay)}</span>
          <span className="text-slate-400">·</span>
          <span>
            {telemetry.weatherLabel} ({ui.weatherStagePrefix} {telemetry.weatherIntensity}/10)
          </span>
          {telemetry.mode === 'creative' && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-amber-200 font-semibold">{ui.modeCreativeShort}</span>
            </>
          )}
          {telemetry.muted && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-red-300">{language === 'en' ? 'Muted' : 'Stumm'}</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenInventory}
          aria-label={ui.inventoryTitle}
          className="glass-hud game-btn px-2.5 py-1.5 text-xs"
        >
          {language === 'en' ? `Inventory (${inventoryKey})` : `Inventar (${inventoryKey})`}
        </button>
        <button
          type="button"
          onClick={onOpenPause}
          aria-label={ui.pauseTitle}
          className="glass-hud game-btn px-2.5 py-1.5 text-xs"
        >
          {language === 'en' ? 'Menu (Esc)' : 'Menü (Esc)'}
        </button>
      </div>

      {/* Pointer Lock Prompt if unlocked during play */}
      {!telemetry.pointerLocked && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 pointer-events-auto">
          <button
            type="button"
            onClick={onRequestLock}
            className="glass-hud game-btn px-4 py-1.5 text-xs text-amber-200"
          >
            {pointerLockHint}
          </button>
        </div>
      )}

      {/* Debug Overlay (Top-Left) */}
      {showF3 && (
        <aside
          aria-label={`${debugKey} Debug`}
          className="glass-hud absolute top-3 left-3 rounded-lg p-3 text-[11px] leading-relaxed font-mono-tabular text-slate-100 max-w-sm"
        >
          <div className="text-amber-300 font-semibold mb-1">TerraLith Debug ({debugKey})</div>
          <div>
            FPS: <span className="text-emerald-300">{telemetry.fps}</span> (1%-Low: {telemetry.low1Fps}) · Scale:{' '}
            {(telemetry.renderScale * 100).toFixed(0)}%
          </div>
          <div>
            Pos: {telemetry.pos[0].toFixed(1)}, {telemetry.pos[1].toFixed(1)}, {telemetry.pos[2].toFixed(1)} · Chunk: [
            {telemetry.chunk[0]}, {telemetry.chunk[1]}]
          </div>
          <div>
            {language === 'en' ? 'Biome' : 'Biom'}: {telemetry.biome}
            {telemetry.caveLabel ? (
              <span className="text-cyan-300">
                {' '}
                · {language === 'en' ? 'Cave' : 'Höhle'}: {telemetry.caveLabel}
              </span>
            ) : null}{' '}
            · {language === 'en' ? 'Weather' : 'Wetter'}: {telemetry.weatherLabel} ({ui.weatherStagePrefix}{' '}
            {telemetry.weatherIntensity}/10) · {formatClock(telemetry.timeOfDay)}
          </div>
          <div>
            Seed: {telemetry.seed} · {getQualityLabel(telemetry.quality, language)}{' '}
            {telemetry.isSoftwareGl ? '(Software-GL)' : ''}
          </div>
          <div>
            Draw Calls: {telemetry.drawCalls} · {language === 'en' ? 'Triangles' : 'Dreiecke'}:{' '}
            {telemetry.triangles.toLocaleString(language === 'en' ? 'en-US' : 'de-DE')} · VRAM ~{telemetry.vramEstMb} MB
          </div>
          <div className="border-t border-white/10 mt-1.5 pt-1.5 text-sky-200">
            AI: {ai.animalCount} {language === 'en' ? 'Animals' : 'Tiere'} ({ai.topAnimalAction}) · {ai.zombieCount}{' '}
            Zombies · {ai.skeletonCount} {language === 'en' ? 'Skeletons' : 'Skelette'} ({ai.huntingCount}{' '}
            {language === 'en' ? 'Hunt' : 'Jagd'})
          </div>
          <div className="text-slate-300">
            Perc {ai.perceptionMs.toFixed(2)}ms · Util {ai.utilityMs.toFixed(2)}ms · HTN {ai.htnMs.toFixed(2)}ms · Path{' '}
            {ai.pathMs.toFixed(2)}ms ({ai.pathRequestsPerSec}/s)
          </div>
        </aside>
      )}

      {/* Adaptive AI Inspector Overlay */}
      {showF6 && (
        <aside
          aria-label={`${aiDebugKey} AI Inspector`}
          className="glass-hud absolute top-16 right-3 rounded-lg p-3 text-[11px] font-mono-tabular text-slate-100 w-80"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-amber-300 font-semibold">
              {language === 'en' ? `AI Inspector (${aiDebugKey})` : `KI-Inspektor (${aiDebugKey})`}
            </span>
            <span className="text-sky-300">Aggression: {(ai.directorAggression * 100).toFixed(0)}%</span>
          </div>

          <div className="flex items-center gap-3 mb-2">
            <DirectorSectorRadar heat={ai.directorSectorHeat} />
            <div className="text-[10px] leading-snug text-slate-300 space-y-1">
              <div className="text-slate-100 font-semibold">Director 8-Sectors</div>
              <div>SoundNodes: {ai.recentSoundNodes.length}</div>
              <div>Path/s: {ai.pathRequestsPerSec}</div>
              <div>
                {language === 'en' ? 'Animals' : 'Tiere'}: {ai.animalCount} · Zombies: {ai.zombieCount} ·{' '}
                {language === 'en' ? 'Skeletons' : 'Skelette'}: {ai.skeletonCount}
              </div>
            </div>
          </div>

          {ai.closestAgentDump ? (
            <div className="border-t border-white/10 pt-2 space-y-1">
              <div className="text-amber-200 font-semibold">
                #{ai.closestAgentDump.id}: {ai.closestAgentDump.label}
              </div>
              <div>
                Goal: {ai.closestAgentDump.goal} · Action: {ai.closestAgentDump.action}
              </div>
              <div>
                Role: {ai.closestAgentDump.role} · Det: {(ai.closestAgentDump.detection * 100).toFixed(0)}% · HP:{' '}
                {ai.closestAgentDump.hp.toFixed(1)}
              </div>
              {ai.closestAgentDump.htnTasks.length > 0 && (
                <div className="text-emerald-300 truncate">
                  HTN: {ai.closestAgentDump.htnTasks.join(' → ')}
                </div>
              )}
              <div className="max-h-24 overflow-y-auto bg-slate-950/70 rounded p-1.5 border border-white/10 text-[10px] space-y-0.5">
                {ai.closestAgentDump.blackboardKeys.slice(0, 8).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <span className="text-sky-300">{k}</span>
                    <span className="text-slate-300 truncate">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-slate-400 text-[10px]">
              {language === 'en' ? 'No active agents in range.' : 'Keine aktiven Agenten in Reichweite.'}
            </div>
          )}
        </aside>
      )}

      {/* Bottom HUD: Vitals (Armor, Air, Health, Hunger) + Active Item Name + 9-Slot Hotbar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-auto">
        {activeDef && (
          <div className="text-xs font-medium text-amber-100 bg-slate-950/75 px-2.5 py-0.5 rounded border border-white/10 flex items-center gap-2">
            <span>{getItemName(activeDef.id, language)}</span>
            {activeDef.toolKind === 'bow' && (
              <span
                className={`text-[10px] font-mono-tabular ${
                  telemetry.mode === 'creative' || telemetry.arrowCount > 0 ? 'text-emerald-300' : 'text-rose-400'
                }`}
              >
                · {telemetry.mode === 'creative' ? '∞' : telemetry.arrowCount} {ui.arrowsLabel}
              </span>
            )}
            {activeDur && (
              <span className="text-[10px] font-mono-tabular text-slate-300">
                {activeDur.current}/{activeDur.max}
              </span>
            )}
          </div>
        )}

        {telemetry.mode === 'survival' && (
          <div className="w-full flex flex-col gap-1 px-1">
            {(telemetry.armorDefense > 0 || telemetry.eyesUnderwater || telemetry.air < 9.99) && (
              <div className="w-full flex items-center justify-between gap-2">
                {/* 10 Armor Icons (Left, above hearts) */}
                {telemetry.armorDefense > 0 ? (
                  <div
                    className="flex items-center gap-0.5"
                    aria-label={`${ui.armorLabel} ${telemetry.armorDefense} / 20`}
                  >
                    {Array.from({ length: 10 }, (_, i) => {
                      const ap = telemetry.armorDefense - i * 2;
                      const state = ap >= 2 ? 'full' : ap >= 1 ? 'half' : 'empty';
                      return <ArmorIcon key={i} state={state} />;
                    })}
                  </div>
                ) : (
                  <div />
                )}

                {/* 10 Oxygen Bubbles (Right, above hunger) */}
                {(telemetry.eyesUnderwater || telemetry.air < 9.99) && (
                  <div
                    className={`flex items-center justify-end gap-0.5 ${
                      telemetry.air <= 3 ? 'animate-pulse drop-shadow-[0_0_6px_rgba(56,189,248,0.65)]' : ''
                    }`}
                    aria-label={`O2 ${Math.ceil(telemetry.air)} / 10`}
                  >
                    {Array.from({ length: 10 }, (_, i) => {
                      const val = telemetry.air - (9 - i);
                      const state = val >= 0.85 ? 'full' : val > 0.15 ? 'popping' : 'empty';
                      return <AirBubbleIcon key={i} state={state} />;
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="w-full flex items-center justify-between">
              {/* 10 Hearts */}
              <div className="flex items-center gap-0.5" aria-label={`HP ${Math.round(telemetry.health)} / 20`}>
                {Array.from({ length: 10 }, (_, i) => (
                  <HeartIcon key={i} state={getVitalIconState(telemetry.health, i, false)} />
                ))}
              </div>
              {/* 10 Hunger Drumsticks */}
              <div className="flex items-center gap-0.5" aria-label={`Hunger ${Math.round(telemetry.hunger)} / 20`}>
                {Array.from({ length: 10 }, (_, i) => (
                  <HungerIcon key={i} state={getVitalIconState(telemetry.hunger, i, true)} />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 9-Slot Hotbar */}
        <div className="glass-hud rounded-lg p-1.5 flex items-center gap-1 relative">
          {Array.from({ length: 9 }, (_, i) => {
            const slot = telemetry.slots[i];
            const def = slot ? ITEMS[slot.itemId] : null;
            const dur = getDurabilityInfo(slot);
            const selected = telemetry.hotbarIndex === i;
            const iconUrl = slot ? icons[slot.itemId] : undefined;
            const itemName = slot ? getItemName(slot.itemId, language) : '';
            const itemDesc = slot ? getItemDescription(slot.itemId, language) : '';
            const durColor = dur
              ? dur.ratio > 0.55
                ? 'bg-emerald-400'
                : dur.ratio > 0.25
                ? 'bg-amber-400'
                : 'bg-rose-500'
              : '';

            return (
              <div key={i} className="relative">
                <button
                  type="button"
                  onClick={() => onSelectHotbar(i)}
                  onMouseEnter={() => setHoverSlot(i)}
                  onMouseLeave={() => setHoverSlot(null)}
                  aria-label={`Hotbar ${i + 1}${def ? `: ${itemName}` : ''}`}
                  className={`w-12 h-12 rounded-md flex items-center justify-center relative transition-transform ${
                    selected
                      ? 'bg-amber-500/25 border-2 border-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.45)] -translate-y-0.5'
                      : 'bg-slate-900/80 border border-white/15 hover:border-white/35'
                  }`}
                >
                  <span className="absolute top-0.5 left-1 text-[9px] font-mono-tabular text-slate-400">
                    {i + 1}
                  </span>
                  {iconUrl && (
                    <img
                      src={iconUrl}
                      alt={itemName}
                      className={`w-9 h-9 object-contain pointer-events-none ${dur ? 'mb-0.5' : ''}`}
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

                {tooltipSlot === i && def && (
                  <div className="tooltip-fade glass-panel absolute bottom-14 left-1/2 -translate-x-1/2 w-52 rounded-md p-2 text-left pointer-events-none z-50">
                    <div className="text-xs font-semibold text-amber-200">{itemName}</div>
                    <div className="text-[10px] text-slate-300 leading-snug mt-0.5">{itemDesc}</div>
                    {dur && (
                      <div className="text-[10px] font-mono-tabular text-emerald-300 mt-1">
                        {language === 'en' ? 'Durability' : 'Haltbarkeit'}: {dur.current} / {dur.max}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
