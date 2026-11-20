// ============================================================================
// DETERMINISTIC NOISE, PROCEDURAL PATTERN GENERATORS & WORLDGEN
// ============================================================================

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

/**
 * Returns continuous desert blend factor in [0, 1].
 * 0 = lush Plains, 1 = arid Desert, 0.25..0.75 = multi-stage transition zone.
 */
export function getBiomeBlend(wx: number, wz: number, seed: number): number {
  const warpX = fbm2D(wx * 0.008, wz * 0.008, 2, 2.0, 0.5, seed + 301) * 18;
  const warpZ = fbm2D(wx * 0.008 + 41, wz * 0.008 + 17, 2, 2.0, 0.5, seed + 409) * 18;
  const raw = fbm2D((wx + warpX) * 0.0055, (wz + warpZ) * 0.0055, 3, 2.0, 0.5, seed + 503);
  const baseBlend = smoothstep(0.44, 0.64, raw);
  // Keep spawn vista (radius ~38 blocks) in lush Plains, transitioning organically outward
  const spawnDist = Math.hypot(wx, wz);
  const desertAllowance = smoothstep(32, 72, spawnDist);
  return baseBlend * desertAllowance;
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

export function getBiomeName(
  blend: number,
  oceanBlend = 0
): 'Plains' | 'Übergangszone' | 'Wüste' | 'Küste' | 'Ozean' {
  if (oceanBlend > 0.62) return 'Ozean';
  if (oceanBlend > 0.24) return 'Küste';
  if (blend < 0.3) return 'Plains';
  if (blend > 0.7) return 'Wüste';
  return 'Übergangszone';
}

export function getTerrainHeight(wx: number, wz: number, seed: number): number {
  const biome = getBiomeBlend(wx, wz, seed);
  const ocean = getOceanBlend(wx, wz, seed);

  // Rolling Plains with hills, valleys & occasional ridges
  const cont = fbm2D(wx * 0.006, wz * 0.006, 4, 2.05, 0.5, seed + 11);
  const detail = fbm2D(wx * 0.025, wz * 0.025, 3, 2.1, 0.48, seed + 73);
  const hills = ridgedNoise2D(wx * 0.011, wz * 0.011, 3, seed + 139);
  const plainsH = 25.5 + (cont - 0.46) * 20 + (detail - 0.5) * 5 + Math.max(0, hills - 0.58) * 22;

  // Sweeping Desert dunes (with rare oasis basins)
  const duneWave = Math.sin(wx * 0.085 + fbm2D(wx * 0.02, wz * 0.02, 2, 2, 0.5, seed + 211) * 3.5) * 2.2;
  const desertH = 25 + (cont - 0.45) * 13 + duneWave + (detail - 0.5) * 3.5;

  let rawH = lerp(plainsH, desertH, biome);

  // Organic lake basins & meandering river channels dipping reliably below WATER_LEVEL (22)
  const lakeNoise = fbm2D(wx * 0.009, wz * 0.009, 3, 2.0, 0.5, seed + 613);
  const lakeCarve = (1.0 - smoothstep(0.24, 0.42, lakeNoise)) * (1.0 - biome * 0.65);

  const riverWarp = fbm2D(wx * 0.012, wz * 0.012, 2, 2.0, 0.5, seed + 733) * 0.14;
  const riverVal = Math.abs(fbm2D(wx * 0.0065, wz * 0.0065, 3, 2.0, 0.5, seed + 827) + riverWarp - 0.52);
  const riverCarve = (1.0 - smoothstep(0.02, 0.085, riverVal)) * (1.0 - biome * 0.72);

  // Guaranteed scenic lake cove ~14..30 blocks from spawn so water is immediately discoverable on every seed
  const lakeDist = Math.hypot(wx - 21, wz - 15);
  const spawnLake = 1.0 - smoothstep(6.0, 15.5, lakeDist);

  const waterStrength = Math.max(lakeCarve, riverCarve * 0.92, spawnLake);
  if (waterStrength > 0.001) {
    const bedDepth = 17.5 + (detail - 0.5) * 2.2;
    const lowered = rawH - waterStrength * 8.5;
    const carved = lerp(lowered, bedDepth, smoothstep(0.32, 0.92, waterStrength));
    rawH = Math.min(rawH, carved);
  }

  // Deep Ocean Biome carving & gentle sandy coastal shelf
  if (ocean > 0.001) {
    const oceanTrench = fbm2D(wx * 0.018, wz * 0.018, 3, 2.0, 0.5, seed + 701);
    const coastalShelf = 23.0 - smoothstep(0.06, 0.40, ocean) * 4.2;
    const deepSeafloor = 12.2 + (oceanTrench - 0.5) * 4.8 + (detail - 0.5) * 2.2;
    const oceanTarget = lerp(coastalShelf, deepSeafloor, smoothstep(0.30, 0.85, ocean));
    rawH = lerp(rawH, Math.min(rawH, oceanTarget), smoothstep(0.02, 0.52, ocean));
  }

  // Smooth dry spawn plateau right around (0,0) (radius ~9m)
  const spawnDist = Math.hypot(wx, wz);
  const spawnFlat = smoothstep(5, 14, spawnDist);
  const finalH = lerp(27, rawH, spawnFlat);
  return Math.max(4, Math.min(96, Math.round(finalH)));
}

// ============================================================================
// PROCEDURAL 3D CAVES, GROTTOS, RAVINES, MINESHAFTS & SUBTERRANEAN BIOMES
// ============================================================================

export const CAVE_WATER_LEVEL = 7;
export const MINE_CELL_SIZE = 76;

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
  const isWaterBed = terrainH <= 22 || oceanBlend > 0.22;

  // Regional cave density mask keeps solid stone landmasses between cave systems
  const caveDensity = fbm2D(wx * 0.0095, wz * 0.0095, 2, 2.0, 0.5, seed + 5683);

  // Surface cave mouths are distinct landmarks rather than ubiquitous pits
  const canBreachSurface =
    !isWaterBed &&
    terrainH >= 26 &&
    spawnDist > 26 &&
    caveDensity > 0.48 &&
    valueNoise2D(wx * 0.018, wz * 0.018, seed + 5003) > 0.76;

  // Smooth regional underground cave climate & wetness fields (wavelength ~85 blocks)
  const caveClimate = fbm2D(wx * 0.012, wz * 0.012, 2, 2.0, 0.5, seed + 5701);
  const caveWetness = fbm2D(wx * 0.012 + 19.4, wz * 0.012 - 11.2, 2, 2.0, 0.5, seed + 5743);

  // Vertical geological fault ravines / canyons (rare dramatic scars)
  const ravineRegion = valueNoise2D(wx * 0.009, wz * 0.009, seed + 5953);
  const ravineZone = !isWaterBed && spawnDist > 22 && ravineRegion > 0.67;
  let ravineFault = 1.0;
  if (ravineZone) {
    const warp = fbm2D(wx * 0.015, wz * 0.015, 2, 2.0, 0.5, seed + 5903) * 14;
    ravineFault = Math.abs(
      fbm2D((wx + warp) * 0.011, (wz - warp * 0.8) * 0.011, 2, 2.0, 0.5, seed + 5927) - 0.5
    );
  }
  const ravineCanBreach =
    ravineZone && ravineRegion > 0.75 && !isWaterBed && terrainH >= 26 && spawnDist > 28 && biomeBlend < 0.85;

  // Natural cathedral stone column mask for Dripstone Halls
  const pillarMask = valueNoise2D(wx * 0.145, wz * 0.145, seed + 5981);

  // Grid-aligned Abandoned Mineshaft corridors (main gallery + perpendicular branch)
  let mineBaseY = -1;
  let mineInMain = false;
  let mineInCross = false;
  let mineAlong = 0;
  let mineOffset = 0;
  let mineIsChestSpot = false;

  if (spawnDist >= 20) {
    const cellX = Math.floor(wx / MINE_CELL_SIZE);
    const cellZ = Math.floor(wz / MINE_CELL_SIZE);
    const active = hash2D(cellX, cellZ, seed + 5801) > 0.58;
    if (active) {
      // Keep mineshafts cleanly above the unified CAVE_WATER_LEVEL (y = 8..15)
      const baseY = CAVE_WATER_LEVEL + 1 + Math.floor(hash2D(cellX, cellZ, seed + 5813) * 8);
      const minCover = isWaterBed ? 5 : 4;
      if (baseY + minCover <= terrainH) {
        const lx = wx - cellX * MINE_CELL_SIZE;
        const lz = wz - cellZ * MINE_CELL_SIZE;
        const mainAxis = hash2D(cellX, cellZ, seed + 5827) < 0.5 ? 0 : 1;
        const mainCoord = 18 + Math.floor(hash2D(cellX, cellZ, seed + 5839) * 40);
        const mainStart = 8 + Math.floor(hash2D(cellX, cellZ, seed + 5849) * 10);
        const mainEnd = 56 + Math.floor(hash2D(cellX, cellZ, seed + 5857) * 12);

        const crossCoord = 20 + Math.floor(hash2D(cellX, cellZ, seed + 5867) * 36);
        const crossStart = 12 + Math.floor(hash2D(cellX, cellZ, seed + 5879) * 10);
        const crossEnd = 54 + Math.floor(hash2D(cellX, cellZ, seed + 5881) * 12);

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
    ravineActive: ravineZone && ravineFault < 0.032,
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

  if (col.spawnDist < 12 && wy > terrainH - 7) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  // Seal seafloors, riverbeds & coastal shelves so surface water never drains into caves
  if (col.isWaterBed && wy > terrainH - 3) {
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
  if (col.ravineActive && wy >= 4) {
    const maxRavineY = col.ravineCanBreach ? terrainH : terrainH - 4;
    if (wy <= maxRavineY) {
      const midFrac = smoothstep(3.5, 9, wy) * (1.0 - smoothstep(maxRavineY - 5, maxRavineY + 2, wy) * 0.32);
      const ledge = Math.sin(wy * 0.72 + wx * 0.08) * 0.0028;
      const halfWidth = 0.013 + midFrac * 0.012 + ledge;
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

  const maxCarveY = col.canBreachSurface ? terrainH : terrainH - 3;
  if (wy > maxCarveY) {
    return { carved: false, caveType: 'none', isCavern: false, hasAquiferWater: false };
  }

  // 3. Specialized Underground Cavern Biomes (gated by regional caveDensity for balanced rarity)
  if (col.caveDensity > 0.34 && wy >= 2 && wy <= Math.min(23, terrainH - 3)) {
    const cavernField = fbm3D(wx * 0.032, wy * 0.052, wz * 0.032, 2, 2.0, 0.42, seed + 5407);

    // 3a. Flooded Glowing Coral Grottos (deep aquatic basins y = 2..12; water smoothly fills y <= 7)
    const isCoralBiome = col.caveWetness > 0.56 || (oceanBlend > 0.24 && col.caveWetness > 0.44);
    if (isCoralBiome && wy >= 2 && wy <= Math.min(13, terrainH - 4)) {
      const coralEnv = smoothstep(1.5, 4.0, wy) * (1.0 - smoothstep(9.5, 13.5, wy));
      if (cavernField * (0.76 + 0.34 * coralEnv) > 0.684) {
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

    // 3b. Stratified Sandstone & Desert Catacombs (dry elevated galleries y = 8..23 above water table)
    const isSandstoneBiome = col.caveDensity > 0.42 && (biomeBlend > 0.24 || (col.caveClimate > 0.56 && col.caveWetness < 0.50));
    if (isSandstoneBiome && wy >= CAVE_WATER_LEVEL + 1 && wy <= Math.min(23, terrainH - 3)) {
      const strataField = fbm3D(wx * 0.027, wy * 0.072, wz * 0.027, 2, 2.0, 0.40, seed + 5471);
      const strataBand = Math.sin(wy * 0.95) * 0.026;
      const sandEnv = smoothstep(7.5, 10.5, wy) * (1.0 - smoothstep(18.0, 23.5, wy));
      if ((strataField + strataBand) * (0.76 + 0.30 * sandEnv) > 0.692) {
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

    // 3c. Lush Underground Oasis Groves (mid-depth humid terraced pockets y = 7..22)
    const isLushBiome = col.caveClimate >= 0.44 && col.caveClimate <= 0.62 && col.caveWetness >= 0.44;
    if (isLushBiome && wy >= 7 && wy <= Math.min(22, terrainH - 4)) {
      const lushField = fbm3D(wx * 0.026, wy * 0.074, wz * 0.026, 2, 2.0, 0.40, seed + 5527);
      const lushEnv = smoothstep(6.5, 10.0, wy) * (1.0 - smoothstep(17.0, 22.5, wy));
      if (lushField * (0.76 + 0.32 * lushEnv) > 0.688) {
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

    // 3d. Tall Pillared Dripstone Cathedrals (cool rocky chambers with natural columns)
    const isDripstoneBiome = col.caveDensity > 0.42 && col.caveClimate < 0.45 && wy >= 3 && wy <= Math.min(22, terrainH - 4);
    if (isDripstoneBiome) {
      const dripEnv = smoothstep(2.5, 6.0, wy) * (1.0 - smoothstep(16.5, 22.5, wy));
      const effective = cavernField * (0.75 + 0.35 * dripEnv);
      const isPillar = col.pillarMask > 0.80 && effective < 0.79;
      if (effective > 0.690 && !isPillar) {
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

    // 3e. Classic Vaulted Underground Stone Grottos (neutral chambers)
    if (col.caveDensity > 0.42 && wy >= 3 && wy <= Math.min(20, terrainH - 4)) {
      const yEnvelope = smoothstep(2.5, 6.5, wy) * (1.0 - smoothstep(14.5, 20.5, wy));
      const effective = cavernField * (0.72 + 0.34 * yEnvelope);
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

  // 4. Winding Walkable 3D Spaghetti Tunnels (connects grottos, ravines, mines & hillside mouths)
  if (col.caveDensity > 0.42) {
    const nA = fbm3D(wx * 0.044, wy * 0.064, wz * 0.044, 2, 2.1, 0.36, seed + 5101);
    const nB = fbm3D(wx * 0.044 + 37.3, wy * 0.062, wz * 0.044 - 23.7, 2, 2.1, 0.36, seed + 5209);
    const depthFactor =
      smoothstep(2, 6, wy) *
      (1.0 - smoothstep(terrainH - 5, terrainH + 1, wy) * (col.canBreachSurface ? 0.14 : 0.68));
    const tunnelRadius = 0.049 + depthFactor * 0.020;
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
