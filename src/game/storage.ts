// ============================================================================
// PERSISTENCE (localStorage): WORLD DIFFS, PLAYER, SETTINGS, AI PROFILE
// ============================================================================

import {
  DEFAULT_SETTINGS,
  SAVE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  WORLDS_STORAGE_KEY,
  type GameMode,
  type GameSettings,
  type Language,
  type WeatherId,
} from './constants';
import { normalizeKeyBindings } from './keybindings';
import { createInitialArmorSlots, type ArmorSlots, type FurnaceState, type SlotArray } from './rules';

export interface PlayerProfileStats {
  totalPlaySeconds: number;
  blocksBuilt: number;
  blocksMined: number;
  highBuildingEvents: number; // placing blocks high up / towers
  enclosedShelterEvents: number;
  zombiesKilled: number;
  skeletonsKilled?: number;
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
  worldId?: string;
  worldName?: string;
  seedInput?: string;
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
  torchFacings?: Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']>;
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
    skeletonsKilled: 0,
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
  const hostilesKilled = profile.zombiesKilled + (profile.skeletonsKilled ?? 0);
  if (profile.blocksBuilt > 25 && profile.highBuildingEvents > 6) return 'builder';
  if (hostilesKilled >= 5 && hostilesKilled > profile.blocksBuilt * 0.2) return 'fighter';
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
    parsed.settings = {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings || {}),
      keyBindings: normalizeKeyBindings(parsed.settings?.keyBindings),
    };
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

// ============================================================================
// MULTI-WORLD STORAGE & DETERMINISTIC SEED PARSING
// ============================================================================

export interface WorldRecord {
  id: string;
  name: string;
  seedInput: string;
  seed: number;
  mode: GameMode;
  createdAt: string;
  updatedAt: string;
  save: SaveGameData | null;
}

export function generateRandomSeedString(): string {
  return String(Math.floor(Math.random() * 899999 + 100000));
}

/**
 * Parses a user-entered seed string (numeric or arbitrary text) into a
 * deterministic positive 32-bit integer seed.
 */
export function parseWorldSeed(raw: string): { seed: number; seedInput: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    const fallback = generateRandomSeedString();
    return { seed: Number(fallback), seedInput: fallback };
  }
  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isSafeInteger(num)) {
      const normalized = Math.abs(Math.trunc(num)) % 2147483647;
      return { seed: normalized === 0 ? 1 : normalized, seedInput: trimmed };
    }
  }
  // Deterministic FNV-1a 32-bit hash for text seeds (e.g. "Dracheninsel")
  let hash = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const unsigned = (hash >>> 0) % 999999999;
  return { seed: unsigned === 0 ? 1 : unsigned, seedInput: trimmed };
}

export function createWorldId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `w_${Date.now().toString(36)}_${rand}`;
}

export function createWorldRecord(params: {
  name: string;
  seedInput: string;
  mode: GameMode;
  id?: string;
  save?: SaveGameData | null;
}): WorldRecord {
  const now = new Date().toISOString();
  const parsed = parseWorldSeed(params.seedInput);
  const cleanName = params.name.trim() || 'TerraLith';
  return {
    id: params.id ?? createWorldId(),
    name: cleanName,
    seedInput: parsed.seedInput,
    seed: parsed.seed,
    mode: params.mode,
    createdAt: now,
    updatedAt: params.save?.savedAt ?? now,
    save: params.save ?? null,
  };
}

function hydrateSaveData(parsed: SaveGameData | null | undefined): SaveGameData | null {
  if (!parsed || typeof parsed.seed !== 'number' || !parsed.player) return null;
  return {
    ...parsed,
    settings: {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings || {}),
      keyBindings: normalizeKeyBindings(parsed.settings?.keyBindings),
    },
    armor: { ...createInitialArmorSlots(), ...(parsed.armor || {}) },
    playerProfile: { ...createDefaultProfile(), ...(parsed.playerProfile || {}) },
    directorStats: { ...createDefaultDirectorStats(), ...(parsed.directorStats || {}) },
  };
}

export function saveGlobalSettings(settings: GameSettings, storage?: Storage | null): boolean {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    if (!target) return false;
    target.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function loadGlobalSettings(storage?: Storage | null): GameSettings | null {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    if (!target) return null;
    const raw = target.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      keyBindings: normalizeKeyBindings(parsed?.keyBindings),
    };
  } catch {
    return null;
  }
}

function sortWorldsByUpdatedDesc(worlds: WorldRecord[]): WorldRecord[] {
  return [...worlds].sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tb - ta;
  });
}

export function saveWorldsToStorage(worlds: WorldRecord[], storage?: Storage | null): boolean {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    if (!target) return false;
    target.setItem(WORLDS_STORAGE_KEY, JSON.stringify(worlds));
    return true;
  } catch {
    return false;
  }
}

export function loadWorldsFromStorage(storage?: Storage | null, defaultLang: Language = 'de'): WorldRecord[] {
  try {
    const target = storage === undefined ? getSafeLocalStorage() : storage;
    let raw: string | null = null;
    if (target) {
      try {
        raw = target.getItem(WORLDS_STORAGE_KEY);
      } catch {
        raw = null;
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid: WorldRecord[] = [];
        for (const item of parsed) {
          if (!item || typeof item.id !== 'string' || typeof item.seed !== 'number') continue;
          valid.push({
            id: item.id,
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'TerraLith',
            seedInput: typeof item.seedInput === 'string' && item.seedInput.trim() ? item.seedInput : String(item.seed),
            seed: item.seed,
            mode: item.mode === 'creative' ? 'creative' : 'survival',
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
            save: hydrateSaveData(item.save),
          });
        }
        return sortWorldsByUpdatedDesc(valid);
      }
    }

    // Legacy single-save & embedded standalone HTML migration
    const legacy = loadGameFromStorage(storage);
    if (legacy) {
      const migrated: WorldRecord = {
        id: legacy.worldId || createWorldId(),
        name:
          legacy.worldName?.trim() ||
          (defaultLang === 'en' ? 'Saved World' : 'Gespeicherte Welt'),
        seedInput: legacy.seedInput?.trim() || String(legacy.seed),
        seed: legacy.seed,
        mode: legacy.mode === 'creative' ? 'creative' : 'survival',
        createdAt: legacy.savedAt || new Date().toISOString(),
        updatedAt: legacy.savedAt || new Date().toISOString(),
        save: hydrateSaveData(legacy),
      };
      saveWorldsToStorage([migrated], storage);
      return [migrated];
    }

    return [];
  } catch {
    return [];
  }
}

export function upsertWorldInStorage(world: WorldRecord, storage?: Storage | null): WorldRecord[] {
  const existing = loadWorldsFromStorage(storage);
  const idx = existing.findIndex((w) => w.id === world.id);
  const next = idx >= 0 ? existing.map((w, i) => (i === idx ? world : w)) : [world, ...existing];
  const sorted = sortWorldsByUpdatedDesc(next);
  saveWorldsToStorage(sorted, storage);
  return sorted;
}

export function updateWorldMetadata(
  worldId: string,
  patch: { name?: string; mode?: GameMode },
  storage?: Storage | null
): WorldRecord[] {
  const existing = loadWorldsFromStorage(storage);
  const now = new Date().toISOString();
  const next = existing.map((w) => {
    if (w.id !== worldId) return w;
    const nextName = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : w.name;
    const nextMode = patch.mode ?? w.mode;
    const nextSave: SaveGameData | null = w.save
      ? {
          ...w.save,
          worldId: w.id,
          worldName: nextName,
          seedInput: w.seedInput,
          mode: nextMode,
          savedAt: now,
          player: {
            ...w.save.player,
            flying: nextMode === 'creative' ? w.save.player.flying : false,
          },
        }
      : null;
    return {
      ...w,
      name: nextName,
      mode: nextMode,
      updatedAt: now,
      save: nextSave,
    };
  });
  const sorted = sortWorldsByUpdatedDesc(next);
  saveWorldsToStorage(sorted, storage);
  return sorted;
}

export function deleteWorldFromStorage(worldId: string, storage?: Storage | null): WorldRecord[] {
  const existing = loadWorldsFromStorage(storage);
  const remaining = existing.filter((w) => w.id !== worldId);
  saveWorldsToStorage(remaining, storage);
  if (remaining.length === 0) {
    deleteSaveFromStorage(storage);
  }
  return remaining;
}
