import React, { useEffect, useState } from 'react';
import {
  DEFAULT_KEY_BINDINGS,
  QUALITY_ORDER,
  type GameSettings,
  type KeyAction,
  type KeyBindings,
  type Language,
  type PlayerRole,
  type QualityPresetName,
} from '../game/constants';
import { getQualityLabel, getUI } from '../game/i18n';
import { formatKeyCode, KEY_ACTION_ORDER, rebindAction } from '../game/keybindings';
import { AudioSettingsTab } from './AudioSettingsTab';

interface SettingsModalProps {
  settings: GameSettings;
  initialTab?: 'general' | 'audio' | 'keybindings';
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  initialTab = 'general',
  onChange,
  onClose,
}) => {
  const lang = settings.language;
  const ui = getUI(lang);
  const [tab, setTab] = useState<'general' | 'audio' | 'keybindings'>(initialTab);
  const [capturingAction, setCapturingAction] = useState<KeyAction | null>(null);
  const [rebindNotice, setRebindNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        setCapturingAction(null);
        setRebindNotice(ui.keybindingsReservedEsc);
        return;
      }
      const res = rebindAction(settings.keyBindings, capturingAction, e.code);
      if (res.rejected) {
        setCapturingAction(null);
        setRebindNotice(ui.keybindingsReservedEsc);
        return;
      }
      onChange({ ...settings, keyBindings: res.bindings });
      setCapturingAction(null);
      if (res.swappedWith) {
        setRebindNotice(`${ui.keybindingsSwappedPrefix} ${ui.keyActionLabels[res.swappedWith]}`);
      } else {
        setRebindNotice(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingAction, settings, onChange, ui]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-lg text-slate-100 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-bold text-amber-100">{ui.settingsTitle}</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            {ui.close}
          </button>
        </div>

        {/* Settings Tab Switcher */}
        <div
          role="tablist"
          aria-label={ui.settingsTitle}
          className="grid grid-cols-3 gap-1.5 mb-4 p-1 rounded-lg bg-[#0b1017]/80 border border-white/10"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'general'}
            onClick={() => {
              setCapturingAction(null);
              setTab('general');
            }}
            className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'general'
                ? 'bg-amber-600/90 text-amber-50'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {ui.settingsTabGeneral}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'audio'}
            onClick={() => {
              setCapturingAction(null);
              setTab('audio');
            }}
            className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'audio'
                ? 'bg-amber-600/90 text-amber-50'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {ui.settingsTabAudio}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'keybindings'}
            onClick={() => {
              setCapturingAction(null);
              setTab('keybindings');
            }}
            className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'keybindings'
                ? 'bg-amber-600/90 text-amber-50'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {ui.settingsTabKeybindings}
          </button>
        </div>

        {tab === 'general' && (
          <div className="space-y-4 text-sm overflow-y-auto voxel-scroll pr-1">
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
            <div className="text-xs font-semibold text-slate-300 mb-1.5">
              {ui.graphicsPreset} ({formatKeyCode(settings.keyBindings.cycleQuality, lang)})
            </div>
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

          {/* Master Volume + Audio Mixer Shortcut */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="general-slider-master">{ui.volumeLabel}</label>
              <div className="flex items-center gap-2.5">
                <span className="font-mono-tabular text-amber-300">{Math.round(settings.masterVolume * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setTab('audio')}
                  className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                >
                  {ui.audioOpenMixerBtn}
                </button>
              </div>
            </div>
            <input
              id="general-slider-master"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.masterVolume}
              onChange={(e) => onChange({ ...settings, masterVolume: Number(e.target.value) })}
              className="voxel-range w-full"
            />
          </div>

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
        )}

        {tab === 'audio' && <AudioSettingsTab settings={settings} onChange={onChange} />}

        {tab === 'keybindings' && (
          <div className="flex flex-col min-h-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <p className="text-[11px] text-slate-300">{ui.keybindingsHint}</p>
              <button
                type="button"
                onClick={() => {
                  setCapturingAction(null);
                  setRebindNotice(null);
                  onChange({ ...settings, keyBindings: { ...DEFAULT_KEY_BINDINGS } });
                }}
                className="game-btn px-2.5 py-1 text-[11px] whitespace-nowrap"
              >
                {ui.keybindingsResetBtn}
              </button>
            </div>

            {rebindNotice && (
              <div className="mb-2.5 px-3 py-1.5 rounded-lg bg-amber-950/60 border border-amber-400/35 text-[11px] text-amber-200">
                {rebindNotice}
              </div>
            )}

            <div className="divide-y divide-white/10 overflow-y-auto pr-1 text-xs flex-1">
              {KEY_ACTION_ORDER.map((action) => {
                const isListening = capturingAction === action;
                const code = settings.keyBindings[action];
                return (
                  <div key={action} className="py-2 flex items-center justify-between gap-3">
                    <span className="text-slate-200">{ui.keyActionLabels[action]}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRebindNotice(null);
                        setCapturingAction(isListening ? null : action);
                      }}
                      className={`min-w-[108px] px-3 py-1.5 rounded-md font-mono-tabular text-xs font-semibold transition-all cursor-pointer border ${
                        isListening
                          ? 'bg-amber-500/30 border-amber-300 text-amber-100 animate-pulse'
                          : 'bg-[#0b1017]/90 border-white/15 hover:border-amber-400/60 text-amber-200'
                      }`}
                    >
                      {isListening ? ui.keybindingsPressKey : formatKeyCode(code, lang)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const ControlsModal: React.FC<{
  language: Language;
  keyBindings: KeyBindings;
  onOpenKeybindings?: () => void;
  onClose: () => void;
}> = ({ language, keyBindings, onOpenKeybindings, onClose }) => {
  const ui = getUI(language);
  const k = (action: KeyAction) => formatKeyCode(keyBindings[action], language);
  const moveKeys = `${k('moveForward')} ${k('moveLeft')} ${k('moveBackward')} ${k('moveRight')}`;
  const rows: Array<[string, string]> = [
    [moveKeys, ui.ctrlMove],
    [k('sprint'), `${ui.ctrlSprint} (${language === 'en' ? 'or' : 'oder'} 2× ${k('moveForward')})`],
    [k('sneak'), ui.ctrlSneak],
    [k('jump'), ui.ctrlJump],
    [language === 'en' ? 'Left Click' : 'Linke Maustaste', ui.ctrlMine],
    [language === 'en' ? 'Right Click' : 'Rechte Maustaste', ui.ctrlPlace],
    [language === 'en' ? 'Wheel / 1–9' : 'Mausrad / 1–9', ui.ctrlHotbar],
    [k('inventory'), ui.ctrlInventory],
    [
      `${k('dropItem')} / ${language === 'en' ? 'Ctrl' : 'Strg'}+${k('dropItem')}`,
      language === 'en' ? 'Drop 1 item / whole stack' : '1 Item / ganzen Stapel fallen lassen',
    ],
    [`${k('openChat')} / /`, ui.ctrlChat],
    [k('togglePerspective'), ui.ctrlPerspective],
    ['Esc', ui.ctrlPause],
    [k('toggleMute'), ui.keyActionLabels.toggleMute],
    [k('toggleHud'), ui.ctrlHud],
    [k('screenshot'), ui.ctrlScreenshot],
    [k('toggleDebug'), ui.ctrlDebug],
    [k('cycleQuality'), ui.graphicsPreset],
    [k('toggleAiDebug'), ui.keyActionLabels.toggleAiDebug],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="glass-panel rounded-xl p-6 w-full max-w-md text-slate-100 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-bold text-amber-100">{ui.controlsTitle}</h2>
          <button type="button" onClick={onClose} className="game-btn px-3 py-1.5 text-xs">
            {ui.close}
          </button>
        </div>
        <div className="divide-y divide-white/10 text-xs overflow-y-auto pr-1 flex-1">
          {rows.map(([key, desc]) => (
            <div key={`${key}-${desc}`} className="py-2 flex items-center justify-between gap-3">
              <span className="font-mono-tabular text-amber-300 font-semibold">{key}</span>
              <span className="text-slate-300 text-right">{desc}</span>
            </div>
          ))}
        </div>
        {onOpenKeybindings && (
          <button
            type="button"
            onClick={onOpenKeybindings}
            className="game-btn game-btn-primary w-full py-2 px-3 text-xs font-semibold mt-4"
          >
            {ui.openKeybindingsBtn}
          </button>
        )}
      </div>
    </div>
  );
};

interface PauseModalProps {
  worldName?: string;
  worldSeed?: string;
  role?: PlayerRole;
  exportingHtml?: boolean;
  language: Language;
  onChangeRole?: (role: PlayerRole) => void;
  onResume: () => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onExportHtml: () => void;
  onMainMenu: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  worldName,
  worldSeed,
  role = 'player',
  exportingHtml = false,
  language,
  onChangeRole,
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
        {worldName && (
          <div className="text-xs text-amber-200/90 font-medium mb-1">
            {worldName}
            {worldSeed && (
              <span className="text-slate-400 font-mono-tabular"> · {ui.worldSeedLabel}: {worldSeed}</span>
            )}
          </div>
        )}
        <p className="text-xs text-slate-400 mb-4">{ui.pauseSubtitle}</p>

        {onChangeRole && (
          <div className="mb-4 text-left">
            <div className="text-[11px] font-semibold text-slate-300 mb-1.5 text-center">
              {ui.pauseRoleLabel}
            </div>
            <div
              role="group"
              aria-label={ui.pauseRoleLabel}
              className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#0b1017]/80 border border-white/10"
            >
              <button
                type="button"
                aria-pressed={role === 'player'}
                onClick={() => onChangeRole('player')}
                className={`py-1.5 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  role === 'player'
                    ? 'bg-slate-700/90 text-slate-50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {ui.rolePlayer}
              </button>
              <button
                type="button"
                aria-pressed={role === 'admin'}
                onClick={() => onChangeRole('admin')}
                className={`py-1.5 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  role === 'admin'
                    ? 'bg-amber-600/90 text-amber-50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {ui.roleAdmin}
              </button>
            </div>
          </div>
        )}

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
