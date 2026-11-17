import React, { useState } from 'react';
import type { Language } from '../game/constants';
import { getUI } from '../game/i18n';
import { formatSaveTimestamp, type SaveGameData } from '../game/storage';
import { TerraLithEmblem } from './HudIcons';

interface MainMenuProps {
  existingSave: SaveGameData | null;
  exportingHtml?: boolean;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  onContinue: () => void;
  onStartNew: (mode: 'creative' | 'survival') => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onDeleteSave: () => void;
  onExportHtml: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  existingSave,
  exportingHtml = false,
  language,
  onChangeLanguage,
  onContinue,
  onStartNew,
  onOpenSettings,
  onOpenControls,
  onDeleteSave,
  onExportHtml,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ui = getUI(language);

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
          {existingSave && (
            <button
              type="button"
              onClick={onContinue}
              className="game-btn game-btn-primary w-full py-3 px-4 flex-col items-center gap-0.5"
            >
              <span className="text-base font-bold">{ui.continueWorld}</span>
              <span className="text-[11px] font-normal text-amber-100/80 font-mono-tabular">
                {existingSave.mode === 'creative' ? ui.modeCreativeShort : ui.modeSurvivalShort} ·{' '}
                {formatSaveTimestamp(existingSave.savedAt, language)}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onStartNew('survival')}
            className={`game-btn w-full py-3 px-4 text-base ${!existingSave ? 'game-btn-primary' : ''}`}
          >
            {ui.modeSurvival}
          </button>

          <button
            type="button"
            onClick={() => onStartNew('creative')}
            className="game-btn w-full py-2.5 px-4 text-sm"
          >
            {ui.modeCreative}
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

          {existingSave && !confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="game-btn game-btn-danger w-full py-2 px-3 text-xs mt-1"
            >
              {ui.deleteSave}
            </button>
          )}

          {existingSave && confirmDelete && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/60 p-3 mt-1 text-center">
              <p className="text-xs text-red-100 mb-2.5">
                {language === 'en'
                  ? 'Permanently delete saved world and inventory?'
                  : 'Gespeicherte Welt und Inventar unwiderruflich löschen?'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteSave();
                    setConfirmDelete(false);
                  }}
                  className="game-btn game-btn-danger py-1.5 px-3 text-xs"
                >
                  {language === 'en' ? 'Yes, delete' : 'Ja, löschen'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="game-btn py-1.5 px-3 text-xs"
                >
                  {language === 'en' ? 'Cancel' : 'Abbrechen'}
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={exportingHtml}
            onClick={onExportHtml}
            className="game-btn w-full py-2 px-3 text-xs text-slate-200 mt-1"
          >
            {exportingHtml ? (language === 'en' ? 'Exporting HTML...' : 'Exportiere HTML...') : ui.exportHtml}
          </button>
        </div>

        <p className="text-[11px] text-slate-400 text-center mt-5">{ui.controlsShort}</p>
      </section>
    </main>
  );
};
