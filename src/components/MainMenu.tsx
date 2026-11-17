import React, { useState } from 'react';
import { formatSaveTimestamp, type SaveGameData } from '../game/storage';
import { TerraLithEmblem } from './HudIcons';

interface MainMenuProps {
  existingSave: SaveGameData | null;
  onContinue: () => void;
  onStartNew: (mode: 'creative' | 'survival') => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onDeleteSave: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  existingSave,
  onContinue,
  onStartNew,
  onOpenSettings,
  onOpenControls,
  onDeleteSave,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <main className="fixed inset-0 z-30 flex items-center justify-center p-6 pointer-events-auto bg-gradient-to-b from-slate-950/35 via-slate-950/20 to-slate-950/75">
      <section className="glass-panel w-full max-w-md rounded-xl p-7 text-slate-100">
        <div className="flex flex-col items-center text-center mb-6">
          <TerraLithEmblem />
          <h1 className="font-display text-4xl font-bold tracking-wider text-amber-100 mt-3">
            TerraLith
          </h1>
          <p className="text-xs uppercase tracking-[0.22em] text-amber-400/90 mt-1 font-medium">
            Prozedurale Voxel-Welt &amp; Adaptive KI
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {existingSave && (
            <button
              type="button"
              onClick={onContinue}
              className="game-btn game-btn-primary w-full py-3 px-4 flex-col items-center gap-0.5"
            >
              <span className="text-base font-bold">Weiter spielen</span>
              <span className="text-[11px] font-normal text-amber-100/80 font-mono-tabular">
                {existingSave.mode === 'creative' ? 'Creative' : 'Survival'} · {formatSaveTimestamp(existingSave.savedAt)}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onStartNew('survival')}
            className={`game-btn w-full py-3 px-4 text-base ${!existingSave ? 'game-btn-primary' : ''}`}
          >
            Survival
          </button>

          <button
            type="button"
            onClick={() => onStartNew('creative')}
            className="game-btn w-full py-2.5 px-4 text-sm"
          >
            Creative
          </button>

          <div className="grid grid-cols-2 gap-2.5 mt-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="game-btn py-2.5 px-3 text-sm"
            >
              Einstellungen
            </button>
            <button
              type="button"
              onClick={onOpenControls}
              className="game-btn py-2.5 px-3 text-sm"
            >
              Steuerung
            </button>
          </div>

          {existingSave && !confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="game-btn game-btn-danger w-full py-2 px-3 text-xs mt-1"
            >
              Spielstand löschen
            </button>
          )}

          {existingSave && confirmDelete && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/60 p-3 mt-1 text-center">
              <p className="text-xs text-red-100 mb-2.5">
                Gespeicherte Welt und Inventar unwiderruflich löschen?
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
                  Ja, löschen
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="game-btn py-1.5 px-3 text-xs"
                >
                  Abbrechen
                </button>
              </div>
            </div>
          )}

          <a
            href="/TerraVox.html"
            download="TerraVox.html"
            className="game-btn w-full py-2 px-3 text-xs text-slate-300 mt-1"
          >
            Standalone-HTML herunterladen
          </a>
        </div>

        <p className="text-[11px] text-slate-400 text-center mt-5">
          Klicke in die Welt für Maus-Steuerung · E Inventar · F3 Debug · F6 KI-Inspektor
        </p>
      </section>
    </main>
  );
};
