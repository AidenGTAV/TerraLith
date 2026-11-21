// ============================================================================
// DETERMINISTIC NOISE, PROCEDURAL PATTERN GENERATORS & WORLDGEN
// ============================================================================

import { CHUNK_HEIGHT, WATER_LEVEL } from './constants';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2D(ix: number, iz: number, seed = 1337): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hash3D(ix: number, iy: number, iz: number, seed = 1337): number {
  let h = (ix * 374761393 + iy * 1274126177 + iz * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Smooth 2D Value Noise in [0, 1]
export function valueNoise2D(x: number, y: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

// Smooth 3D Value Noise in [0, 1] (used for procedural 3D caves & grottos)
export function valueNoise3D(x: number, y: number, z: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const u = fade(x - ix);
  const v = fade(y - iy);
  const w = fade(z - iz);

  const c000 = hash3D(ix, iy, iz, seed);
  const c100 = hash3D(ix + 1, iy, iz, seed);
  const c010 = hash3D(ix, iy + 1, iz, seed);
  const c110 = hash3D(ix + 1, iy + 1, iz, seed);
  const c001 = hash3D(ix, iy, iz + 1, seed);
  const c101 = hash3D(ix + 1, iy, iz + 1, seed);
  const c011 = hash3D(ix, iy + 1, iz + 1, seed);
  const c111 = hash3D(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);

  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

export function fbm3D(
  x: number,
  y: number,
  z: number,
  octaves = 2,
  lacunarity = 2.0,
  gain = 0.45,
  seed = 1337
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise3D(x * freq, y * freq, z * freq, seed + i * 101) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

// Tileable 2D Value Noise on period [period x period]
export function tileableNoise2D(x: number, y: number, period: number, seed = 1337): number {
  const ix0 = ((Math.floor(x) % period) + period) % period;
  const iy0 = ((Math.floor(y) % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const u = fade(fx);
  const v = fade(fy);

  const a = hash2D(ix0, iy0, seed);
  const b = hash2D(ix1, iy0, seed);
  const c = hash2D(ix0, iy1, seed);
  const d = hash2D(ix1, iy1, seed);

  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function fbm2D(
  x: number,
  y: number,
  octaves = 4,
  lacunarity = 2.0,
  gain = 0.5,
  seed = 1337,
  period = 0
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n =
      period > 0
        ? tileableNoise2D(x * freq, y * freq, Math.max(2, Math.round(period * freq)), seed + i * 97)
        : valueNoise2D(x * freq, y * freq, seed + i * 97);
    sum += n * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

export function ridgedNoise2D(
  x: number,
  y: number,
  octaves = 4,
  seed = 4242,
  period = 0
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n =
      period > 0
        ? tileableNoise2D(x * freq, y * freq, Math.max(2, Math.round(period * freq)), seed + i * 131)
        : valueNoise2D(x * freq, y * freq, seed + i * 131);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return norm > 0 ? sum / norm : 0;
}

// Tileable Worley (Cellular) Noise returning { f1, f2, cellId }
export function worley2D(
  x: number,
  y: number,
  period = 8,
  seed = 7777
): { f1: number; f2: number; cellId: number } {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 999;
  let f2 = 999;
  let cellId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const wx = period > 0 ? ((cx % period) + period) % period : cx;
      const wy = period > 0 ? ((cy % period) + period) % period : cy;
      const px = cx + 0.15 + 0.7 * hash2D(wx, wy, seed);
      const py = cy + 0.15 + 0.7 * hash2D(wx, wy, seed + 511);
      const dist = Math.hypot(x - px, y - py);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        cellId = hash2D(wx, wy, seed + 999);
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  return { f1, f2, cellId };
}

// Reusable Texture Building Blocks (§4.2)
export function directionalStreaks(
  u: number,
  v: number,
  angleRad: number,
  freqAlong: number,
  freqAcross: number,
  seed: number,
  period = 16
): number {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const rx = u * c - v * s;
  const ry = u * s + v * c;
  return fbm2D(rx * freqAcross, ry * freqAlong, 4, 2.0, 0.55, seed, period);
}

export function crackNetwork(u: number, v: number, scale: number, seed: number): number {
  const w1 = worley2D(u * scale + fbm2D(u * 4, v * 4, 2, 2, 0.5, seed) * 0.4, v * scale + fbm2D(u * 4 + 7, v * 4, 2, 2, 0.5, seed + 19) * 0.4, Math.round(scale), seed);
  const edge = w1.f2 - w1.f1;
  return 1.0 - smoothstep(0.015, 0.085, edge);
}

export function speckle(u: number, v: number, density: number, threshold: number, seed: number): number {
  const n = fbm2D(u * density, v * density, 2, 2.2, 0.5, seed, Math.round(density));
  return smoothstep(threshold, Math.min(0.99, threshold + 0.12), n);
}

export function bevelMask(u: number, v: number, border = 0.06): number {
  const dx = Math.min(u, 1.0 - u);
  const dy = Math.min(v, 1.0 - v);
  const d = Math.min(dx, dy);
  return smoothstep(0.0, border, d);
}

export function gradientRamp(t: number, stops: Array<[number, [number, number, number]]>): [number, number, number] {
  const ct = clamp(t, 0, 1);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (ct >= t0 && ct <= t1) {
      const f = (ct - t0) / Math.max(1e-5, t1 - t0);
      return [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)];
    }
  }
  return stops[stops.length - 1][1];
}

// ============================================================================
// WORLDGEN: BIOMES & TERRAIN HEIGHT
// ============================================================================

export type BiomeId =
  | 'plains'
  | 'desert'
  | 'ocean'
  | 'coast'
  | 'taiga'
  | 'mountains'
  | 'birch_forest'
  | 'swamp';

export interface BiomeProfile {
  id: BiomeId;
  desertBlend: number;
  oceanBlend: number;
  taigaWeight: number;
  mountainWeight: number;
  birchWeight: number;
  swampWeight: number;
  temperature: number;
  moisture: number;
}

/**
 * Returns continuous ocean blend factor in [0, 1].
 * 0 = inland terrain, 0.24..0.62 = sandy coast, >0.62 = deep ocean.
 */
export function getOceanBlend(wx: number, wz: number, seed: number): number {
  const warpX = fbm2D(wx * 0.006, wz * 0.006, 2, 2.0, 0.5, seed + 607) * 20;
  const warpZ = fbm2D(wx * 0.006 + 31, wz * 0.006 + 23, 2, 2.0, 0.5, seed + 619) * 20;
  const procRaw = fbm2D((wx + warpX) * 0.0042, (wz + warpZ) * 0.0042, 3, 2.0, 0.5, seed + 641);
  const procOcean = smoothstep(0.50, 0.68, procRaw);

  // Guaranteed scenic Western Ocean bay reachable ~50 blocks west of (0,0) on every seed
  const westBay = smoothstep(-44, -64, wx) * (1.0 - smoothstep(46, 86, Math.abs(wz)));
  // Keep initial spawn & Spawn Lake (21,15) completely untouched
  const spawnSafe = smoothstep(34, 52, Math.hypot(wx, wz));
  return clamp(Math.max(procOcean, westBay) * spawnSafe, 0, 1);
}

/**
 * Samples full deterministic climate & biome blend weights for all 8 biomes
 * (Plains, Desert, Ocean, Coast, Taiga, Mountains, Birch Forest, Swamp).
 * Spawn plateau (0,0), Spawn Lake (21,15) and Western Ocean bay remain preserved.
 */
export function sampleBiomeProfile(wx: number, wz: number, seed: number): BiomeProfile {
  const oceanBlend = getOceanBlend(wx, wz, seed);
  const spawnDist = Math.hypot(wx, wz);
  const biomeAllowance = smoothstep(34, 74, spawnDist);
  const inlandMask = 1.0 - smoothstep(0.18, 0.44, oceanBlend);

  const warpX = fbm2D(wx * 0.0075, wz * 0.0075, 2, 2.0, 0.5, seed + 301) * 20;
  const warpZ = fbm2D(wx * 0.0075 + 41, wz * 0.0075 + 17, 2, 2.0, 0.5, seed + 409) * 20;
  const swx = wx + warpX;
  const swz = wz + warpZ;

  // Gentle mid-range compass climate diversity (65..260m from spawn) so every seed
  // offers Taiga, Mountains, Birch Forest, Swamp & Desert within exploring distance
  const ringBias = smoothstep(48, 92, spawnDist) * (1.0 - smoothstep(230, 340, spawnDist));
  const seedPhase = hash2D(seed & 1023, (seed >> 10) & 1023, 991) * Math.PI * 2;
  const angle = Math.atan2(wz, wx) + seedPhase;
  const tempBias = Math.cos(angle) * 0.16 * ringBias;
  const moistBias = Math.sin(angle) * 0.16 * ringBias;
  const ridgeBias = Math.cos(angle * 2.0 + 0.85) * 0.14 * ringBias;

  const rawTemp = clamp(fbm2D(swx * 0.0052, swz * 0.0052, 3, 2.0, 0.5, seed + 503) + tempBias, 0, 1);
  const rawMoist = clamp(fbm2D(swx * 0.0050 + 67, swz * 0.0050 - 29, 3, 2.0, 0.5, seed + 719) + moistBias, 0, 1);
  const rawRidge = clamp(ridgedNoise2D(swx * 0.0044, swz * 0.0044, 3, seed + 863) + ridgeBias, 0, 1);
  const birchNoise = fbm2D(swx * 0.0062 - 19, swz * 0.0062 + 53, 3, 2.0, 0.5, seed + 977);

  // Hot arid Desert (high temp, lower moisture)
  const desertRaw = smoothstep(0.56, 0.72, rawTemp) * (1.0 - smoothstep(0.56, 0.76, rawMoist) * 0.65);
  const desertBlend = clamp(desertRaw * biomeAllowance * inlandMask, 0, 1);

  // Cold snowy Taiga / Pine forest (low temp)
  const taigaRaw = smoothstep(0.41, 0.25, rawTemp);
  const taigaWeight = clamp(taigaRaw * biomeAllowance * inlandMask * (1.0 - desertBlend), 0, 1);

  // Steep rocky Mountains / Cliffs (strong ridge field, excluded from wet swamps and arid deserts)
  const swampRawPre = smoothstep(0.57, 0.72, rawMoist) * smoothstep(0.30, 0.44, rawTemp) * (1.0 - desertRaw * 0.85);
  const mountainRaw = smoothstep(0.61, 0.77, rawRidge) * (1.0 - swampRawPre * 0.75) * (1.0 - desertRaw * 0.85);
  const mountainWeight = clamp(mountainRaw * biomeAllowance * inlandMask, 0, 1);

  // Humid mossy Swamp lowlands (high moisture, temperate, away from mountains & desert)
  const swampWeight = clamp(
    swampRawPre * (1.0 - mountainWeight * 0.85) * (1.0 - taigaWeight * 0.75) * biomeAllowance * inlandMask,
    0,
    1
  );

  // Sunlit Birch Forest (temperate woodland groves)
  const birchRaw =
    smoothstep(0.50, 0.66, birchNoise) *
    smoothstep(0.32, 0.46, rawTemp) *
    (1.0 - desertRaw) *
    (1.0 - taigaRaw * 0.85) *
    (1.0 - swampRawPre * 0.85) *
    (1.0 - mountainRaw * 0.85);
  const birchWeight = clamp(birchRaw * biomeAllowance * inlandMask, 0, 1);

  let id: BiomeId = 'plains';
  if (oceanBlend > 0.62) {
    id = 'ocean';
  } else if (oceanBlend > 0.24) {
    id = 'coast';
  } else {
    let bestW = 0.40;
    if (mountainWeight > bestW) {
      bestW = mountainWeight;
      id = 'mountains';
    }
    if (taigaWeight > bestW) {
      bestW = taigaWeight;
      id = 'taiga';
    }
    if (swampWeight > bestW) {
      bestW = swampWeight;
      id = 'swamp';
    }
    if (desertBlend > Math.max(bestW, 0.46)) {
      bestW = desertBlend;
      id = 'desert';
    }
    if (birchWeight > bestW) {
      id = 'birch_forest';
    }
  }

  return {
    id,
    desertBlend,
    oceanBlend,
    taigaWeight,
    mountainWeight,
    birchWeight,
    swampWeight,
    temperature: rawTemp,
    moisture: rawMoist,
  };
}

/**
 * Returns continuous desert blend factor in [0, 1].
 * 0 = non-desert, 1 = arid Desert, 0.25..0.75 = multi-stage transition zone.
 */
export function getBiomeBlend(wx: number, wz: number, seed: number): number {
  return sampleBiomeProfile(wx, wz, seed).desertBlend;
}

export function getBiomeIdAt(wx: number, wz: number, seed: number): BiomeId {
  return sampleBiomeProfile(wx, wz, seed).id;
}

/**
 * Returns true when snow at (wx, wy, wz) is permanent (Taiga ground & high Mountain peaks)
 * and should not melt during sunny weather.
 */
export function isPermanentSnowColumn(wx: number, wz: number, wy: number, seed: number): boolean {
  const prof = sampleBiomeProfile(wx, wz, seed);
  if (prof.id === 'taiga' && wy >= WATER_LEVEL + 1) return true;
  if (prof.mountainWeight > 0.34 && wy >= WATER_LEVEL + 26) return true;
  return false;
}

/**
 * Returns true when precipitation at (wx, wy, wz) should fall as snow rather than rain
 * (Taiga forests, snowy taiga fringes, and high alpine mountain peaks).
 */
export function isColdSnowyZoneAt(wx: number, wy: number, wz: number, seed: number): boolean {
  const prof = sampleBiomeProfile(wx, wz, seed);
  if (prof.id === 'taiga' || prof.taigaWeight > 0.42) return true;
  if (prof.mountainWeight > 0.34 && wy >= WATER_LEVEL + 24) return true;
  return false;
}

export type LocalPrecipType = 'none' | 'rain' | 'snow' | 'hail';

/**
 * Converts global rainfall into snowfall whenever the column/player is in a snowy cold zone.
 */
export function resolveLocalPrecipitationType(
  globalPrecipType: LocalPrecipType,
  isSnowyZone: boolean
): LocalPrecipType {
  if (globalPrecipType === 'rain' && isSnowyZone) return 'snow';
  return globalPrecipType;
}

export function getBiomeName(
  blend: number,
  oceanBlend = 0,
  biomeId?: BiomeId
):
  | 'Plains'
  | 'Übergangszone'
  | 'Wüste'
  | 'Küste'
  | 'Ozean'
  | 'Taiga'
  | 'Gebirge'
  | 'Birkenwald'
  | 'Sumpf' {
  if (biomeId === 'ocean' || oceanBlend > 0.62) return 'Ozean';
  if (biomeId === 'coast' || oceanBlend > 0.24) return 'Küste';
  if (biomeId === 'taiga') return 'Taiga';
  if (biomeId === 'mountains') return 'Gebirge';
  if (biomeId === 'birch_forest') return 'Birkenwald';
  if (biomeId === 'swamp') return 'Sumpf';
  if (biomeId === 'desert' || blend > 0.7) return 'Wüste';
  if (blend < 0.3) return 'Plains';
  return 'Übergangszone';
}

/**
 * Searches expanding rings around (originX, originZ) for the nearest column belonging
 * to `targetId`. Used by `/locatebiome` and biome verification tests.
 */
export function findNearestBiomeCoord(
  originX: number,
  originZ: number,
  targetId: BiomeId,
  seed: number,
  maxRadius = 420,
  step = 12
): { x: number; z: number; dist: number } | null {
  const ox = Math.round(originX);
  const oz = Math.round(originZ);
  if (sampleBiomeProfile(ox, oz, seed).id === targetId) {
    return { x: ox, z: oz, dist: 0 };
  }
  for (let r = step; r <= maxRadius; r += step) {
    const samples = Math.max(16, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const sx = Math.round(ox + Math.cos(a) * r);
      const sz = Math.round(oz + Math.sin(a) * r);
      if (sampleBiomeProfile(sx, sz, seed).id === targetId) {
        return { x: sx, z: sz, dist: Math.round(Math.hypot(sx - ox, sz - oz)) };
      }
    }
  }
  return null;
}

export function getTerrainHeight(wx: number, wz: number, seed: number): number {
  const profile = sampleBiomeProfile(wx, wz, seed);
  const biome = profile.desertBlend;
  const ocean = profile.oceanBlend;

  // Rolling Plains with hills, valleys & occasional ridges
  const cont = fbm2D(wx * 0.006, wz * 0.006, 4, 2.05, 0.5, seed + 11);
  const detail = fbm2D(wx * 0.025, wz * 0.025, 3, 2.1, 0.48, seed + 73);
  const hills = ridgedNoise2D(wx * 0.011, wz * 0.011, 3, seed + 139);
  const plainsH =
    WATER_LEVEL + 3.5 + (cont - 0.46) * 20 + (detail - 0.5) * 5 + Math.max(0, hills - 0.58) * 24;

  // Sweeping Desert dunes (with rare oasis basins)
  const duneWave = Math.sin(wx * 0.085 + fbm2D(wx * 0.02, wz * 0.02, 2, 2, 0.5, seed + 211) * 3.5) * 2.2;
  const desertH = WATER_LEVEL + 3.0 + (cont - 0.45) * 13 + duneWave + (detail - 0.5) * 3.5;

  let rawH = lerp(plainsH, desertH, biome);

  // Taiga: crisp upland pine hills
  if (profile.taigaWeight > 0.001) {
    const taigaH =
      WATER_LEVEL + 6.5 + (cont - 0.42) * 18 + (detail - 0.5) * 4.8 + Math.max(0, hills - 0.52) * 16;
    rawH = lerp(rawH, taigaH, smoothstep(0.05, 0.72, profile.taigaWeight));
  }

  // Birch Forest: gentle sunlit woodland terraces
  if (profile.birchWeight > 0.001) {
    const birchH = WATER_LEVEL + 4.8 + (cont - 0.45) * 13 + (detail - 0.5) * 3.8;
    rawH = lerp(rawH, birchH, smoothstep(0.05, 0.72, profile.birchWeight));
  }

  // Dramatic Mountains & Cliffs: steep faceted crags reaching high snowy peaks
  if (profile.mountainWeight > 0.001) {
    const crag = ridgedNoise2D(wx * 0.018, wz * 0.018, 4, seed + 907);
    const cliffStep = smoothstep(0.28, 0.82, crag);
    const peakLift =
      14 +
      Math.pow(profile.mountainWeight, 1.18) * 32 +
      cliffStep * 20 +
      (detail - 0.5) * 6.5;
    const mountainH = Math.max(rawH, WATER_LEVEL + 10) + peakLift * smoothstep(0.08, 0.85, profile.mountainWeight);
    rawH = lerp(rawH, mountainH, smoothstep(0.06, 0.72, profile.mountainWeight));
  }

  // Organic lake basins & meandering river channels dipping reliably below WATER_LEVEL
  const lakeNoise = fbm2D(wx * 0.009, wz * 0.009, 3, 2.0, 0.5, seed + 613);
  const lakeCarve = (1.0 - smoothstep(0.24, 0.42, lakeNoise)) * (1.0 - biome * 0.65) * (1.0 - profile.mountainWeight * 0.85);

  const riverWarp = fbm2D(wx * 0.012, wz * 0.012, 2, 2.0, 0.5, seed + 733) * 0.14;
  const riverVal = Math.abs(fbm2D(wx * 0.0065, wz * 0.0065, 3, 2.0, 0.5, seed + 827) + riverWarp - 0.52);
  const riverCarve = (1.0 - smoothstep(0.02, 0.085, riverVal)) * (1.0 - biome * 0.72) * (1.0 - profile.mountainWeight * 0.75);

  // Guaranteed scenic lake cove ~14..30 blocks from spawn so water is immediately discoverable on every seed
  const lakeDist = Math.hypot(wx - 21, wz - 15);
  const spawnLake = 1.0 - smoothstep(6.0, 15.5, lakeDist);

  const waterStrength = Math.max(lakeCarve, riverCarve * 0.92, spawnLake);
  if (waterStrength > 0.001) {
    const bedDepth = WATER_LEVEL - 4.5 + (detail - 0.5) * 2.2;
    const lowered = rawH - waterStrength * 8.5;
    const carved = lerp(lowered, bedDepth, smoothstep(0.32, 0.92, waterStrength));
    rawH = Math.min(rawH, carved);
  }

  // Swamp: boggy low flats with interconnected shallow pools (WATER_LEVEL - 2 .. WATER_LEVEL + 2)
  if (profile.swampWeight > 0.001) {
    const marshNoise = fbm2D(wx * 0.042, wz * 0.042, 3, 2.0, 0.5, seed + 1231);
    const swampTarget =
      marshNoise < 0.46
        ? WATER_LEVEL - 1.4 - (0.46 - marshNoise) * 2.4
        : WATER_LEVEL + 0.6 + (marshNoise - 0.46) * 3.8;
    rawH = lerp(rawH, swampTarget, smoothstep(0.10, 0.68, profile.swampWeight));
  }

  // Deep Ocean Biome carving & gentle sandy coastal shelf
  if (ocean > 0.001) {
    const oceanTrench = fbm2D(wx * 0.018, wz * 0.018, 3, 2.0, 0.5, seed + 701);
    const coastalShelf = WATER_LEVEL + 1.0 - smoothstep(0.06, 0.40, ocean) * 4.2;
    const deepSeafloor = WATER_LEVEL - 9.8 + (oceanTrench - 0.5) * 4.8 + (detail - 0.5) * 2.2;
    const oceanTarget = lerp(coastalShelf, deepSeafloor, smoothstep(0.30, 0.85, ocean));
    rawH = lerp(rawH, Math.min(rawH, oceanTarget), smoothstep(0.02, 0.52, ocean));
  }

  // Smooth dry spawn plateau right around (0,0) (radius ~9m)
  const spawnDist = Math.hypot(wx, wz);
  const spawnFlat = smoothstep(5, 14, spawnDist);
  const finalH = lerp(WATER_LEVEL + 5, rawH, spawnFlat);
  return Math.max(6, Math.min(CHUNK_HEIGHT - 14, Math.round(finalH)));
}

// ============================================================================
// PROCEDURAL 3D CAVES, GROTTOS, RAVINES, MINESHAFTS & SUBTERRANEAN BIOMES
// ============================================================================

export const CAVE_WATER_LEVEL = 18;
export const MINE_CELL_SIZE = 92;
export const CAVE_REGION_CELL_SIZE = 72;

export type CaveType =
  | 'none'
  | 'tunnel'
  | 'grotto'
  | 'ravine'
  | 'dripstone_hall'
  | 'lush_oasis'
  | 'coral_grotto'
  | 'sandstone_catacomb'
  | 'abandoned_mine';

export const CAVE_TYPES: readonly Exclude<CaveType, 'none'>[] = [
  'tunnel',
  'grotto',
  'ravine',
  'dripstone_hall',
  'lush_oasis',
  'coral_grotto',
  'sandstone_catacomb',
  'abandoned_mine',
] as const;

export type RegionalCaveArchetype =
  | 'tunnel'
  | 'grotto'
  | 'dripstone_hall'
  | 'lush_oasis'
  | 'coral_grotto'
  | 'sandstone_catacomb';

const REGIONAL_CAVE_ARCHETYPES: readonly RegionalCaveArchetype[] = [
  'tunnel',
  'grotto',
  'dripstone_hall',
  'lush_oasis',
  'coral_grotto',
  'sandstone_catacomb',
] as const;

export type MineStructurePart = 'air' | 'beam' | 'post' | 'torch' | 'chest' | 'bridge';

export interface CaveSample {
  carved: boolean;
  caveType: CaveType;
  isCavern: boolean;
  hasAquiferWater: boolean;
  minePart?: MineStructurePart;
}

export interface CaveColumnInfo {
  spawnDist: number;
  isWaterBed: boolean;
  canBreachSurface: boolean;
  caveDensity: number;
  caveClimate: number;
  caveWetness: number;
  regionArchetype: RegionalCaveArchetype;
  regionBorderMargin: number;
  ravineActive: boolean;
  ravineFault: number;
  ravineCanBreach: boolean;
  pillarMask: number;
  mineBaseY: number;
  mineInMain: boolean;
  mineInCross: boolean;
  mineAlong: number;
  mineOffset: number;
  mineIsChestSpot: boolean;
}

/**
 * Deterministic stratified Voronoi macro-region selector: each ~72x72 block
 * subterranean province holds ONE single primary cave archetype, while every
 * 2x3 superblock covers all 6 regional archetypes in a shuffled permutation so
 * individual caves stay cohesive (1–3 types) yet all 8 types remain well balanced.
 */
function sampleRegionalCaveArchetype(
  wx: number,
  wz: number,
  seed: number
): { archetype: RegionalCaveArchetype; borderMargin: number } {
  const warpX = (fbm2D(wx * 0.007, wz * 0.007, 2, 2.0, 0.5, seed + 5711) - 0.5) * 32;
  const warpZ = (fbm2D(wx * 0.007 + 23.1, wz * 0.007 - 17.4, 2, 2.0, 0.5, seed + 5737) - 0.5) * 32;
  const px = (wx + warpX) / CAVE_REGION_CELL_SIZE;
  const pz = (wz + warpZ) / CAVE_REGION_CELL_SIZE;
  const gx = Math.floor(px);
  const gz = Math.floor(pz);

  let bestCellX = gx;
  let bestCellZ = gz;
  let bestDistSq = Infinity;
  let secondDistSq = Infinity;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      const jx = 0.2 + hash2D(cx, cz, seed + 5749) * 0.6;
      const jz = 0.2 + hash2D(cx, cz, seed + 5779) * 0.6;
      const ddx = cx + jx - px;
      const ddz = cz + jz - pz;
      const dSq = ddx * ddx + ddz * ddz;
      if (dSq < bestDistSq) {
        secondDistSq = bestDistSq;
        bestDistSq = dSq;
        bestCellX = cx;
        bestCellZ = cz;
      } else if (dSq < secondDistSq) {
        secondDistSq = dSq;
      }
    }
  }

  // Stratified 2x3 superblock Latin permutation guarantees balanced representation across the world
  // while keeping each province strictly a single cave archetype.
  const superX = Math.floor(bestCellX / 2);
  const superZ = Math.floor(bestCellZ / 3);
  const localX = ((bestCellX % 2) + 2) % 2;
  const localZ = ((bestCellZ % 3) + 3) % 3;
  const slot = localZ * 2 + localX; // 0..5

  // Deterministic Fisher-Yates shuffle of [0..5] per superblock
  const perm = [0, 1, 2, 3, 4, 5];
  let h = (superX * 73856093) ^ (superZ * 19349663) ^ (seed * 83492791);
  for (let i = 5; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h = (h ^ (h >>> 13)) >>> 0;
    const j = h % (i + 1);
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }

  const borderMargin = Math.max(0, Math.sqrt(secondDistSq) - Math.sqrt(bestDistSq));
  return {
    archetype: REGIONAL_CAVE_ARCHETYPES[perm[slot]],
    borderMargin,
  };
}

/**
 * Precomputes 2D per-column cave biome, fault-line ravine, pillar & mineshaft
 * layout fields once per (wx, wz) column for fast chunk generation.
 */
export function sampleCaveColumnInfo(
  wx: number,
  wz: number,
  terrainH: number,
  oceanBlend: number,
  seed: number,
  biomeBlend = 0
): CaveColumnInfo {
  const spawnDist = Math.hypot(wx, wz);
  const isWaterBed = terrainH <= WATER_LEVEL || oceanBlend > 0.22;

  // Low-frequency macro cave-system mask: rarer overall, with wide solid stone regions
  // separating long-extending subterranean cave networks.
  const caveDensity = fbm2D(wx * 0.0072, wz * 0.0072, 2, 2.0, 0.5, seed + 5683);

  // Surface cave mouths are rarer distinct landmarks rather than ubiquitous pits
  const canBreachSurface =
    !isWaterBed &&
    terrainH >= WATER_LEVEL + 4 &&
    spawnDist > 30 &&
    caveDensity > 0.49 &&
    valueNoise2D(wx * 0.015, wz * 0.015, seed + 5003) > 0.80;

  // Smooth regional underground climate/wetness fields & single macro-region archetype
  const caveClimate = fbm2D(wx * 0.0075, wz * 0.0075, 2, 2.0, 0.5, seed + 5701);
  const caveWetness = fbm2D(wx * 0.0075 + 19.4, wz * 0.0075 - 11.2, 2, 2.0, 0.5, seed + 5743);
  const regionSample = sampleRegionalCaveArchetype(wx, wz, seed);
  const regionArchetype = regionSample.archetype;
  const regionBorderMargin = regionSample.borderMargin;

  // Vertical geological fault ravines / canyons (rare dramatic deep scars)
  const ravineRegion = valueNoise2D(wx * 0.0075, wz * 0.0075, seed + 5953);
  const ravineZone = !isWaterBed && spawnDist > 26 && ravineRegion > 0.72;
  let ravineFault = 1.0;
  if (ravineZone) {
    const warp = fbm2D(wx * 0.011, wz * 0.011, 2, 2.0, 0.5, seed + 5903) * 18;
    ravineFault = Math.abs(
      fbm2D((wx + warp) * 0.009, (wz - warp * 0.8) * 0.009, 2, 2.0, 0.5, seed + 5927) - 0.5
    );
  }
  const ravineCanBreach =
    ravineZone &&
    ravineRegion > 0.81 &&
    !isWaterBed &&
    terrainH >= WATER_LEVEL + 4 &&
    spawnDist > 34 &&
    biomeBlend < 0.85;

  // Natural cathedral stone column mask for Dripstone Halls
  const pillarMask = valueNoise2D(wx * 0.14, wz * 0.14, seed + 5981);

  // Grid-aligned Abandoned Mineshaft corridors (rarer cells, longer multi-depth galleries)
  let mineBaseY = -1;
  let mineInMain = false;
  let mineInCross = false;
  let mineAlong = 0;
  let mineOffset = 0;
  let mineIsChestSpot = false;

  if (spawnDist >= 24) {
    const cellX = Math.floor(wx / MINE_CELL_SIZE);
    const cellZ = Math.floor(wz / MINE_CELL_SIZE);
    const active = hash2D(cellX, cellZ, seed + 5801) > 0.62;
    if (active) {
      // Keep mineshafts cleanly above the unified CAVE_WATER_LEVEL (y = 21..43)
      const baseY = CAVE_WATER_LEVEL + 3 + Math.floor(hash2D(cellX, cellZ, seed + 5813) * 23);
      const minCover = isWaterBed ? 7 : 6;
      if (baseY + minCover <= terrainH) {
        const lx = wx - cellX * MINE_CELL_SIZE;
        const lz = wz - cellZ * MINE_CELL_SIZE;
        const mainAxis = hash2D(cellX, cellZ, seed + 5827) < 0.5 ? 0 : 1;
        const mainCoord = 20 + Math.floor(hash2D(cellX, cellZ, seed + 5839) * 52);
        const mainStart = 6 + Math.floor(hash2D(cellX, cellZ, seed + 5849) * 10);
        const mainEnd = 68 + Math.floor(hash2D(cellX, cellZ, seed + 5857) * 16);

        const crossCoord = 22 + Math.floor(hash2D(cellX, cellZ, seed + 5867) * 48);
        const crossStart = 10 + Math.floor(hash2D(cellX, cellZ, seed + 5879) * 12);
        const crossEnd = 66 + Math.floor(hash2D(cellX, cellZ, seed + 5881) * 16);

        if (mainAxis === 0) {
          mineInMain = lx >= mainStart && lx <= mainEnd && Math.abs(lz - mainCoord) <= 1;
          mineInCross = lz >= crossStart && lz <= crossEnd && Math.abs(lx - crossCoord) <= 1;
          if (mineInMain) {
            mineAlong = lx;
            mineOffset = lz - mainCoord;
          } else if (mineInCross) {
            mineAlong = lz;
            mineOffset = lx - crossCoord;
          }
          mineIsChestSpot =
            mineInCross && !mineInMain && lz === crossEnd - 1 && lx === crossCoord;
        } else {
          mineInMain = lz >= mainStart && lz <= mainEnd && Math.abs(lx - mainCoord) <= 1;
          mineInCross = lx >= crossStart && lx <= crossEnd && Math.abs(lz - crossCoord) <= 1;
          if (mineInMain) {
            mineAlong = lz;
            mineOffset = lx - mainCoord;
          } else if (mineInCross) {
            mineAlong = lx;
            mineOffset = lz - crossCoord;
          }
          mineIsChestSpot =
            mineInCross && !mineInMain && lx === crossEnd - 1 && lz === crossCoord;
        }

        if (mineInMain || mineInCross) {
          mineBaseY = baseY;
        }
      }
    }
  }

  return {
    spawnDist,
    isWaterBed,
    canBreachSurface,
    caveDensity,
    caveClimate,
    caveWetness,
    regionArchetype,
    regionBorderMargin,
    ravineActive: ravineZone && ravineFault < 0.028,
    ravineFault,
    ravineCanBreach,
    pillarMask,
    mineBaseY,
    mineInMain,
    mineInCross,
    mineAlong,
    mineOffset,
    mineIsChestSpot,
  };
}

/**
 * Deterministic 3D cave carver supporting 8 distinct cave types with a single
 * flat subterranean water table (wy <= CAVE_WATER_LEVEL) so underground lakes
 * never form floating vertical water walls.
 *
 * Each macro region selects ONE primary cavern archetype so an individual cave
 * naturally contains 1 type (or 2–3 types when a long tunnel spans across a
 * region boundary or intersects a mine/ravine), never all types jumbled together.
 */
export function sampleCaveAt(
  wx: number,
  wy: number,
  wz: number,
  terrainH: number,
  oceanBlend: number,
  seed: number,
  biomeBlend = 0,
  precomputedCol?: CaveColumnInfo
): CaveSample {
  // Bedrock & sub-floor protection
  if (wy <= 1 || wy > terrainH) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  const col = precomputedCol ?? sampleCaveColumnInfo(wx, wz, terrainH, oceanBlend, seed, biomeBlend);

  if (col.spawnDist < 14 && wy > terrainH - 12) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  // Seal seafloors, riverbeds & coastal shelves so surface water never drains into caves
  if (col.isWaterBed && wy > terrainH - 4) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  // Unified subterranean water table: any natural cave carved at or below CAVE_WATER_LEVEL fills cleanly
  const isBelowWaterTable = wy <= CAVE_WATER_LEVEL;

  // 1. Abandoned Mineshaft corridors & timber supports (always above CAVE_WATER_LEVEL)
  if (col.mineBaseY >= 2) {
    const dy = wy - col.mineBaseY;
    if (dy >= 0 && dy <= 2) {
      const isIntersection = col.mineInMain && col.mineInCross;
      const mod5 = ((col.mineAlong % 5) + 5) % 5;
      const mod10 = ((col.mineAlong % 10) + 10) % 10;
      let minePart: MineStructurePart = 'air';
      if (col.mineIsChestSpot && dy === 0) {
        minePart = 'chest';
      } else if (!isIntersection && mod5 === 0) {
        if (dy === 2) {
          minePart = 'beam';
        } else if (Math.abs(col.mineOffset) === 1) {
          minePart = 'post';
        }
      } else if (!isIntersection && dy === 0 && mod10 === 2 && col.mineOffset === 1) {
        minePart = 'torch';
      }
      return {
        carved: true,
        caveType: 'abandoned_mine',
        isCavern: false,
        hasAquiferWater: false,
        minePart,
      };
    }
  }

  // 2. Deep Vertical Ravines / Geological Fault Canyons
  if (col.ravineActive && wy >= 6) {
    const maxRavineY = col.ravineCanBreach ? terrainH : Math.min(terrainH - 6, WATER_LEVEL - 4);
    if (wy <= maxRavineY) {
      const midFrac =
        smoothstep(5.5, 18, wy) * (1.0 - smoothstep(maxRavineY - 10, maxRavineY + 2, wy) * 0.34);
      const ledge = Math.sin(wy * 0.42 + wx * 0.06) * 0.0024;
      const halfWidth = 0.011 + midFrac * 0.011 + ledge;
      if (col.ravineFault < halfWidth) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return {
            carved: true,
            caveType: 'abandoned_mine',
            isCavern: false,
            hasAquiferWater: false,
            minePart: 'bridge',
          };
        }
        return {
          carved: true,
          caveType: 'ravine',
          isCavern: true,
          hasAquiferWater: isBelowWaterTable,
        };
      }
    }
  }

  const maxCarveY = col.canBreachSurface ? terrainH : terrainH - 5;
  if (wy > maxCarveY) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  // 3. Single Primary Specialized Underground Cavern Archetype per Macro Region
  // Keep a thin natural stone buffer along Voronoi province borders so distinct cavern
  // archetypes don't accidentally merge wall-to-wall into 4-5+ mixed-type mega-caverns.
  const arch = col.regionArchetype;
  if (
    arch !== 'tunnel' &&
    col.regionBorderMargin > 0.10 &&
    col.caveDensity > 0.38 &&
    wy >= 3 &&
    wy <= Math.min(54, terrainH - 5)
  ) {
    const cavernField = fbm3D(wx * 0.022, wy * 0.044, wz * 0.022, 2, 2.0, 0.42, seed + 5407);

    // 3a. Flooded Glowing Coral Grottos (deep aquatic basins y = 3..29; water smoothly fills y <= 18)
    if (arch === 'coral_grotto' && wy >= 3 && wy <= Math.min(29, terrainH - 6)) {
      const coralEnv = smoothstep(2.5, 8.0, wy) * (1.0 - smoothstep(21.0, 29.5, wy));
      if (cavernField * (0.76 + 0.34 * coralEnv) > 0.690) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
        }
        return {
          carved: true,
          caveType: 'coral_grotto',
          isCavern: true,
          hasAquiferWater: isBelowWaterTable,
        };
      }
    }

    // 3b. Stratified Sandstone & Desert Catacombs (dry elevated galleries y = 19..54 above water table)
    else if (arch === 'sandstone_catacomb' && wy >= CAVE_WATER_LEVEL + 1 && wy <= Math.min(54, terrainH - 5)) {
      const strataField = fbm3D(wx * 0.021, wy * 0.056, wz * 0.021, 2, 2.0, 0.42, seed + 5471);
      const strataBand = Math.sin(wy * 0.75) * 0.022;
      const sandEnv = smoothstep(CAVE_WATER_LEVEL + 0.5, 26.0, wy) * (1.0 - smoothstep(44.0, 54.5, wy));
      if ((strataField + strataBand) * (0.76 + 0.32 * sandEnv) > 0.706) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
        }
        return {
          carved: true,
          caveType: 'sandstone_catacomb',
          isCavern: true,
          hasAquiferWater: false,
        };
      }
    }

    // 3c. Lush Underground Oasis Groves (mid-depth humid terraced pockets y = 18..50)
    else if (arch === 'lush_oasis' && wy >= CAVE_WATER_LEVEL && wy <= Math.min(50, terrainH - 6)) {
      const lushField = fbm3D(wx * 0.020, wy * 0.056, wz * 0.020, 2, 2.0, 0.42, seed + 5527);
      const lushEnv = smoothstep(CAVE_WATER_LEVEL - 0.5, 25.0, wy) * (1.0 - smoothstep(41.0, 50.5, wy));
      if (lushField * (0.76 + 0.34 * lushEnv) > 0.692) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
        }
        return {
          carved: true,
          caveType: 'lush_oasis',
          isCavern: true,
          hasAquiferWater: isBelowWaterTable,
        };
      }
    }

    // 3d. Tall Pillared Dripstone Cathedrals (deep rocky chambers with natural columns y = 6..50)
    else if (arch === 'dripstone_hall' && wy >= 6 && wy <= Math.min(50, terrainH - 6)) {
      const dripEnv = smoothstep(5.5, 14.0, wy) * (1.0 - smoothstep(38.0, 50.5, wy));
      const effective = cavernField * (0.75 + 0.35 * dripEnv);
      const isPillar = col.pillarMask > 0.79 && effective < 0.80;
      if (effective > 0.720 && !isPillar) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
        }
        return {
          carved: true,
          caveType: 'dripstone_hall',
          isCavern: true,
          hasAquiferWater: isBelowWaterTable,
        };
      }
    }

    // 3e. Classic Vaulted Underground Stone Grottos (deep/mid stone chambers y = 5..46)
    else if (arch === 'grotto' && wy >= 5 && wy <= Math.min(46, terrainH - 6)) {
      const yEnvelope = smoothstep(4.5, 13.0, wy) * (1.0 - smoothstep(35.0, 46.5, wy));
      const effective = cavernField * (0.76 + 0.34 * yEnvelope);
      if (effective > 0.706) {
        if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
          return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
        }
        return {
          carved: true,
          caveType: 'grotto',
          isCavern: true,
          hasAquiferWater: isBelowWaterTable,
        };
      }
    }
  }

  // 4. Long-Extending Winding 3D Spaghetti Tunnels (rarer macro belts, sweeping 100-200+ blocks)
  const tunnelDensityThresh = arch === 'tunnel' ? 0.42 : 0.48;
  if (col.caveDensity > tunnelDensityThresh) {
    const nA = fbm3D(wx * 0.022, wy * 0.044, wz * 0.022, 2, 2.05, 0.36, seed + 5101);
    const nB = fbm3D(wx * 0.022 + 37.3, wy * 0.043, wz * 0.022 - 23.7, 2, 2.05, 0.36, seed + 5209);
    const depthFactor =
      smoothstep(3, 12, wy) *
      (1.0 - smoothstep(terrainH - 10, terrainH + 1, wy) * (col.canBreachSurface ? 0.14 : 0.72));
    const tunnelRadius = (arch === 'tunnel' ? 0.047 : 0.041) + depthFactor * 0.017;
    const distTunnel = Math.hypot(nA - 0.5, nB - 0.5);
    if (distTunnel < tunnelRadius) {
      if (col.mineBaseY >= 2 && wy === col.mineBaseY - 1) {
        return { carved: true, caveType: 'abandoned_mine', isCavern: false, hasAquiferWater: false, minePart: 'bridge' };
      }
      return {
        carved: true,
        caveType: 'tunnel',
        isCavern: false,
        hasAquiferWater: isBelowWaterTable,
      };
    }
  }

  return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
}
