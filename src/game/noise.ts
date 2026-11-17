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
