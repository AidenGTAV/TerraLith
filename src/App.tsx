import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  getDefaultRoleForMode,
  type GameMode,
  type GameSettings,
  type Language,
  type PlayerRole,
} from './game/constants';
import { executeCommand, type ChatMessage } from './game/commands';
import type {
  EngineSignal,
  EngineTelemetry,
  PlayState,
  TerraLithEngine,
} from './game/engine';
import { formatRecipesUnlockedToast, getQualityLabel, getUI } from './game/i18n';
import {
  createInitialArmorSlots,
  createInitialInventory,
  createSlotItem,
  type ArmorSlots,
  type FurnaceState,
  type SlotArray,
} from './game/rules';
import {
  buildWorldJsonFilename,
  createWorldRecord,
  deleteWorldFromStorage,
  loadGameFromStorage,
  loadGlobalSettings,
  loadWorldsFromStorage,
  parseImportedWorldJson,
  saveGameToStorage,
  saveGlobalSettings,
  serializeWorldToJson,
  updateWorldMetadata,
  upsertWorldInStorage,
  type SaveGameData,
  type WorldRecord,
} from './game/storage';
import { clampVolume, DEFAULT_MASTER_VOLUME, normalizeAudioVolumes } from './game/audioMix';
import {
  matchesAction,
  matchesInventoryToggleKey,
  normalizeKeyBindings,
} from './game/keybindings';
import { MainMenu } from './components/MainMenu';
import type { WorldManagerInitialView } from './components/WorldManagerModal';

const WorldManagerModal = lazy(() =>
  import('./components/WorldManagerModal').then((m) => ({ default: m.WorldManagerModal }))
);
const HUD = lazy(() => import('./components/HUD').then((m) => ({ default: m.HUD })));
const InventoryModal = lazy(() =>
  import('./components/InventoryModal').then((m) => ({ default: m.InventoryModal }))
);
const FurnaceModal = lazy(() =>
  import('./components/FurnaceModal').then((m) => ({ default: m.FurnaceModal }))
);
const ChestModal = lazy(() =>
  import('./components/ChestModal').then((m) => ({ default: m.ChestModal }))
);
const SettingsModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.SettingsModal }))
);
const ControlsModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.ControlsModal }))
);
const PauseModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.PauseModal }))
);
const DeathModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.DeathModal }))
);
const ChatOverlay = lazy(() =>
  import('./components/ChatOverlay').then((m) => ({ default: m.ChatOverlay }))
);

const LANG_PREF_KEY = 'terralith_lang_v1';

function loadInitialLanguage(): Language {
  try {
    const stored = window.localStorage?.getItem(LANG_PREF_KEY);
    if (stored === 'en' || stored === 'de') return stored;
    const worlds = loadWorldsFromStorage();
    if (worlds[0]?.save?.settings?.language) return worlds[0].save.settings.language;
    const saved = loadGameFromStorage();
    if (saved?.settings?.language) return saved.settings.language;
  } catch {
    // ignore storage access issues
  }
  return DEFAULT_SETTINGS.language;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fixed inset-0 flex items-center justify-center bg-[#0b0f14] p-6 text-slate-100">
          <div className="glass-panel max-w-md rounded-xl p-6 text-center">
            <h1 className="font-display text-2xl font-bold text-amber-200 mb-2">TerraLith</h1>
            <p className="text-sm text-slate-300 mb-3">
              WebGL initialization failed. Please make sure WebGL is enabled.
            </p>
            <p className="text-xs font-mono-tabular text-red-300/90 break-words">
              {this.state.error.message}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <TerraLithShell />
    </AppErrorBoundary>
  );
}

function TerraLithShell() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TerraLithEngine | null>(null);
  const engineReadyPromiseRef = useRef<Promise<TerraLithEngine | null> | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [playState, setPlayState] = useState<PlayState>('title');
  const [subModal, setSubModal] = useState<
    'none' | 'worlds' | 'settings' | 'controls' | 'inventory' | 'crafting_table' | 'furnace' | 'chest'
  >('none');
  const [worldModalInitialView, setWorldModalInitialView] = useState<WorldManagerInitialView>('list');
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'audio' | 'keybindings'>('general');
  const [activeFurnaceKey, setActiveFurnaceKey] = useState<string | null>(null);
  const activeFurnaceKeyRef = useRef<string | null>(null);
  const [activeFurnaceState, setActiveFurnaceState] = useState<FurnaceState | null>(null);

  const [activeChestKey, setActiveChestKey] = useState<string | null>(null);
  const activeChestKeyRef = useRef<string | null>(null);
  const [activeChestSlots, setActiveChestSlots] = useState<SlotArray | null>(null);
  const [activeChestKind, setActiveChestKind] = useState<'treasure' | 'storage'>('treasure');

  const [worlds, setWorlds] = useState<WorldRecord[]>(() =>
    loadWorldsFromStorage(undefined, loadInitialLanguage())
  );
  const worldsRef = useRef<WorldRecord[]>(worlds);
  worldsRef.current = worlds;
  const [activeWorldId, setActiveWorldId] = useState<string | null>(null);
  const activeWorldIdRef = useRef<string | null>(null);

  const [settings, setSettings] = useState<GameSettings>(() => {
    const base =
      loadGlobalSettings() ??
      loadWorldsFromStorage()[0]?.save?.settings ??
      loadGameFromStorage()?.settings ??
      DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...base,
      language: loadInitialLanguage(),
      masterVolume: clampVolume(base.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(base.audioVolumes),
      keyBindings: normalizeKeyBindings(base.keyBindings),
    };
  });
  const settingsRef = useRef<GameSettings>(settings);
  settingsRef.current = settings;

  const [icons, setIcons] = useState<Record<string, string>>({});
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);

  // HUD / Debug Toggles
  const [hudHidden, setHudHidden] = useState(false);
  const [showF3, setShowF3] = useState(false);
  const [showF6, setShowF6] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [deathCause, setDeathCause] = useState<'generic' | 'drowning' | 'cactus'>('generic');

  // In-Game Chat & Command State
  const [chatOpen, setChatOpen] = useState(false);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;
  const [chatInitialDraft, setChatInitialDraft] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatHistory, setChatHistory] = useState<string[]>([]);
  const nextChatIdRef = useRef(1);

  const appendChatMessages = useCallback(
    (entries: Array<Omit<ChatMessage, 'id' | 'timestamp'>>) => {
      if (entries.length === 0) return;
      const now = Date.now();
      setChatMessages((prev) => {
        const added: ChatMessage[] = entries.map((e) => ({
          ...e,
          id: nextChatIdRef.current++,
          timestamp: now,
        }));
        return [...prev, ...added].slice(-80);
      });
    },
    []
  );

  const openChat = useCallback((initialDraft = '') => {
    const engine = engineRef.current;
    if (!engine || engine.playState !== 'playing') return;
    engine.setInputSuspended(true);
    setChatInitialDraft(initialDraft);
    setChatOpen(true);
  }, []);

  const closeChat = useCallback(() => {
    setChatOpen(false);
    engineRef.current?.setInputSuspended(false);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 2200);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    document.body.dataset.state = playState;
  }, [playState]);

  // Keep gameplay inputs (including mouse-wheel hotbar scrolling) suspended while any UI overlay/modal or chat is open
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setInputSuspended(playState === 'playing' && (subModal !== 'none' || chatOpen));
  }, [playState, subModal, chatOpen]);

  const persistCurrentGame = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.playState === 'title') return;
    const data = engine.buildSaveData();
    const capturedThumb = engine.captureThumbnailDataUrl() ?? undefined;
    const curId = activeWorldIdRef.current ?? data.worldId;
    if (curId) {
      const existing = worldsRef.current.find((w) => w.id === curId);
      const thumb = capturedThumb ?? existing?.thumbnail;
      const updatedRecord: WorldRecord = existing
        ? {
            ...existing,
            mode: data.mode,
            role: data.role ?? existing.role ?? getDefaultRoleForMode(data.mode),
            updatedAt: data.savedAt,
            thumbnail: thumb,
            save: {
              ...data,
              worldId: existing.id,
              worldName: existing.name,
              seedInput: existing.seedInput,
              role: data.role ?? existing.role ?? getDefaultRoleForMode(data.mode),
            },
          }
        : createWorldRecord({
            id: curId,
            name:
              data.worldName ||
              (settingsRef.current.language === 'en' ? 'TerraLith World' : 'TerraLith Welt'),
            seedInput: data.seedInput ?? String(data.seed),
            mode: data.mode,
            role: data.role ?? getDefaultRoleForMode(data.mode),
            thumbnail: thumb,
            save: data,
          });
      const nextWorlds = upsertWorldInStorage(updatedRecord);
      setWorlds(nextWorlds);
      saveGameToStorage(updatedRecord.save ?? data);
    } else {
      saveGameToStorage(data);
    }
  }, []);

  const ensureEngineReady = useCallback(async (): Promise<TerraLithEngine | null> => {
    if (engineRef.current) return engineRef.current;
    if (engineReadyPromiseRef.current) {
      return engineReadyPromiseRef.current;
    }
    return null;
  }, []);

  const handleCreateWorld = useCallback(
    async (params: { name: string; seedInput: string; mode: GameMode; role: PlayerRole }) => {
      const engine = await ensureEngineReady();
      if (!engine) return;
      const record = createWorldRecord(params);
      activeWorldIdRef.current = record.id;
      setActiveWorldId(record.id);
      setChatOpen(false);
      setChatMessages([]);
      engine.updateSettings(settingsRef.current);
      setSubModal('none');
      engine.startNewGame(record.mode, {
        seed: record.seed,
        worldId: record.id,
        worldName: record.name,
        seedInput: record.seedInput,
        role: record.role,
      });
      const initialSave = engine.buildSaveData();
      const thumb = engine.captureThumbnailDataUrl() ?? undefined;
      const persisted: WorldRecord = {
        ...record,
        updatedAt: initialSave.savedAt,
        thumbnail: thumb,
        save: initialSave,
      };
      const nextWorlds = upsertWorldInStorage(persisted);
      setWorlds(nextWorlds);
      saveGameToStorage(initialSave);
      setPlayState('playing');
      showToast(getUI(settingsRef.current.language).toastWorldCreated);
    },
    [ensureEngineReady, showToast]
  );

  const handlePlayWorld = useCallback(
    async (world: WorldRecord) => {
      const engine = await ensureEngineReady();
      if (!engine) return;
      activeWorldIdRef.current = world.id;
      setActiveWorldId(world.id);
      setChatOpen(false);
      setChatMessages([]);
      setSubModal('none');
      const worldRole = world.role ?? getDefaultRoleForMode(world.mode);
      if (world.save) {
        const mergedSettings: GameSettings = {
          ...world.save.settings,
          language: settingsRef.current.language,
          masterVolume: settingsRef.current.masterVolume,
          audioVolumes: normalizeAudioVolumes(settingsRef.current.audioVolumes),
          keyBindings: settingsRef.current.keyBindings,
        };
        setSettings(mergedSettings);
        engine.loadSavedGame({
          ...world.save,
          worldId: world.id,
          worldName: world.name,
          seedInput: world.seedInput,
          mode: world.mode,
          role: worldRole,
          settings: mergedSettings,
        });
      } else {
        engine.updateSettings(settingsRef.current);
        engine.startNewGame(world.mode, {
          seed: world.seed,
          worldId: world.id,
          worldName: world.name,
          seedInput: world.seedInput,
          role: worldRole,
        });
        const initialSave = engine.buildSaveData();
        const thumb = engine.captureThumbnailDataUrl() ?? world.thumbnail;
        const nextWorlds = upsertWorldInStorage({
          ...world,
          role: worldRole,
          updatedAt: initialSave.savedAt,
          thumbnail: thumb,
          save: initialSave,
        });
        setWorlds(nextWorlds);
        saveGameToStorage(initialSave);
      }
      setPlayState('playing');
    },
    [ensureEngineReady]
  );

  const handleContinueLatest = useCallback(() => {
    const latest = worldsRef.current[0];
    if (latest) {
      void handlePlayWorld(latest);
    }
  }, [handlePlayWorld]);

  const handleEditWorld = useCallback(
    (worldId: string, patch: { name: string; mode: GameMode; role: PlayerRole }) => {
      const nextWorlds = updateWorldMetadata(worldId, patch);
      setWorlds(nextWorlds);
      showToast(getUI(settingsRef.current.language).toastWorldUpdated);
    },
    [showToast]
  );

  const handleDeleteWorld = useCallback(
    (worldId: string) => {
      const nextWorlds = deleteWorldFromStorage(worldId);
      setWorlds(nextWorlds);
      if (activeWorldIdRef.current === worldId) {
        activeWorldIdRef.current = null;
        setActiveWorldId(null);
      }
      showToast(getUI(settingsRef.current.language).toastWorldDeleted);
    },
    [showToast]
  );

  const handleExportWorldJson = useCallback(
    (world: WorldRecord) => {
      try {
        const json = serializeWorldToJson(world);
        const filename = buildWorldJsonFilename(world.name);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast(getUI(settingsRef.current.language).toastWorldExported);
      } catch {
        showToast(
          settingsRef.current.language === 'en' ? 'JSON export failed' : 'JSON-Export fehlgeschlagen'
        );
      }
    },
    [showToast]
  );

  const handleImportWorldJson = useCallback(
    async (file: File): Promise<{ ok: boolean; error?: string }> => {
      const lang = settingsRef.current.language;
      try {
        const rawText = await file.text();
        const parsed = parseImportedWorldJson(rawText, lang);
        if (!parsed.ok) {
          return {
            ok: false,
            error:
              lang === 'en'
                ? parsed.error || 'Invalid world JSON file.'
                : 'Ungültige oder beschädigte TerraLith-JSON-Datei.',
          };
        }
        const nextWorlds = upsertWorldInStorage(parsed.world);
        setWorlds(nextWorlds);
        showToast(getUI(lang).toastWorldImported);
        return { ok: true };
      } catch {
        return {
          ok: false,
          error:
            lang === 'en'
              ? 'Could not read the selected JSON file.'
              : 'Ausgewählte JSON-Datei konnte nicht gelesen werden.',
        };
      }
    },
    [showToast]
  );

  const handleExportHtml = useCallback(async () => {
    if (exportingHtml) return;
    setExportingHtml(true);
    try {
      const engine = engineRef.current;
      let saveData: SaveGameData | null = worldsRef.current[0]?.save ?? null;
      if (engine && engine.playState !== 'title') {
        persistCurrentGame();
        saveData = engine.buildSaveData();
      }
      const { exportStandaloneHtml } = await import('./game/exportHtml');
      const res = await exportStandaloneHtml(saveData);
      if (res.ok) {
        showToast(
          settingsRef.current.language === 'en'
            ? `Exported ${res.filename}!`
            : `${res.filename} exportiert!`
        );
      } else {
        showToast(
          res.error ??
            (settingsRef.current.language === 'en' ? 'HTML export failed' : 'HTML-Export fehlgeschlagen')
        );
      }
    } finally {
      setExportingHtml(false);
    }
  }, [exportingHtml, persistCurrentGame, showToast]);

  const handleSettingsChange = useCallback(
    (next: GameSettings) => {
      const normalized: GameSettings = {
        ...next,
        masterVolume: clampVolume(next.masterVolume, DEFAULT_MASTER_VOLUME),
        audioVolumes: normalizeAudioVolumes(next.audioVolumes),
        keyBindings: normalizeKeyBindings(next.keyBindings),
      };
      try {
        window.localStorage?.setItem(LANG_PREF_KEY, normalized.language);
      } catch {
        // ignore storage access issues
      }
      saveGlobalSettings(normalized);
      setSettings(normalized);
      engineRef.current?.updateSettings(normalized);
      persistCurrentGame();
    },
    [persistCurrentGame]
  );

  // Mount WebGL Engine once (dynamically code-split so initial Title Screen paints faster)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    let mountedEngine: TerraLithEngine | null = null;

    const loadPromise = import('./game/engine')
      .then(({ TerraLithEngine: EngineClass }) => {
        if (cancelled) return null;
        let engine: TerraLithEngine;
        try {
          engine = new EngineClass({
            container,
            onTelemetry: (t) => setTelemetry(t),
            onIconsReady: (iconMap) => setIcons(iconMap),
            onStateSignal: (sig: EngineSignal) => {
              const ui = getUI(settingsRef.current.language);
              if (sig.type === 'death') {
                activeFurnaceKeyRef.current = null;
                setActiveFurnaceKey(null);
                setActiveFurnaceState(null);
                engine.closeActiveFurnace();
                activeChestKeyRef.current = null;
                setActiveChestKey(null);
                setActiveChestSlots(null);
                engine.closeActiveChest();
                setSubModal('none');
                setDeathCause(sig.cause ?? 'generic');
                setPlayState('gameover');
              } else if (sig.type === 'inventoryChanged') {
                setTelemetry((prev) =>
                  prev ? { ...prev, slots: sig.slots, hotbarIndex: sig.hotbarIndex } : prev
                );
              } else if (sig.type === 'armorChanged') {
                setTelemetry((prev) =>
                  prev ? { ...prev, armor: sig.armor, armorDefense: sig.defense } : prev
                );
              } else if (sig.type === 'recipesUnlocked') {
                setTelemetry((prev) =>
                  prev ? { ...prev, unlockedRecipes: sig.unlockedRecipes } : prev
                );
                const toastText = formatRecipesUnlockedToast(sig.recipeIds, settingsRef.current.language);
                if (toastText) showToast(toastText);
              } else if (sig.type === 'pointerLockChanged') {
                setTelemetry((prev) => (prev ? { ...prev, pointerLocked: sig.locked } : prev));
              } else if (sig.type === 'toolBroken') {
                showToast(`${sig.itemName}: ${ui.toastToolBroken}!`);
              } else if (sig.type === 'armorBroken') {
                showToast(`${sig.itemName}: ${ui.toastArmorBroken}!`);
              } else if (sig.type === 'noArrows') {
                showToast(ui.toastNoArrows);
              } else if (sig.type === 'toast') {
                showToast(sig.message);
              } else if (sig.type === 'openCraftingTable') {
                activeFurnaceKeyRef.current = null;
                setActiveFurnaceKey(null);
                setActiveFurnaceState(null);
                activeChestKeyRef.current = null;
                setActiveChestKey(null);
                setActiveChestSlots(null);
                setSubModal('crafting_table');
              } else if (sig.type === 'openFurnace') {
                const fState = engine.getFurnaceState(sig.posKey);
                if (fState) {
                  activeFurnaceKeyRef.current = sig.posKey;
                  setActiveFurnaceKey(sig.posKey);
                  setActiveFurnaceState(fState);
                  setSubModal('furnace');
                }
              } else if (sig.type === 'furnaceUpdated') {
                if (activeFurnaceKeyRef.current === sig.posKey) {
                  setActiveFurnaceState(sig.state);
                }
              } else if (sig.type === 'openChest') {
                activeChestKeyRef.current = sig.posKey;
                setActiveChestKey(sig.posKey);
                setActiveChestSlots(sig.slots);
                setActiveChestKind(sig.chestKind ?? 'treasure');
                setSubModal('chest');
              } else if (sig.type === 'chestUpdated') {
                if (activeChestKeyRef.current === sig.posKey) {
                  setActiveChestSlots(sig.slots);
                }
              }
            },
          });
        } catch (err) {
          setEngineError(err instanceof Error ? err.message : 'WebGL error');
          return null;
        }

        mountedEngine = engine;
        engineRef.current = engine;
        engine.updateSettings(settingsRef.current);

        const saved = loadGameFromStorage();
        if (saved) {
          engine.updateSettings({
            ...saved.settings,
            language: settingsRef.current.language,
            masterVolume: settingsRef.current.masterVolume,
            audioVolumes: normalizeAudioVolumes(settingsRef.current.audioVolumes),
            keyBindings: settingsRef.current.keyBindings,
          });
        }

        // ?autostart=1 support for direct launch
        const params = new URLSearchParams(window.location.search);
        if (params.get('autostart') === '1') {
          const modeParam = params.get('mode') === 'creative' ? 'creative' : 'survival';
          const roleParam = params.get('role');
          const resolvedRole: PlayerRole | undefined =
            roleParam === 'admin' || roleParam === 'player' ? roleParam : undefined;
          const spawnParam = params.get('spawn');
          engine.startNewGame(modeParam, {
            ...(resolvedRole ? { role: resolvedRole } : {}),
            ...(spawnParam === 'ocean'
              ? { spawnNearOcean: true }
              : spawnParam === 'lake'
              ? { spawnNearLake: true }
              : spawnParam === 'desert'
              ? { spawnNearDesert: true }
              : {}),
          });
          const timeParam = Number.parseFloat(params.get('time') ?? '');
          if (Number.isFinite(timeParam)) {
            engine.setTimeOfDay(timeParam);
          }
          const weatherParam = params.get('weather');
          if (
            weatherParam === 'sunny' ||
            weatherParam === 'partly_cloudy' ||
            weatherParam === 'cloudy' ||
            weatherParam === 'rain' ||
            weatherParam === 'thunderstorm' ||
            weatherParam === 'snow' ||
            weatherParam === 'hail' ||
            weatherParam === 'windy'
          ) {
            engine.setWeatherForTest(weatherParam, 8);
          }
          const snowParam = Number.parseInt(params.get('snowLayers') ?? '', 10);
          if (Number.isFinite(snowParam) && snowParam >= 1) {
            engine.seedSnowLayers(snowParam);
          }
          const foodParam = params.get('food');
          const itemParam = params.get('item');
          if (foodParam || itemParam) {
            const inv = createInitialInventory();
            if (foodParam) {
              inv[0] = createSlotItem(foodParam, 5);
            } else if (itemParam) {
              inv[0] = createSlotItem(itemParam, 1);
            }
            engine.setInventorySlots(inv);
            engine.setHotbarIndex(0);
          }
          const hungerParam = Number.parseFloat(params.get('hunger') ?? '');
          if (Number.isFinite(hungerParam)) {
            engine.setHungerForTest(hungerParam);
          }
          setPlayState('playing');
        }
        return engine;
      })
      .catch((err) => {
        if (!cancelled) {
          setEngineError(err instanceof Error ? err.message : 'Engine load error');
        }
        return null;
      });

    engineReadyPromiseRef.current = loadPromise;

    return () => {
      cancelled = true;
      engineReadyPromiseRef.current = null;
      if (mountedEngine) {
        mountedEngine.dispose();
      }
      engineRef.current = null;
    };
  }, []);

  // Periodic Autosave (every 60s) & beforeunload save
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (playState === 'playing' || playState === 'paused') {
        persistCurrentGame();
      }
    }, 60000);
    const onUnload = () => persistCurrentGame();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [playState, persistCurrentGame]);

  // Global Hotkeys (Title Enter/Space, E/I, Esc, M, F1, F2, F3, F4, F5, F6)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      const lang = settingsRef.current.language;
      const ui = getUI(lang);

      // Title screen keyboard start
      if (playState === 'title' && subModal === 'none') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          if (worldsRef.current.length > 0) handleContinueLatest();
          else {
            setWorldModalInitialView('create');
            setSubModal('worlds');
          }
        }
        return;
      }

      // Ignore global game hotkeys while typing inside the in-game chat
      if (chatOpenRef.current) {
        if (e.code === 'Escape') {
          e.preventDefault();
          closeChat();
        }
        return;
      }

      if (e.code === 'Escape') {
        if (
          subModal === 'inventory' ||
          subModal === 'crafting_table' ||
          subModal === 'furnace' ||
          subModal === 'chest'
        )
          return;
        e.preventDefault();
        if (subModal !== 'none') {
          setSubModal('none');
          if (playState === 'playing') persistCurrentGame();
        } else if (playState === 'playing') {
          persistCurrentGame();
          engine.setPlayState('paused');
          setPlayState('paused');
        } else if (playState === 'paused') {
          engine.setPlayState('playing');
          setPlayState('playing');
        }
        return;
      }

      if (playState !== 'playing') return;

      const kb = settingsRef.current.keyBindings;
      if (subModal === 'none' && (matchesAction(e.code, 'openChat', kb) || e.key === '/')) {
        e.preventDefault();
        openChat(e.key === '/' ? '/' : '');
        return;
      }

      if (matchesInventoryToggleKey(e.code, kb)) {
        if (
          subModal === 'inventory' ||
          subModal === 'crafting_table' ||
          subModal === 'furnace' ||
          subModal === 'chest'
        )
          return;
        e.preventDefault();
        setSubModal(() => {
          engine.exitPointerLock();
          return 'inventory';
        });
      } else if (matchesAction(e.code, 'dropItem', kb)) {
        if (subModal !== 'none') return;
        e.preventDefault();
        engine.dropHeldItem(e.ctrlKey);
      } else if (matchesAction(e.code, 'toggleMute', kb)) {
        const muted = engine.toggleMute();
        showToast(
          muted
            ? lang === 'en'
              ? 'Audio muted'
              : 'Audio stummgeschaltet'
            : lang === 'en'
            ? 'Audio unmuted'
            : 'Audio aktiviert'
        );
      } else if (matchesAction(e.code, 'toggleHud', kb)) {
        e.preventDefault();
        setHudHidden((v) => !v);
      } else if (matchesAction(e.code, 'screenshot', kb)) {
        e.preventDefault();
        const url = engine.captureScreenshotDataUrl();
        const a = document.createElement('a');
        a.href = url;
        a.download = `TerraLith_${Date.now()}.png`;
        a.click();
        showToast(lang === 'en' ? 'Screenshot saved' : 'Screenshot gespeichert');
      } else if (matchesAction(e.code, 'toggleDebug', kb)) {
        e.preventDefault();
        setShowF3((v) => !v);
      } else if (matchesAction(e.code, 'cycleQuality', kb)) {
        e.preventDefault();
        const nextQ = engine.cycleQualityPreset();
        setSettings((prev) => ({ ...prev, quality: nextQ }));
        showToast(`${ui.graphicsPreset}: ${getQualityLabel(nextQ, lang)}`);
      } else if (matchesAction(e.code, 'togglePerspective', kb)) {
        e.preventDefault();
        const nextCam = engine.toggleCameraPerspective();
        const label =
          nextCam === 0 ? ui.cameraFirst : nextCam === 1 ? ui.cameraThirdBack : ui.cameraThirdFront;
        showToast(label);
      } else if (matchesAction(e.code, 'toggleAiDebug', kb)) {
        e.preventDefault();
        const nextAi = engine.toggleAiDebug();
        setShowF6(nextAi);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playState, subModal, handleContinueLatest, persistCurrentGame, showToast, openChat, closeChat]);

  const handleChatSubmit = useCallback(
    (rawText: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const trimmed = rawText.trim();
      if (!trimmed) return;

      setChatHistory((prev) => {
        if (prev[prev.length - 1] === trimmed) return prev;
        return [...prev, trimmed].slice(-50);
      });

      const lang = settingsRef.current.language;
      const ui = getUI(lang);
      const meta = engine.getCommandContextMeta();

      if (trimmed.startsWith('/')) {
        const result = executeCommand(
          trimmed,
          { ...meta, language: lang },
          {
            giveItem: (itemId, count) => engine.giveItem(itemId, count),
            setGameMode: (nextMode) => {
              engine.setGameMode(nextMode);
              persistCurrentGame();
            },
            setTimeOfDay: (nextTime) => engine.setTimeOfDay(nextTime),
            setWeather: (weatherId, intensity) => engine.setWeather(weatherId, intensity),
            teleport: (x, y, z) => engine.teleportPlayer(x, y, z),
            teleportToSpawn: () => engine.teleportToSpawn(),
            setCustomSpawn: (x, y, z) => {
              const saved = engine.setCustomSpawn(x, y, z);
              persistCurrentGame();
              return saved;
            },
            heal: () => engine.healPlayer(),
            feed: () => engine.feedPlayer(),
            clearInventory: (itemId) => engine.clearInventory(itemId),
            killPlayer: () => {
              engine.killPlayer();
              setPlayState('gameover');
            },
            summonMob: (species, count) => engine.summonMobs(species, count),
            killMobs: (filter) => engine.killMobs(filter),
            setPlayerRole: (nextRole) => {
              engine.setPlayerRole(nextRole);
              persistCurrentGame();
            },
          }
        );
        appendChatMessages(result.messages);
        if (result.ok) {
          engine.audio.playUIClick(1.05);
        }
      } else {
        const sender = meta.role === 'admin' ? ui.chatAdminTag : ui.chatPlayerTag;
        appendChatMessages([{ kind: 'chat', sender, text: trimmed }]);
      }
    },
    [appendChatMessages, persistCurrentGame]
  );

  const handleChangeActiveRole = useCallback(
    (nextRole: PlayerRole) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.setPlayerRole(nextRole);
      persistCurrentGame();
      const lang = settingsRef.current.language;
      appendChatMessages([
        {
          kind: 'system',
          text:
            nextRole === 'admin'
              ? lang === 'en'
                ? 'Admin permissions enabled for this world.'
                : 'Admin-Rechte für diese Welt aktiviert.'
              : lang === 'en'
              ? 'Switched to standard Player permissions.'
              : 'Auf normale Spieler-Berechtigungen umgestellt.',
        },
      ]);
    },
    [appendChatMessages, persistCurrentGame]
  );

  const handleOpenPause = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setChatOpen(false);
    engine.setInputSuspended(false);
    persistCurrentGame();
    engine.setPlayState('paused');
    setPlayState('paused');
  };

  const handleResume = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setSubModal('none');
    setChatOpen(false);
    engine.setInputSuspended(false);
    engine.setPlayState('playing');
    setPlayState('playing');
  };

  const handleBackToTitle = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setChatOpen(false);
    setChatMessages([]);
    engine.setInputSuspended(false);
    persistCurrentGame();
    setSubModal('none');
    engine.setPlayState('title');
    setPlayState('title');
  };

  const handleRespawn = () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.respawnPlayer();
    setPlayState('playing');
  };

  const handleUpdateSlots = (next: SlotArray) => {
    engineRef.current?.setInventorySlots(next);
  };

  const handleUpdateArmor = (nextArmor: ArmorSlots) => {
    engineRef.current?.setArmorSlots(nextArmor);
  };

  const currentSlots = telemetry?.slots ?? createInitialInventory();
  const currentArmor = telemetry?.armor ?? createInitialArmorSlots();
  const lang = settings.language;
  const activeWorld = activeWorldId ? worlds.find((w) => w.id === activeWorldId) ?? null : null;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0b0f14]">
      {/* 3D WebGL Viewport Container */}
      <div
        ref={mountRef}
        data-testid="game-canvas-container"
        className="absolute inset-0 w-full h-full"
      />

      {/* Title Screen */}
      {playState === 'title' && subModal === 'none' && (
        <MainMenu
          worlds={worlds}
          exportingHtml={exportingHtml}
          language={lang}
          keyBindings={settings.keyBindings}
          onChangeLanguage={(nextLang) => handleSettingsChange({ ...settings, language: nextLang })}
          onContinueLatest={handleContinueLatest}
          onOpenWorlds={() => {
            setWorldModalInitialView('list');
            setSubModal('worlds');
          }}
          onOpenCreateWorld={() => {
            setWorldModalInitialView('create');
            setSubModal('worlds');
          }}
          onOpenSettings={() => {
            setSettingsInitialTab('general');
            setSubModal('settings');
          }}
          onOpenControls={() => setSubModal('controls')}
          onExportHtml={handleExportHtml}
        />
      )}

      <Suspense fallback={null}>
        {/* World Manager Modal (List / Create / Edit / Delete / JSON Import-Export Worlds) */}
        {playState === 'title' && subModal === 'worlds' && (
          <WorldManagerModal
            worlds={worlds}
            language={lang}
            initialView={worldModalInitialView}
            onPlayWorld={handlePlayWorld}
            onCreateWorld={handleCreateWorld}
            onEditWorld={handleEditWorld}
            onDeleteWorld={handleDeleteWorld}
            onExportWorldJson={handleExportWorldJson}
            onImportWorldJson={handleImportWorldJson}
            onCopySeed={() => showToast(getUI(lang).worldSeedCopiedToast)}
            onClose={() => setSubModal('none')}
          />
        )}

        {/* Active Gameplay HUD */}
        {playState === 'playing' && telemetry && (
          <HUD
            telemetry={telemetry}
            icons={icons}
            language={lang}
            keyBindings={settings.keyBindings}
            hudHidden={hudHidden || subModal !== 'none'}
            showF3={showF3}
            showF6={showF6}
            onSelectHotbar={(idx) => engineRef.current?.setHotbarIndex(idx)}
            onRequestLock={() => {
              if (!chatOpen) engineRef.current?.requestPointerLock();
            }}
            onOpenPause={handleOpenPause}
            onOpenInventory={() => {
              setChatOpen(false);
              engineRef.current?.setInputSuspended(false);
              engineRef.current?.exitPointerLock();
              setSubModal('inventory');
            }}
          />
        )}

        {/* In-Game Chat & Admin Command Console */}
        {playState === 'playing' && subModal === 'none' && telemetry && (
          <ChatOverlay
            open={chatOpen}
            initialDraft={chatInitialDraft}
            messages={chatMessages}
            history={chatHistory}
            role={telemetry.role}
            language={lang}
            hudHidden={hudHidden}
            onSubmit={handleChatSubmit}
            onClose={closeChat}
          />
        )}

        {/* Inventory (2x2) & Crafting Table (3x3) Modal */}
        {playState === 'playing' && (subModal === 'inventory' || subModal === 'crafting_table') && telemetry && (
          <InventoryModal
            slots={currentSlots}
            armor={currentArmor}
            unlockedRecipes={telemetry.unlockedRecipes}
            icons={icons}
            mode={telemetry.mode}
            language={lang}
            gridSize={subModal === 'crafting_table' ? 3 : 2}
            activeHotbarIndex={telemetry.hotbarIndex}
            keyBindings={settings.keyBindings}
            onRenderCharacterPreview={(canvas, opts) => engineRef.current?.renderPlayerPreview(canvas, opts)}
            onUpdateSlots={handleUpdateSlots}
            onUpdateArmor={handleUpdateArmor}
            onDiscoverItems={(itemIds, recipeIds) =>
              engineRef.current?.unlockRecipesFromItems(itemIds, recipeIds)
            }
            onDropItem={(slot) => engineRef.current?.dropItemStack(slot)}
            onPlayCraftSound={() => engineRef.current?.audio.playCraftSuccess()}
            onClose={() => {
              persistCurrentGame();
              setSubModal('none');
            }}
          />
        )}

        {/* Furnace Smelting & Cooking Modal */}
        {playState === 'playing' &&
          subModal === 'furnace' &&
          telemetry &&
          activeFurnaceKey &&
          activeFurnaceState && (
            <FurnaceModal
              slots={currentSlots}
              furnace={activeFurnaceState}
              icons={icons}
              mode={telemetry.mode}
              language={lang}
              activeHotbarIndex={telemetry.hotbarIndex}
              keyBindings={settings.keyBindings}
              onUpdateSlots={handleUpdateSlots}
              onUpdateFurnace={(next) => {
                setActiveFurnaceState(next);
                engineRef.current?.setFurnaceState(activeFurnaceKey, next);
              }}
              onDropItem={(slot) => engineRef.current?.dropItemStack(slot)}
              onPlayCraftSound={() => engineRef.current?.audio.playCraftSuccess()}
              onClose={() => {
                activeFurnaceKeyRef.current = null;
                setActiveFurnaceKey(null);
                setActiveFurnaceState(null);
                engineRef.current?.closeActiveFurnace();
                persistCurrentGame();
                setSubModal('none');
              }}
            />
          )}

        {/* Treasure Chest Modal */}
        {playState === 'playing' &&
          subModal === 'chest' &&
          telemetry &&
          activeChestKey &&
          activeChestSlots && (
            <ChestModal
              chestSlots={activeChestSlots}
              playerSlots={currentSlots}
              icons={icons}
              mode={telemetry.mode}
              language={lang}
              chestKind={activeChestKind}
              activeHotbarIndex={telemetry.hotbarIndex}
              keyBindings={settings.keyBindings}
              onUpdateChest={(next) => {
                setActiveChestSlots(next);
                engineRef.current?.setChestSlots(activeChestKey, next);
              }}
              onUpdatePlayerSlots={handleUpdateSlots}
              onDropItem={(slot) => engineRef.current?.dropItemStack(slot)}
              onPlayLootSound={() => engineRef.current?.audio.playUIClick(1)}
              onClose={() => {
                activeChestKeyRef.current = null;
                setActiveChestKey(null);
                setActiveChestSlots(null);
                engineRef.current?.closeActiveChest();
                persistCurrentGame();
                setSubModal('none');
              }}
            />
          )}

        {/* Pause Modal */}
        {playState === 'paused' && subModal === 'none' && (
          <PauseModal
            worldName={activeWorld?.name}
            worldSeed={activeWorld?.seedInput}
            role={telemetry?.role ?? activeWorld?.role ?? 'player'}
            exportingHtml={exportingHtml}
            language={lang}
            onChangeRole={handleChangeActiveRole}
            onResume={handleResume}
            onOpenSettings={() => {
              setSettingsInitialTab('general');
              setSubModal('settings');
            }}
            onOpenControls={() => setSubModal('controls')}
            onExportHtml={handleExportHtml}
            onMainMenu={handleBackToTitle}
          />
        )}

        {/* Settings & Controls Sub-Modals */}
        {subModal === 'settings' && (
          <SettingsModal
            settings={settings}
            initialTab={settingsInitialTab}
            onChange={handleSettingsChange}
            onClose={() => setSubModal('none')}
          />
        )}

        {subModal === 'controls' && (
          <ControlsModal
            language={lang}
            keyBindings={settings.keyBindings}
            onOpenKeybindings={() => {
              setSettingsInitialTab('keybindings');
              setSubModal('settings');
            }}
            onClose={() => setSubModal('none')}
          />
        )}

        {/* Death Modal */}
        {playState === 'gameover' && (
          <DeathModal cause={deathCause} language={lang} onRespawn={handleRespawn} onMainMenu={handleBackToTitle} />
        )}
      </Suspense>

      {/* WebGL / Engine Error Banner */}
      {engineError && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 glass-panel rounded-lg px-4 py-3 text-xs text-red-200 max-w-md text-center">
          3D WebGL error: {engineError}
        </div>
      )}

      {/* Subtle Toast Banner */}
      {toastMsg && (
        <div className="glass-hud fixed top-24 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-md text-xs font-medium text-amber-200 border border-amber-400/25 pointer-events-none shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
