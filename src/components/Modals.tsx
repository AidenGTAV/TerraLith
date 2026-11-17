import React from 'react';
import {
  QUALITY_ORDER,
  type GameSettings,
  type QualityPresetName,
} from '../game/constants';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onChange, onClose }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-lg text-slate-100 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-2xl font-bold text-amber-100">Einstellungen</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            Zurück
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Quality Preset */}
          <div>
            <div className="text-xs font-semibold text-slate-300 mb-1.5">Grafik-Preset (F4)</div>
            <div className="grid grid-cols-4 gap-1.5">
              {QUALITY_ORDER.map((q: QualityPresetName) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onChange({ ...settings, quality: q })}
                  className={`game-btn py-2 text-xs ${settings.quality === q ? 'game-btn-primary' : ''}`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Render Distance */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>Sichtweite (Chunks)</span>
              <span className="font-mono-tabular text-amber-300">{settings.renderDistance}</span>
            </div>
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={settings.renderDistance}
              onChange={(e) => onChange({ ...settings, renderDistance: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </label>

          {/* FOV */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>Sichtfeld (FOV)</span>
              <span className="font-mono-tabular text-amber-300">{settings.fov}°</span>
            </div>
            <input
              type="range"
              min={60}
              max={100}
              step={1}
              value={settings.fov}
              onChange={(e) => onChange({ ...settings, fov: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </label>

          {/* Day Length */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>Tageslänge</span>
              <span className="font-mono-tabular text-amber-300">{Math.round(settings.dayLengthSeconds / 60)} Min</span>
            </div>
            <input
              type="range"
              min={180}
              max={1200}
              step={60}
              value={settings.dayLengthSeconds}
              onChange={(e) => onChange({ ...settings, dayLengthSeconds: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </label>

          {/* Exposure */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>Belichtung (ACES Exposure)</span>
              <span className="font-mono-tabular text-amber-300">{settings.exposure.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.65}
              max={1.65}
              step={0.05}
              value={settings.exposure}
              onChange={(e) => onChange({ ...settings, exposure: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </label>

          {/* Master Volume */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>Lautstärke</span>
              <span className="font-mono-tabular text-amber-300">{Math.round(settings.masterVolume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.masterVolume}
              onChange={(e) => onChange({ ...settings, masterVolume: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </label>

          {/* Toggles */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => onChange({ ...settings, postProcessing: !settings.postProcessing })}
              className={`game-btn py-2 px-3 text-xs ${settings.postProcessing ? 'game-btn-primary' : ''}`}
            >
              Post-Processing: {settings.postProcessing ? 'An' : 'Aus'}
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...settings, cameraShake: !settings.cameraShake })}
              className={`game-btn py-2 px-3 text-xs ${settings.cameraShake ? 'game-btn-primary' : ''}`}
            >
              Kamerawackeln: {settings.cameraShake ? 'An' : 'Aus'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ControlsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const rows: Array<[string, string]> = [
    ['W A S D / Pfeile', 'Bewegen (2× W = Sprinten)'],
    ['Leertaste', 'Springen (Creative 2× = Fliegen, hoch)'],
    ['Shift', 'Schleichen / Sinken beim Fliegen'],
    ['Linke Maustaste', 'Block abbauen / Angreifen'],
    ['Rechte Maustaste', 'Block platzieren / Nahrung essen'],
    ['Mausrad / 1–9', 'Schnellleiste wechseln'],
    ['E', 'Inventar & Handwerk'],
    ['Esc', 'Pause & Speichern'],
    ['M', 'Audio Stummschalten'],
    ['F1', 'HUD ein-/ausblenden'],
    ['F2', 'PNG-Screenshot speichern'],
    ['F3', 'Debug-Telemetrie'],
    ['F4', 'Grafik-Preset wechseln'],
    ['F6', 'KI-Inspektor & Blackboard'],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-md text-slate-100">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-bold text-amber-100">Steuerung</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            Zurück
          </button>
        </div>
        <div className="divide-y divide-white/10 text-xs">
          {rows.map(([key, desc]) => (
            <div key={key} className="py-2 flex items-center justify-between gap-3">
              <span className="font-mono-tabular text-amber-300 font-semibold">{key}</span>
              <span className="text-slate-300 text-right">{desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface PauseModalProps {
  onResume: () => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onMainMenu: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  onResume,
  onOpenSettings,
  onOpenControls,
  onMainMenu,
}) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/65 p-4">
    <div className="glass-panel rounded-xl p-6 w-full max-w-sm text-slate-100 text-center">
      <h2 className="font-display text-2xl font-bold text-amber-100 mb-1">Pausiert</h2>
      <p className="text-xs text-slate-400 mb-5">Spielstand wird automatisch gesichert.</p>
      <div className="flex flex-col gap-2.5">
        <button type="button" onClick={onResume} className="game-btn game-btn-primary py-2.5 text-sm">
          Weiterspielen
        </button>
        <button type="button" onClick={onOpenSettings} className="game-btn py-2.5 text-sm">
          Einstellungen
        </button>
        <button type="button" onClick={onOpenControls} className="game-btn py-2.5 text-sm">
          Steuerung
        </button>
        <button type="button" onClick={onMainMenu} className="game-btn py-2.5 text-sm mt-1">
          Hauptmenü
        </button>
      </div>
    </div>
  </div>
);

interface DeathModalProps {
  onRespawn: () => void;
  onMainMenu: () => void;
}

export const DeathModal: React.FC<DeathModalProps> = ({ onRespawn, onMainMenu }) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-red-950/60 p-4">
    <div className="glass-panel rounded-xl p-7 w-full max-w-sm text-slate-100 text-center border-red-500/40">
      <h2 className="font-display text-3xl font-bold text-red-300 mb-2">Du bist gestorben</h2>
      <p className="text-xs text-slate-300 mb-6">
        Deine Welt und Blöcke bleiben erhalten.
      </p>
      <div className="flex flex-col gap-2.5">
        <button type="button" onClick={onRespawn} className="game-btn game-btn-primary py-2.5 text-sm">
          Wiederbeleben
        </button>
        <button type="button" onClick={onMainMenu} className="game-btn py-2.5 text-sm">
          Hauptmenü
        </button>
      </div>
    </div>
  </div>
);
