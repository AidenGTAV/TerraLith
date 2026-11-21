// ============================================================================
// PERSISTENCE (localStorage): WORLD DIFFS, PLAYER, SETTINGS, AI PROFILE
// ============================================================================

import {
  DEFAULT_SETTINGS,
  getDefaultRoleForMode,
  SAVE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  WORLDS_STORAGE_KEY,
  type GameMode,
  type GameSettings,
  type Language,
  type PlayerRole,
  type WeatherId,
} from './constants';
import { clampVolume, DEFAULT_MASTER_VOLUME, normalizeAudioVolumes } from './audioMix';
import { normalizeKeyBindings } from './keybindings';
import {
  createInitialArmorSlots,
  sanitizeUnlockedRecipes,
  type ArmorSlots,
  type BlockMeta,
  type FurnaceState,
  type SlotArray,
} from './rules';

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

export interface SavedBoat {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface SavedMob {
  kind: 'animal' | 'zombie' | 'skeleton' | 'spider' | 'creeper' | 'wolf' | 'fish' | 'dolphin' | 'turtle' | 'bird';
  species: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  isBaby?: boolean;
  skeletonWeapon?: 'bow' | 'sword';
  age?: number;
  playerFamiliarity?: number;
  homeBeach?: [number, number, number];
  hasEggClutch?: boolean;
  tamed?: boolean;
  sitting?: boolean;
  collarColor?: string;
  breedCooldown?: number;
  growthTimer?: number;
}

export interface SavedBedSpawn {
  x: number;
  y: number;
  z: number;
  bedPos: [number, number, number];
}

export interface SaveGameData {
  version: number;
  worldId?: string;
  worldName?: string;
  seedInput?: string;
  savedAt: string; // ISO timestamp
  seed: number;
  mode: GameMode;
  role?: PlayerRole;
  customSpawn?: { x: number; y: number; z: number };
  bedSpawn?: SavedBedSpawn;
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
  unlockedRecipes?: string[];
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
  coveredPlants?: Array<[string, number]>;
  torchFacings?: Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']>;
  blockMeta?: Array<[string, BlockMeta]>;
  waterLevels?: Array<[string, number]>;
  furnaces?: Record<string, FurnaceState>;
  chests?: Record<string, SlotArray>;
  boats?: SavedBoat[];
  mobs?: SavedMob[];
  thumbnail?: string;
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
      masterVolume: clampVolume(parsed.settings?.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(parsed.settings?.audioVolumes),
      keyBindings: normalizeKeyBindings(parsed.settings?.keyBindings),
    };
    parsed.armor = { ...createInitialArmorSlots(), ...(parsed.armor || {}) };
    if (Array.isArray(parsed.unlockedRecipes)) {
      parsed.unlockedRecipes = sanitizeUnlockedRecipes(parsed.unlockedRecipes);
    } else {
      delete parsed.unlockedRecipes;
    }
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
  role: PlayerRole;
  createdAt: string;
  updatedAt: string;
  thumbnail?: string;
  save: SaveGameData | null;
}

export function normalizePlayerRole(raw: unknown, mode: GameMode): PlayerRole {
  if (raw === 'admin' || raw === 'player') return raw;
  return getDefaultRoleForMode(mode);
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
  role?: PlayerRole;
  id?: string;
  thumbnail?: string;
  save?: SaveGameData | null;
}): WorldRecord {
  const now = new Date().toISOString();
  const parsed = parseWorldSeed(params.seedInput);
  const cleanName = params.name.trim() || 'TerraLith';
  const thumb = sanitizeThumbnail(params.thumbnail ?? params.save?.thumbnail);
  const role = normalizePlayerRole(params.role ?? params.save?.role, params.mode);
  return {
    id: params.id ?? createWorldId(),
    name: cleanName,
    seedInput: parsed.seedInput,
    seed: parsed.seed,
    mode: params.mode,
    role,
    createdAt: now,
    updatedAt: params.save?.savedAt ?? now,
    ...(thumb ? { thumbnail: thumb } : {}),
    save: params.save ? { ...params.save, role } : null,
  };
}

function sanitizeThumbnail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,') ||
    trimmed.startsWith('data:image/png;base64,')
  ) {
    // Reject absurdly oversized strings (> 180 KB) to keep localStorage responsive
    if (trimmed.length <= 180_000) return trimmed;
  }
  return undefined;
}

function sanitizeSavedBoats(raw: unknown): SavedBoat[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SavedBoat[] = [];
  for (const b of raw) {
    if (
      b &&
      typeof b === 'object' &&
      Number.isFinite((b as SavedBoat).x) &&
      Number.isFinite((b as SavedBoat).y) &&
      Number.isFinite((b as SavedBoat).z) &&
      Number.isFinite((b as SavedBoat).yaw)
    ) {
      out.push({
        x: (b as SavedBoat).x,
        y: (b as SavedBoat).y,
        z: (b as SavedBoat).z,
        yaw: (b as SavedBoat).yaw,
      });
    }
  }
  return out;
}

const VALID_MOB_KINDS = new Set(['animal', 'zombie', 'skeleton', 'spider', 'creeper', 'wolf', 'fish', 'dolphin', 'turtle', 'bird']);

function sanitizeSavedMobs(raw: unknown): SavedMob[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SavedMob[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const item = m as SavedMob;
    if (
      !VALID_MOB_KINDS.has(item.kind) ||
      typeof item.species !== 'string' ||
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y) ||
      !Number.isFinite(item.z) ||
      !Number.isFinite(item.yaw) ||
      !Number.isFinite(item.hp)
    ) {
      continue;
    }
    const clean: SavedMob = {
      kind: item.kind,
      species: item.species,
      x: item.x,
      y: item.y,
      z: item.z,
      yaw: item.yaw,
      hp: Math.max(1, item.hp),
    };
    if (typeof item.isBaby === 'boolean') clean.isBaby = item.isBaby;
    if (item.skeletonWeapon === 'bow' || item.skeletonWeapon === 'sword') {
      clean.skeletonWeapon = item.skeletonWeapon;
    }
    if (typeof item.age === 'number' && Number.isFinite(item.age)) clean.age = item.age;
    if (typeof item.playerFamiliarity === 'number' && Number.isFinite(item.playerFamiliarity)) {
      clean.playerFamiliarity = item.playerFamiliarity;
    }
    if (
      Array.isArray(item.homeBeach) &&
      item.homeBeach.length === 3 &&
      item.homeBeach.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      clean.homeBeach = [item.homeBeach[0], item.homeBeach[1], item.homeBeach[2]];
    }
    if (typeof item.hasEggClutch === 'boolean') clean.hasEggClutch = item.hasEggClutch;
    if (typeof item.tamed === 'boolean') clean.tamed = item.tamed;
    if (typeof item.sitting === 'boolean') clean.sitting = item.sitting;
    if (typeof item.collarColor === 'string' && item.collarColor.length <= 24) clean.collarColor = item.collarColor;
    if (typeof item.breedCooldown === 'number' && Number.isFinite(item.breedCooldown) && item.breedCooldown > 0) {
      clean.breedCooldown = item.breedCooldown;
    }
    if (typeof item.growthTimer === 'number' && Number.isFinite(item.growthTimer) && item.growthTimer > 0) {
      clean.growthTimer = item.growthTimer;
    }
    out.push(clean);
  }
  return out;
}

function sanitizeCustomSpawn(raw: unknown): { x: number; y: number; z: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { x?: unknown; y?: unknown; z?: unknown };
  if (
    typeof r.x === 'number' &&
    Number.isFinite(r.x) &&
    typeof r.y === 'number' &&
    Number.isFinite(r.y) &&
    typeof r.z === 'number' &&
    Number.isFinite(r.z)
  ) {
    return { x: r.x, y: r.y, z: r.z };
  }
  return undefined;
}

function sanitizeBedSpawn(raw: unknown): SavedBedSpawn | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { x?: unknown; y?: unknown; z?: unknown; bedPos?: unknown };
  if (
    typeof r.x === 'number' &&
    Number.isFinite(r.x) &&
    typeof r.y === 'number' &&
    Number.isFinite(r.y) &&
    typeof r.z === 'number' &&
    Number.isFinite(r.z) &&
    Array.isArray(r.bedPos) &&
    r.bedPos.length === 3 &&
    r.bedPos.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    return {
      x: r.x,
      y: r.y,
      z: r.z,
      bedPos: [Math.floor(r.bedPos[0]), Math.floor(r.bedPos[1]), Math.floor(r.bedPos[2])],
    };
  }
  return undefined;
}

function hydrateSaveData(parsed: SaveGameData | null | undefined): SaveGameData | null {
  if (!parsed || typeof parsed.seed !== 'number' || !parsed.player) return null;
  const thumb = sanitizeThumbnail(parsed.thumbnail);
  const boats = sanitizeSavedBoats(parsed.boats);
  const mobs = sanitizeSavedMobs(parsed.mobs);
  const mode: GameMode = parsed.mode === 'creative' ? 'creative' : 'survival';
  const role = normalizePlayerRole(parsed.role, mode);
  const customSpawn = sanitizeCustomSpawn(parsed.customSpawn);
  const bedSpawn = sanitizeBedSpawn(parsed.bedSpawn);
  const hasExplicitUnlocked = Array.isArray(parsed.unlockedRecipes);
  const unlockedRecipes = hasExplicitUnlocked
    ? sanitizeUnlockedRecipes(parsed.unlockedRecipes)
    : undefined;
  return {
    ...parsed,
    mode,
    role,
    ...(customSpawn ? { customSpawn } : {}),
    ...(bedSpawn ? { bedSpawn } : {}),
    settings: {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings || {}),
      masterVolume: clampVolume(parsed.settings?.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(parsed.settings?.audioVolumes),
      keyBindings: normalizeKeyBindings(parsed.settings?.keyBindings),
    },
    armor: { ...createInitialArmorSlots(), ...(parsed.armor || {}) },
    ...(unlockedRecipes !== undefined ? { unlockedRecipes } : {}),
    playerProfile: { ...createDefaultProfile(), ...(parsed.playerProfile || {}) },
    directorStats: { ...createDefaultDirectorStats(), ...(parsed.directorStats || {}) },
    ...(boats !== undefined ? { boats } : {}),
    ...(mobs !== undefined ? { mobs } : {}),
    ...(thumb ? { thumbnail: thumb } : {}),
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
      masterVolume: clampVolume(parsed?.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(parsed?.audioVolumes),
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
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) return false;

  // Avoid duplicating thumbnail inside both world.thumbnail and world.save.thumbnail
  const compact = worlds.map((w) => {
    const thumb = sanitizeThumbnail(w.thumbnail ?? w.save?.thumbnail);
    const cleanSave = w.save ? { ...w.save } : null;
    if (cleanSave && 'thumbnail' in cleanSave) {
      delete cleanSave.thumbnail;
    }
    return {
      ...w,
      ...(thumb ? { thumbnail: thumb } : {}),
      save: cleanSave,
    };
  });

  try {
    target.setItem(WORLDS_STORAGE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    // Quota fallback: keep thumbnail only on the 3 most recent worlds, then strip all if still over quota
    try {
      const trimmed = compact.map((w, idx) => {
        if (idx < 3) return w;
        const copy = { ...w };
        delete copy.thumbnail;
        return copy;
      });
      target.setItem(WORLDS_STORAGE_KEY, JSON.stringify(trimmed));
      return true;
    } catch {
      try {
        const noThumbs = compact.map((w) => {
          const copy = { ...w };
          delete copy.thumbnail;
          return copy;
        });
        target.setItem(WORLDS_STORAGE_KEY, JSON.stringify(noThumbs));
        return true;
      } catch {
        return false;
      }
    }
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
          const hydratedSave = hydrateSaveData(item.save);
          const thumb = sanitizeThumbnail(item.thumbnail ?? hydratedSave?.thumbnail);
          const worldMode: GameMode = item.mode === 'creative' ? 'creative' : 'survival';
          const worldRole = normalizePlayerRole(item.role ?? hydratedSave?.role, worldMode);
          valid.push({
            id: item.id,
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'TerraLith',
            seedInput: typeof item.seedInput === 'string' && item.seedInput.trim() ? item.seedInput : String(item.seed),
            seed: item.seed,
            mode: worldMode,
            role: worldRole,
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
            ...(thumb ? { thumbnail: thumb } : {}),
            save: hydratedSave ? { ...hydratedSave, role: worldRole } : null,
          });
        }
        return sortWorldsByUpdatedDesc(valid);
      }
    }

    // Legacy single-save & embedded standalone HTML migration
    const legacy = loadGameFromStorage(storage);
    if (legacy) {
      const hydrated = hydrateSaveData(legacy);
      const thumb = sanitizeThumbnail(hydrated?.thumbnail);
      const legacyMode: GameMode = legacy.mode === 'creative' ? 'creative' : 'survival';
      const legacyRole = normalizePlayerRole(legacy.role, legacyMode);
      const migrated: WorldRecord = {
        id: legacy.worldId || createWorldId(),
        name:
          legacy.worldName?.trim() ||
          (defaultLang === 'en' ? 'Saved World' : 'Gespeicherte Welt'),
        seedInput: legacy.seedInput?.trim() || String(legacy.seed),
        seed: legacy.seed,
        mode: legacyMode,
        role: legacyRole,
        createdAt: legacy.savedAt || new Date().toISOString(),
        updatedAt: legacy.savedAt || new Date().toISOString(),
        ...(thumb ? { thumbnail: thumb } : {}),
        save: hydrated ? { ...hydrated, role: legacyRole } : null,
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
  patch: { name?: string; mode?: GameMode; role?: PlayerRole },
  storage?: Storage | null
): WorldRecord[] {
  const existing = loadWorldsFromStorage(storage);
  const now = new Date().toISOString();
  const next = existing.map((w) => {
    if (w.id !== worldId) return w;
    const nextName = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : w.name;
    const nextMode = patch.mode ?? w.mode;
    const nextRole = patch.role ?? w.role;
    const nextSave: SaveGameData | null = w.save
      ? {
          ...w.save,
          worldId: w.id,
          worldName: nextName,
          seedInput: w.seedInput,
          mode: nextMode,
          role: nextRole,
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
      role: nextRole,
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

// ============================================================================
// WORLD JSON EXPORT / IMPORT
// ============================================================================

export interface ExportedWorldFile {
  format: 'terralith-world';
  version: number;
  exportedAt: string;
  world: WorldRecord;
}

export function buildWorldJsonFilename(worldName: string): string {
  const slug = worldName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9äöüß_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'terralith-welt'}.terralith.json`;
}

export function serializeWorldToJson(world: WorldRecord): string {
  const thumb = sanitizeThumbnail(world.thumbnail ?? world.save?.thumbnail);
  const payload: ExportedWorldFile = {
    format: 'terralith-world',
    version: 1,
    exportedAt: new Date().toISOString(),
    world: {
      ...world,
      ...(thumb ? { thumbnail: thumb } : {}),
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedWorldJson(
  rawText: string,
  defaultLang: Language = 'de'
): { ok: true; world: WorldRecord } | { ok: false; error: string } {
  const errInvalid =
    defaultLang === 'en'
      ? 'Invalid TerraLith world JSON file.'
      : 'Ungültige TerraLith-Welt-JSON-Datei.';

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: defaultLang === 'en' ? 'File is not valid JSON.' : 'Datei enthält kein gültiges JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: errInvalid };
  }

  const obj = parsed as Record<string, unknown>;
  let candidateWorld: Record<string, unknown> | null = null;
  let candidateSave: SaveGameData | null = null;

  if (obj.format === 'terralith-world' && obj.world && typeof obj.world === 'object') {
    candidateWorld = obj.world as Record<string, unknown>;
    candidateSave = hydrateSaveData(candidateWorld.save as SaveGameData | null | undefined);
  } else if (typeof obj.seed === 'number' && obj.player && typeof obj.player === 'object') {
    // Also accept raw SaveGameData JSON exports
    candidateSave = hydrateSaveData(obj as unknown as SaveGameData);
  } else if (typeof obj.seed === 'number' && typeof obj.name === 'string') {
    candidateWorld = obj;
    candidateSave = hydrateSaveData(obj.save as SaveGameData | null | undefined);
  } else {
    return { ok: false, error: errInvalid };
  }

  const seedNum = candidateWorld
    ? Number(candidateWorld.seed)
    : candidateSave
    ? Number(candidateSave.seed)
    : NaN;
  if (!Number.isFinite(seedNum)) {
    return { ok: false, error: errInvalid };
  }

  const rawPlayer = candidateSave?.player;
  if (
    candidateSave &&
    (!rawPlayer ||
      !Number.isFinite(rawPlayer.x) ||
      !Number.isFinite(rawPlayer.y) ||
      !Number.isFinite(rawPlayer.z))
  ) {
    return { ok: false, error: errInvalid };
  }

  const now = new Date().toISOString();
  const newId = createWorldId();
  const rawName =
    (typeof candidateWorld?.name === 'string' && candidateWorld.name.trim()) ||
    candidateSave?.worldName?.trim() ||
    (defaultLang === 'en' ? 'Imported World' : 'Importierte Welt');
  const rawSeedInput =
    (typeof candidateWorld?.seedInput === 'string' && candidateWorld.seedInput.trim()) ||
    candidateSave?.seedInput?.trim() ||
    String(Math.trunc(Math.abs(seedNum)) || 1);
  const mode: GameMode =
    (candidateWorld?.mode ?? candidateSave?.mode) === 'creative' ? 'creative' : 'survival';
  const role: PlayerRole = normalizePlayerRole(candidateWorld?.role ?? candidateSave?.role, mode);
  const normalizedSeed = Math.max(1, Math.trunc(Math.abs(seedNum)) % 2147483647 || 1);
  const thumb = sanitizeThumbnail(candidateWorld?.thumbnail ?? candidateSave?.thumbnail);

  const normalizedSave: SaveGameData | null = candidateSave
    ? {
        ...candidateSave,
        worldId: newId,
        worldName: rawName,
        seedInput: rawSeedInput,
        seed: normalizedSeed,
        mode,
        role,
        savedAt: candidateSave.savedAt || now,
      }
    : null;

  const world: WorldRecord = {
    id: newId,
    name: rawName.slice(0, 48),
    seedInput: rawSeedInput.slice(0, 48),
    seed: normalizedSeed,
    mode,
    role,
    createdAt:
      typeof candidateWorld?.createdAt === 'string' && candidateWorld.createdAt
        ? candidateWorld.createdAt
        : now,
    updatedAt: now,
    ...(thumb ? { thumbnail: thumb } : {}),
    save: normalizedSave,
  };

  return { ok: true, world };
}

