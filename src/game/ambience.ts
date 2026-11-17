// ============================================================================
// PURE DYNAMIC BIOME & ECOLOGY AMBIENCE MIX CALCULATOR
// ============================================================================

import { BLOCK_IDS } from './constants';

export interface AmbienceEnvironment {
  biomeBlend: number;       // 0 = Plains/Forest, 1 = Desert
  oceanBlend: number;       // 0..0.24 inland, 0.24..0.62 Coast, >0.62 Ocean
  treeDensity: number;      // 0..1 local canopy/trunk density around player
  waterProximity: number;   // 0..1 proximity to surface water (lakes, rivers, ocean)
  sunElev: number;          // -1..1 (sin of sun angle)
  windSpeed: number;        // ~0.5..4.5
  precipType: 'none' | 'rain' | 'snow' | 'hail';
  precipIntensity: number;  // 0..1
  eyesUnderwater: boolean;
  active: boolean;          // false when paused / title / gameover
}

export interface AmbienceMix {
  active: boolean;
  oceanSurf: number;
  lakeLap: number;
  forestCanopy: number;
  plainsBreeze: number;
  desertWind: number;
  birdActivity: number;
  woodpeckerActivity: number;
  seagullActivity: number;
  cricketActivity: number;
  owlActivity: number;
  frogActivity: number;
  underwaterFactor: number;
}

export interface WaveEnvelope {
  swell: number; // 0..1 deep ocean swell body
  crash: number; // 0..1 breaking surf crest
  fizz: number;  // 0..1 receding shore foam hiss
  pan: number;   // -0.35..0.35 gentle stereo wave sweep
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Computes ecologically realistic ambient bed levels and wildlife activity rates
 * from biome, canopy density, water proximity, solar elevation, and weather.
 */
export function computeAmbienceMix(env: AmbienceEnvironment): AmbienceMix {
  if (!env.active) {
    return {
      active: false,
      oceanSurf: 0,
      lakeLap: 0,
      forestCanopy: 0,
      plainsBreeze: 0,
      desertWind: 0,
      birdActivity: 0,
      woodpeckerActivity: 0,
      seagullActivity: 0,
      cricketActivity: 0,
      owlActivity: 0,
      frogActivity: 0,
      underwaterFactor: env.eyesUnderwater ? 1 : 0,
    };
  }

  const biome = clamp01(env.biomeBlend);
  const ocean = clamp01(env.oceanBlend);
  const trees = clamp01(env.treeDensity);
  const waterProx = clamp01(env.waterProximity);
  const windNorm = clamp01((env.windSpeed - 0.4) / 3.2);
  const precip = clamp01(env.precipIntensity);
  const underwaterFactor = env.eyesUnderwater ? 1 : 0;

  // Ecological weather suppression: heavy rain/hail/snow quiets wildlife
  const calmWeather = 1 - smoothstep(0.12, 0.72, precip);
  const isSnowing = env.precipType === 'snow' && precip > 0.25;
  const coldDamp = isSnowing ? 1 - smoothstep(0.25, 0.7, precip) * 0.85 : 1;

  // Time-of-day ecology curves from sun elevation [-1..1]
  // Dawn chorus peaks shortly around sunrise (sunElev ~ 0.08), stays steady by day, fades at dusk
  const dawnPeak =
    Math.exp(-Math.pow((env.sunElev - 0.08) / 0.20, 2)) * smoothstep(-0.14, -0.02, env.sunElev);
  const daytime = smoothstep(-0.08, 0.22, env.sunElev);
  const twilightToNight = 1 - smoothstep(-0.14, 0.10, env.sunElev);
  const deepNight = 1 - smoothstep(-0.32, -0.06, env.sunElev);

  // Coast & Ocean surf: ramps up from coastline (0.16) into open ocean (0.85)
  const coastalWeight = smoothstep(0.16, 0.58, ocean);
  // Surf feels stronger when near breaking shore than deep underwater or far inland
  const surfGust = 0.72 + 0.28 * windNorm;
  const oceanSurf = clamp01(coastalWeight * surfGust * (0.85 + 0.15 * waterProx));

  // Inland freshwater lake/river lapping when near water outside the ocean biome
  const inlandWater = clamp01(waterProx * (1 - smoothstep(0.18, 0.52, ocean)));
  const lakeLap = clamp01(inlandWater * (0.55 + 0.45 * (1 - precip * 0.4)));

  // Land biome air beds (attenuated offshore over deep ocean)
  const landPresence = 1 - smoothstep(0.45, 0.85, ocean);
  const lushLand = (1 - biome) * landPresence;

  // Forest canopy rustle swells when surrounded by trees & breeze
  const forestCanopy = clamp01(
    trees * (0.38 + 0.62 * windNorm) * landPresence * (1 - precip * 0.55)
  );

  // Plains / tall-grass gentle breeze
  const plainsBreeze = clamp01(
    lushLand * (1 - trees * 0.45) * (0.28 + 0.72 * windNorm) * (1 - precip * 0.45)
  );

  // Desert dry canyon air & sand shimmer
  const desertWind = clamp01(
    biome * landPresence * (0.35 + 0.65 * windNorm) * (1 - precip * 0.35)
  );

  // Songbirds: strongest in forests & lush plains during dawn chorus + daytime
  const birdHabitat = lushLand * (0.34 + 0.66 * Math.min(1, trees * 1.25));
  const birdDayCycle = clamp01(daytime * 0.68 + dawnPeak * 0.44);
  const birdActivity = clamp01(
    birdHabitat * birdDayCycle * calmWeather * coldDamp * (env.eyesUnderwater ? 0 : 1)
  );

  // Woodpeckers: only in wooded areas during calm daylight
  const woodpeckerActivity = clamp01(
    smoothstep(0.28, 0.72, trees) *
      lushLand *
      daytime *
      calmWeather *
      coldDamp *
      (env.eyesUnderwater ? 0 : 1)
  );

  // Seagulls: coastal & ocean air during day/dusk, suppressed in storms/underwater
  const gullDay = smoothstep(-0.10, 0.16, env.sunElev);
  const seagullActivity = clamp01(
    smoothstep(0.18, 0.52, ocean) * gullDay * calmWeather * (env.eyesUnderwater ? 0 : 1)
  );

  // Night Crickets: dusk through night in grassy/coastal/transition zones (not deep desert/ocean)
  const cricketHabitat = clamp01(
    (1 - biome * 0.72) * (1 - smoothstep(0.42, 0.78, ocean)) * (0.65 + 0.35 * (1 - trees * 0.3))
  );
  const cricketActivity = clamp01(
    cricketHabitat * twilightToNight * calmWeather * coldDamp * (env.eyesUnderwater ? 0 : 1)
  );

  // Owls: deep night in wooded plains/transition zones
  const owlActivity = clamp01(
    smoothstep(0.16, 0.55, trees) *
      lushLand *
      deepNight *
      calmWeather *
      coldDamp *
      (env.eyesUnderwater ? 0 : 1)
  );

  // Lakeside Frogs: twilight & night near calm inland water (Spawn Lake, rivers)
  const frogActivity = clamp01(
    smoothstep(0.22, 0.65, waterProx) *
      (1 - smoothstep(0.18, 0.45, ocean)) *
      (1 - biome * 0.65) *
      twilightToNight *
      calmWeather *
      coldDamp *
      (env.eyesUnderwater ? 0 : 1)
  );

  return {
    active: true,
    oceanSurf,
    lakeLap,
    forestCanopy,
    plainsBreeze,
    desertWind,
    birdActivity,
    woodpeckerActivity,
    seagullActivity,
    cricketActivity,
    owlActivity,
    frogActivity,
    underwaterFactor,
  };
}

/**
 * Generates an asymmetrical, multi-period ocean wave cycle so breaking surf
 * surges rapidly to a crest and washes back slowly as foam, never sounding metronomic.
 */
export function computeWaveEnvelope(timeSec: number, phaseOffset = 0): WaveEnvelope {
  const t = timeSec + phaseOffset;
  // Two incommensurate wave trains (~9.8s and ~14.7s) create organic set variation
  const primary = Math.sin(t * 0.64);
  const secondary = Math.sin(t * 0.427 + 1.45);
  const combined = 0.64 * primary + 0.36 * secondary; // [-1, 1]

  // Asymmetric wave crest: steeper rise, longer receding tail
  const normalized = clamp01(combined * 0.5 + 0.5);
  const swell = 0.22 + 0.78 * Math.pow(normalized, 1.35);

  // Crash peaks sharply near crest
  const crash = Math.pow(normalized, 3.2);

  // Foam fizz lags slightly behind the crest (phase shifted ~0.85 rad)
  const fizzRaw = clamp01((0.64 * Math.sin(t * 0.64 - 0.85) + 0.36 * Math.sin(t * 0.427 + 0.6)) * 0.5 + 0.5);
  const fizz = Math.pow(fizzRaw, 2.1);

  const pan = 0.28 * Math.sin(t * 0.19 + phaseOffset * 0.5);

  return { swell, crash, fizz, pan };
}

export interface LocalEnvSampleInput {
  playerX: number;
  playerY: number;
  playerZ: number;
  inWater: boolean;
  sampleBlock: (wx: number, wy: number, wz: number) => number;
  sampleSurfaceY: (wx: number, wz: number) => number;
}

/**
 * Computes local tree canopy density [0..1] and surface water proximity [0..1]
 * from discrete world block samples around the player.
 */
export function computeLocalEnvironmentMetrics(input: LocalEnvSampleInput): {
  treeDensity: number;
  waterProximity: number;
} {
  const px = Math.floor(input.playerX);
  const pz = Math.floor(input.playerZ);

  // 16-point staggered ring + cross around player (radius 4..12m)
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [4, 0], [-4, 0], [0, 4], [0, -4],
    [7, 4], [-7, 4], [7, -4], [-7, -4],
    [4, 7], [-4, 7], [4, -7], [-4, -7],
    [11, 0], [-11, 0], [0, 11], [0, -11],
  ];

  let treeHits = 0;
  let waterScore = input.inWater ? 1.0 : 0.0;

  for (let i = 0; i < offsets.length; i++) {
    const sx = px + offsets[i][0];
    const sz = pz + offsets[i][1];
    const sy = Math.floor(input.sampleSurfaceY(sx, sz));

    // Check water at surface or 1 block below surface
    const dist = Math.hypot(offsets[i][0], offsets[i][1]);
    const bSurf = input.sampleBlock(sx, sy, sz);
    const bBelow = input.sampleBlock(sx, sy - 1, sz);
    const isWaterSpot =
      bSurf === BLOCK_IDS.WATER ||
      bBelow === BLOCK_IDS.WATER ||
      bSurf === BLOCK_IDS.SEAGRASS ||
      bBelow === BLOCK_IDS.SEAGRASS;

    if (isWaterSpot) {
      const weight = 1 - clamp01(dist / 13.5);
      if (weight > waterScore) waterScore = weight;
    }

    // Check canopy/trunk column from sy+1..sy+7
    let columnHasTree = false;
    for (let dy = 1; dy <= 7; dy++) {
      const bid = input.sampleBlock(sx, sy + dy, sz);
      if (bid === BLOCK_IDS.LEAVES || bid === BLOCK_IDS.WOOD) {
        columnHasTree = true;
        break;
      }
    }
    if (columnHasTree) treeHits++;
  }

  // 6+ hit columns out of 17 samples represents a lush dense forest grove
  const treeDensity = clamp01(treeHits / 6.5);
  return {
    treeDensity,
    waterProximity: clamp01(waterScore),
  };
}

/**
 * Blends the player's exact oceanBlend with nearby coastal lookahead samples
 * so standing on a beach overlooking the sea already carries coastal surf & gulls.
 */
export function computeEffectiveOceanBlend(
  centerOceanBlend: number,
  nearbyOceanBlends: ReadonlyArray<number>
): number {
  let maxNear = 0;
  for (let i = 0; i < nearbyOceanBlends.length; i++) {
    if (nearbyOceanBlends[i] > maxNear) maxNear = nearbyOceanBlends[i];
  }
  return clamp01(Math.max(centerOceanBlend, maxNear * 0.78));
}
