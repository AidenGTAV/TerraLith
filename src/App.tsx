import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  WEATHER_DEFS,
  type GameMode,
  type GameSettings,
  type Language,
  type WeatherId,
} from './game/constants';
import {
  TerraLithEngine,
  type EngineSignal,
  type EngineTelemetry,
  type PlayState,
} from './game/engine';
import { getQualityLabel, getUI } from './game/i18n';
import {
  clampWeatherIntensity,
  createInitialArmorSlots,
  createInitialInventory,
  createSlotItem,
  type ArmorSlots,
  type FurnaceState,
  type SlotArray,
} from './game/rules';
import {
  deleteSaveFromStorage,
  loadGameFromStorage,
  saveGameToStorage,
  type SaveGameData,
} from './game/storage';
import { exportStandaloneHtml } from './game/exportHtml';
import { MainMenu } from './components/MainMenu';
import { HUD } from './components/HUD';
import { InventoryModal } from './components/InventoryModal';
import { FurnaceModal } from './components/FurnaceModal';
import { ChestModal } from './components/ChestModal';
import { ControlsModal, DeathModal, PauseModal, SettingsModal } from './components/Modals';

const LANG_PREF_KEY = 'terralith_lang_v1';

function loadInitialLanguage(): Language {
  try {
    const saved = loadGameFromStorage();
    if (saved?.settings?.language) return saved.settings.language;
    const stored = window.localStorage?.getItem(LANG_PREF_KEY);
    if (stored === 'en' || stored === 'de') return stored;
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
  const [engineError, setEngineError] = useState<string | null>(null);

  const [playState, setPlayState] = useState<PlayState>('title');
  const [subModal, setSubModal] = useState<
    'none' | 'settings' | 'controls' | 'inventory' | 'crafting_table' | 'furnace' | 'chest'
  >('none');
  const [activeFurnaceKey, setActiveFurnaceKey] = useState<string | null>(null);
  const activeFurnaceKeyRef = useRef<string | null>(null);
  const [activeFurnaceState, setActiveFurnaceState] = useState<FurnaceState | null>(null);

  const [activeChestKey, setActiveChestKey] = useState<string | null>(null);
  const activeChestKeyRef = useRef<string | null>(null);
  const [activeChestSlots, setActiveChestSlots] = useState<SlotArray | null>(null);

  const [existingSave, setExistingSave] = useState<SaveGameData | null>(() => loadGameFromStorage());
  const [settings, setSettings] = useState<GameSettings>(() => ({
    ...(loadGameFromStorage()?.settings ?? DEFAULT_SETTINGS),
    language: loadInitialLanguage(),
  }));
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

  const persistCurrentGame = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.playState === 'title') return;
    const data = engine.buildSaveData();
    if (saveGameToStorage(data)) {
      setExistingSave(data);
    }
  }, []);

  const handleStartNew = useCallback((mode: GameMode) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.updateSettings(settingsRef.current);
    setSubModal('none');
    engine.startNewGame(mode);
    setPlayState('playing');
  }, []);

  const handleContinue = useCallback(() => {
    const engine = engineRef.current;
    const save = loadGameFromStorage();
    if (!engine || !save) return;
    const mergedSettings = { ...save.settings, language: settingsRef.current.language };
    setSettings(mergedSettings);
    setSubModal('none');
    engine.loadSavedGame({ ...save, settings: mergedSettings });
    setPlayState('playing');
  }, []);

  const handleDeleteSave = useCallback(() => {
    deleteSaveFromStorage();
    setExistingSave(null);
    showToast(settingsRef.current.language === 'en' ? 'Save deleted' : 'Spielstand gelöscht');
  }, [showToast]);

  const handleExportHtml = useCallback(async () => {
    if (exportingHtml) return;
    setExportingHtml(true);
    try {
      const engine = engineRef.current;
      let saveData: SaveGameData | null = existingSave;
      if (engine && engine.playState !== 'title') {
        saveData = engine.buildSaveData();
        if (saveGameToStorage(saveData)) {
          setExistingSave(saveData);
        }
      }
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
  }, [exportingHtml, existingSave, showToast]);

  const handleSettingsChange = useCallback(
    (next: GameSettings) => {
      try {
        window.localStorage?.setItem(LANG_PREF_KEY, next.language);
      } catch {
        // ignore storage access issues
      }
      setSettings(next);
      engineRef.current?.updateSettings(next);
      persistCurrentGame();
    },
    [persistCurrentGame]
  );

  // Mount WebGL Engine once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let engine: TerraLithEngine;
    try {
      engine = new TerraLithEngine({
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
          } else if (sig.type === 'pointerLockChanged') {
            setTelemetry((prev) => (prev ? { ...prev, pointerLocked: sig.locked } : prev));
          } else if (sig.type === 'toolBroken') {
            showToast(`${sig.itemName}: ${ui.toastToolBroken}!`);
          } else if (sig.type === 'armorBroken') {
            showToast(`${sig.itemName}: ${ui.toastArmorBroken}!`);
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
      return;
    }
    engineRef.current = engine;
    engine.updateSettings(settingsRef.current);

    const saved = loadGameFromStorage();
    if (saved) {
      engine.updateSettings({ ...saved.settings, language: settingsRef.current.language });
    }

    // ?autostart=1 support for direct launch
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const modeParam = params.get('mode') === 'creative' ? 'creative' : 'survival';
      const spawnParam = params.get('spawn');
      engine.startNewGame(
        modeParam,
        spawnParam === 'ocean'
          ? { spawnNearOcean: true }
          : spawnParam === 'lake'
          ? { spawnNearLake: true }
          : spawnParam === 'desert'
          ? { spawnNearDesert: true }
          : undefined
      );
      const timeParam = Number.parseFloat(params.get('time') ?? '');
      if (Number.isFinite(timeParam)) {
        engine.setTimeOfDay(timeParam);
      }
      const intensityRaw = params.get('intensity') ?? params.get('weatherIntensity') ?? '';
      const intensityParam = Number.parseInt(intensityRaw, 10);
      const validIntensity = Number.isFinite(intensityParam) ? clampWeatherIntensity(intensityParam) : undefined;
      const weatherParam = params.get('weather');
      if (weatherParam && weatherParam in WEATHER_DEFS) {
        engine.setWeatherImmediate(weatherParam as WeatherId, validIntensity);
      } else if (validIntensity !== undefined) {
        engine.setWeatherIntensity(validIntensity);
      }
      const snowParam = Number.parseInt(params.get('snowLayers') ?? '', 10);
      if (Number.isFinite(snowParam) && snowParam >= 1) {
        engine.seedSnowLayers(snowParam);
      }
      const foodParam = params.get('food');
      if (foodParam) {
        const inv = createInitialInventory();
        inv[0] = createSlotItem(foodParam, 5);
        engine.setInventorySlots(inv);
        engine.setHotbarIndex(0);
      }
      const hungerParam = Number.parseFloat(params.get('hunger') ?? '');
      if (Number.isFinite(hungerParam)) {
        engine.setHungerForTest(hungerParam);
      }
      setPlayState('playing');
    }

    return () => {
      engine.dispose();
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
          if (existingSave) handleContinue();
          else handleStartNew('survival');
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

      if (e.code === 'KeyE' || e.code === 'KeyI') {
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
      } else if (e.code === 'KeyM') {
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
      } else if (e.code === 'F1') {
        e.preventDefault();
        setHudHidden((v) => !v);
      } else if (e.code === 'F2') {
        e.preventDefault();
        const url = engine.captureScreenshotDataUrl();
        const a = document.createElement('a');
        a.href = url;
        a.download = `TerraLith_${Date.now()}.png`;
        a.click();
        showToast(lang === 'en' ? 'Screenshot saved' : 'Screenshot gespeichert');
      } else if (e.code === 'F3') {
        e.preventDefault();
        setShowF3((v) => !v);
      } else if (e.code === 'F4') {
        e.preventDefault();
        const nextQ = engine.cycleQualityPreset();
        setSettings((prev) => ({ ...prev, quality: nextQ }));
        showToast(`${ui.graphicsPreset}: ${getQualityLabel(nextQ, lang)}`);
      } else if (e.code === 'F5') {
        e.preventDefault();
        const nextCam = engine.toggleCameraPerspective();
        const label =
          nextCam === 0 ? ui.cameraFirst : nextCam === 1 ? ui.cameraThirdBack : ui.cameraThirdFront;
        showToast(label);
      } else if (e.code === 'F6') {
        e.preventDefault();
        const nextAi = engine.toggleAiDebug();
        setShowF6(nextAi);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playState, subModal, existingSave, handleContinue, handleStartNew, persistCurrentGame, showToast]);

  const handleOpenPause = () => {
    const engine = engineRef.current;
    if (!engine) return;
    persistCurrentGame();
    engine.setPlayState('paused');
    setPlayState('paused');
  };

  const handleResume = () => {
    const engine = engineRef.current;
    if (!engine) return;
    setSubModal('none');
    engine.setPlayState('playing');
    setPlayState('playing');
  };

  const handleBackToTitle = () => {
    const engine = engineRef.current;
    if (!engine) return;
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
          existingSave={existingSave}
          exportingHtml={exportingHtml}
          language={lang}
          onChangeLanguage={(nextLang) => handleSettingsChange({ ...settings, language: nextLang })}
          onContinue={handleContinue}
          onStartNew={handleStartNew}
          onOpenSettings={() => setSubModal('settings')}
          onOpenControls={() => setSubModal('controls')}
          onDeleteSave={handleDeleteSave}
          onExportHtml={handleExportHtml}
        />
      )}

      {/* Active Gameplay HUD */}
      {playState === 'playing' && telemetry && (
        <HUD
          telemetry={telemetry}
          icons={icons}
          language={lang}
          hudHidden={hudHidden || subModal !== 'none'}
          showF3={showF3}
          showF6={showF6}
          onSelectHotbar={(idx) => engineRef.current?.setHotbarIndex(idx)}
          onRequestLock={() => engineRef.current?.requestPointerLock()}
          onOpenPause={handleOpenPause}
          onOpenInventory={() => {
            engineRef.current?.exitPointerLock();
            setSubModal('inventory');
          }}
        />
      )}

      {/* Inventory (2x2) & Crafting Table (3x3) Modal */}
      {playState === 'playing' && (subModal === 'inventory' || subModal === 'crafting_table') && telemetry && (
        <InventoryModal
          slots={currentSlots}
          armor={currentArmor}
          icons={icons}
          mode={telemetry.mode}
          language={lang}
          gridSize={subModal === 'crafting_table' ? 3 : 2}
          onUpdateSlots={handleUpdateSlots}
          onUpdateArmor={handleUpdateArmor}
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
            onUpdateSlots={handleUpdateSlots}
            onUpdateFurnace={(next) => {
              setActiveFurnaceState(next);
              engineRef.current?.setFurnaceState(activeFurnaceKey, next);
            }}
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
            onUpdateChest={(next) => {
              setActiveChestSlots(next);
              engineRef.current?.setChestSlots(activeChestKey, next);
            }}
            onUpdatePlayerSlots={handleUpdateSlots}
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
          exportingHtml={exportingHtml}
          language={lang}
          onResume={handleResume}
          onOpenSettings={() => setSubModal('settings')}
          onOpenControls={() => setSubModal('controls')}
          onExportHtml={handleExportHtml}
          onMainMenu={handleBackToTitle}
        />
      )}

      {/* Settings & Controls Sub-Modals */}
      {subModal === 'settings' && (
        <SettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onClose={() => setSubModal('none')}
          weatherId={playState !== 'title' ? telemetry?.weatherId : undefined}
          weatherIntensity={playState !== 'title' ? telemetry?.weatherIntensity : undefined}
          onChangeWeather={
            playState !== 'title'
              ? (id, intensity) => {
                  engineRef.current?.setWeatherImmediate(id, intensity);
                  persistCurrentGame();
                }
              : undefined
          }
          onChangeWeatherIntensity={
            playState !== 'title'
              ? (intensity) => {
                  engineRef.current?.setWeatherIntensity(intensity);
                  persistCurrentGame();
                }
              : undefined
          }
        />
      )}

      {subModal === 'controls' && <ControlsModal language={lang} onClose={() => setSubModal('none')} />}

      {/* Death Modal */}
      {playState === 'gameover' && (
        <DeathModal cause={deathCause} language={lang} onRespawn={handleRespawn} onMainMenu={handleBackToTitle} />
      )}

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
