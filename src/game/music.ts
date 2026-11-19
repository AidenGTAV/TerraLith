// ============================================================================
// PURE PROCEDURAL BACKGROUND MUSIC COMPOSER & SCHEDULER (ZERO DOM / AUDIO DEPS)
// ============================================================================

export type MusicMood =
  | 'meadow_day'
  | 'golden_dusk'
  | 'starlight_night'
  | 'coastal_breeze'
  | 'desert_stillness';

export interface MusicEnvironmentInput {
  active: boolean;
  sunElev: number; // -1..1
  biomeBlend: number; // 0 = forest/plains, 1 = desert
  oceanBlend: number; // 0..1
  eyesUnderwater: boolean;
}

export interface MusicNoteEvent {
  delaySec: number;
  midi: number;
  durationSec: number;
  velocity: number; // 0..1
  pan: number; // -0.6..0.6
  voice: 'piano' | 'pad';
}

export interface MusicPhrase {
  mood: MusicMood;
  durationSec: number;
  events: MusicNoteEvent[];
}

export interface MusicSchedulerState {
  phase: 'silence' | 'playing';
  timerSec: number;
  phraseCount: number;
  lastMood: MusicMood | null;
}

export interface MusicStepResult {
  state: MusicSchedulerState;
  triggeredPhrase: MusicPhrase | null;
}

// Consonant, warm ambient/piano scales (MIDI notes in middle-to-upper octaves)
const MOOD_SCALES: Record<MusicMood, { root: number; melody: number[]; bass: number[]; tempoSec: number }> = {
  // F Lydian / Major9 — sunny, pastoral, gentle wonder
  meadow_day: {
    root: 53, // F3
    melody: [65, 67, 69, 72, 74, 76, 77, 79, 81],
    bass: [53, 57, 60, 62],
    tempoSec: 1.55,
  },
  // C Maj7 / Add9 — warm amber horizon sunset
  golden_dusk: {
    root: 48, // C3
    melody: [60, 62, 64, 67, 69, 71, 72, 74, 76],
    bass: [48, 52, 55, 57],
    tempoSec: 1.85,
  },
  // D Dorian / Minor9 — hushed nocturnal stars & torchlight
  starlight_night: {
    root: 50, // D3
    melody: [62, 64, 65, 69, 71, 72, 74, 76, 77],
    bass: [50, 53, 57, 60],
    tempoSec: 2.15,
  },
  // G Major Pentatonic / Sus2 — open airy coastal horizon
  coastal_breeze: {
    root: 55, // G3
    melody: [62, 64, 67, 69, 71, 74, 76, 79],
    bass: [55, 59, 62, 64],
    tempoSec: 1.75,
  },
  // A Minor Pentatonic / Sus4 — sparse warm desert stillness
  desert_stillness: {
    root: 57, // A3
    melody: [64, 67, 69, 72, 74, 76, 79],
    bass: [52, 57, 60, 64],
    tempoSec: 2.05,
  },
};

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function selectMusicMood(env: MusicEnvironmentInput): MusicMood {
  if (env.sunElev < -0.14) return 'starlight_night';
  if (env.sunElev < 0.16) return 'golden_dusk';
  if (env.oceanBlend > 0.42) return 'coastal_breeze';
  if (env.biomeBlend > 0.58) return 'desert_stillness';
  return 'meadow_day';
}

export function createInitialMusicSchedulerState(): MusicSchedulerState {
  // Peaceful short intro wait (~9s) so the player first hears the living world before the first gentle piano phrase
  return {
    phase: 'silence',
    timerSec: 9.0,
    phraseCount: 0,
    lastMood: null,
  };
}

/**
 * Generates a calm, sparse 14–26 second ambient/piano phrase with warm pad swells
 * and breathing felt-piano notes that complement the biome soundscape.
 */
export function generateMusicPhrase(
  mood: MusicMood,
  rng: () => number = Math.random
): MusicPhrase {
  const palette = MOOD_SCALES[mood];
  const events: MusicNoteEvent[] = [];

  // 2–3 slow ambient pad chords anchoring the phrase softly underneath
  const chordCount = rng() < 0.55 ? 2 : 3;
  const chordSpan = palette.tempoSec * 4.5;
  let totalDur = chordCount * chordSpan + 2.5;

  for (let c = 0; c < chordCount; c++) {
    const chordStart = c * chordSpan;
    const bassMidi = palette.bass[c % palette.bass.length];
    const fifthMidi = bassMidi + 7;
    const padDur = chordSpan + 1.8;

    events.push({
      delaySec: chordStart,
      midi: bassMidi,
      durationSec: padDur,
      velocity: 0.32 + rng() * 0.1,
      pan: -0.22 + rng() * 0.12,
      voice: 'pad',
    });
    events.push({
      delaySec: chordStart + 0.18,
      midi: fifthMidi,
      durationSec: padDur - 0.2,
      velocity: 0.24 + rng() * 0.08,
      pan: 0.16 + rng() * 0.14,
      voice: 'pad',
    });
  }

  // Sparse felt-piano melodic contour (7–12 delicate notes with natural pauses)
  let cursor = 0.65 + rng() * 0.5;
  let prevIdx = Math.floor(rng() * Math.min(4, palette.melody.length));
  const noteTarget = 7 + Math.floor(rng() * 5);

  for (let i = 0; i < noteTarget; i++) {
    if (cursor > totalDur - 2.6) break;

    // Stepwise melodic motion with occasional gentle 3rd/5th leap
    const stepChoices = [-2, -1, -1, 1, 1, 2];
    const step = stepChoices[Math.floor(rng() * stepChoices.length)];
    const nextIdx = Math.max(0, Math.min(palette.melody.length - 1, prevIdx + step));
    prevIdx = nextIdx;

    const midi = palette.melody[nextIdx];
    const dur = 2.4 + rng() * 2.1;
    const vel = 0.36 + rng() * 0.26;
    const pan = (rng() - 0.5) * 0.72;

    events.push({
      delaySec: cursor,
      midi,
      durationSec: dur,
      velocity: vel,
      pan,
      voice: 'piano',
    });

    // Occasional soft left-hand accompaniment octave/fifth
    if (i % 3 === 0 && rng() < 0.65) {
      const accompMidi = palette.bass[Math.floor(rng() * palette.bass.length)];
      events.push({
        delaySec: cursor + 0.04,
        midi: accompMidi,
        durationSec: dur + 0.8,
        velocity: vel * 0.62,
        pan: -pan * 0.5,
        voice: 'piano',
      });
    }

    // Natural rubato spacing — sometimes a two-note sigh, sometimes a long contemplative breath
    const gapMul = rng() < 0.28 ? 0.65 : rng() < 0.75 ? 1.15 : 1.95;
    cursor += palette.tempoSec * gapMul * (0.88 + rng() * 0.24);
    totalDur = Math.max(totalDur, cursor + dur + 0.8);
  }

  events.sort((a, b) => a.delaySec - b.delaySec);
  return {
    mood,
    durationSec: totalDur,
    events,
  };
}

/**
 * Advances the occasional background music scheduler.
 * Alternates between gentle phrases and peaceful 22–46s silent interludes.
 */
export function stepMusicScheduler(
  state: MusicSchedulerState,
  dt: number,
  env: MusicEnvironmentInput,
  rng: () => number = Math.random
): MusicStepResult {
  if (!env.active || dt <= 0) {
    return { state, triggeredPhrase: null };
  }

  const clampedDt = Math.min(dt, 0.25);
  const nextTimer = state.timerSec - clampedDt;

  if (nextTimer > 0) {
    return {
      state: { ...state, timerSec: nextTimer },
      triggeredPhrase: null,
    };
  }

  if (state.phase === 'silence') {
    const mood = selectMusicMood(env);
    const phrase = generateMusicPhrase(mood, rng);
    return {
      state: {
        phase: 'playing',
        timerSec: phrase.durationSec,
        phraseCount: state.phraseCount + 1,
        lastMood: mood,
      },
      triggeredPhrase: phrase,
    };
  }

  // Phrase finished -> enter a calm silent interlude (22 to 46 seconds)
  const silenceSec = 22 + rng() * 24;
  return {
    state: {
      ...state,
      phase: 'silence',
      timerSec: silenceSec,
    },
    triggeredPhrase: null,
  };
}
