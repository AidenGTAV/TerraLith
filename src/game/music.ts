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

export type MusicVoice = 'piano' | 'pad' | 'harp' | 'cello' | 'bell';

export interface MusicNoteEvent {
  delaySec: number;
  midi: number;
  durationSec: number;
  velocity: number; // 0..1
  pan: number; // -0.65..0.65
  voice: MusicVoice;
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

interface ChordVoicing {
  /** Deep root for cello / left-hand piano anchor (MIDI ~40..55) */
  bass: number;
  /** Warm lush pad voicing (3 notes, MIDI ~50..69) */
  pad: [number, number, number];
  /** Arpeggio / harp tones spanning warm mid-to-upper register */
  arp: number[];
  /** Preferred consonant melody target notes for this chord (MIDI ~62..84) */
  targets: number[];
}

interface MoodPalette {
  barSec: number;
  scale: number[];
  tonicChord: ChordVoicing;
  progressions: ChordVoicing[][];
}

// Rich, consonant, emotionally resonant ambient progressions (Maj9, Add9, m9, Sus2, Sus4)
const MOOD_PALETTES: Record<MusicMood, MoodPalette> = {
  // F Major / F Lydian — sunlit meadows, pastoral warmth, gentle wonder
  meadow_day: {
    barSec: 3.7,
    scale: [60, 62, 64, 65, 67, 69, 70, 72, 74, 76, 77, 79, 81, 84],
    tonicChord: {
      bass: 41, // F2
      pad: [53, 60, 64], // F3 C4 E4
      arp: [53, 60, 65, 67, 69, 72],
      targets: [65, 69, 72, 76, 79],
    },
    progressions: [
      [
        // Fmaj9
        { bass: 41, pad: [53, 60, 64], arp: [53, 60, 65, 67, 69, 72], targets: [69, 72, 74, 76] },
        // C/E
        { bass: 40, pad: [52, 60, 67], arp: [55, 60, 64, 67, 72, 74], targets: [67, 72, 74, 76] },
        // Dm9
        { bass: 50, pad: [57, 62, 64], arp: [50, 57, 62, 64, 65, 69], targets: [65, 69, 72, 74] },
        // Bbmaj7
        { bass: 46, pad: [53, 58, 62], arp: [53, 58, 62, 65, 69, 72], targets: [65, 69, 70, 74] },
        // Fmaj9
        { bass: 41, pad: [53, 60, 67], arp: [53, 60, 65, 69, 72, 76], targets: [69, 72, 76, 77] },
        // Am7
        { bass: 45, pad: [55, 60, 64], arp: [52, 57, 60, 64, 67, 72], targets: [67, 69, 72, 76] },
        // Gm9
        { bass: 43, pad: [55, 58, 62], arp: [55, 58, 62, 65, 69, 74], targets: [65, 69, 70, 74] },
        // C9sus4
        { bass: 48, pad: [55, 58, 62], arp: [55, 60, 62, 65, 67, 72], targets: [67, 70, 72, 74] },
      ],
      [
        // Bbmaj7
        { bass: 46, pad: [53, 58, 62], arp: [53, 58, 62, 65, 69, 74], targets: [69, 70, 74, 77] },
        // Fadd9/A
        { bass: 45, pad: [53, 60, 67], arp: [53, 57, 60, 65, 67, 72], targets: [67, 69, 72, 76] },
        // Gm9
        { bass: 43, pad: [55, 58, 62], arp: [55, 58, 62, 65, 69, 74], targets: [65, 67, 69, 74] },
        // Csus2
        { bass: 48, pad: [55, 60, 62], arp: [55, 60, 62, 67, 72, 74], targets: [67, 72, 74, 79] },
        // Dm9
        { bass: 50, pad: [57, 62, 64], arp: [50, 57, 62, 64, 65, 72], targets: [69, 72, 74, 77] },
        // Bbmaj9
        { bass: 46, pad: [53, 60, 62], arp: [53, 58, 60, 62, 65, 69], targets: [65, 69, 72, 74] },
        // Fmaj9
        { bass: 41, pad: [53, 60, 64], arp: [53, 60, 65, 67, 69, 72], targets: [65, 69, 72, 76] },
        // C6/E
        { bass: 40, pad: [55, 60, 64], arp: [52, 57, 60, 64, 67, 72], targets: [67, 69, 72, 76] },
      ],
    ],
  },

  // C Major9 / A Minor9 — warm amber horizon sunset, nostalgic & tender
  golden_dusk: {
    barSec: 4.1,
    scale: [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83],
    tonicChord: {
      bass: 48, // C3
      pad: [55, 60, 64], // G3 C4 E4
      arp: [52, 55, 60, 62, 64, 71],
      targets: [64, 67, 71, 72, 74],
    },
    progressions: [
      [
        // Cmaj9
        { bass: 48, pad: [55, 60, 62], arp: [52, 55, 60, 62, 64, 71], targets: [67, 71, 72, 74] },
        // G6/B
        { bass: 47, pad: [55, 59, 64], arp: [50, 55, 59, 62, 64, 67], targets: [67, 71, 74, 76] },
        // Am9
        { bass: 45, pad: [55, 59, 64], arp: [52, 57, 59, 60, 64, 67], targets: [64, 67, 71, 72] },
        // Fmaj7
        { bass: 41, pad: [53, 57, 64], arp: [53, 57, 60, 64, 67, 69], targets: [64, 69, 72, 76] },
        // Dm9
        { bass: 50, pad: [53, 57, 64], arp: [50, 53, 57, 60, 64, 69], targets: [65, 69, 72, 74] },
        // G13sus4
        { bass: 43, pad: [53, 57, 60], arp: [50, 55, 60, 62, 64, 67], targets: [67, 69, 72, 74] },
        // Em7
        { bass: 40, pad: [52, 59, 62], arp: [52, 55, 59, 62, 67, 71], targets: [67, 71, 74, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 60], arp: [52, 57, 59, 60, 64, 71], targets: [64, 67, 69, 72] },
      ],
      [
        // Fmaj9
        { bass: 41, pad: [53, 60, 64], arp: [53, 57, 60, 64, 67, 69], targets: [67, 69, 72, 76] },
        // G6
        { bass: 43, pad: [55, 59, 64], arp: [50, 55, 59, 62, 64, 71], targets: [67, 71, 74, 76] },
        // Em7
        { bass: 40, pad: [55, 59, 62], arp: [52, 55, 59, 62, 67, 71], targets: [67, 71, 74, 79] },
        // Am9
        { bass: 45, pad: [55, 59, 64], arp: [52, 57, 59, 60, 64, 69], targets: [64, 69, 71, 72] },
        // Fmaj7
        { bass: 41, pad: [53, 57, 64], arp: [53, 57, 60, 64, 69, 72], targets: [64, 69, 72, 76] },
        // Dm9
        { bass: 50, pad: [53, 57, 60], arp: [50, 53, 57, 60, 64, 69], targets: [65, 69, 72, 74] },
        // Gsus4
        { bass: 43, pad: [55, 60, 62], arp: [50, 55, 60, 62, 67, 72], targets: [67, 72, 74, 79] },
        // Cmaj9
        { bass: 48, pad: [55, 60, 64], arp: [52, 55, 60, 62, 64, 71], targets: [64, 67, 71, 74] },
      ],
    ],
  },

  // D Dorian / Minor9 — hushed starlight, silver torchlight & serene cosmos
  starlight_night: {
    barSec: 4.5,
    scale: [60, 62, 64, 65, 67, 69, 70, 72, 74, 76, 77, 79, 81],
    tonicChord: {
      bass: 38, // D2
      pad: [50, 57, 64], // D3 A3 E4
      arp: [50, 57, 60, 62, 64, 69],
      targets: [62, 64, 69, 72, 74],
    },
    progressions: [
      [
        // Dm9
        { bass: 38, pad: [50, 57, 64], arp: [50, 57, 60, 62, 64, 69], targets: [64, 69, 72, 74] },
        // Bbmaj7
        { bass: 46, pad: [53, 57, 62], arp: [50, 53, 58, 62, 65, 69], targets: [65, 69, 70, 74] },
        // Csus2
        { bass: 48, pad: [55, 60, 62], arp: [55, 60, 62, 67, 72, 74], targets: [67, 72, 74, 76] },
        // Am7
        { bass: 45, pad: [52, 55, 60], arp: [52, 55, 57, 60, 64, 67], targets: [64, 67, 69, 72] },
        // Dm9
        { bass: 38, pad: [50, 57, 60], arp: [50, 57, 60, 62, 64, 72], targets: [65, 69, 72, 76] },
        // Gm9
        { bass: 43, pad: [53, 58, 62], arp: [50, 55, 58, 62, 65, 69], targets: [65, 67, 69, 74] },
        // Asus4
        { bass: 45, pad: [52, 57, 62], arp: [52, 57, 62, 64, 69, 74], targets: [64, 69, 72, 74] },
        // Dm9
        { bass: 38, pad: [50, 57, 64], arp: [50, 57, 60, 62, 64, 69], targets: [62, 64, 69, 74] },
      ],
      [
        // Gm9
        { bass: 43, pad: [55, 58, 62], arp: [50, 55, 58, 62, 65, 69], targets: [65, 69, 70, 74] },
        // Dm9
        { bass: 38, pad: [50, 57, 64], arp: [50, 57, 60, 62, 64, 69], targets: [64, 69, 72, 74] },
        // Fmaj7
        { bass: 41, pad: [53, 60, 64], arp: [53, 57, 60, 64, 69, 72], targets: [64, 69, 72, 76] },
        // C6
        { bass: 48, pad: [55, 57, 60], arp: [52, 55, 57, 60, 64, 67], targets: [67, 69, 72, 76] },
        // Bbmaj7
        { bass: 46, pad: [53, 57, 62], arp: [53, 58, 62, 65, 69, 74], targets: [65, 69, 70, 74] },
        // Am7
        { bass: 45, pad: [52, 57, 60], arp: [52, 55, 57, 60, 64, 67], targets: [64, 67, 72, 76] },
        // Gm9
        { bass: 43, pad: [53, 58, 62], arp: [50, 55, 58, 62, 65, 69], targets: [65, 69, 70, 74] },
        // Dm9
        { bass: 38, pad: [50, 57, 64], arp: [50, 57, 60, 62, 64, 69], targets: [62, 64, 69, 74] },
      ],
    ],
  },

  // G Major9 / E Minor9 — airy coastal horizon, shimmering sea breeze
  coastal_breeze: {
    barSec: 3.9,
    scale: [62, 64, 66, 67, 69, 71, 72, 74, 76, 78, 79, 81, 83],
    tonicChord: {
      bass: 43, // G2
      pad: [55, 59, 66], // G3 B3 F#4
      arp: [55, 59, 62, 66, 69, 71],
      targets: [67, 71, 74, 78, 79],
    },
    progressions: [
      [
        // Gmaj9
        { bass: 43, pad: [55, 59, 66], arp: [55, 59, 62, 66, 69, 71], targets: [67, 71, 74, 78] },
        // D6/F#
        { bass: 42, pad: [54, 59, 62], arp: [54, 57, 59, 62, 66, 69], targets: [66, 69, 71, 74] },
        // Em9
        { bass: 40, pad: [55, 59, 66], arp: [52, 55, 59, 62, 66, 71], targets: [66, 67, 71, 74] },
        // Cmaj9
        { bass: 48, pad: [55, 59, 62], arp: [52, 55, 59, 60, 62, 67], targets: [67, 71, 74, 76] },
        // Gmaj9
        { bass: 43, pad: [55, 62, 66], arp: [55, 59, 62, 66, 69, 74], targets: [69, 71, 74, 79] },
        // Bm7
        { bass: 47, pad: [54, 59, 62], arp: [54, 57, 59, 62, 66, 71], targets: [66, 71, 74, 78] },
        // Am9
        { bass: 45, pad: [55, 59, 64], arp: [52, 57, 59, 60, 64, 67], targets: [64, 67, 71, 76] },
        // D9sus4
        { bass: 50, pad: [55, 60, 64], arp: [50, 55, 57, 60, 64, 67], targets: [67, 69, 72, 74] },
      ],
      [
        // Cmaj9
        { bass: 48, pad: [55, 59, 62], arp: [52, 55, 59, 60, 62, 67], targets: [67, 71, 74, 76] },
        // D6
        { bass: 50, pad: [54, 59, 62], arp: [50, 54, 57, 59, 62, 69], targets: [66, 69, 74, 78] },
        // Em9
        { bass: 40, pad: [55, 59, 66], arp: [52, 55, 59, 62, 66, 71], targets: [67, 71, 74, 78] },
        // Bm7
        { bass: 47, pad: [54, 57, 62], arp: [54, 57, 59, 62, 66, 71], targets: [66, 69, 71, 74] },
        // Cmaj9
        { bass: 48, pad: [55, 59, 64], arp: [52, 55, 59, 62, 64, 67], targets: [67, 71, 74, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 64], arp: [52, 57, 59, 60, 64, 71], targets: [64, 69, 71, 76] },
        // Dsus4
        { bass: 50, pad: [55, 57, 62], arp: [50, 55, 57, 62, 67, 74], targets: [67, 69, 74, 79] },
        // Gmaj9
        { bass: 43, pad: [55, 59, 66], arp: [55, 59, 62, 66, 69, 71], targets: [67, 71, 74, 79] },
      ],
    ],
  },

  // A Dorian / A Minor9 — spacious warm golden dunes & open desert sky
  desert_stillness: {
    barSec: 4.35,
    scale: [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 79, 81],
    tonicChord: {
      bass: 45, // A2
      pad: [52, 57, 64], // E3 A3 E4
      arp: [52, 57, 59, 60, 64, 69],
      targets: [64, 67, 69, 72, 76],
    },
    progressions: [
      [
        // Am9
        { bass: 45, pad: [52, 59, 64], arp: [52, 57, 59, 60, 64, 69], targets: [64, 69, 71, 76] },
        // Fmaj7#11
        { bass: 41, pad: [53, 59, 64], arp: [53, 57, 59, 60, 64, 69], targets: [64, 69, 71, 72] },
        // G6
        { bass: 43, pad: [55, 59, 64], arp: [50, 55, 59, 62, 64, 67], targets: [67, 71, 74, 76] },
        // Em7
        { bass: 40, pad: [52, 55, 62], arp: [52, 55, 59, 62, 67, 71], targets: [64, 67, 71, 74] },
        // Dm9
        { bass: 50, pad: [53, 57, 64], arp: [50, 53, 57, 60, 64, 69], targets: [65, 69, 72, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 60], arp: [52, 57, 59, 60, 64, 67], targets: [64, 67, 69, 72] },
        // Gsus4
        { bass: 43, pad: [55, 60, 62], arp: [50, 55, 60, 62, 67, 72], targets: [67, 72, 74, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 64], arp: [52, 57, 59, 60, 64, 69], targets: [64, 69, 71, 76] },
      ],
      [
        // Fmaj7
        { bass: 41, pad: [53, 57, 64], arp: [53, 57, 60, 64, 69, 72], targets: [64, 69, 72, 76] },
        // G6
        { bass: 43, pad: [55, 59, 64], arp: [50, 55, 59, 62, 64, 67], targets: [67, 71, 74, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 64], arp: [52, 57, 59, 60, 64, 69], targets: [64, 69, 71, 76] },
        // Em7
        { bass: 40, pad: [52, 59, 62], arp: [52, 55, 59, 62, 67, 71], targets: [64, 67, 71, 74] },
        // Dm9
        { bass: 50, pad: [53, 57, 64], arp: [50, 53, 57, 60, 64, 69], targets: [65, 69, 72, 74] },
        // G6
        { bass: 43, pad: [55, 59, 64], arp: [50, 55, 59, 62, 64, 67], targets: [67, 71, 74, 76] },
        // Esus4
        { bass: 40, pad: [52, 57, 59], arp: [52, 57, 59, 64, 69, 71], targets: [64, 69, 71, 76] },
        // Am9
        { bass: 45, pad: [52, 59, 64], arp: [52, 57, 59, 60, 64, 69], targets: [64, 67, 69, 76] },
      ],
    ],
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
  // Peaceful short intro wait (~8s) so the player first hears the living world before the first piece begins
  return {
    phase: 'silence',
    timerSec: 8.0,
    phraseCount: 0,
    lastMood: null,
  };
}

interface MotifStep {
  /** Beat fraction within the bar (0..3.75) */
  beat: number;
  /** Scale step offset relative to chord anchor */
  stepOffset: number;
  /** Duration in beats */
  durBeats: number;
  /** Relative dynamic weight (0.7..1.15) */
  accent: number;
}

function nearestScaleIndex(scale: number[], midi: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < scale.length; i++) {
    const d = Math.abs(scale[i] - midi);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// Curated lyrical rhythmic/contour templates (inspired by ambient cinema & acoustic piano pieces)
const MOTIF_TEMPLATES: MotifStep[][] = [
  // Arching lyrical sigh with gentle pause
  [
    { beat: 0.0, stepOffset: 0, durBeats: 1.8, accent: 0.96 },
    { beat: 1.5, stepOffset: 1, durBeats: 1.1, accent: 0.82 },
    { beat: 2.5, stepOffset: 2, durBeats: 1.9, accent: 1.04 },
    { beat: 3.5, stepOffset: 1, durBeats: 1.2, accent: 0.78 },
  ],
  // Tender rising question with lingering top note
  [
    { beat: 0.0, stepOffset: 0, durBeats: 1.4, accent: 0.9 },
    { beat: 1.0, stepOffset: 2, durBeats: 1.6, accent: 1.02 },
    { beat: 2.5, stepOffset: 3, durBeats: 2.2, accent: 1.08 },
  ],
  // Contemplative flowing descent
  [
    { beat: 0.5, stepOffset: 2, durBeats: 1.6, accent: 0.94 },
    { beat: 1.75, stepOffset: 1, durBeats: 1.1, accent: 0.84 },
    { beat: 2.5, stepOffset: 0, durBeats: 2.0, accent: 0.96 },
    { beat: 3.5, stepOffset: -1, durBeats: 1.1, accent: 0.74 },
  ],
  // Minimalist poetic two-note + echo
  [
    { beat: 0.0, stepOffset: 0, durBeats: 2.2, accent: 0.96 },
    { beat: 2.0, stepOffset: 2, durBeats: 1.3, accent: 0.88 },
    { beat: 3.0, stepOffset: 1, durBeats: 1.8, accent: 0.92 },
  ],
];

/**
 * Generates an extended, multi-section 65–95 second lyrical composition with:
 * - Section 1 (Intro): warm pad + cello bed & delicate piano arpeggio
 * - Section 2 (Theme A): structured antecedent/consequent felt-piano melody & rolling accompaniment
 * - Section 3 (Bloom B): flowing stereo harp arpeggios, lifted singing piano & subtle celesta sparkles
 * - Section 4 (Return A' & Ritardando Outro): tender motif reprise slowing smoothly to a lush tonic chord
 */
export function generateMusicPhrase(
  mood: MusicMood,
  rng: () => number = Math.random
): MusicPhrase {
  const palette = MOOD_PALETTES[mood];
  const prog = palette.progressions[Math.floor(rng() * palette.progressions.length)];
  const events: MusicNoteEvent[] = [];

  // Subtle per-piece tempo character (±6%) so consecutive pieces feel distinct
  const baseBarSec = palette.barSec * (0.94 + rng() * 0.12);
  const beatOf = (barDur: number) => barDur / 4;

  // Choose two complementary motif templates for bars (even/odd) so Theme A feels like a real song
  const motifA = MOTIF_TEMPLATES[Math.floor(rng() * MOTIF_TEMPLATES.length)];
  const motifB = MOTIF_TEMPLATES[Math.floor(rng() * MOTIF_TEMPLATES.length)];

  const addNote = (
    delaySec: number,
    midi: number,
    durationSec: number,
    velocity: number,
    pan: number,
    voice: MusicVoice
  ) => {
    const humanJitter = voice === 'pad' || voice === 'cello' ? 0 : (rng() - 0.5) * 0.032;
    events.push({
      delaySec: Math.max(0, delaySec + humanJitter),
      midi,
      durationSec: Math.max(0.45, durationSec),
      velocity: Math.max(0.05, Math.min(1.0, velocity)),
      pan: Math.max(-0.65, Math.min(0.65, pan)),
      voice,
    });
  };

  const schedulePadAndCello = (
    barStart: number,
    barDur: number,
    chord: ChordVoicing,
    padVel: number,
    includeCello: boolean
  ) => {
    const padDur = barDur + 1.6;
    const pans = [-0.28, 0.04, 0.28];
    for (let i = 0; i < chord.pad.length; i++) {
      addNote(
        barStart + i * 0.14,
        chord.pad[i],
        padDur - i * 0.1,
        padVel * (i === 0 ? 1.0 : 0.84),
        pans[i] + (rng() - 0.5) * 0.08,
        'pad'
      );
    }
    if (includeCello) {
      addNote(
        barStart + 0.05,
        chord.bass,
        barDur + 1.2,
        padVel * 1.12,
        -0.16 + (rng() - 0.5) * 0.08,
        'cello'
      );
    }
  };

  const scheduleLeftHandRoll = (
    barStart: number,
    barDur: number,
    chord: ChordVoicing,
    vel: number,
    sparse = false
  ) => {
    const b = beatOf(barDur);
    // Warm left-hand felt piano: bass root -> 5th/middle -> upper color tone
    const lh0 = chord.bass + 12; // octave up into warm piano low-mid register
    const lh1 = chord.arp[1] ?? lh0 + 7;
    const lh2 = chord.arp[3] ?? lh0 + 12;
    addNote(barStart, lh0, b * 3.4, vel * 0.82, -0.26, 'piano');
    if (!sparse) {
      addNote(barStart + b * 1.0, lh1, b * 2.5, vel * 0.66, -0.14, 'piano');
      addNote(barStart + b * 2.0, lh2, b * 2.2, vel * 0.62, -0.04, 'piano');
      if (rng() < 0.55) {
        addNote(barStart + b * 3.0, lh1, b * 1.4, vel * 0.52, -0.16, 'piano');
      }
    } else {
      addNote(barStart + b * 2.0, lh1, b * 2.4, vel * 0.58, -0.14, 'piano');
    }
  };

  const scheduleHarpArpeggio = (
    barStart: number,
    barDur: number,
    chord: ChordVoicing,
    vel: number
  ) => {
    const b = beatOf(barDur);
    const notes = chord.arp;
    // Flowing 6- or 8-step harp wave rising and gently turning back
    const pattern =
      notes.length >= 6
        ? [notes[0], notes[1], notes[2], notes[3], notes[4], notes[5], notes[4], notes[3]]
        : [notes[0], notes[1], notes[2], notes[3] ?? notes[1], notes[2], notes[1]];
    const stepDur = barDur / pattern.length;
    for (let i = 0; i < pattern.length; i++) {
      // Skip an occasional note for natural breath
      if (i === pattern.length - 1 && rng() < 0.3) continue;
      const frac = i / Math.max(1, pattern.length - 1);
      const pan = -0.36 + frac * 0.72;
      const contourVel = vel * (0.76 + 0.34 * Math.sin(frac * Math.PI));
      addNote(
        barStart + i * stepDur,
        pattern[i],
        Math.max(1.4, b * 2.2),
        contourVel,
        pan,
        'harp'
      );
    }
  };

  const scheduleMelodyBar = (
    barStart: number,
    barDur: number,
    chord: ChordVoicing,
    motif: MotifStep[],
    baseVel: number,
    octaveShift = 0,
    consequentResolve = false
  ) => {
    const b = beatOf(barDur);
    const targetMidi =
      chord.targets[Math.floor(rng() * chord.targets.length)] + octaveShift * 12;
    const anchorIdx = nearestScaleIndex(palette.scale, targetMidi);

    for (let i = 0; i < motif.length; i++) {
      const m = motif[i];
      // Occasional delicate rest on the final step so phrases breathe
      if (i === motif.length - 1 && consequentResolve && rng() < 0.45) continue;

      const offset = consequentResolve && i === motif.length - 1 ? 0 : m.stepOffset;
      const idx = Math.max(0, Math.min(palette.scale.length - 1, anchorIdx + offset));
      let midi = palette.scale[idx];
      if (octaveShift > 0 && midi < 72 && idx + 5 < palette.scale.length) {
        midi = palette.scale[idx + 5];
      }

      const vel = baseVel * m.accent * (0.92 + rng() * 0.16);
      const pan = 0.08 + (rng() - 0.35) * 0.44;
      addNote(
        barStart + m.beat * b,
        midi,
        Math.max(1.5, m.durBeats * b * 1.15),
        vel,
        pan,
        'piano'
      );

      // Occasional warm harmonic 6th/3rd shadow below strong melody notes
      if (i === 0 && rng() < 0.42 && idx >= 2) {
        addNote(
          barStart + m.beat * b + 0.03,
          palette.scale[idx - 2],
          Math.max(1.6, m.durBeats * b * 1.1),
          vel * 0.56,
          pan - 0.18,
          'piano'
        );
      }
    }
  };

  let cursor = 0.25;

  // ========================================================================
  // SECTION 1: GENTLE INTRO (4 bars) — breathing pads, cello & sparse piano
  // ========================================================================
  for (let bar = 0; bar < 4; bar++) {
    const chord = prog[bar % prog.length];
    const barDur = baseBarSec;
    schedulePadAndCello(cursor, barDur, chord, 0.26 + bar * 0.02, bar % 2 === 0);
    scheduleLeftHandRoll(cursor, barDur, chord, 0.32 + bar * 0.02, true);

    // Delicate 2-note piano shimmer introducing the tonal center
    const b = beatOf(barDur);
    const introToneA = chord.targets[bar % chord.targets.length];
    const introToneB = chord.targets[(bar + 1) % chord.targets.length];
    addNote(cursor + b * 1.0, introToneA, b * 2.8, 0.34, 0.18, 'piano');
    if (bar >= 1) {
      addNote(cursor + b * 2.75, introToneB, b * 2.4, 0.30, -0.12, 'piano');
    }
    cursor += barDur;
  }

  // ========================================================================
  // SECTION 2: THEME A — LYRICAL STATEMENT (8 bars, antecedent + consequent)
  // ========================================================================
  for (let bar = 0; bar < 8; bar++) {
    const chord = prog[bar % prog.length];
    const barDur = baseBarSec;
    const isConsequent = bar >= 4;
    const isPhraseEnd = bar === 3 || bar === 7;

    if (bar % 2 === 0 || isPhraseEnd) {
      schedulePadAndCello(cursor, barDur * (bar % 2 === 0 && !isPhraseEnd ? 1.85 : 1.05), chord, 0.31, bar % 2 === 0);
    }
    scheduleLeftHandRoll(cursor, barDur, chord, isConsequent ? 0.44 : 0.38, false);

    if (isPhraseEnd) {
      // Breathing phrase cadence: one singing sustained resolution note + gentle echo
      const b = beatOf(barDur);
      const resMidi = chord.targets[isConsequent ? 0 : Math.min(2, chord.targets.length - 1)];
      addNote(cursor, resMidi, b * 3.8, 0.50, 0.14, 'piano');
      if (rng() < 0.7) {
        addNote(cursor + b * 2.5, chord.arp[chord.arp.length - 1], b * 2.2, 0.28, 0.32, 'harp');
      }
    } else {
      const motif = bar % 2 === 0 ? motifA : motifB;
      scheduleMelodyBar(cursor, barDur, chord, motif, isConsequent ? 0.52 : 0.46, 0, isConsequent);
    }

    cursor += barDur;
  }

  // ========================================================================
  // SECTION 3: BLOOM / BRIDGE B (6 bars) — harp waves, soaring melody & bells
  // ========================================================================
  for (let bar = 0; bar < 6; bar++) {
    const chord = prog[(bar + 2) % prog.length];
    const barDur = baseBarSec * 0.98;
    const swell = bar >= 1 && bar <= 4 ? 1.08 : 0.94;

    schedulePadAndCello(cursor, barDur * 1.15, chord, 0.36 * swell, true);
    scheduleHarpArpeggio(cursor, barDur, chord, 0.40 * swell);

    // Expressive lifted piano melody on bars 0, 1, 2, 4, 5 (bar 3 lets harp & bell shine)
    if (bar !== 3) {
      const motif = bar % 2 === 0 ? motifB : motifA;
      scheduleMelodyBar(cursor, barDur, chord, motif, 0.52 * swell, bar >= 1 && bar <= 4 ? 1 : 0, bar === 5);
    } else {
      const b = beatOf(barDur);
      const highNote = chord.targets[chord.targets.length - 1];
      addNote(cursor + b * 0.5, highNote, b * 3.6, 0.42, 0.2, 'piano');
    }

    // Subtle crystalline celesta/bell accents on alternating bars
    if (bar % 2 === 0 || bar === 3) {
      const b = beatOf(barDur);
      const bellMidi = chord.targets[chord.targets.length - 1] + (chord.targets[chord.targets.length - 1] < 76 ? 12 : 0);
      addNote(cursor + (bar === 3 ? b * 1.5 : 0.12), Math.min(88, bellMidi), 3.6, 0.28, (bar % 2 === 0 ? 0.36 : -0.34), 'bell');
    }

    cursor += barDur;
  }

  // ========================================================================
  // SECTION 4: TENDER RETURN A' & RITARDANDO OUTRO (4 bars + tonic chord)
  // ========================================================================
  const ritFactors = [1.02, 1.08, 1.16, 1.26];
  for (let bar = 0; bar < 4; bar++) {
    const chord = bar === 3 ? palette.tonicChord : prog[bar % prog.length];
    const barDur = baseBarSec * ritFactors[bar];
    const fade = 1.0 - bar * 0.12;

    schedulePadAndCello(cursor, barDur * 1.2, chord, 0.28 * fade, bar === 0 || bar === 3);
    scheduleLeftHandRoll(cursor, barDur, chord, 0.34 * fade, bar >= 2);

    if (bar < 3) {
      scheduleMelodyBar(cursor, barDur, chord, bar === 0 ? motifA : motifB, 0.42 * fade, 0, bar === 2);
    } else {
      // Final rolled tonic Maj9 chord fading gently into the biome soundscape
      const tonicNotes = [
        palette.tonicChord.bass + 12,
        ...palette.tonicChord.pad,
        palette.tonicChord.targets[1] ?? palette.tonicChord.targets[0],
        palette.tonicChord.targets[palette.tonicChord.targets.length - 1],
      ];
      for (let i = 0; i < tonicNotes.length; i++) {
        addNote(
          cursor + i * 0.22,
          tonicNotes[i],
          barDur * 1.55 - i * 0.12,
          0.34 - i * 0.025,
          -0.24 + i * 0.1,
          'piano'
        );
      }
      // Single lingering celesta starlight harmonic
      addNote(
        cursor + 1.1,
        Math.min(88, (palette.tonicChord.targets[palette.tonicChord.targets.length - 1] ?? 76) + 12),
        5.2,
        0.22,
        0.25,
        'bell'
      );
    }

    cursor += barDur;
  }

  events.sort((a, b) => a.delaySec - b.delaySec);
  let totalDur = cursor + 2.8;
  for (const ev of events) {
    totalDur = Math.max(totalDur, ev.delaySec + ev.durationSec + 0.6);
  }

  return {
    mood,
    durationSec: totalDur,
    events,
  };
}

/**
 * Advances the background music scheduler.
 * Alternates between rich 70–105s compositions and peaceful 22–38s silent interludes.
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

  // Piece finished -> enter a calm silent interlude (22 to 38 seconds)
  const silenceSec = 22 + rng() * 16;
  return {
    state: {
      ...state,
      phase: 'silence',
      timerSec: silenceSec,
    },
    triggeredPhrase: null,
  };
}
