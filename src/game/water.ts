// ============================================================================
// PURE FLOWING WATER CELLULAR SIMULATION (ZERO THREE.JS / DOM DEPENDENCIES)
// ============================================================================

import { BLOCK_IDS, CHUNK_HEIGHT, isLandPlant, isWaterLoggedPlant, type BlockId } from './constants';

/** Water flow level encoding:
 *  0     = Full source block (oceans, lakes, bucket-placed sources)
 *  1..7  = Horizontally spreading flowing water (7 = thinnest tip)
 *  8     = Falling water column (full height, feeds level 1 horizontally on landing)
 */
export const WATER_LEVEL_SOURCE = 0;
export const WATER_LEVEL_MAX_FLOW = 7;
export const WATER_LEVEL_FALLING = 8;
export const WATER_TICK_INTERVAL_SEC = 0.22;

const CARDINAL_XZ: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** True for water blocks and waterlogged underwater flora (seagrass, kelp, coral) that act as water sources. */
export function isWaterLikeBlock(blockId: BlockId): boolean {
  return blockId === BLOCK_IDS.WATER || isWaterLoggedPlant(blockId);
}

/** Blocks that flowing water can wash away and occupy. */
export function isWaterReplaceable(blockId: BlockId): boolean {
  return (
    blockId === BLOCK_IDS.AIR ||
    blockId === BLOCK_IDS.SNOW_LAYER ||
    blockId === BLOCK_IDS.TORCH ||
    isLandPlant(blockId)
  );
}

/** Visual water surface Y offset (0..1) inside a water voxel for meshing. */
export function getWaterSurfaceHeight(level: number, hasWaterAbove: boolean): number {
  if (hasWaterAbove || level === WATER_LEVEL_FALLING) return 1.0;
  if (level <= WATER_LEVEL_SOURCE) return 0.88;
  const clamped = Math.min(WATER_LEVEL_MAX_FLOW, Math.max(1, level));
  // Smooth step-down from 0.78 (level 1) to 0.18 (level 7)
  return Math.max(0.16, 0.88 - clamped * 0.10);
}

export interface WaterWorldAccessor {
  getBlock(wx: number, wy: number, wz: number): BlockId;
  getWaterLevel(wx: number, wy: number, wz: number): number; // returns -1 if not water
  setWaterBlock(wx: number, wy: number, wz: number, level: number): void;
  clearWaterBlock(wx: number, wy: number, wz: number): void;
  isSolidSupport(wx: number, wy: number, wz: number): boolean;
  isLoaded(wx: number, wz: number): boolean;
}

export interface WaterStepResult {
  changed: boolean;
  notifyCoords: Array<[number, number, number]>;
}

/**
 * Computes what level an existing flowing water block should become on the next tick,
 * or null if it has lost all feeders and should recede/evaporate.
 */
export function computeExpectedFlowingWaterLevel(
  world: WaterWorldAccessor,
  wx: number,
  wy: number,
  wz: number
): number | null {
  const curLevel = world.getWaterLevel(wx, wy, wz);
  if (curLevel === WATER_LEVEL_SOURCE) return WATER_LEVEL_SOURCE;

  // Water directly above feeds a full-height falling column
  if (wy + 1 < CHUNK_HEIGHT && isWaterLikeBlock(world.getBlock(wx, wy + 1, wz))) {
    return WATER_LEVEL_FALLING;
  }

  let adjacentSources = 0;
  let minFeeder = 99;
  for (let i = 0; i < 4; i++) {
    const nx = wx + CARDINAL_XZ[i][0];
    const nz = wz + CARDINAL_XZ[i][1];
    if (!world.isLoaded(nx, nz)) continue;
    const nbLvl = world.getWaterLevel(nx, wy, nz);
    if (nbLvl < 0) continue;
    if (nbLvl === WATER_LEVEL_SOURCE) {
      adjacentSources++;
      minFeeder = 0;
    } else if (nbLvl === WATER_LEVEL_FALLING) {
      minFeeder = 0;
    } else if (nbLvl < minFeeder) {
      minFeeder = nbLvl;
    }
  }

  // Classic infinite water source: >= 2 adjacent sources over solid ground or water source
  if (adjacentSources >= 2) {
    const belowWaterLvl = wy > 0 ? world.getWaterLevel(wx, wy - 1, wz) : -1;
    if (wy > 0 && (world.isSolidSupport(wx, wy - 1, wz) || belowWaterLvl === WATER_LEVEL_SOURCE)) {
      return WATER_LEVEL_SOURCE;
    }
  }

  const next = minFeeder + 1;
  if (next > WATER_LEVEL_MAX_FLOW) return null;
  return next;
}

/**
 * Executes a single cellular water tick at (wx, wy, wz):
 * - Updates/drains flowing water if its feeder changed
 * - Flows downward as falling water (level 8) when space below is replaceable
 * - Spreads horizontally up to 7 blocks away from sources, landed waterfalls, or across filled dips
 */
export function stepWaterCell(
  world: WaterWorldAccessor,
  wx: number,
  wy: number,
  wz: number
): WaterStepResult {
  const notify: Array<[number, number, number]> = [];
  if (wy < 1 || wy >= CHUNK_HEIGHT - 1 || !world.isLoaded(wx, wz)) {
    return { changed: false, notifyCoords: notify };
  }

  const curBlock = world.getBlock(wx, wy, wz);
  const isWaterlogged = isWaterLoggedPlant(curBlock);
  if (curBlock !== BLOCK_IDS.WATER && !isWaterlogged) {
    return { changed: false, notifyCoords: notify };
  }

  let level = isWaterlogged ? WATER_LEVEL_SOURCE : world.getWaterLevel(wx, wy, wz);
  if (level < 0) level = WATER_LEVEL_SOURCE;
  let changed = false;

  const pushNeighbors = (cx: number, cy: number, cz: number) => {
    notify.push([cx, cy, cz]);
    notify.push([cx + 1, cy, cz]);
    notify.push([cx - 1, cy, cz]);
    notify.push([cx, cy, cz + 1]);
    notify.push([cx, cy, cz - 1]);
    if (cy > 1) notify.push([cx, cy - 1, cz]);
    if (cy < CHUNK_HEIGHT - 2) notify.push([cx, cy + 1, cz]);
  };

  // 1. Re-evaluate flowing water stability / draining
  if (level !== WATER_LEVEL_SOURCE) {
    const expected = computeExpectedFlowingWaterLevel(world, wx, wy, wz);
    if (expected === null) {
      // Smoothly drain step-by-step so receding water feels natural
      const nextDrain = level === WATER_LEVEL_FALLING ? 2 : level + 1;
      if (nextDrain > WATER_LEVEL_MAX_FLOW) {
        world.clearWaterBlock(wx, wy, wz);
      } else {
        world.setWaterBlock(wx, wy, wz, nextDrain);
      }
      pushNeighbors(wx, wy, wz);
      return { changed: true, notifyCoords: notify };
    }

    if (expected !== level) {
      if (expected === WATER_LEVEL_SOURCE || expected === WATER_LEVEL_FALLING || expected < level) {
        level = expected;
      } else {
        // Gradual step down when a feeder moved further away
        level = Math.min(WATER_LEVEL_MAX_FLOW, level + 1);
      }
      world.setWaterBlock(wx, wy, wz, level);
      pushNeighbors(wx, wy, wz);
      changed = true;
    }
  }

  // 2. Downward flow (gravity waterfall)
  const belowBlock = world.getBlock(wx, wy - 1, wz);
  const belowLevel = world.getWaterLevel(wx, wy - 1, wz);
  const canFallIntoBelow =
    wy > 1 &&
    (isWaterReplaceable(belowBlock) ||
      (belowBlock === BLOCK_IDS.WATER && belowLevel !== WATER_LEVEL_SOURCE && belowLevel !== WATER_LEVEL_FALLING));

  if (canFallIntoBelow) {
    world.setWaterBlock(wx, wy - 1, wz, WATER_LEVEL_FALLING);
    pushNeighbors(wx, wy - 1, wz);
    changed = true;
    // Non-source cells fall first, then re-check horizontal spread on the next tick once settled
    if (level !== WATER_LEVEL_SOURCE) {
      notify.push([wx, wy, wz]);
      return { changed, notifyCoords: notify };
    }
  }

  // 3. Horizontal spread (sources spread level 1; falling water on ground spreads level 1; level 1..6 spread level+1)
  const spreadLevel =
    level === WATER_LEVEL_SOURCE || level === WATER_LEVEL_FALLING ? 1 : level + 1;
  if (spreadLevel <= WATER_LEVEL_MAX_FLOW) {
    const belowBlocksFall =
      wy <= 1 ||
      (!isWaterReplaceable(belowBlock) && !isWaterLikeBlock(belowBlock)) ||
      belowLevel === WATER_LEVEL_SOURCE;

    // If the cell below is already filled water resting on solid/water (e.g. a 1-block pit or 2-deep channel),
    // allow water to continue flowing across onto neighbors that have solid/source support underneath.
    const belowWaterBottomed =
      !belowBlocksFall &&
      isWaterLikeBlock(belowBlock) &&
      (wy <= 2 || !isWaterReplaceable(world.getBlock(wx, wy - 2, wz)));

    if (belowBlocksFall || level === WATER_LEVEL_SOURCE || belowWaterBottomed) {
      for (let i = 0; i < 4; i++) {
        const nx = wx + CARDINAL_XZ[i][0];
        const nz = wz + CARDINAL_XZ[i][1];
        if (!world.isLoaded(nx, nz)) continue;

        if (!belowBlocksFall && level !== WATER_LEVEL_SOURCE) {
          const nbBelowSupported =
            wy <= 1 ||
            world.isSolidSupport(nx, wy - 1, nz) ||
            world.getWaterLevel(nx, wy - 1, nz) === WATER_LEVEL_SOURCE;
          if (!nbBelowSupported) continue;
        }

        const nbBlock = world.getBlock(nx, wy, nz);
        if (isWaterReplaceable(nbBlock)) {
          world.setWaterBlock(nx, wy, nz, spreadLevel);
          pushNeighbors(nx, wy, nz);
          changed = true;
        } else if (nbBlock === BLOCK_IDS.WATER) {
          const nbLvl = world.getWaterLevel(nx, wy, nz);
          if (nbLvl > spreadLevel && nbLvl !== WATER_LEVEL_FALLING) {
            world.setWaterBlock(nx, wy, nz, spreadLevel);
            pushNeighbors(nx, wy, nz);
            changed = true;
          }
        }
      }
    }
  }

  return { changed, notifyCoords: notify };
}
