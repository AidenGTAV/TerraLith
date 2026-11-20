import React from 'react';
import { DEFAULT_KEY_BINDINGS, type KeyBindings, type Language } from '../game/constants';
import { getUI } from '../game/i18n';
import { formatMainMenuControlsHint } from '../game/keybindings';
import { formatSaveTimestamp, type WorldRecord } from '../game/storage';
import { TerraLithEmblem } from './HudIcons';

interface MainMenuProps {
  worlds: WorldRecord[];
  exportingHtml?: boolean;
  language: Language;
  keyBindings?: KeyBindings;
  onChangeLanguage: (lang: Language) => void;
  onContinueLatest: () => void;
  onOpenWorlds: () => void;
  onOpenCreateWorld: () => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onExportHtml: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  worlds,
  exportingHtml = false,
  language,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onChangeLanguage,
  onContinueLatest,
  onOpenWorlds,
  onOpenCreateWorld,
  onOpenSettings,
  onOpenControls,
  onExportHtml,
}) => {
  const ui = getUI(language);
  const latestWorld = worlds[0] ?? null;
  const controlsHint = formatMainMenuControlsHint(keyBindings, language);

  return (
    <main className="fixed inset-0 z-30 flex items-center justify-center p-6 pointer-events-auto bg-gradient-to-b from-slate-950/35 via-slate-950/20 to-slate-950/75">
      <section className="glass-panel w-full max-w-md rounded-xl p-7 text-slate-100 relative">
        {/* DE / EN Language Switcher (Top-Right) */}
        <div
          role="group"
          aria-label={ui.languageSetting}
          className="flex justify-end mb-2"
        >
          <div className="inline-flex rounded-lg bg-[#0b1017]/90 p-0.5 border border-white/15">
            <button
              type="button"
              onClick={() => onChangeLanguage('de')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                language === 'de'
                  ? 'bg-amber-600/90 text-amber-50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              DE · Deutsch
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                language === 'en'
                  ? 'bg-amber-600/90 text-amber-50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              EN · English
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center text-center mb-6">
          <TerraLithEmblem />
          <h1 className="font-display text-4xl font-bold tracking-wider text-amber-100 mt-3">
            TerraLith
          </h1>
          <p className="text-xs uppercase tracking-[0.2em] text-amber-400/90 mt-1 font-medium">
            {ui.subtitle}
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {latestWorld && (
            <button
              type="button"
              onClick={onContinueLatest}
              className="game-btn game-btn-primary w-full py-3 px-4 flex-col items-center gap-0.5"
            >
              <span className="text-base font-bold truncate max-w-full">
                {ui.continueWorld}: {latestWorld.name}
              </span>
              <span className="text-[11px] font-normal text-amber-100/80 font-mono-tabular">
                {latestWorld.mode === 'creative' ? ui.modeCreativeShort : ui.modeSurvivalShort} ·{' '}
                {ui.worldSeedLabel}: {latestWorld.seedInput} ·{' '}
                {formatSaveTimestamp(latestWorld.updatedAt, language)}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCreateWorld}
            className={`game-btn w-full py-3 px-4 text-base font-semibold ${!latestWorld ? 'game-btn-primary' : ''}`}
          >
            + {ui.createWorldButton}
          </button>

          <button
            type="button"
            onClick={onOpenWorlds}
            className="game-btn w-full py-2.5 px-4 text-sm flex items-center justify-center gap-2"
          >
            <span>{ui.worldsMenuButton}</span>
            {worlds.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[11px] font-mono-tabular bg-amber-500/20 text-amber-200 border border-amber-400/25">
                {worlds.length}
              </span>
            )}
          </button>

          <div className="grid grid-cols-2 gap-2.5 mt-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="game-btn py-2.5 px-3 text-sm"
            >
              {ui.settings}
            </button>
            <button
              type="button"
              onClick={onOpenControls}
              className="game-btn py-2.5 px-3 text-sm"
            >
              {ui.controls}
            </button>
          </div>

          <button
            type="button"
            disabled={exportingHtml}
            onClick={onExportHtml}
            className="game-btn w-full py-2 px-3 text-xs text-slate-200 mt-1"
          >
            {exportingHtml ? (language === 'en' ? 'Exporting HTML...' : 'Exportiere HTML...') : ui.exportHtml}
          </button>
        </div>

        <p className="text-[11px] text-slate-400 text-center mt-5">{controlsHint}</p>
      </section>
    </main>
  );
};
