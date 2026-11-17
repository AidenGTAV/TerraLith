// ============================================================================
// PERSISTENCE (localStorage): WORLD DIFFS, PLAYER, SETTINGS, AI PROFILE
// ============================================================================

import { DEFAULT_SETTINGS, SAVE_STORAGE_KEY, type GameMode, type GameSettings, type WeatherId } from './constants';
import { type FurnaceState, type SlotArray } from './rules';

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
  timeOfDay: number; // 0..1
  weather: {
    current: WeatherId;
    next: WeatherId;
    transition: number;
    wetness: number;
    snowAmount: number;
  };
  settings: GameSettings;
  // Only edited block diffs: [chunkKey, [[localIndex, blockId], ...]]
  chunkDiffs: Array<[string, Array<[number, number]>]>;
  furnaces?: Record<string, FurnaceState>;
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

export function saveGameToStorage(data: SaveGameData, storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadGameFromStorage(storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null): SaveGameData | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SaveGameData;
    if (!parsed || typeof parsed.seed !== 'number' || !parsed.player) return null;
    parsed.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
    parsed.playerProfile = { ...createDefaultProfile(), ...(parsed.playerProfile || {}) };
    parsed.directorStats = { ...createDefaultDirectorStats(), ...(parsed.directorStats || {}) };
    return parsed;
  } catch {
    return null;
  }
}

export function deleteSaveFromStorage(storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null): void {
  if (!storage) return;
  try {
    storage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function formatSaveTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('de-DE', {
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
