import { BLOCK_IDS } from './constants';

export type TurtlePhase =
  | 'beach_bask'
  | 'nesting'
  | 'sea_find'
  | 'ocean_swim'
  | 'return_home';

export interface TurtlePoint {
  x: number;
  y: number;
  z: number;
}

export interface TurtleLifecycleState {
  phase: TurtlePhase;
  phaseTimer: number;
  isBaby: boolean;
  growthProgress: number; // 0 (hatchling) -> 1 (adult)
  homeBeachPos: TurtlePoint | null;
  eggCooldown: number;
  nestDugTime: number;
}

export interface TurtleWorldQuery {
  getBlock(wx: number, wy: number, wz: number): number;
  isSolid(wx: number, wy: number, wz: number): boolean;
  isWater(wx: number, wy: number, wz: number): boolean;
  getSurfaceY(wx: number, wz: number): number;
}

/**
 * Checks whether (wx, wz) is a clean coastal sand beach tile adjacent (within 2..8m)
 * to open water, suitable for sea turtle spawning & nesting.
 */
export function selectBeachTurtleSpawn(
  world: TurtleWorldQuery,
  wx: number,
  wz: number,
  waterLevel: number
): TurtlePoint | null {
  const bx = Math.floor(wx);
  const bz = Math.floor(wz);
  const sy = world.getSurfaceY(bx + 0.5, bz + 0.5);
  if (sy < waterLevel + 1 || sy > waterLevel + 5) return null;

  const groundBlock = world.getBlock(bx, sy - 1, bz);
  if (groundBlock !== BLOCK_IDS.SAND) return null;
  if (world.isWater(bx, sy, bz) || world.isSolid(bx, sy, bz) || world.isSolid(bx, sy + 1, bz)) {
    return null;
  }

  // Must have water nearby within 2..8 blocks (coastal beach, not inland desert)
  let waterNearby = false;
  for (let r = 2; r <= 8 && !waterNearby; r += 2) {
    const dirs: readonly [number, number][] = [
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
      [r, r],
      [-r, r],
      [r, -r],
      [-r, -r],
    ];
    for (const [dx, dz] of dirs) {
      if (world.isWater(bx + dx, waterLevel, bz + dz)) {
        waterNearby = true;
        break;
      }
    }
  }
  if (!waterNearby) return null;

  return { x: bx + 0.5, y: sy, z: bz + 0.5 };
}

/**
 * Finds the nearest water block column from a beach location so hatchlings
 * or post-nesting adults steer straight into the ocean.
 */
export function findNearestWaterCell(
  world: TurtleWorldQuery,
  x: number,
  z: number,
  waterLevel: number,
  maxRadius = 18
): { x: number; z: number } | null {
  const sx = Math.floor(x);
  const sz = Math.floor(z);
  let bestDistSq = Infinity;
  let best: { x: number; z: number } | null = null;

  for (let r = 1; r <= maxRadius; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const tx = sx + dx;
        const tz = sz + dz;
        if (!world.isWater(tx, waterLevel, tz)) continue;
        if (world.isSolid(tx, waterLevel + 1, tz)) continue;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = { x: tx + 0.5, z: tz + 0.5 };
        }
      }
    }
    if (best !== null) return best;
  }
  return null;
}

/**
 * Finds a dry coastal sand patch near an anchor coordinate for nesting or natal return.
 */
export function findNearestBeachSandCell(
  world: TurtleWorldQuery,
  anchorX: number,
  anchorZ: number,
  waterLevel: number,
  maxRadius = 12
): TurtlePoint | null {
  const sx = Math.floor(anchorX);
  const sz = Math.floor(anchorZ);
  let bestDistSq = Infinity;
  let best: TurtlePoint | null = null;

  for (let r = 0; r <= maxRadius; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const tx = sx + dx;
        const tz = sz + dz;
        const sy = world.getSurfaceY(tx + 0.5, tz + 0.5);
        if (sy < waterLevel + 1 || sy > waterLevel + 4) continue;
        if (world.getBlock(tx, sy - 1, tz) !== BLOCK_IDS.SAND) continue;
        if (world.isWater(tx, sy, tz) || world.isSolid(tx, sy, tz)) continue;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = { x: tx + 0.5, y: sy, z: tz + 0.5 };
        }
      }
    }
    if (best !== null) return best;
  }
  return null;
}

export interface TurtleStepContext {
  dt: number;
  pos: TurtlePoint;
  inWater: boolean;
  onSand: boolean;
  swimDurationSec: number;
  eggCooldownSec: number;
  hatchlingGrowthSec: number;
  baskDurationSec?: number;
  nestingDurationSec?: number;
}

export interface TurtleStepResult {
  state: TurtleLifecycleState;
  layNestHere: boolean;
  maturationCompleted: boolean;
}

export function createAdultTurtleState(
  homeBeachPos: TurtlePoint,
  readyToNest = false,
  eggCooldownSec = 55
): TurtleLifecycleState {
  return {
    phase: 'beach_bask',
    phaseTimer: readyToNest ? 4.0 : 12.0,
    isBaby: false,
    growthProgress: 1.0,
    homeBeachPos: { ...homeBeachPos },
    eggCooldown: readyToNest ? 3.5 : eggCooldownSec * 0.45,
    nestDugTime: 0,
    };
}

export function createHatchlingTurtleState(
  homeBeachPos: TurtlePoint
): TurtleLifecycleState {
  return {
    phase: 'sea_find',
    phaseTimer: 16.0,
    isBaby: true,
    growthProgress: 0.0,
    homeBeachPos: { ...homeBeachPos },
    eggCooldown: 60,
    nestDugTime: 0,
  };
}

/**
 * Pure deterministic biological state machine for Sea Turtles:
 * 1. Hatchlings crawl from natal sand nest to the ocean ('sea_find').
 * 2. In open water ('ocean_swim'), they swim & grow toward adulthood.
 * 3. After ocean swim/maturation, they navigate back to their natal home beach ('return_home').
 * 4. On sandy shore ('beach_bask'), mature adults dig a nest ('nesting') and lay speckled eggs,
 *    then return to the ocean while the eggs incubate and hatch new baby turtles!
 */
export function stepTurtleLifecycle(
  prev: TurtleLifecycleState,
  ctx: TurtleStepContext
): TurtleStepResult {
  const dt = Math.max(0, ctx.dt);
  const next: TurtleLifecycleState = {
    ...prev,
    homeBeachPos: prev.homeBeachPos ? { ...prev.homeBeachPos } : null,
  };
  let layNestHere = false;
  let maturationCompleted = false;

  const baskDuration = ctx.baskDurationSec ?? 11.0;
  const nestDuration = ctx.nestingDurationSec ?? 3.2;

  next.eggCooldown = Math.max(0, next.eggCooldown - dt);
  next.phaseTimer = Math.max(0, next.phaseTimer - dt);

  // Hatchling / juvenile maturation happens naturally during life, accelerated while swimming in sea
  if (next.isBaby) {
    const growthRate =
      (next.phase === 'ocean_swim' || next.phase === 'return_home' ? 1.15 : 0.35) /
      Math.max(1, ctx.hatchlingGrowthSec);
    next.growthProgress = Math.min(1, next.growthProgress + dt * growthRate);
    if (next.growthProgress >= 1) {
      next.isBaby = false;
      maturationCompleted = true;
    }
  }

  switch (next.phase) {
    case 'sea_find': {
      // As soon as the hatchling (or post-nesting adult) reaches open water, begin ocean swim
      if (ctx.inWater) {
        next.phase = 'ocean_swim';
        next.phaseTimer = ctx.swimDurationSec;
      } else if (next.phaseTimer <= 0 && !next.isBaby && ctx.onSand) {
        // Fallback if an adult got landlocked away from shore
        next.phase = 'beach_bask';
        next.phaseTimer = baskDuration;
      }
      break;
    }

    case 'ocean_swim': {
      // Once ocean swim completes (and if baby, nearly/fully grown), trigger natal homing return!
      const readyToReturn = next.phaseTimer <= 0 && (!next.isBaby || next.growthProgress >= 0.72);
      if (readyToReturn && next.homeBeachPos !== null) {
        next.phase = 'return_home';
        next.phaseTimer = 28.0; // timeout safeguard if shoreline is blocked
      } else if (next.phaseTimer <= 0 && next.homeBeachPos === null) {
        next.phaseTimer = ctx.swimDurationSec;
      }
      break;
    }

    case 'return_home': {
      const home = next.homeBeachPos;
      const distSq = home
        ? (ctx.pos.x - home.x) * (ctx.pos.x - home.x) + (ctx.pos.z - home.z) * (ctx.pos.z - home.z)
        : Infinity;
      // Arrived back at natal beach on sand (or within 2.5m of natal nest spot out of water)
      if ((!ctx.inWater && ctx.onSand && distSq <= 6.25) || (distSq <= 3.2 && !ctx.inWater)) {
        next.phase = 'beach_bask';
        next.phaseTimer = baskDuration;
        if (next.isBaby) {
          next.isBaby = false;
          next.growthProgress = 1.0;
          maturationCompleted = true;
        }
      } else if (next.phaseTimer <= 0) {
        // If blocked long enough, settle on nearby sand or resume ocean swim
        if (!ctx.inWater && ctx.onSand) {
          next.phase = 'beach_bask';
          next.phaseTimer = baskDuration;
        } else {
          next.phase = 'ocean_swim';
          next.phaseTimer = ctx.swimDurationSec * 0.75;
        }
      }
      break;
    }

    case 'beach_bask': {
      // Mature adult on clean sand ready to lay eggs -> enter nesting dig phase!
      if (!next.isBaby && ctx.onSand && !ctx.inWater && next.eggCooldown <= 0) {
        next.phase = 'nesting';
        next.phaseTimer = nestDuration;
        next.nestDugTime = 0;
        break;
      }
      // After basking on the beach, head back out to the water to swim
      if (next.phaseTimer <= 0) {
        next.phase = ctx.inWater ? 'ocean_swim' : 'sea_find';
        next.phaseTimer = ctx.inWater ? ctx.swimDurationSec : 14.0;
      }
      break;
    }

    case 'nesting': {
      next.nestDugTime += dt;
      if (!ctx.onSand || ctx.inWater) {
        // Interrupted off sand -> return to basking or sea
        next.phase = ctx.inWater ? 'ocean_swim' : 'beach_bask';
        next.phaseTimer = ctx.inWater ? ctx.swimDurationSec : baskDuration * 0.5;
        break;
      }
      if (next.phaseTimer <= 0) {
        // Lay the clutch of eggs right here and remember this beach as natal home
        layNestHere = true;
        next.homeBeachPos = { x: ctx.pos.x, y: ctx.pos.y, z: ctx.pos.z };
        next.eggCooldown = ctx.eggCooldownSec;
        next.phase = 'sea_find';
        next.phaseTimer = 14.0;
      }
      break;
    }
  }

  return {
    state: next,
    layNestHere,
    maturationCompleted,
  };
}

export function getTurtlePhaseLabel(phase: TurtlePhase, language: 'de' | 'en' = 'de'): string {
  if (language === 'en') {
    switch (phase) {
      case 'beach_bask':
        return 'Beach Basking';
      case 'nesting':
        return 'Laying Eggs';
      case 'sea_find':
        return 'Heading to Sea';
      case 'ocean_swim':
        return 'Ocean Swimming';
      case 'return_home':
        return 'Returning Home';
    }
  }
  switch (phase) {
    case 'beach_bask':
      return 'Strand-Sonnenbad';
    case 'nesting':
      return 'Eiablage im Sand';
    case 'sea_find':
      return 'Weg ins Meer';
    case 'ocean_swim':
      return 'Schwimmt im Meer';
    case 'return_home':
      return 'Heimkehr zum Strand';
  }
}
