// ============================================================================
// PERSISTENCE (localStorage): WORLD DIFFS, PLAYER, SETTINGS, AI PROFILE
// ============================================================================

import { DEFAULT_SETTINGS, SAVE_STORAGE_KEY, type GameMode, type GameSettings, type Language, type WeatherId } from './constants';
import { createInitialArmorSlots, type ArmorSlots, type FurnaceState, type SlotArray } from './rules';

export interface PlayerProfileStats {
  totalPlaySeconds: number;
  blocksBuilt: number;
  blocksMined: number;
  highBuildingEvents: number; // placing blocks high up / towers
  enclosedShelterEvents: number;
  zombiesKilled: number;
  animalsKilled: number;
  damageTaken: number;
  sprintingSeconds: number;
  nightActivitySeconds: number;
  dayActivitySeconds: number;
  preferredStyle: 'builder' | 'fighter' | 'explorer' | 'balanced';
}

export interface DirectorSavedStats {
  aggressionLevel: number;
  totalSpawns: number;
  lastFightAgoSec: number;
  sectorHeat: number[]; // 8 directional sectors around player
}

export interface SaveGameData {
  version: number;
  savedAt: string; // ISO timestamp
  seed: number;
  mode: GameMode;
  player: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    health: number;
    hunger: number;
    flying: boolean;
  };
  hotbarIndex: number;
  inventory: SlotArray;
  armor?: ArmorSlots;
  timeOfDay: number; // 0..1
  weather: {
    current: WeatherId;
    next: WeatherId;
    transition: number;
    wetness: number;
    snowAmount: number;
    intensity?: number;
    nextIntensity?: number;
  };
  settings: GameSettings;
  // Only edited block diffs: [chunkKey, [[localIndex, blockId], ...]]
  chunkDiffs: Array<[string, Array<[number, number]>]>;
  snowLayers?: Array<[string, number]>;
  furnaces?: Record<string, FurnaceState>;
  chests?: Record<string, SlotArray>;
  playerProfile: PlayerProfileStats;
  directorStats: DirectorSavedStats;
}

export function createDefaultProfile(): PlayerProfileStats {
  return {
    totalPlaySeconds: 0,
    blocksBuilt: 0,
    blocksMined: 0,
    highBuildingEvents: 0,
    enclosedShelterEvents: 0,
    zombiesKilled: 0,
    animalsKilled: 0,
    damageTaken: 0,
    sprintingSeconds: 0,
    nightActivitySeconds: 0,
    dayActivitySeconds: 0,
    preferredStyle: 'balanced',
  };
}

export function createDefaultDirectorStats(): DirectorSavedStats {
  return {
    aggressionLevel: 0.5,
    totalSpawns: 0,
    lastFightAgoSec: 60,
    sectorHeat: [0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function computePreferredStyle(profile: PlayerProfileStats): PlayerProfileStats['preferredStyle'] {
  if (profile.blocksBuilt > 25 && profile.highBuildingEvents > 6) return 'builder';
  if (profile.zombiesKilled >= 5 && profile.zombiesKilled > profile.blocksBuilt * 0.2) return 'fighter';
  if (profile.sprintingSeconds > 45 && profile.blocksBuilt < 15) return 'explorer';
  return 'balanced';
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function saveGameToStorage(data: SaveGameData, storage?: Storage | null): boolean {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    if (!target) return false;
    target.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadGameFromStorage(storage?: Storage | null): SaveGameData | null {
  try {
    let parsed: SaveGameData | null = null;
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    let raw: string | null = null;
    if (target) {
      try {
        raw = target.getItem(SAVE_STORAGE_KEY);
      } catch {
        raw = null;
      }
    }
    if (raw) {
      parsed = JSON.parse(raw) as SaveGameData;
    } else if (typeof window !== 'undefined') {
      const embedded = (window as unknown as { __TERRALITH_EMBEDDED_SAVE__?: SaveGameData }).__TERRALITH_EMBEDDED_SAVE__;
      if (embedded && typeof embedded.seed === 'number' && embedded.player) {
        parsed = embedded;
      }
    }
    if (!parsed || typeof parsed.seed !== 'number' || !parsed.player) return null;
    parsed.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
    parsed.armor = { ...createInitialArmorSlots(), ...(parsed.armor || {}) };
    parsed.playerProfile = { ...createDefaultProfile(), ...(parsed.playerProfile || {}) };
    parsed.directorStats = { ...createDefaultDirectorStats(), ...(parsed.directorStats || {}) };
    return parsed;
  } catch {
    return null;
  }
}

export function deleteSaveFromStorage(storage?: Storage | null): void {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    if (!target) return;
    target.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function formatSaveTimestamp(iso: string, lang: Language = 'de'): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(lang === 'en' ? 'en-US' : 'de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
