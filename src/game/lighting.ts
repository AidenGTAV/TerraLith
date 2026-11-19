// ============================================================================
// PURE VOXEL BLOCK-LIGHT FLOOD-FILL ENGINE (ZERO THREE.JS / DOM DEPENDENCIES)
// ============================================================================

import { BLOCK_IDS, BLOCKS, CHUNK_HEIGHT, CHUNK_SIZE, type BlockId } from './constants';

export const MAX_BLOCK_LIGHT = 15;

export interface BlockLightSeed {
  x: number;
  y: number;
  z: number;
  level: number;
}

export interface BlockLightAccessor {
  getBlock(wx: number, wy: number, wz: number): BlockId;
  getBlockLight(wx: number, wy: number, wz: number): number;
  setBlockLight(wx: number, wy: number, wz: number, level: number): boolean;
  isLitFurnace(wx: number, wy: number, wz: number): boolean;
  isLoaded(wx: number, wz: number): boolean;
}

const DIRS_6: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Returns intrinsic block-light emission level (0..15) for a voxel. */
export function getBlockLightEmission(blockId: BlockId, isLitFurnace = false): number {
  if (blockId === BLOCK_IDS.RUIN_LANTERN) return 15;
  if (blockId === BLOCK_IDS.TORCH) return 14;
  if (blockId === BLOCK_IDS.FURNACE && isLitFurnace) return 13;
  return 0;
}

/**
 * How much light drops when passing through a voxel.
 * 16 = opaque light blocker; 1 = clear air/torch/flower; 2 = translucent water/leaves.
 */
export function getBlockLightAttenuation(blockId: BlockId): number {
  if (
    blockId === BLOCK_IDS.AIR ||
    blockId === BLOCK_IDS.TORCH ||
    blockId === BLOCK_IDS.SNOW_LAYER ||
    blockId === BLOCK_IDS.CACTUS
  ) {
    return 1;
  }
  const def = BLOCKS[blockId];
  if (!def) return 1;
  if (!def.solid && blockId !== BLOCK_IDS.WATER) return 1;
  if (blockId === BLOCK_IDS.WATER || blockId === BLOCK_IDS.LEAVES) return 2;
  if (def.transparent) return 1;
  return 16;
}

export function isBlockLightOpaque(blockId: BlockId): boolean {
  return getBlockLightAttenuation(blockId) >= 16;
}

/** Smooth perceptual intensity curve mapping voxel block-light 0..15 -> 0..1. */
export function blockLightToGlow(level: number): number {
  if (level <= 0) return 0;
  const clamped = level >= MAX_BLOCK_LIGHT ? MAX_BLOCK_LIGHT : level;
  const t = clamped / MAX_BLOCK_LIGHT;
  // Slightly lifted mid-range so torchlight fills rooms & caves warmly without harsh cutoffs
  return t * (0.42 + 0.58 * t);
}

/**
 * BFS flood-fill propagation from a list of positive light seeds across loaded chunks.
 */
export function propagateBlockLightAdd(
  accessor: BlockLightAccessor,
  seeds: BlockLightSeed[]
): number {
  if (seeds.length === 0) return 0;
  const qx: number[] = [];
  const qy: number[] = [];
  const qz: number[] = [];
  const ql: number[] = [];
  let touched = 0;

  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    if (s.y < 0 || s.y >= CHUNK_HEIGHT || s.level <= 0) continue;
    if (!accessor.isLoaded(s.x, s.z)) continue;
    const cur = accessor.getBlockLight(s.x, s.y, s.z);
    const lvl = Math.min(MAX_BLOCK_LIGHT, s.level);
    if (lvl > cur) {
      if (accessor.setBlockLight(s.x, s.y, s.z, lvl)) touched++;
    }
    if (lvl > 1 || lvl >= cur) {
      qx.push(s.x);
      qy.push(s.y);
      qz.push(s.z);
      ql.push(Math.max(cur, lvl));
    }
  }

  let head = 0;
  while (head < qx.length) {
    const x = qx[head];
    const y = qy[head];
    const z = qz[head];
    const level = ql[head];
    head++;

    if (level <= 1) continue;

    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS_6[d][0];
      const ny = y + DIRS_6[d][1];
      const nz = z + DIRS_6[d][2];
      if (ny < 0 || ny >= CHUNK_HEIGHT) continue;
      if (!accessor.isLoaded(nx, nz)) continue;

      const nbBlock = accessor.getBlock(nx, ny, nz);
      const atten = getBlockLightAttenuation(nbBlock);
      if (atten >= 16) continue;

      const nextLevel = level - atten;
      if (nextLevel <= 0) continue;

      const curNb = accessor.getBlockLight(nx, ny, nz);
      if (nextLevel > curNb) {
        if (accessor.setBlockLight(nx, ny, nz, nextLevel)) touched++;
        if (nextLevel > 1) {
          qx.push(nx);
          qy.push(ny);
          qz.push(nz);
          ql.push(nextLevel);
        }
      }
    }
  }

  return touched;
}

/**
 * Standard two-phase BFS block-light removal:
 * 1) Clears voxels whose light came from the removed source(s).
 * 2) Collects surviving emitters & brighter frontier neighbors, then re-floods them.
 */
export function propagateBlockLightRemove(
  accessor: BlockLightAccessor,
  seeds: BlockLightSeed[]
): number {
  if (seeds.length === 0) return 0;

  const rx: number[] = [];
  const ry: number[] = [];
  const rz: number[] = [];
  const rl: number[] = [];
  const reAddSeeds: BlockLightSeed[] = [];
  let touched = 0;

  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    if (s.y < 0 || s.y >= CHUNK_HEIGHT) continue;
    if (!accessor.isLoaded(s.x, s.z)) continue;
    const prev = Math.max(s.level, accessor.getBlockLight(s.x, s.y, s.z));
    if (prev <= 0) continue;
    if (accessor.setBlockLight(s.x, s.y, s.z, 0)) touched++;
    rx.push(s.x);
    ry.push(s.y);
    rz.push(s.z);
    rl.push(prev);

    // If this voxel itself still emits light (e.g. downgraded), re-seed it in phase 2
    const selfEmit = getBlockLightEmission(
      accessor.getBlock(s.x, s.y, s.z),
      accessor.isLitFurnace(s.x, s.y, s.z)
    );
    if (selfEmit > 0) {
      reAddSeeds.push({ x: s.x, y: s.y, z: s.z, level: selfEmit });
    }
  }

  let head = 0;
  while (head < rx.length) {
    const x = rx[head];
    const y = ry[head];
    const z = rz[head];
    const oldLevel = rl[head];
    head++;

    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS_6[d][0];
      const ny = y + DIRS_6[d][1];
      const nz = z + DIRS_6[d][2];
      if (ny < 0 || ny >= CHUNK_HEIGHT) continue;
      if (!accessor.isLoaded(nx, nz)) continue;

      const nbLight = accessor.getBlockLight(nx, ny, nz);
      if (nbLight <= 0) continue;

      const nbBlock = accessor.getBlock(nx, ny, nz);
      const nbEmit = getBlockLightEmission(nbBlock, accessor.isLitFurnace(nx, ny, nz));

      if (nbLight < oldLevel) {
        if (accessor.setBlockLight(nx, ny, nz, 0)) touched++;
        rx.push(nx);
        ry.push(ny);
        rz.push(nz);
        rl.push(nbLight);
        if (nbEmit > 0) {
          reAddSeeds.push({ x: nx, y: ny, z: nz, level: nbEmit });
        }
      } else {
        // Equal or brighter neighbor: frontier source to re-propagate back into cleared volume
        reAddSeeds.push({ x: nx, y: ny, z: nz, level: nbLight });
      }
    }
  }

  if (reAddSeeds.length > 0) {
    touched += propagateBlockLightAdd(accessor, reAddSeeds);
  }
  return touched;
}

/**
 * Incremental block-light update when a single voxel changes block type or lit metadata.
 */
export function updateBlockLightAt(
  accessor: BlockLightAccessor,
  wx: number,
  wy: number,
  wz: number
): number {
  if (wy < 0 || wy >= CHUNK_HEIGHT || !accessor.isLoaded(wx, wz)) return 0;

  const blockId = accessor.getBlock(wx, wy, wz);
  const emission = getBlockLightEmission(blockId, accessor.isLitFurnace(wx, wy, wz));
  const opaque = isBlockLightOpaque(blockId);
  const oldLight = accessor.getBlockLight(wx, wy, wz);
  let touched = 0;

  // Case 1: Light decreased or voxel became opaque (except opaque emitters like Lit Furnace / Ruin Lantern)
  if ((opaque && emission === 0 && oldLight > 0) || oldLight > emission) {
    touched += propagateBlockLightRemove(accessor, [{ x: wx, y: wy, z: wz, level: oldLight }]);
  }

  // Case 2: Voxel emits light -> flood outward (even if solid, like Ruin Lantern / Lit Furnace!)
  if (emission > 0) {
    touched += propagateBlockLightAdd(accessor, [{ x: wx, y: wy, z: wz, level: emission }]);
  } else if (!opaque) {
    // Case 3: Transparent/air voxel opened up -> pull light from brightest adjacent neighbors
    const pullSeeds: BlockLightSeed[] = [];
    for (let d = 0; d < 6; d++) {
      const nx = wx + DIRS_6[d][0];
      const ny = wy + DIRS_6[d][1];
      const nz = wz + DIRS_6[d][2];
      if (ny < 0 || ny >= CHUNK_HEIGHT || !accessor.isLoaded(nx, nz)) continue;
      const nbLight = accessor.getBlockLight(nx, ny, nz);
      if (nbLight > 1) {
        pullSeeds.push({ x: nx, y: ny, z: nz, level: nbLight });
      }
    }
    if (pullSeeds.length > 0) {
      touched += propagateBlockLightAdd(accessor, pullSeeds);
    }
  }

  return touched;
}

/**
 * Seeds all emitters inside a newly committed chunk AND pulls light across
 * chunk borders from already-loaded neighboring chunks.
 */
export function seedChunkBlockLight(
  accessor: BlockLightAccessor,
  cx: number,
  cz: number
): number {
  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;
  const seeds: BlockLightSeed[] = [];

  // 1. Internal light emitters in this chunk
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseZ + lz;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseX + lx;
      for (let wy = 0; wy < CHUNK_HEIGHT; wy++) {
        const bid = accessor.getBlock(wx, wy, wz);
        if (
          bid === BLOCK_IDS.TORCH ||
          bid === BLOCK_IDS.RUIN_LANTERN ||
          bid === BLOCK_IDS.FURNACE
        ) {
          const emit = getBlockLightEmission(bid, accessor.isLitFurnace(wx, wy, wz));
          if (emit > 0) {
            seeds.push({ x: wx, y: wy, z: wz, level: emit });
          }
        }
      }
    }
  }

  // 2. Pull light from the 4 adjacent border strips of already-loaded neighbor chunks
  const pullStrip = (nx: number, nz: number) => {
    if (!accessor.isLoaded(nx, nz)) return;
    for (let wy = 0; wy < CHUNK_HEIGHT; wy++) {
      const lvl = accessor.getBlockLight(nx, wy, nz);
      if (lvl > 1) {
        seeds.push({ x: nx, y: wy, z: nz, level: lvl });
      }
    }
  };

  for (let i = 0; i < CHUNK_SIZE; i++) {
    pullStrip(baseX - 1, baseZ + i);
    pullStrip(baseX + CHUNK_SIZE, baseZ + i);
    pullStrip(baseX + i, baseZ - 1);
    pullStrip(baseX + i, baseZ + CHUNK_SIZE);
  }

  if (seeds.length === 0) return 0;
  return propagateBlockLightAdd(accessor, seeds);
}
