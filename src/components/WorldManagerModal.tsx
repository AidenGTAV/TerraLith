import React, { useMemo, useRef, useState } from 'react';
import { getDefaultRoleForMode, type GameMode, type Language, type PlayerRole } from '../game/constants';
import { getUI } from '../game/i18n';
import {
  formatSaveTimestamp,
  generateRandomSeedString,
  parseWorldSeed,
  type WorldRecord,
} from '../game/storage';

export type WorldManagerInitialView = 'list' | 'create';

interface WorldManagerModalProps {
  worlds: WorldRecord[];
  language: Language;
  initialView?: WorldManagerInitialView;
  onPlayWorld: (world: WorldRecord) => void;
  onCreateWorld: (params: { name: string; seedInput: string; mode: GameMode; role: PlayerRole }) => void;
  onEditWorld: (worldId: string, patch: { name: string; mode: GameMode; role: PlayerRole }) => void;
  onDeleteWorld: (worldId: string) => void;
  onExportWorldJson?: (world: WorldRecord) => void;
  onImportWorldJson?: (file: File) => Promise<{ ok: boolean; error?: string }>;
  onCopySeed?: (seedText: string) => void;
  onClose: () => void;
}

export const WorldManagerModal: React.FC<WorldManagerModalProps> = ({
  worlds,
  language,
  initialView = 'list',
  onPlayWorld,
  onCreateWorld,
  onEditWorld,
  onDeleteWorld,
  onExportWorldJson,
  onImportWorldJson,
  onCopySeed,
  onClose,
}) => {
  const ui = getUI(language);

  const [view, setView] = useState<'list' | 'create' | 'edit'>(initialView);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importingJson, setImportingJson] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Create form state
  const [createName, setCreateName] = useState('');
  const [createSeed, setCreateSeed] = useState(() => generateRandomSeedString());
  const [createMode, setCreateMode] = useState<GameMode>('survival');
  const [createRole, setCreateRole] = useState<PlayerRole>('player');
  const [createRoleTouched, setCreateRoleTouched] = useState(false);
  const [createAttempted, setCreateAttempted] = useState(false);

  // Edit form state
  const [editingWorld, setEditingWorld] = useState<WorldRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editMode, setEditMode] = useState<GameMode>('survival');
  const [editRole, setEditRole] = useState<PlayerRole>('player');

  const parsedCreateSeed = useMemo(() => {
    if (!createSeed.trim()) return null;
    return parseWorldSeed(createSeed);
  }, [createSeed]);

  const isCreateValid = createName.trim().length > 0 && createSeed.trim().length > 0;
  const isEditValid = editName.trim().length > 0;

  const openCreateForm = (prefillSeed?: string) => {
    setCreateName('');
    setCreateSeed(prefillSeed ?? generateRandomSeedString());
    setCreateMode('survival');
    setCreateRole('player');
    setCreateRoleTouched(false);
    setCreateAttempted(false);
    setConfirmDeleteId(null);
    setView('create');
  };

  const openEditForm = (world: WorldRecord) => {
    setEditingWorld(world);
    setEditName(world.name);
    setEditMode(world.mode);
    setEditRole(world.role ?? getDefaultRoleForMode(world.mode));
    setConfirmDeleteId(null);
    setView('edit');
  };

  const handleSelectCreateMode = (mode: GameMode) => {
    setCreateMode(mode);
    if (!createRoleTouched) {
      setCreateRole(getDefaultRoleForMode(mode));
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateAttempted(true);
    if (!isCreateValid) return;
    onCreateWorld({
      name: createName.trim(),
      seedInput: createSeed.trim(),
      mode: createMode,
      role: createRole,
    });
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWorld || !isEditValid) return;
    onEditWorld(editingWorld.id, {
      name: editName.trim(),
      mode: editMode,
      role: editRole,
    });
    setEditingWorld(null);
    setView('list');
  };

  const handleCopy = (seedText: string) => {
    try {
      navigator.clipboard?.writeText(seedText);
    } catch {
      // ignore clipboard errors in restricted environments
    }
    onCopySeed?.(seedText);
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportWorldJson) return;
    setImportError(null);
    setImportingJson(true);
    try {
      const res = await onImportWorldJson(file);
      if (!res.ok) {
        setImportError(
          res.error ??
            (language === 'en' ? 'Invalid world JSON file.' : 'Ungültige Welt-JSON-Datei.')
        );
      }
    } finally {
      setImportingJson(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 pointer-events-auto">
      <div className="glass-panel rounded-xl p-6 w-full max-w-3xl text-slate-100 max-h-[90vh] flex flex-col">
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          aria-label={ui.worldImportJsonBtn}
          data-testid="world-import-json-input"
          className="hidden"
          onChange={handleImportFileChange}
        />
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-bold text-amber-100">
              {view === 'list'
                ? ui.worldsTitle
                : view === 'create'
                ? ui.createWorldTitle
                : ui.editWorldTitle}
            </h2>
            {view === 'list' && (
              <span className="px-2 py-0.5 rounded-full text-xs font-mono-tabular bg-amber-500/20 text-amber-200 border border-amber-400/25">
                {worlds.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {view === 'list' && onImportWorldJson && (
              <button
                type="button"
                disabled={importingJson}
                onClick={() => {
                  setImportError(null);
                  importInputRef.current?.click();
                }}
                className="game-btn px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                {ui.worldImportJsonBtn}
              </button>
            )}
            {view === 'list' && (
              <button
                type="button"
                onClick={() => openCreateForm()}
                className="game-btn game-btn-primary px-3.5 py-1.5 text-xs font-semibold"
              >
                + {ui.createWorldButton}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (view === 'list' || (view === 'create' && initialView === 'create' && worlds.length === 0)) {
                  onClose();
                } else {
                  setView('list');
                  setEditingWorld(null);
                }
              }}
              className="game-btn px-3 py-1.5 text-xs"
            >
              {view === 'list' ? ui.close : ui.worldCancelBtn}
            </button>
          </div>
        </div>

        {/* LIST VIEW */}
        {view === 'list' && (
          <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 min-h-[220px]">
            {importError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-950/55 px-3.5 py-2 text-xs text-rose-200 flex items-center justify-between gap-2"
              >
                <span>{importError}</span>
                <button
                  type="button"
                  onClick={() => setImportError(null)}
                  className="text-rose-200/80 hover:text-white text-xs px-1 cursor-pointer"
                  aria-label={ui.close}
                >
                  ✕
                </button>
              </div>
            )}

            {worlds.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-slate-900/55 p-8 text-center flex flex-col items-center justify-center gap-3">
                <div className="text-lg font-display font-semibold text-amber-100">
                  {ui.worldsEmptyTitle}
                </div>
                <p className="text-xs text-slate-300 max-w-sm">{ui.worldsEmptyDesc}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => openCreateForm()}
                    className="game-btn game-btn-primary px-5 py-2.5 text-sm font-semibold"
                  >
                    + {ui.createWorldButton}
                  </button>
                  {onImportWorldJson && (
                    <button
                      type="button"
                      disabled={importingJson}
                      onClick={() => {
                        setImportError(null);
                        importInputRef.current?.click();
                      }}
                      className="game-btn px-4 py-2.5 text-sm font-medium"
                    >
                      {ui.worldImportJsonBtn}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              worlds.map((world) => {
                const isConfirming = confirmDeleteId === world.id;
                const isCreative = world.mode === 'creative';
                const showNumericHint = world.seedInput !== String(world.seed);
                const thumbSrc = world.thumbnail ?? world.save?.thumbnail;

                return (
                  <div
                    key={world.id}
                    className="rounded-xl border border-white/12 bg-slate-900/65 hover:bg-slate-900/80 transition-colors p-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      {/* 16:9 World Preview Thumbnail */}
                      <div className="relative w-full sm:w-32 h-24 sm:h-[72px] shrink-0 rounded-lg overflow-hidden border border-white/12 bg-slate-950/85">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={`${ui.worldThumbAlt}: ${world.name}`}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div
                            className={`w-full h-full flex flex-col items-center justify-center gap-1 px-2 text-center ${
                              isCreative
                                ? 'bg-gradient-to-br from-amber-950/75 via-slate-900 to-slate-950'
                                : 'bg-gradient-to-br from-emerald-950/75 via-slate-900 to-slate-950'
                            }`}
                          >
                            <svg
                              width="24"
                              height="16"
                              viewBox="0 0 24 16"
                              fill="none"
                              aria-hidden="true"
                              className="opacity-65"
                            >
                              <path
                                d="M1 14L7.5 6L12.5 11.5L16.5 7.5L23 14H1Z"
                                fill={isCreative ? '#fbbf24' : '#34d399'}
                                fillOpacity="0.45"
                              />
                              <circle cx="18.5" cy="4" r="2" fill="#fde68a" fillOpacity="0.6" />
                            </svg>
                            <span className="text-[10px] text-slate-400 leading-tight">
                              {ui.worldNoPreview}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* World Metadata */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display text-base font-bold text-amber-50 truncate">
                            {world.name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              isCreative
                                ? 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                                : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                            }`}
                          >
                            {isCreative ? ui.modeCreativeShort : ui.modeSurvivalShort}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-300/90 font-mono-tabular">
                          <span>
                            {ui.worldSeedLabel}: <span className="text-amber-200/95">{world.seedInput}</span>
                            {showNumericHint && (
                              <span className="text-slate-400"> ({world.seed})</span>
                            )}
                          </span>
                          <span aria-hidden="true" className="text-slate-500">·</span>
                          <span className={world.role === 'admin' ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
                            {world.role === 'admin' ? ui.roleAdminShort : ui.rolePlayerShort}
                          </span>
                          <span aria-hidden="true" className="text-slate-500">·</span>
                          <span className="text-slate-400">
                            {ui.savedOn} {formatSaveTimestamp(world.updatedAt, language)}
                          </span>
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0">
                        <button
                          type="button"
                          onClick={() => onPlayWorld(world)}
                          className="game-btn game-btn-primary px-3.5 py-1.5 text-xs font-semibold"
                        >
                          {ui.worldPlayBtn}
                        </button>
                        {onExportWorldJson && (
                          <button
                            type="button"
                            onClick={() => onExportWorldJson(world)}
                            aria-label={`${ui.worldExportJsonBtn}: ${world.name}`}
                            title={ui.worldExportJsonBtn}
                            className="game-btn px-2.5 py-1.5 text-xs font-mono-tabular"
                          >
                            {ui.worldExportJsonBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditForm(world)}
                          className="game-btn px-3 py-1.5 text-xs"
                        >
                          {ui.worldEditBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(isConfirming ? null : world.id)}
                          className="game-btn game-btn-danger px-2.5 py-1.5 text-xs"
                        >
                          {ui.worldDeleteBtn}
                        </button>
                      </div>
                    </div>

                    {isConfirming && (
                      <div className="mt-3 pt-2.5 border-t border-red-500/30 flex flex-wrap items-center justify-between gap-2 bg-red-950/40 rounded-lg px-3 py-2">
                        <span className="text-xs text-red-100">{ui.worldDeleteConfirm}</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteWorld(world.id);
                              setConfirmDeleteId(null);
                            }}
                            className="game-btn game-btn-danger px-3 py-1 text-xs font-semibold"
                          >
                            {ui.worldDeleteYes}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="game-btn px-3 py-1 text-xs"
                          >
                            {ui.worldCancelBtn}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* CREATE WORLD FORM */}
        {view === 'create' && (
          <form onSubmit={handleCreateSubmit} className="space-y-4 overflow-y-auto pr-1">
            {/* World Name */}
            <label className="block">
              <div className="text-xs font-semibold text-amber-100 mb-1.5">
                {ui.worldNameLabel} <span className="text-amber-400">*</span>
              </div>
              <input
                type="text"
                autoFocus
                maxLength={48}
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder={ui.worldNamePlaceholder}
                className="w-full rounded-lg bg-[#0b1017]/90 border border-white/15 focus:border-amber-400/70 focus:outline-none px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500"
              />
            </label>

            {/* Seed Field */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="world-create-seed" className="text-xs font-semibold text-amber-100">
                  {ui.worldSeedLabel} <span className="text-amber-400">*</span>
                </label>
                {parsedCreateSeed && parsedCreateSeed.seedInput !== String(parsedCreateSeed.seed) && (
                  <span className="text-[11px] font-mono-tabular text-slate-400">
                    {ui.worldSeedPreviewLabel} <span className="text-amber-200">{parsedCreateSeed.seed}</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="world-create-seed"
                  type="text"
                  maxLength={48}
                  value={createSeed}
                  onChange={(e) => setCreateSeed(e.target.value)}
                  placeholder={ui.worldSeedPlaceholder}
                  className="flex-1 rounded-lg bg-[#0b1017]/90 border border-white/15 focus:border-amber-400/70 focus:outline-none px-3.5 py-2.5 text-sm font-mono-tabular text-slate-100 placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setCreateSeed(generateRandomSeedString())}
                  className="game-btn px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap"
                >
                  🎲 {ui.worldSeedRandomBtn}
                </button>
              </div>
            </div>

            {/* Game Mode Selector */}
            <div>
              <div className="text-xs font-semibold text-amber-100 mb-1.5">{ui.modeLabel}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSelectCreateMode('survival')}
                  className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
                    createMode === 'survival'
                      ? 'bg-emerald-950/60 border-emerald-400/75 shadow-[0_0_0_1px_rgba(52,211,153,0.35)]'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-display font-bold text-sm text-emerald-100">
                      {ui.modeSurvival}
                    </span>
                    {createMode === 'survival' && (
                      <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 font-semibold">
                        ✓
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{ui.modeSurvivalDesc}</p>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectCreateMode('creative')}
                  className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer ${
                    createMode === 'creative'
                      ? 'bg-amber-950/55 border-amber-400/75 shadow-[0_0_0_1px_rgba(251,191,36,0.35)]'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-display font-bold text-sm text-amber-100">
                      {ui.modeCreative}
                    </span>
                    {createMode === 'creative' && (
                      <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 font-semibold">
                        ✓
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{ui.modeCreativeDesc}</p>
                </button>
              </div>
            </div>

            {/* Permission / Role Selector */}
            <div>
              <div className="text-xs font-semibold text-amber-100 mb-1.5">{ui.roleLabel}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreateRole('player');
                    setCreateRoleTouched(true);
                  }}
                  aria-pressed={createRole === 'player'}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    createRole === 'player'
                      ? 'bg-slate-800/80 border-slate-300/65'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-semibold text-xs text-slate-100">{ui.rolePlayer}</span>
                    {createRole === 'player' && <span className="text-[11px] text-slate-200">✓</span>}
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">{ui.rolePlayerDesc}</p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateRole('admin');
                    setCreateRoleTouched(true);
                  }}
                  aria-pressed={createRole === 'admin'}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    createRole === 'admin'
                      ? 'bg-amber-950/55 border-amber-400/75'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-semibold text-xs text-amber-200">{ui.roleAdmin}</span>
                    {createRole === 'admin' && <span className="text-[11px] text-amber-300">✓</span>}
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">{ui.roleAdminDesc}</p>
                </button>
              </div>
            </div>

            {createAttempted && !isCreateValid && (
              <p className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/35 rounded-lg px-3 py-2">
                {ui.worldValidationHint}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => (worlds.length > 0 ? setView('list') : onClose())}
                className="game-btn px-4 py-2 text-xs"
              >
                {ui.worldCancelBtn}
              </button>
              <button
                type="submit"
                disabled={!isCreateValid}
                className="game-btn game-btn-primary px-5 py-2 text-sm font-bold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {ui.worldCreateSubmit}
              </button>
            </div>
          </form>
        )}

        {/* EDIT WORLD FORM */}
        {view === 'edit' && editingWorld && (
          <form onSubmit={handleEditSubmit} className="space-y-4 overflow-y-auto pr-1">
            {/* Editable World Name */}
            <label className="block">
              <div className="text-xs font-semibold text-amber-100 mb-1.5">
                {ui.worldNameLabel} <span className="text-amber-400">*</span>
              </div>
              <input
                type="text"
                autoFocus
                maxLength={48}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder={ui.worldNamePlaceholder}
                className="w-full rounded-lg bg-[#0b1017]/90 border border-white/15 focus:border-amber-400/70 focus:outline-none px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500"
              />
            </label>

            {/* Editable Game Mode */}
            <div>
              <div className="text-xs font-semibold text-amber-100 mb-1.5">{ui.modeLabel}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditMode('survival')}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    editMode === 'survival'
                      ? 'bg-emerald-950/60 border-emerald-400/75'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="font-display font-bold text-sm text-emerald-100">
                    {ui.modeSurvival}
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">{ui.modeSurvivalDesc}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setEditMode('creative')}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    editMode === 'creative'
                      ? 'bg-amber-950/55 border-amber-400/75'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="font-display font-bold text-sm text-amber-100">
                    {ui.modeCreative}
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">{ui.modeCreativeDesc}</p>
                </button>
              </div>
            </div>

            {/* Editable Permission Role */}
            <div>
              <div className="text-xs font-semibold text-amber-100 mb-1.5">{ui.roleLabel}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditRole('player')}
                  aria-pressed={editRole === 'player'}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    editRole === 'player'
                      ? 'bg-slate-800/80 border-slate-300/65'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="font-semibold text-xs text-slate-100">{ui.rolePlayer}</div>
                  <p className="text-[11px] text-slate-300 mt-0.5">{ui.rolePlayerDesc}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setEditRole('admin')}
                  aria-pressed={editRole === 'admin'}
                  className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                    editRole === 'admin'
                      ? 'bg-amber-950/55 border-amber-400/75'
                      : 'bg-slate-900/60 border-white/12 hover:border-white/25'
                  }`}
                >
                  <div className="font-semibold text-xs text-amber-200">{ui.roleAdmin}</div>
                  <p className="text-[11px] text-slate-300 mt-0.5">{ui.roleAdminDesc}</p>
                </button>
              </div>
            </div>

            {/* Read-only Seed Field with Copy & Clone Shortcut */}
            <div>
              <label htmlFor="world-edit-seed" className="block text-xs font-semibold text-amber-100 mb-1.5">
                {ui.worldSeedLabel}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="world-edit-seed"
                  type="text"
                  readOnly
                  value={
                    editingWorld.seedInput !== String(editingWorld.seed)
                      ? `${editingWorld.seedInput} (${editingWorld.seed})`
                      : editingWorld.seedInput
                  }
                  className="flex-1 rounded-lg bg-[#0b1017]/60 border border-white/10 px-3.5 py-2 text-sm font-mono-tabular text-amber-200/90"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(editingWorld.seedInput)}
                  className="game-btn px-3 py-2 text-xs whitespace-nowrap"
                >
                  {ui.worldSeedCopyBtn}
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">{ui.worldSeedLockedHint}</span>
                <button
                  type="button"
                  onClick={() => openCreateForm(editingWorld.seedInput)}
                  className="text-[11px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
                >
                  {ui.worldCloneSeedBtn}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingWorld(null);
                  setView('list');
                }}
                className="game-btn px-4 py-2 text-xs"
              >
                {ui.worldCancelBtn}
              </button>
              <button
                type="submit"
                disabled={!isEditValid}
                className="game-btn game-btn-primary px-5 py-2 text-sm font-bold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {ui.worldSaveChanges}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
