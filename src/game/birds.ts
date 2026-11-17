export type BirdSpecies = 'seagull' | 'songbird';
export type BirdFlightPhase = 'soar' | 'flap' | 'glide' | 'perch';

export interface BirdFlightState {
  species: BirdSpecies;
  phase: BirdFlightPhase;
  phaseTimer: number;
  circleDir: 1 | -1;
  targetAltOffset: number;
  wingPhase: number;
  bankAngle: number;
  callCooldown: number;
}

export interface BirdWorldQuery {
  isWater(wx: number, wy: number, wz: number): boolean;
  isSolid(wx: number, wy: number, wz: number): boolean;
  getSurfaceY(wx: number, wz: number): number;
}

export function createBirdFlightState(species: BirdSpecies, seedPhase = 0): BirdFlightState {
  const dir: 1 | -1 = seedPhase % 2 < 1 ? 1 : -1;
  if (species === 'seagull') {
    return {
      species,
      phase: 'soar',
      phaseTimer: 3.5 + (seedPhase % 3),
      circleDir: dir,
      targetAltOffset: 8.5 + (seedPhase % 4),
      wingPhase: seedPhase * 2.1,
      bankAngle: 0,
      callCooldown: 2.5 + (seedPhase % 4),
    };
  }
  return {
    species,
    phase: 'flap',
    phaseTimer: 1.6 + (seedPhase % 1.2),
    circleDir: dir,
    targetAltOffset: 5.5 + (seedPhase % 3.5),
    wingPhase: seedPhase * 2.7,
    bankAngle: 0,
    callCooldown: 1.8 + (seedPhase % 3.5),
  };
}

/**
 * Selects a natural sky spawn point matching each bird's habitat:
 * - 'seagull': aloft over ocean/lake water or sandy coastline
 * - 'songbird': aloft over dry land (meadows, forests, hills), never over open sea
 */
export function selectBirdSpawnPosition(
  world: BirdWorldQuery,
  wx: number,
  wz: number,
  waterLevel: number,
  species: BirdSpecies,
  heightJitter = 0.5
): { x: number; y: number; z: number } | null {
  const bx = Math.floor(wx);
  const bz = Math.floor(wz);
  const sy = world.getSurfaceY(bx + 0.5, bz + 0.5);
  const isWaterTile = world.isWater(bx, waterLevel, bz);

  if (species === 'seagull') {
    // Allow open water or immediate coastal shoreline
    let nearWater = isWaterTile;
    if (!nearWater && sy <= waterLevel + 4) {
      for (const [dx, dz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
        if (world.isWater(bx + dx, waterLevel, bz + dz)) {
          nearWater = true;
          break;
        }
      }
    }
    if (!nearWater) return null;
    const alt = Math.max(waterLevel + 6.5, sy + 5.5) + heightJitter * 5.0;
    if (world.isSolid(bx, Math.floor(alt), bz)) return null;
    return { x: bx + 0.5, y: alt, z: bz + 0.5 };
  }

  // Land songbird: must be dry terrain above sea level (and away from deep water)
  if (isWaterTile || sy < waterLevel + 1) return null;
  const alt = sy + 4.5 + heightJitter * 4.2;
  if (world.isSolid(bx, Math.floor(alt), bz)) return null;
  return { x: bx + 0.5, y: alt, z: bz + 0.5 };
}

export interface BirdStepContext {
  dt: number;
  posY: number;
  groundY: number;
  waterLevel: number;
  inWaterCol: boolean;
  aheadGroundY: number;
  aheadIsWater: boolean;
  inRainOrStorm?: boolean;
}

export interface BirdStepOutput {
  state: BirdFlightState;
  desiredSpeed: number;
  yawTurnRate: number;
  desiredVy: number;
  wingFlapFreq: number;
  isGliding: boolean;
  flapBurstTriggered: boolean;
}

/**
 * Pure deterministic flight controller for coastal Seagulls and land-flying Songbirds.
 */
export function stepBirdFlight(
  prev: BirdFlightState,
  ctx: BirdStepContext
): BirdStepOutput {
  const dt = Math.max(0, ctx.dt);
  const next: BirdFlightState = { ...prev };
  next.phaseTimer = Math.max(0, next.phaseTimer - dt);
  next.callCooldown = Math.max(0, next.callCooldown - dt);

  let flapBurstTriggered = false;

  if (next.species === 'seagull') {
    // Seagulls alternate between graceful thermal soaring, active wingbeats, and gentle glides
    if (next.phaseTimer <= 0) {
      if (next.phase === 'soar') {
        next.phase = 'flap';
        next.phaseTimer = 2.2 + ((next.wingPhase * 0.37) % 1.4);
        flapBurstTriggered = true;
      } else if (next.phase === 'flap') {
        next.phase = 'glide';
        next.phaseTimer = 3.0 + ((next.wingPhase * 0.51) % 2.0);
      } else {
        next.phase = 'soar';
        next.phaseTimer = 3.8 + ((next.wingPhase * 0.43) % 2.2);
        if ((Math.floor(next.wingPhase) % 5) === 0) {
          next.circleDir = next.circleDir === 1 ? -1 : 1;
        }
      }
    }

    const baseFloor = Math.max(ctx.waterLevel, ctx.groundY);
    const minSafeY = baseFloor + 4.5;
    const targetY =
      next.phase === 'glide'
        ? Math.max(minSafeY, baseFloor + next.targetAltOffset * 0.72)
        : baseFloor + next.targetAltOffset;

    // Obstacle / steep cliff / inland avoidance (seagulls prefer staying near water & coasts)
    let yawTurnRate = next.circleDir * (next.phase === 'soar' ? 0.42 : 0.24);
    if (ctx.aheadGroundY + 3.2 > ctx.posY) {
      yawTurnRate = next.circleDir * 1.95;
    } else if (!ctx.inWaterCol && !ctx.aheadIsWater && ctx.groundY > ctx.waterLevel + 7) {
      yawTurnRate = next.circleDir * 1.45;
    }

    const desiredSpeed = next.phase === 'flap' ? 7.6 : next.phase === 'soar' ? 6.8 : 6.2;
    const climbBias = ctx.aheadGroundY + 3.2 > ctx.posY ? 2.8 : 0;
    const desiredVy = Math.max(-2.2, Math.min(3.2, (targetY - ctx.posY) * 1.35 + climbBias));
    const isGliding = next.phase === 'soar' || next.phase === 'glide';
    const wingFlapFreq = next.phase === 'flap' ? 6.4 : next.phase === 'soar' ? 1.6 : 0.0;

    return {
      state: next,
      desiredSpeed,
      yawTurnRate,
      desiredVy,
      wingFlapFreq,
      isGliding,
      flapBurstTriggered,
    };
  }

  // Land Songbird: agile bounding flight (flap -> brief wing-tucked glide -> flap, occasional perch)
  if (next.phaseTimer <= 0) {
    if (next.phase === 'flap') {
      next.phase = 'glide';
      next.phaseTimer = 1.0 + ((next.wingPhase * 0.29) % 0.8);
    } else if (next.phase === 'glide') {
      // Occasionally land briefly on dry land/trees if clear & calm weather
      if (!ctx.inWaterCol && !ctx.inRainOrStorm && ctx.posY - ctx.groundY < 8.5 && Math.floor(next.wingPhase) % 7 === 0) {
        next.phase = 'perch';
        next.phaseTimer = 3.2;
      } else {
        next.phase = 'flap';
        next.phaseTimer = 1.5 + ((next.wingPhase * 0.41) % 1.1);
        flapBurstTriggered = true;
      }
    } else {
      // Take off from perch with lively wing-flutter burst!
      next.phase = 'flap';
      next.phaseTimer = 2.0;
      flapBurstTriggered = true;
    }
  }

  if (next.phase === 'perch') {
    const perchedAlt = ctx.groundY;
    const distToGround = ctx.posY - perchedAlt;
    if (ctx.inWaterCol) {
      // Never perch on water
      next.phase = 'flap';
      next.phaseTimer = 1.8;
      flapBurstTriggered = true;
    } else {
      return {
        state: next,
        desiredSpeed: distToGround > 0.35 ? 1.8 : 0,
        yawTurnRate: 0,
        desiredVy: distToGround > 0.15 ? -2.4 : 0,
        wingFlapFreq: distToGround > 0.35 ? 10.5 : 0,
        isGliding: false,
        flapBurstTriggered,
      };
    }
  }

  const targetY = ctx.groundY + next.targetAltOffset;
  let yawTurnRate = next.circleDir * 0.48;
  // Songbirds steer back toward dry land if approaching open ocean water, and clear treetops/cliffs
  if (ctx.aheadIsWater) {
    yawTurnRate = next.circleDir * 2.25;
  } else if (ctx.aheadGroundY + 2.4 > ctx.posY) {
    yawTurnRate = next.circleDir * 2.0;
  }

  const climbBoost = ctx.aheadGroundY + 2.4 > ctx.posY ? 3.0 : 0;
  const desiredVy = Math.max(-2.5, Math.min(3.6, (targetY - ctx.posY) * 1.6 + climbBoost));
  const isGliding = next.phase === 'glide';
  const desiredSpeed = isGliding ? 5.2 : 6.4;
  const wingFlapFreq = isGliding ? 0.0 : 12.2;

  return {
    state: next,
    desiredSpeed,
    yawTurnRate,
    desiredVy,
    wingFlapFreq,
    isGliding,
    flapBurstTriggered,
  };
}

export function getBirdPhaseLabel(
  species: BirdSpecies,
  phase: BirdFlightPhase,
  language: 'de' | 'en' = 'de'
): string {
  if (language === 'en') {
    const name = species === 'seagull' ? 'Seagull' : 'Songbird';
    if (phase === 'soar') return `${name} · Soaring`;
    if (phase === 'glide') return `${name} · Gliding`;
    if (phase === 'perch') return `${name} · Perched`;
    return `${name} · Flying`;
  }
  const name = species === 'seagull' ? 'Möwe' : 'Waldvogel';
  if (phase === 'soar') return `${name} · Segelflug`;
  if (phase === 'glide') return `${name} · Gleitflug`;
  if (phase === 'perch') return `${name} · Rastet`;
  return `${name} · Flügelschlag`;
}
