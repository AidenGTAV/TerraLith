import React from 'react';
import {
  QUALITY_ORDER,
  WEATHER_DEFS,
  type GameSettings,
  type Language,
  type QualityPresetName,
  type WeatherId,
} from '../game/constants';
import { getQualityLabel, getUI, getWeatherLabel } from '../game/i18n';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
  weatherId?: WeatherId;
  weatherIntensity?: number;
  onChangeWeather?: (id: WeatherId, intensity: number) => void;
  onChangeWeatherIntensity?: (intensity: number) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
  weatherId,
  weatherIntensity,
  onChangeWeather,
  onChangeWeatherIntensity,
}) => {
  const lang = settings.language;
  const ui = getUI(lang);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-lg text-slate-100 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-2xl font-bold text-amber-100">{ui.settingsTitle}</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            {ui.close}
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Language Toggle */}
          <div>
            <div className="text-xs font-semibold text-slate-300 mb-1.5">{ui.languageSetting}</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChange({ ...settings, language: 'de' })}
                className={`game-btn py-2 text-xs ${lang === 'de' ? 'game-btn-primary' : ''}`}
              >
                {ui.langDe} (DE)
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...settings, language: 'en' })}
                className={`game-btn py-2 text-xs ${lang === 'en' ? 'game-btn-primary' : ''}`}
              >
                {ui.langEn} (EN)
              </button>
            </div>
          </div>

          {/* Quality Preset */}
          <div>
            <div className="text-xs font-semibold text-slate-300 mb-1.5">{ui.graphicsPreset} (F4)</div>
            <div className="grid grid-cols-4 gap-1.5">
              {QUALITY_ORDER.map((q: QualityPresetName) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onChange({ ...settings, quality: q })}
                  className={`game-btn py-2 text-xs ${settings.quality === q ? 'game-btn-primary' : ''}`}
                >
                  {getQualityLabel(q, lang)}
                </button>
              ))}
            </div>
          </div>

          {/* Render Distance */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1">
              <span>{ui.renderDistance}</span>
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
              <span>{ui.fovLabel}</span>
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
              <span>{ui.dayLengthLabel}</span>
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
              <span>{ui.exposureLabel}</span>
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
              <span>{ui.volumeLabel}</span>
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

          {/* In-Game Weather & Intensity (1–10) */}
          {weatherId && weatherIntensity !== undefined && onChangeWeather && onChangeWeatherIntensity && (
            <div className="border-t border-white/10 pt-3 space-y-3">
              <div>
                <div className="text-xs font-semibold text-slate-300 mb-1.5">{ui.weatherSetting}</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(Object.keys(WEATHER_DEFS) as WeatherId[]).map((wId) => (
                    <button
                      key={wId}
                      type="button"
                      onClick={() => onChangeWeather(wId, weatherIntensity)}
                      className={`game-btn py-1.5 px-2 text-[11px] truncate ${
                        weatherId === wId ? 'game-btn-primary' : ''
                      }`}
                    >
                      {getWeatherLabel(wId, lang)}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <div className="flex justify-between text-xs mb-1">
                  <span>{ui.weatherIntensityLabel}</span>
                  <span className="font-mono-tabular text-amber-300">
                    {ui.weatherStagePrefix} {weatherIntensity} / 10
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={weatherIntensity}
                  onChange={(e) => onChangeWeatherIntensity(Number(e.target.value))}
                  className="voxel-range w-full"
                />
              </label>
            </div>
          )}

          {/* Toggles */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => onChange({ ...settings, postProcessing: !settings.postProcessing })}
              className={`game-btn py-2 px-3 text-xs ${settings.postProcessing ? 'game-btn-primary' : ''}`}
            >
              Post-Processing: {settings.postProcessing ? (lang === 'en' ? 'On' : 'An') : (lang === 'en' ? 'Off' : 'Aus')}
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...settings, cameraShake: !settings.cameraShake })}
              className={`game-btn py-2 px-3 text-xs ${settings.cameraShake ? 'game-btn-primary' : ''}`}
            >
              {lang === 'en' ? 'Camera Bob' : 'Kamerawackeln'}:{' '}
              {settings.cameraShake ? (lang === 'en' ? 'On' : 'An') : (lang === 'en' ? 'Off' : 'Aus')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ControlsModal: React.FC<{ language: Language; onClose: () => void }> = ({ language, onClose }) => {
  const ui = getUI(language);
  const rows: Array<[string, string]> = [
    ['W A S D / Arrows', `${ui.ctrlMove} (2× W = ${ui.ctrlSprint})`],
    ['Space', ui.ctrlJump],
    ['Shift', ui.ctrlSneak],
    [language === 'en' ? 'Left Click' : 'Linke Maustaste', ui.ctrlMine],
    [language === 'en' ? 'Right Click' : 'Rechte Maustaste', ui.ctrlPlace],
    [language === 'en' ? 'Wheel / 1–9' : 'Mausrad / 1–9', ui.ctrlHotbar],
    ['E', ui.ctrlInventory],
    ['F5', ui.ctrlPerspective],
    ['Esc', ui.ctrlPause],
    ['M', language === 'en' ? 'Toggle Mute' : 'Audio Stummschalten'],
    ['F1', ui.ctrlHud],
    ['F2', ui.ctrlScreenshot],
    ['F3', ui.ctrlDebug],
    ['F4', ui.graphicsPreset],
    ['F6', language === 'en' ? 'AI Inspector & Blackboard' : 'KI-Inspektor & Blackboard'],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-md text-slate-100 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-bold text-amber-100">{ui.controlsTitle}</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            {ui.close}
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
  exportingHtml?: boolean;
  language: Language;
  onResume: () => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onExportHtml: () => void;
  onMainMenu: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  exportingHtml = false,
  language,
  onResume,
  onOpenSettings,
  onOpenControls,
  onExportHtml,
  onMainMenu,
}) => {
  const ui = getUI(language);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/65 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-sm text-slate-100 text-center">
        <h2 className="font-display text-2xl font-bold text-amber-100 mb-1">{ui.pauseTitle}</h2>
        <p className="text-xs text-slate-400 mb-5">{ui.pauseSubtitle}</p>
        <div className="flex flex-col gap-2.5">
          <button type="button" onClick={onResume} className="game-btn game-btn-primary py-2.5 text-sm">
            {ui.resume}
          </button>
          <button type="button" onClick={onOpenSettings} className="game-btn py-2.5 text-sm">
            {ui.settings}
          </button>
          <button type="button" onClick={onOpenControls} className="game-btn py-2.5 text-sm">
            {ui.controls}
          </button>
          <button
            type="button"
            disabled={exportingHtml}
            onClick={onExportHtml}
            className="game-btn py-2.5 text-sm text-amber-100"
          >
            {exportingHtml ? (language === 'en' ? 'Exporting HTML...' : 'Exportiere HTML...') : ui.exportHtml}
          </button>
          <button type="button" onClick={onMainMenu} className="game-btn py-2.5 text-sm mt-1">
            {ui.backToMenu}
          </button>
        </div>
      </div>
    </div>
  );
};

interface DeathModalProps {
  cause?: 'generic' | 'drowning' | 'cactus';
  language: Language;
  onRespawn: () => void;
  onMainMenu: () => void;
}

export const DeathModal: React.FC<DeathModalProps> = ({
  cause = 'generic',
  language,
  onRespawn,
  onMainMenu,
}) => {
  const ui = getUI(language);
  const title =
    cause === 'drowning'
      ? language === 'en'
        ? 'You Drowned'
        : 'Du bist ertrunken'
      : cause === 'cactus'
      ? language === 'en'
        ? 'Pricked to Death'
        : 'Vom Kaktus gestochen'
      : ui.deathTitle;
  const sub =
    cause === 'drowning'
      ? language === 'en'
        ? 'You ran out of oxygen underwater. Your world & blocks are safe.'
        : 'Dir ist unter Wasser die Luft ausgegangen. Deine Welt bleibt erhalten.'
      : cause === 'cactus'
      ? language === 'en'
        ? 'You walked into a spiky desert cactus. Your world & blocks remain safe.'
        : 'Ein stacheliger Wüstenkaktus hat dich zu oft gestochen. Deine Welt bleibt erhalten.'
      : ui.deathSubtitle;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-red-950/60 p-4">
      <div className="glass-panel rounded-xl p-7 w-full max-w-sm text-slate-100 text-center border-red-500/40">
        <h2 className="font-display text-3xl font-bold text-red-300 mb-2">{title}</h2>
        <p className="text-xs text-slate-300 mb-6">{sub}</p>
        <div className="flex flex-col gap-2.5">
          <button type="button" onClick={onRespawn} className="game-btn game-btn-primary py-2.5 text-sm">
            {ui.respawn}
          </button>
          <button type="button" onClick={onMainMenu} className="game-btn py-2.5 text-sm">
            {ui.backToMenu}
          </button>
        </div>
      </div>
    </div>
  );
};
