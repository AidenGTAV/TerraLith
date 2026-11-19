import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_CATEGORY_ORDER,
  DEFAULT_AUDIO_VOLUMES,
  DEFAULT_MASTER_VOLUME,
  clampVolume,
  computeEffectiveChannelGain,
  normalizeAudioVolumes,
  toggleChannelMute,
  type AudioVolumes,
} from './audioMix';
import { DEFAULT_SETTINGS, type GameSettings } from './constants';
import { loadGlobalSettings, saveGlobalSettings } from './storage';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

test('clampVolume clamps boundaries, rounds precision, and falls back on non-finite values', () => {
  assert.equal(clampVolume(-0.4), 0);
  assert.equal(clampVolume(1.8), 1);
  assert.equal(clampVolume(0.35), 0.35);
  assert.equal(clampVolume(NaN, 0.7), 0.7);
  assert.equal(clampVolume(undefined, 0.65), 0.65);
  assert.equal(clampVolume(Infinity, 0.5), 0.5);
});

test('normalizeAudioVolumes hydrates missing categories and sanitizes out-of-range values', () => {
  const fromNull = normalizeAudioVolumes(null);
  assert.deepEqual(fromNull, DEFAULT_AUDIO_VOLUMES);

  const partial = normalizeAudioVolumes({
    music: 0.25,
    animals: 0,
    weather: 1.5,
    hostiles: -0.2,
    blocks: Number.NaN,
  });

  assert.equal(partial.music, 0.25);
  assert.equal(partial.animals, 0);
  assert.equal(partial.weather, 1);
  assert.equal(partial.hostiles, 0);
  assert.equal(partial.blocks, DEFAULT_AUDIO_VOLUMES.blocks);
  assert.equal(partial.ambience, DEFAULT_AUDIO_VOLUMES.ambience);
  assert.equal(partial.player, DEFAULT_AUDIO_VOLUMES.player);
  assert.equal(partial.ui, DEFAULT_AUDIO_VOLUMES.ui);
});

test('computeEffectiveChannelGain combines master, category, and mute flag accurately', () => {
  assert.equal(computeEffectiveChannelGain(0.8, 0.5, false), 0.4);
  assert.equal(computeEffectiveChannelGain(0.8, 0.5, true), 0);
  assert.equal(computeEffectiveChannelGain(0, 1, false), 0);
  assert.equal(computeEffectiveChannelGain(1, 0, false), 0);
});

test('toggleChannelMute mutes while remembering prior level and restores cleanly', () => {
  const muted = toggleChannelMute(0.45);
  assert.equal(muted.nextVolume, 0);
  assert.equal(muted.rememberedVolume, 0.45);

  const restored = toggleChannelMute(muted.nextVolume, muted.rememberedVolume);
  assert.equal(restored.nextVolume, 0.45);

  const fallbackRestore = toggleChannelMute(0, 0, DEFAULT_MASTER_VOLUME);
  assert.equal(fallbackRestore.nextVolume, DEFAULT_MASTER_VOLUME);
});

test('saveGlobalSettings and loadGlobalSettings persist all audioVolumes and migrate legacy settings', () => {
  const mem = new MemoryStorage();
  const customVolumes: AudioVolumes = {
    music: 0.3,
    animals: 0.85,
    hostiles: 0.6,
    ambience: 0.75,
    weather: 0.4,
    blocks: 0.9,
    player: 0.55,
    ui: 0.2,
  };
  const customSettings: GameSettings = {
    ...DEFAULT_SETTINGS,
    masterVolume: 0.8,
    audioVolumes: customVolumes,
  };

  assert.equal(saveGlobalSettings(customSettings, mem), true);
  const loaded = loadGlobalSettings(mem);
  assert.ok(loaded);
  assert.equal(loaded.masterVolume, 0.8);
  for (const cat of AUDIO_CATEGORY_ORDER) {
    assert.equal(loaded.audioVolumes[cat], customVolumes[cat]);
  }

  // Legacy settings JSON without audioVolumes should hydrate cleanly with defaults
  mem.setItem('terralith_settings_v1', JSON.stringify({ language: 'en', masterVolume: 0.5 }));
  const migrated = loadGlobalSettings(mem);
  assert.ok(migrated);
  assert.equal(migrated.language, 'en');
  assert.equal(migrated.masterVolume, 0.5);
  assert.deepEqual(migrated.audioVolumes, DEFAULT_AUDIO_VOLUMES);
});
