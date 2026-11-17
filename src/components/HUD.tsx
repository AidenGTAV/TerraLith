import React, { useEffect, useState } from 'react';
import { ITEMS } from '../game/constants';
import { type EngineTelemetry } from '../game/engine';
import { getDurabilityInfo } from '../game/rules';
import { DirectorSectorRadar, HeartIcon, HungerIcon } from './HudIcons';

interface HUDProps {
  telemetry: EngineTelemetry;
  icons: Record<string, string>;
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
  hudHidden,
  showF3,
  showF6,
  onSelectHotbar,
  onRequestLock,
  onOpenPause,
  onOpenInventory,
}) => {
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [tooltipSlot, setTooltipSlot] = useState<number | null>(null);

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

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {/* Crosshair & Context Interaction Hint */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative w-5 h-5 flex items-center justify-center">
          <div className="w-4 h-[2px] bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
          <div className="absolute h-4 w-[2px] bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
        </div>
      </div>
      {telemetry.targetInteractionHint && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-6 pointer-events-none">
          <div className="glass-hud px-2.5 py-1 rounded text-[11px] font-medium text-amber-200 border border-amber-400/25 shadow-md">
            {telemetry.targetInteractionHint}
          </div>
        </div>
      )}

      {/* Subtle Top-Right Environment + Quick Menu Controls */}
      <div className="absolute top-3 right-3 flex items-center gap-2 pointer-events-auto">
        <div className="glass-hud rounded-lg px-3 py-1.5 text-xs flex items-center gap-2.5 text-slate-200 font-mono-tabular">
          <span className="text-amber-300 font-semibold">{formatClock(telemetry.timeOfDay)}</span>
          <span className="text-slate-400">·</span>
          <span>{telemetry.weatherLabel}</span>
          {telemetry.muted && (
            <>
              <span className="text-slate-400">·</span>
              <span className="text-red-300">Stumm</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenInventory}
          aria-label="Inventar öffnen"
          className="glass-hud game-btn px-2.5 py-1.5 text-xs"
        >
          Inventar (E)
        </button>
        <button
          type="button"
          onClick={onOpenPause}
          aria-label="Pause öffnen"
          className="glass-hud game-btn px-2.5 py-1.5 text-xs"
        >
          Menü (Esc)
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
            Klicke in die Welt für Maus-Steuerung (WASD · LMB Abbau · RMB Platzieren)
          </button>
        </div>
      )}

      {/* F3 Full Debug Overlay (Top-Left) */}
      {showF3 && (
        <aside
          aria-label="F3 Debug-Anzeige"
          className="glass-hud absolute top-3 left-3 rounded-lg p-3 text-[11px] leading-relaxed font-mono-tabular text-slate-100 max-w-sm"
        >
          <div className="text-amber-300 font-semibold mb-1">TerraLith Debug (F3)</div>
          <div>
            FPS: <span className="text-emerald-300">{telemetry.fps}</span> (1%-Low: {telemetry.low1Fps}) · RenderScale: {(telemetry.renderScale * 100).toFixed(0)}%
          </div>
          <div>
            Pos: {telemetry.pos[0].toFixed(1)}, {telemetry.pos[1].toFixed(1)}, {telemetry.pos[2].toFixed(1)} · Chunk: [{telemetry.chunk[0]}, {telemetry.chunk[1]}]
          </div>
          <div>
            Biom: {telemetry.biome} · Wetter: {telemetry.weatherLabel} · Zeit: {formatClock(telemetry.timeOfDay)}
          </div>
          <div>
            Seed: {telemetry.seed} · Qualität: {telemetry.quality} {telemetry.isSoftwareGl ? '(Software-GL)' : ''}
          </div>
          <div>
            Draw Calls: {telemetry.drawCalls} · Dreiecke: {telemetry.triangles.toLocaleString('de-DE')} · VRAM ~{telemetry.vramEstMb} MB
          </div>
          <div className="border-t border-white/10 mt-1.5 pt-1.5 text-sky-200">
            KI: {ai.animalCount} Tiere ({ai.topAnimalAction}) · {ai.zombieCount} Zombies ({ai.huntingCount} Jagd / {ai.siegingCount} Siege)
          </div>
          <div className="text-slate-300">
            KI-Zeit: Perc {ai.perceptionMs.toFixed(2)}ms · Util {ai.utilityMs.toFixed(2)}ms · HTN {ai.htnMs.toFixed(2)}ms · Path {ai.pathMs.toFixed(2)}ms ({ai.pathRequestsPerSec}/s)
          </div>
        </aside>
      )}

      {/* F6 Adaptive AI Inspector Overlay */}
      {showF6 && (
        <aside
          aria-label="F6 KI-Inspektor"
          className="glass-hud absolute top-16 right-3 rounded-lg p-3 text-[11px] font-mono-tabular text-slate-100 w-80"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-amber-300 font-semibold">KI-Inspektor (F6)</span>
            <span className="text-sky-300">Aggression: {(ai.directorAggression * 100).toFixed(0)}%</span>
          </div>

          <div className="flex items-center gap-3 mb-2">
            <DirectorSectorRadar heat={ai.directorSectorHeat} />
            <div className="text-[10px] leading-snug text-slate-300 space-y-1">
              <div className="text-slate-100 font-semibold">Director 8-Sektoren</div>
              <div>Aktive SoundNodes: {ai.recentSoundNodes.length}</div>
              <div>Pfad-Anfragen: {ai.pathRequestsPerSec}/s</div>
              <div>Tiere: {ai.animalCount} · Zombies: {ai.zombieCount}</div>
            </div>
          </div>

          {ai.closestAgentDump ? (
            <div className="border-t border-white/10 pt-2 space-y-1">
              <div className="text-amber-200 font-semibold">
                Nächster Agent #{ai.closestAgentDump.id}: {ai.closestAgentDump.label}
              </div>
              <div>
                Ziel: {ai.closestAgentDump.goal} · Aktion: {ai.closestAgentDump.action}
              </div>
              <div>
                Rolle: {ai.closestAgentDump.role} · Sicht: {(ai.closestAgentDump.detection * 100).toFixed(0)}% · LP: {ai.closestAgentDump.hp.toFixed(1)}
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
            <div className="text-slate-400 text-[10px]">Keine aktiven Agenten in Reichweite.</div>
          )}
        </aside>
      )}

      {/* Bottom HUD: Vitals (Survival) + Active Item Name + 9-Slot Hotbar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-auto">
        {activeDef && (
          <div className="text-xs font-medium text-amber-100 bg-slate-950/75 px-2.5 py-0.5 rounded border border-white/10 flex items-center gap-2">
            <span>{activeDef.name}</span>
            {activeDur && (
              <span className="text-[10px] font-mono-tabular text-slate-300">
                {activeDur.current}/{activeDur.max}
              </span>
            )}
          </div>
        )}

        {telemetry.mode === 'survival' && (
          <div className="w-full flex items-center justify-between px-1">
            {/* 10 Hearts */}
            <div className="flex items-center gap-0.5" aria-label={`Leben ${Math.ceil(telemetry.health)} von 20`}>
              {Array.from({ length: 10 }, (_, i) => {
                const hp = telemetry.health - i * 2;
                const state = hp >= 2 ? 'full' : hp >= 1 ? 'half' : 'empty';
                return <HeartIcon key={i} state={state} />;
              })}
            </div>
            {/* 10 Hunger Drumsticks */}
            <div className="flex items-center gap-0.5" aria-label={`Hunger ${Math.ceil(telemetry.hunger)} von 20`}>
              {Array.from({ length: 10 }, (_, i) => {
                const hg = telemetry.hunger - (9 - i) * 2;
                const state = hg >= 2 ? 'full' : hg >= 1 ? 'half' : 'empty';
                return <HungerIcon key={i} state={state} />;
              })}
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
                  aria-label={`Hotbar-Slot ${i + 1}${def ? `: ${def.name}` : ' (leer)'}`}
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
                      alt={def?.name ?? slot?.itemId}
                      className={`w-9 h-9 object-contain pointer-events-none ${dur ? 'mb-0.5' : ''}`}
                    />
                  )}
                  {slot && slot.count > 1 && (
                    <span className="absolute bottom-0.5 right-1 text-[11px] font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
                      {slot.count}
                    </span>
                  )}
                  {dur && (
                    <div
                      className="absolute bottom-1 left-1.5 right-1.5 h-[3px] rounded-full bg-black/85 overflow-hidden border border-white/10 pointer-events-none"
                      aria-label={`Haltbarkeit ${dur.current} von ${dur.max}`}
                    >
                      <div
                        className={`h-full transition-all duration-150 ${durColor}`}
                        style={{ width: `${Math.max(4, dur.ratio * 100)}%` }}
                      />
                    </div>
                  )}
                </button>

                {tooltipSlot === i && def && (
                  <div className="tooltip-fade glass-panel absolute bottom-14 left-1/2 -translate-x-1/2 w-52 rounded-md p-2 text-left pointer-events-none z-50">
                    <div className="text-xs font-semibold text-amber-200">{def.name}</div>
                    <div className="text-[10px] text-slate-300 leading-snug mt-0.5">{def.description}</div>
                    {dur && (
                      <div className="text-[10px] font-mono-tabular text-emerald-300 mt-1">
                        Haltbarkeit: {dur.current} / {dur.max}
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
