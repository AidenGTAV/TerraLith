// ============================================================================
// PURE AUDIO MIXER CONFIGURATION, NORMALIZATION & GAIN HELPERS (ZERO DOM DEPS)
// ============================================================================

export type AudioCategory =
  | 'music'
  | 'animals'
  | 'hostiles'
  | 'ambience'
  | 'weather'
  | 'blocks'
  | 'player'
  | 'ui';

export type AudioVolumes = Record<AudioCategory, number>;

export const AUDIO_CATEGORY_ORDER: readonly AudioCategory[] = [
  'music',
  'animals',
  'hostiles',
  'ambience',
  'weather',
  'blocks',
  'player',
  'ui',
] as const;

export const DEFAULT_MASTER_VOLUME = 0.65;

export const DEFAULT_AUDIO_VOLUMES: AudioVolumes = {
  music: 1.0,
  animals: 1.0,
  hostiles: 1.0,
  ambience: 1.0,
  weather: 1.0,
  blocks: 1.0,
  player: 1.0,
  ui: 1.0,
};

export function clampVolume(value: unknown, fallback = 1.0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return Math.min(1, Math.max(0, fallback));
  }
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 100) / 100;
}

export function normalizeAudioVolumes(raw?: Partial<AudioVolumes> | null): AudioVolumes {
  const out: AudioVolumes = { ...DEFAULT_AUDIO_VOLUMES };
  if (!raw || typeof raw !== 'object') return out;
  for (const cat of AUDIO_CATEGORY_ORDER) {
    if (cat in raw) {
      out[cat] = clampVolume(raw[cat], DEFAULT_AUDIO_VOLUMES[cat]);
    }
  }
  return out;
}

export function computeEffectiveChannelGain(
  masterVolume: number,
  categoryVolume: number,
  muted: boolean
): number {
  if (muted) return 0;
  const master = clampVolume(masterVolume, DEFAULT_MASTER_VOLUME);
  const category = clampVolume(categoryVolume, 1.0);
  return master * category;
}

export function toggleChannelMute(
  currentVolume: number,
  rememberedVolume?: number,
  fallbackRestore = 1.0
): { nextVolume: number; rememberedVolume: number } {
  const cur = clampVolume(currentVolume, fallbackRestore);
  if (cur > 0.001) {
    return {
      nextVolume: 0,
      rememberedVolume: cur,
    };
  }
  const restore =
    rememberedVolume !== undefined && Number.isFinite(rememberedVolume) && rememberedVolume > 0.001
      ? clampVolume(rememberedVolume, fallbackRestore)
      : clampVolume(fallbackRestore, 1.0);
  return {
    nextVolume: restore,
    rememberedVolume: restore,
  };
}
