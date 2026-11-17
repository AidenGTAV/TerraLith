import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  type GameMode,
  type GameSettings,
} from './game/constants';
import {
  TerraLithEngine,
  type EngineSignal,
  type EngineTelemetry,
  type PlayState,
} from './game/engine';
import { createInitialInventory, type FurnaceState, type SlotArray } from './game/rules';
import {
  deleteSaveFromStorage,
  loadGameFromStorage,
  saveGameToStorage,
  type SaveGameData,
} from './game/storage';
import { MainMenu } from './components/MainMenu';
import { HUD } from './components/HUD';
import { InventoryModal } from './components/InventoryModal';
import { FurnaceModal } from './components/FurnaceModal';
import { ControlsModal, DeathModal, PauseModal, SettingsModal } from './components/Modals';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TerraLithEngine | null>(null);

  const [playState, setPlayState] = useState<PlayState>('title');
  const [subModal, setSubModal] = useState<
    'none' | 'settings' | 'controls' | 'inventory' | 'crafting_table' | 'furnace'
  >('none');
  const [activeFurnaceKey, setActiveFurnaceKey] = useState<string | null>(null);
  const activeFurnaceKeyRef = useRef<string | null>(null);
  const [activeFurnaceState, setActiveFurnaceState] = useState<FurnaceState | null>(null);
  const [existingSave, setExistingSave] = useState<SaveGameData | null>(() => loadGameFromStorage());
  const [settings, setSettings] = useState<GameSettings>(() => loadGameFromStorage()?.settings ?? { ...DEFAULT_SETTINGS });
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);

  // HUD / Debug Toggles
  const [hudHidden, setHudHidden] = useState(false);
  const [showF3, setShowF3] = useState(false);
  const [showF6, setShowF6] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 2200);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  // Keep body[data-state] synchronized for state & test inspection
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
    setSubModal('none');
    engine.startNewGame(mode);
    setPlayState('playing');
  }, []);

  const handleContinue = useCallback(() => {
    const engine = engineRef.current;
    const save = loadGameFromStorage();
    if (!engine || !save) return;
    setSettings(save.settings);
    setSubModal('none');
    engine.loadSavedGame(save);
    setPlayState('playing');
  }, []);

  const handleDeleteSave = useCallback(() => {
    deleteSaveFromStorage();
    setExistingSave(null);
    showToast('Spielstand gelöscht');
  }, [showToast]);

  const handleSettingsChange = useCallback(
    (next: GameSettings) => {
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

    const engine = new TerraLithEngine({
      container,
      onTelemetry: (t) => setTelemetry(t),
      onIconsReady: (iconMap) => setIcons(iconMap),
      onStateSignal: (sig: EngineSignal) => {
        if (sig.type === 'death') {
          activeFurnaceKeyRef.current = null;
          setActiveFurnaceKey(null);
          setActiveFurnaceState(null);
          engine.closeActiveFurnace();
          setSubModal('none');
          setPlayState('gameover');
        } else if (sig.type === 'inventoryChanged') {
          setTelemetry((prev) =>
            prev
              ? { ...prev, slots: sig.slots, hotbarIndex: sig.hotbarIndex }
              : prev
          );
        } else if (sig.type === 'pointerLockChanged') {
          setTelemetry((prev) => (prev ? { ...prev, pointerLocked: sig.locked } : prev));
        } else if (sig.type === 'toolBroken') {
          showToast(`${sig.itemName} zerbrochen!`);
        } else if (sig.type === 'openCraftingTable') {
          activeFurnaceKeyRef.current = null;
          setActiveFurnaceKey(null);
          setActiveFurnaceState(null);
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
        }
      },
    });
    engineRef.current = engine;

    const saved = loadGameFromStorage();
    if (saved) {
      engine.updateSettings(saved.settings);
    }

    // ?autostart=1 support for direct launch
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const modeParam = params.get('mode') === 'creative' ? 'creative' : 'survival';
      engine.startNewGame(modeParam);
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

  // Global Hotkeys (Title Enter/Space, E, Esc, M, F1, F2, F3, F4, F6)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;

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
        if (subModal === 'inventory' || subModal === 'crafting_table' || subModal === 'furnace') return;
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

      if (e.code === 'KeyE') {
        if (subModal === 'inventory' || subModal === 'crafting_table' || subModal === 'furnace') return;
        e.preventDefault();
        setSubModal(() => {
          engine.exitPointerLock();
          return 'inventory';
        });
      } else if (e.code === 'KeyM') {
        const muted = engine.toggleMute();
        showToast(muted ? 'Audio stummgeschaltet' : 'Audio aktiviert');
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
        showToast('Screenshot gespeichert');
      } else if (e.code === 'F3') {
        e.preventDefault();
        setShowF3((v) => !v);
      } else if (e.code === 'F4') {
        e.preventDefault();
        const nextQ = engine.cycleQualityPreset();
        setSettings((prev) => ({ ...prev, quality: nextQ }));
        showToast(`Grafik-Preset: ${nextQ}`);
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

  const currentSlots = telemetry?.slots ?? createInitialInventory();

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
          onContinue={handleContinue}
          onStartNew={handleStartNew}
          onOpenSettings={() => setSubModal('settings')}
          onOpenControls={() => setSubModal('controls')}
          onDeleteSave={handleDeleteSave}
        />
      )}

      {/* Active Gameplay HUD */}
      {playState === 'playing' && telemetry && (
        <HUD
          telemetry={telemetry}
          icons={icons}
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
          icons={icons}
          mode={telemetry.mode}
          gridSize={subModal === 'crafting_table' ? 3 : 2}
          onUpdateSlots={handleUpdateSlots}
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

      {/* Pause Modal */}
      {playState === 'paused' && subModal === 'none' && (
        <PauseModal
          onResume={handleResume}
          onOpenSettings={() => setSubModal('settings')}
          onOpenControls={() => setSubModal('controls')}
          onMainMenu={handleBackToTitle}
        />
      )}

      {/* Settings & Controls Sub-Modals */}
      {subModal === 'settings' && (
        <SettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onClose={() => setSubModal('none')}
        />
      )}

      {subModal === 'controls' && <ControlsModal onClose={() => setSubModal('none')} />}

      {/* Death Modal */}
      {playState === 'gameover' && (
        <DeathModal onRespawn={handleRespawn} onMainMenu={handleBackToTitle} />
      )}

      {/* Subtle Toast Banner */}
      {toastMsg && (
        <div className="glass-hud fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-md text-xs font-medium text-amber-200 pointer-events-none">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
