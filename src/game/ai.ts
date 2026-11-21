// ============================================================================
// UNIFIED 4-LAYER ADAPTIVE AI SYSTEM: PERCEPTION, UTILITY, HTN, HPA* PATH SERVER, DIRECTOR
// ============================================================================

import * as THREE from 'three';
import {
  AI_CONFIG,
  BLOCK_IDS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  DROPPED_ITEM_DESPAWN_SEC,
  WATER_LEVEL,
} from './constants';
import { clamp, getBiomeBlend, getBiomeIdAt, getOceanBlend, hash2D } from './noise';
import {
  createAnimalRig,
  createBirdRig,
  createCreeperRig,
  createDolphinRig,
  createFishRig,
  createSkeletonRig,
  createSpiderRig,
  createTurtleEggClutchMesh,
  createTurtleRig,
  createWolfRig,
  createZombieRig,
  type AnimalSpecies,
  type BirdSpecies,
  type CreatureRig,
  type FishSpecies,
  type SkeletonWeapon,
  type WolfRigVisuals,
} from './models';
import {
  createBirdFlightState,
  getBirdPhaseLabel,
  selectBirdSpawnPosition,
  stepBirdFlight,
  type BirdFlightState,
} from './birds';
import {
  createAdultTurtleState,
  createHatchlingTurtleState,
  findNearestBeachSandCell,
  findNearestWaterCell,
  getTurtlePhaseLabel,
  selectBeachTurtleSpawn,
  stepTurtleLifecycle,
  type TurtleLifecycleState,
} from './turtle';
import {
  CAVE_SPAWN_MAX_BLOCK_LIGHT,
  canFeedAnimalItem,
  canTameWolfItem,
  computeAnimalWaterMotion,
  computeHostileNightCap,
  findDarkCaveSpawnY,
  getSnowLayerHeight,
  getWolfMeatHealAmount,
  isSpiderHostileAt,
  resolveCreatureHorizontalStep,
} from './rules';
import { chunkKey, type VoxelWorld } from './world';
import { type ParticleSystem } from './particles';
import { type ProceduralAudioEngine } from './audio';
import {
  type DirectorSavedStats,
  type PlayerProfileStats,
  type SavedMob,
  computePreferredStyle,
} from './storage';

const _turtleSandCol = new THREE.Color(0xe5cd92);
const _turtleShellCol = new THREE.Color(0xf4ecd6);
const _turtleSplashCol = new THREE.Color(0xdbf0ff);

export type AgentKind =
  | 'animal'
  | 'zombie'
  | 'skeleton'
  | 'spider'
  | 'creeper'
  | 'wolf'
  | 'fish'
  | 'dolphin'
  | 'turtle'
  | 'bird';
export type ZombieState = 'Dormant' | 'Wander' | 'Suspicious' | 'Investigate' | 'Hunt' | 'Siege' | 'Attack' | 'Retreat' | 'Burn';
export type PackRole = 'none' | 'binder' | 'flanker' | 'rear';
export type { SkeletonWeapon };

function isHostileKind(kind: AgentKind): boolean {
  return kind === 'zombie' || kind === 'skeleton' || kind === 'spider' || kind === 'creeper';
}

function isUndeadKind(kind: AgentKind): boolean {
  return kind === 'zombie' || kind === 'skeleton';
}

export interface BlackboardEntry<T = unknown> {
  value: T;
  confidence: number;
  timestamp: number;
  source: string;
}

export interface SoundEvent {
  pos: THREE.Vector3;
  radius: number;
  intensity: number;
  tag: string;
  timestamp: number;
  sourceId?: number;
}

export interface TrailNode {
  pos: THREE.Vector3;
  timestamp: number;
}

export interface DangerNode {
  x: number;
  y: number;
  z: number;
  weight: number;
  timestamp: number;
}

export interface HTNTask {
  name: string;
  targetPos?: THREE.Vector3;
  targetBlock?: [number, number, number];
  precondition: () => boolean;
  duration?: number;
  startedAt: number;
}

export interface PersonalityTraits {
  curiosity: number;
  timidity: number;
  sociability: number;
  metabolism: number;
  stamina: number;
}

export interface AIAgent {
  id: number;
  kind: AgentKind;
  species: AnimalSpecies | FishSpecies | BirdSpecies | 'dolphin' | 'turtle' | 'zombie' | 'skeleton' | 'spider' | 'creeper' | 'wolf';
  skeletonWeapon?: SkeletonWeapon;
  bowDrawTimer: number;
  isBaby: boolean;
  climbing?: boolean;
  provokedUntil?: number;
  fuseTimer?: number;
  ignited?: boolean;
  fuseSoundPlayed?: boolean;
  tamed?: boolean;
  sitting?: boolean;
  collarColor?: string;
  loveTimer?: number;
  breedCooldown?: number;
  growthTimer?: number;
  combatTargetId?: number | null;
  lastHeartEmit?: number;
  detonated?: boolean;
  turtle?: TurtleLifecycleState;
  bird?: BirdFlightState;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  hunger: number;
  age: number;
  onGround: boolean;
  burning: boolean;
  fireLight?: THREE.PointLight;
  rig: CreatureRig;
  traits: PersonalityTraits;

  // Layer 1: Perception & Memory Blackboard
  blackboard: Record<string, BlackboardEntry>;
  detection: number; // 0..1 sight build-up
  lastKnownPlayerPos: THREE.Vector3 | null;
  lastKnownPlayerTime: number;
  memoryRing: Array<{ entityId: number; pos: THREE.Vector3; vel: THREE.Vector3; confidence: number; time: number }>;
  dangerMap: DangerNode[];
  pathCache: Map<string, { path: THREE.Vector3[]; successCount: number; time: number }>;
  playerFamiliarity: number; // 0..1 for animals

  // Layer 2 & 3: Utility & HTN
  currentGoal: string;
  candidateGoal: string;
  candidateGoalTime: number;
  currentAction: string;
  actionCommitUntil: number;
  htnQueue: HTNTask[];
  zombieState: ZombieState;
  packRole: PackRole;
  tacticPenalty: Record<string, number>;

  // Layer 4: Path & Locomotion
  path: THREE.Vector3[];
  pathIndex: number;
  lastPathGoal: THREE.Vector3 | null;
  lastPathWorldVer: number;
  stuckTimer: number;
  lastProgressPos: THREE.Vector3;
  attackCooldown: number;
  attackWindup: number;
  lungeCooldown: number;
  lastRallyTime: number;
  strafeTimer: number;
  strafeDir: number;
  digProgress: number;
  digTarget: [number, number, number] | null;
  pillarBlocks: number;
  enclosedTimer: number;
  panicUntil: number;
  sleepPhase: boolean;
  eggTimer: number;
  knockbackTimer?: number;
  swimHeading?: number;
  swimTurnTimer?: number;
  lastSplashTime?: number;

  // Animation timers
  walkPhase: number;
  blinkTimer: number;
  blinking: number;
  eatAnimTimer: number;
  hitFlashTimer: number;
  callAnimTimer: number;
  nextCallTime: number;
  dead: boolean;
  deathTimer: number;

  // Tick scheduling
  nextPerceptionTick: number;
  nextUtilityTick: number;
}

export interface DroppedItemEntity {
  id: number;
  itemId: string;
  count: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Group;
  age: number;
  rareGlow: boolean;
  pickupDelay?: number;
  durability?: number;
}

export interface TurtleNestEntity {
  id: number;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  eggCount: number;
  incubationTimer: number;
  maxIncubation: number;
  wobblePhase: number;
}

export interface AIDebugSnapshot {
  totalAgents: number;
  animalCount: number;
  zombieCount: number;
  skeletonCount: number;
  huntingCount: number;
  siegingCount: number;
  topAnimalAction: string;
  topZombieAction: string;
  perceptionMs: number;
  utilityMs: number;
  htnMs: number;
  pathMs: number;
  pathRequestsPerSec: number;
  closestAgentDump: {
    id: number;
    label: string;
    goal: string;
    action: string;
    role: string;
    detection: number;
    hp: number;
    htnTasks: string[];
    blackboardKeys: Array<[string, string]>;
    pathPoints: Array<[number, number, number]>;
  } | null;
  recentSoundNodes: Array<{ x: number; y: number; z: number; radius: number; tag: string }>;
  directorSectorHeat: number[];
  directorAggression: number;
}

export function selectWildlifeChunkSpawnCoords(
  cx: number,
  cz: number,
  seed: number
): { spawn: boolean; wx: number; wz: number; species: AnimalSpecies; count: number } {
  const roll = hash2D(cx, cz, seed + 7919);
  if (roll > 0.44) {
    return { spawn: false, wx: 0, wz: 0, species: 'sheep', count: 0 };
  }
  const wx = cx * CHUNK_SIZE + 3 + Math.floor(hash2D(cx, cz, seed + 7927) * 10);
  const wz = cz * CHUNK_SIZE + 3 + Math.floor(hash2D(cx, cz, seed + 7933) * 10);
  const speciesList: AnimalSpecies[] = ['pig', 'cow', 'sheep', 'chicken'];
  const sIdx = Math.min(3, Math.floor(hash2D(cx, cz, seed + 7949) * 4));
  const species = speciesList[sIdx];
  const count = species === 'chicken' ? 3 : hash2D(cx, cz, seed + 7951) > 0.55 ? 3 : 2;
  return { spawn: true, wx, wz, species, count };
}

// ============================================================================
// HIERARCHICAL PATHFINDER (HPA* 4x4 CLUSTERS + SMOOTHED PATH SERVER)
// ============================================================================

interface PathRequest {
  agentId: number;
  start: THREE.Vector3;
  goal: THREE.Vector3;
  allowDig: boolean;
  allowTwoBlockDrop: boolean;
  dangerMap: DangerNode[];
  priority: number;
  callback: (path: THREE.Vector3[] | null) => void;
}

export class PathServer {
  private queue: PathRequest[] = [];
  private cache = new Map<string, { path: THREE.Vector3[]; worldVer: number; time: number }>();
  private busyTiles = new Map<string, number>(); // spatial hash cell -> count
  public requestsLastSec = 0;
  private reqCounter = 0;
  private secTimer = 0;

  public clearBusyTiles(): void {
    this.busyTiles.clear();
  }

  public markBusyTile(x: number, z: number): void {
    const k = `${Math.floor(x)},${Math.floor(z)}`;
    this.busyTiles.set(k, (this.busyTiles.get(k) || 0) + 1);
  }

  public requestPath(req: PathRequest): void {
    this.reqCounter++;
    // Replace existing queued request for same agent
    const idx = this.queue.findIndex((q) => q.agentId === req.agentId);
    if (idx >= 0) this.queue[idx] = req;
    else this.queue.push(req);
  }

  public processBudget(world: VoxelWorld, simTime: number, dt: number): number {
    this.secTimer += dt;
    if (this.secTimer >= 1.0) {
      this.requestsLastSec = this.reqCounter;
      this.reqCounter = 0;
      this.secTimer = 0;
    }

    const t0 = performance.now();
    this.queue.sort((a, b) => b.priority - a.priority);
    let processed = 0;

    while (
      this.queue.length > 0 &&
      processed < AI_CONFIG.maxPathCalcsPerFrame &&
      performance.now() - t0 < AI_CONFIG.pathServerBudgetMs
    ) {
      const req = this.queue.shift()!;
      processed++;
      const path = this.findPathHPA(world, req, simTime);
      req.callback(path);
    }
    return performance.now() - t0;
  }

  private getCellTopY(world: VoxelWorld, bx: number, by: number, bz: number): number | null {
    if (typeof world.sampleSolidTopY === 'function') {
      return world.sampleSolidTopY(bx, by, bz);
    }
    if (!world.isSolid(bx, by, bz)) return null;
    if (world.getBlock(bx, by, bz) === BLOCK_IDS.SNOW_LAYER) {
      const layers = typeof world.getSnowLayers === 'function' ? world.getSnowLayers(bx, by, bz) : 1;
      return by + getSnowLayerHeight(layers);
    }
    return by + 1;
  }

  private sampleColumnWalkableY(world: VoxelWorld, bx: number, bz: number, y: number): number | null {
    if (y <= 1 || y >= CHUNK_HEIGHT - 2) return null;
    const blockAt = world.getBlock(bx, y, bz);
    if (blockAt === BLOCK_IDS.SNOW_LAYER) {
      const layers = typeof world.getSnowLayers === 'function' ? world.getSnowLayers(bx, y, bz) : 1;
      const surfY = y + getSnowLayerHeight(layers);
      const above1 = world.getBlock(bx, y + 1, bz);
      if (world.isSolid(bx, y + 1, bz) || above1 === BLOCK_IDS.WATER) return null;
      if (layers >= 5) {
        const above2 = world.getBlock(bx, y + 2, bz);
        if (world.isSolid(bx, y + 2, bz) || above2 === BLOCK_IDS.WATER) return null;
      }
      return surfY;
    }
    const belowId = world.getBlock(bx, y - 1, bz);
    const belowSolid = world.isSolid(bx, y - 1, bz) && belowId !== BLOCK_IDS.SNOW_LAYER;
    const headBlock = world.getBlock(bx, y + 1, bz);
    const feetClear = !world.isSolid(bx, y, bz) && blockAt !== BLOCK_IDS.WATER;
    const headClear = !world.isSolid(bx, y + 1, bz) && headBlock !== BLOCK_IDS.WATER;
    if (belowSolid && feetClear && headClear) return y;
    return null;
  }

  private findColumnFloor(
    world: VoxelWorld,
    bx: number,
    bz: number,
    refY: number,
    maxUp: number,
    maxDown: number,
    allowWater = false
  ): number | null {
    const base = Math.floor(refY);
    for (let dy = maxUp + 1; dy >= -maxDown - 1; dy--) {
      const y = base + dy;
      const surfY = this.sampleColumnWalkableY(world, bx, bz, y);
      if (surfY === null) continue;
      const isSnow = world.getBlock(bx, y, bz) === BLOCK_IDS.SNOW_LAYER;
      const upLimit = isSnow ? maxUp + 0.78 : maxUp + 0.38;
      if (surfY - refY <= upLimit && refY - surfY <= maxDown + 0.55) {
        return surfY;
      }
    }
    if (allowWater) {
      for (let dy = maxUp + 1; dy >= -maxDown; dy--) {
        const y = base + dy;
        if (y <= 1 || y >= CHUNK_HEIGHT - 2) continue;
        const blockAt = world.getBlock(bx, y, bz);
        const aboveBlock = world.getBlock(bx, y + 1, bz);
        if (blockAt === BLOCK_IDS.WATER && !world.isSolid(bx, y + 1, bz) && aboveBlock !== BLOCK_IDS.WATER) {
          return y;
        }
      }
    }
    return null;
  }

  // HPA* Two-tier search: 4x4 Cluster coarse guidance + fine A* with Funnel line-of-sight smoothing
  public findPathHPA(world: VoxelWorld, req: PathRequest, simTime: number): THREE.Vector3[] | null {
    const sx = Math.floor(req.start.x);
    const sy = Math.floor(req.start.y);
    const sz = Math.floor(req.start.z);
    const gx = Math.floor(req.goal.x);
    const gz = Math.floor(req.goal.z);

    const cacheKey = `${sx},${sy},${sz}->${gx},${gz}:${req.allowDig ? 1 : 0}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.worldVer === world.worldVersion && simTime - cached.time < 3.5) {
      return cached.path.map((p) => p.clone());
    }

    const totalDist = Math.hypot(gx - sx, gz - sz);
    if (totalDist < 1.5) {
      return [req.goal.clone()];
    }

    // Coarse 4x4 cluster waypoint when distance > 14 blocks (HPA* cluster abstraction)
    let targetX = gx;
    let targetZ = gz;
    if (totalDist > 16) {
      const clSx = Math.floor(sx / 4);
      const clSz = Math.floor(sz / 4);
      const clGx = Math.floor(gx / 4);
      const clGz = Math.floor(gz / 4);
      const nextCluster = this.findCoarseClusterStep(world, clSx, clSz, clGx, clGz);
      if (nextCluster) {
        targetX = nextCluster[0] * 4 + 2;
        targetZ = nextCluster[1] * 4 + 2;
      }
    }

    // Fine bounded A* / JPS-style directional search
    const maxNodes = 260;
    const open: Array<{ x: number; y: number; z: number; g: number; f: number; parent: number }> = [];
    const closed = new Map<string, number>();

    const startInWater =
      world.getBlock(sx, sy, sz) === BLOCK_IDS.WATER ||
      world.getBlock(sx, Math.floor(req.start.y + 0.4), sz) === BLOCK_IDS.WATER ||
      world.getBlock(sx, sy - 1, sz) === BLOCK_IDS.WATER;
    const startY = this.findColumnFloor(world, sx, sz, req.start.y, 2, 2, startInWater) ?? req.start.y;
    open.push({
      x: sx,
      y: startY,
      z: sz,
      g: 0,
      f: Math.hypot(targetX - sx, targetZ - sz),
      parent: -1,
    });

    const dirs: [number, number][] = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];

    let bestIdx = 0;
    let bestH = Infinity;
    const expanded: typeof open = [];

    while (open.length > 0 && expanded.length < maxNodes) {
      // Pop lowest f
      let minI = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].f < open[minI].f) minI = i;
      }
      const cur = open.splice(minI, 1)[0];
      const curIdx = expanded.length;
      expanded.push(cur);

      const h = Math.hypot(targetX - cur.x, targetZ - cur.z);
      if (h < bestH) {
        bestH = h;
        bestIdx = curIdx;
      }
      if (h <= 1.2) {
        bestIdx = curIdx;
        break;
      }

      const ck = `${cur.x},${Math.round(cur.y * 8)},${cur.z}`;
      if (closed.has(ck)) continue;
      closed.set(ck, curIdx);

      for (const [dx, dz] of dirs) {
        const nx = cur.x + dx;
        const nz = cur.z + dz;
        // Prevent diagonal corner cutting through solid walls (while allowing smooth snow layers)
        if (dx !== 0 && dz !== 0) {
          const cy = Math.floor(cur.y + 0.05);
          const topA = this.getCellTopY(world, cur.x + dx, cy, cur.z);
          const topB = this.getCellTopY(world, cur.x, cy, cur.z + dz);
          const topA2 = this.getCellTopY(world, cur.x + dx, cy + 1, cur.z);
          const topB2 = this.getCellTopY(world, cur.x, cy + 1, cur.z + dz);
          if (
            (topA !== null && topA > cur.y + 0.64) ||
            (topB !== null && topB > cur.y + 0.64) ||
            (topA2 !== null && topA2 > cur.y + 0.64) ||
            (topB2 !== null && topB2 > cur.y + 0.64)
          ) {
            continue;
          }
        }

        const ny = this.findColumnFloor(world, nx, nz, cur.y, 1, req.allowTwoBlockDrop ? 2 : 1, startInWater);
        let stepCost = dx !== 0 && dz !== 0 ? 1.414 : 1.0;

        if (ny === null) continue;
        const nyCell = Math.floor(ny);
        const tileIsWater = world.getBlock(nx, nyCell, nz) === BLOCK_IDS.WATER;
        // Animals avoid steep cliffs > 2 ahead on dry land
        if (!tileIsWater && !req.allowTwoBlockDrop && !world.isSolid(nx, nyCell - 2, nz) && !world.isSolid(nx, nyCell - 1, nz) && !world.isSolid(nx, nyCell, nz)) {
          continue;
        }
        // Prefer dry shore over staying in water so swimming animals naturally head for land
        if (tileIsWater) stepCost += 2.2;

        const nk = `${nx},${Math.round(ny * 8)},${nz}`;
        if (closed.has(nk)) continue;

        // Slope cost
        if (ny > cur.y) stepCost += 0.55;
        // Group busy-tile collision penalty
        const busy = this.busyTiles.get(`${nx},${nz}`) || 0;
        if (busy > 0) stepCost += busy * 0.65;
        // Danger-node avoidance penalty (§9 & §10.3)
        for (const dn of req.dangerMap) {
          if (Math.abs(dn.x - nx) + Math.abs(dn.z - nz) < 4 && simTime - dn.timestamp < AI_CONFIG.dangerNodeDurationSec) {
            stepCost += dn.weight * 2.5;
          }
        }

        const g = cur.g + stepCost;
        const nh = Math.hypot(targetX - nx, targetZ - nz);
        open.push({ x: nx, y: ny, z: nz, g, f: g + nh * 1.15, parent: curIdx });
      }
    }

    // Reconstruct raw path
    const raw: THREE.Vector3[] = [];
    let trace = bestIdx;
    while (trace >= 0) {
      const n = expanded[trace];
      raw.push(new THREE.Vector3(n.x + 0.5, n.y, n.z + 0.5));
      trace = n.parent;
    }
    raw.reverse();
    if (raw.length === 0) return null;

    // Funnel / Line-of-sight string-pulling smoothing
    const smoothed = this.smoothPathFunnel(world, raw);
    if (this.cache.size > 160) this.cache.clear();
    this.cache.set(cacheKey, {
      path: smoothed.map((p) => p.clone()),
      worldVer: world.worldVersion,
      time: simTime,
    });
    return smoothed;
  }

  private findCoarseClusterStep(
    world: VoxelWorld,
    sx: number,
    sz: number,
    gx: number,
    gz: number
  ): [number, number] | null {
    const open: Array<{ x: number; z: number; g: number; f: number; first: [number, number] | null }> = [
      { x: sx, z: sz, g: 0, f: Math.hypot(gx - sx, gz - sz), first: null },
    ];
    const visited = new Set<string>();
    let iter = 0;
    while (open.length > 0 && iter++ < 64) {
      open.sort((a, b) => a.f - b.f);
      const cur = open.shift()!;
      if (cur.x === gx && cur.z === gz) return cur.first;
      const k = `${cur.x},${cur.z}`;
      if (visited.has(k)) continue;
      visited.add(k);

      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cur.x + dx;
        const nz = cur.z + dz;
        const nk = `${nx},${nz}`;
        if (visited.has(nk)) continue;
        // Sample cluster center height continuity
        const hCur = world.getSurfaceY(cur.x * 4 + 2, cur.z * 4 + 2);
        const hNxt = world.getSurfaceY(nx * 4 + 2, nz * 4 + 2);
        const climbPenalty = Math.abs(hNxt - hCur) > 3 ? 4.0 : 0;
        const g = cur.g + 1 + climbPenalty;
        open.push({
          x: nx,
          z: nz,
          g,
          f: g + Math.hypot(gx - nx, gz - nz),
          first: cur.first ?? [nx, nz],
        });
      }
    }
    return null;
  }

  private smoothPathFunnel(world: VoxelWorld, raw: THREE.Vector3[]): THREE.Vector3[] {
    if (raw.length <= 2) return raw;
    const out: THREE.Vector3[] = [raw[0]];
    let anchor = 0;
    while (anchor < raw.length - 1) {
      let farthest = anchor + 1;
      for (let i = raw.length - 1; i > anchor + 1; i--) {
        if (Math.abs(raw[i].y - raw[anchor].y) <= 0.5 && this.isFlatWalkableLine(world, raw[anchor], raw[i])) {
          farthest = i;
          break;
        }
      }
      out.push(raw[farthest]);
      anchor = farthest;
    }
    return out;
  }

  private isFlatWalkableLine(world: VoxelWorld, a: THREE.Vector3, b: THREE.Vector3): boolean {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(dist * 2);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const floorY = this.findColumnFloor(world, Math.floor(x), Math.floor(z), a.y, 0, 0, false);
      if (floorY === null || Math.abs(floorY - a.y) > 0.52) {
        return false;
      }
    }
    return true;
  }
}

// ============================================================================
// AI MANAGER + AI DIRECTOR
// ============================================================================

export class AIManager {
  public agents: AIAgent[] = [];
  public turtleNests: TurtleNestEntity[] = [];
  public droppedItems: DroppedItemEntity[] = [];
  public soundEvents: SoundEvent[] = [];
  public playerTrail: TrailNode[] = [];
  public pathServer = new PathServer();
  public directorStats: DirectorSavedStats;
  public playerProfile: PlayerProfileStats;

  private scene: THREE.Scene;
  private world: VoxelWorld;
  private particles: ParticleSystem;
  private audio: ProceduralAudioEngine;
  private nextEntityId = 1;
  private simTime = 0;
  private trailTimer = 0;
  private spawnCheckTimer = 2.0;
  private auctionTimer = 0;
  private playerEstVel = new THREE.Vector3();
  private populatedWildlifeChunks = new Set<string>();
  private populatedWolfChunks = new Set<string>();
  private populatedFishChunks = new Set<string>();
  private populatedDolphinChunks = new Set<string>();
  private populatedTurtleChunks = new Set<string>();
  private populatedBirdChunks = new Set<string>();

  private currentSunElevation = 0.5;
  private currentHeldItemId: string | null = null;
  public onCreeperExplode?: (pos: THREE.Vector3, radius: number, agentId: number) => void;
  public onBabyBorn?: (species: string) => void;

  // Performance telemetry for F3/F6
  public lastPerceptionMs = 0;
  public lastUtilityMs = 0;
  public lastHTNMs = 0;
  public lastPathMs = 0;

  private playerEnclosed = false;
  private enclosedCheckTimer = 0;

  constructor(
    scene: THREE.Scene,
    world: VoxelWorld,
    particles: ParticleSystem,
    audio: ProceduralAudioEngine,
    profile: PlayerProfileStats,
    directorStats: DirectorSavedStats
  ) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.audio = audio;
    this.playerProfile = profile;
    this.directorStats = directorStats;
  }

  public emitSound(pos: THREE.Vector3, tag: string, intensity = 1.0, sourceId?: number): void {
    const radius = AI_CONFIG.soundRadii[tag] ?? 10;
    this.soundEvents.push({
      pos: pos.clone(),
      radius,
      intensity,
      tag,
      timestamp: this.simTime,
      sourceId,
    });
    if (this.soundEvents.length > 48) {
      this.soundEvents.shift();
    }
  }

  public spawnInitialWildlife(playerPos: THREE.Vector3): void {
    const speciesList: AnimalSpecies[] = ['pig', 'cow', 'sheep', 'chicken'];
    // Spawn 4 small herds around player on valid grassy ground (never tree canopies/water)
    for (let h = 0; h < 4; h++) {
      const sp = speciesList[h % speciesList.length];
      const ang = (h / 4) * Math.PI * 2 + 0.4;
      const dist = 12 + h * 5;
      const cx = playerPos.x + Math.cos(ang) * dist;
      const cz = playerPos.z + Math.sin(ang) * dist;
      const count = sp === 'chicken' ? 4 : 3;
      for (let i = 0; i < count; i++) {
        let spawnY: number | null = null;
        let ax = cx;
        let az = cz;
        for (let attempt = 0; attempt < 6; attempt++) {
          ax = cx + (Math.random() - 0.5) * (6 + attempt * 2);
          az = cz + (Math.random() - 0.5) * (6 + attempt * 2);
          spawnY = this.findAnimalSpawnSurfaceY(ax, az);
          if (spawnY !== null) break;
        }
        if (spawnY !== null) {
          this.spawnAnimal(sp, new THREE.Vector3(ax, spawnY, az), i === count - 1 && sp !== 'chicken' && Math.random() < 0.45);
        }
      }
    }

    // Spawn an initial colorful fish school (all 4 species) in the Spawn Lake around (21, 15)
    const fishOrder: FishSpecies[] = ['cod', 'salmon', 'clownfish', 'pufferfish', 'cod', 'salmon', 'clownfish', 'pufferfish'];
    let fishPlaced = 0;
    for (let r = 1; r <= 12 && fishPlaced < fishOrder.length; r++) {
      for (let k = 0; k < 10 && fishPlaced < fishOrder.length; k++) {
        const ang = (k / 10) * Math.PI * 2 + r * 0.45;
        const fx = Math.floor(21 + Math.cos(ang) * r) + 0.5;
        const fz = Math.floor(15 + Math.sin(ang) * r) + 0.5;
        const fPos = this.findFishSpawnPos(fx, fz);
        if (fPos) {
          this.spawnFish(fishOrder[fishPlaced], fPos);
          fishPlaced++;
        }
      }
    }

    // Spawn a playful initial Dolphin pod if Ocean water is already loaded near playerPos
    let dolphinsPlaced = 0;
    for (let r = 6; r <= 34 && dolphinsPlaced < 3; r += 4) {
      for (let k = 0; k < 12 && dolphinsPlaced < 3; k++) {
        const ang = (k / 12) * Math.PI * 2 + r * 0.3;
        const dx = Math.floor(playerPos.x + Math.cos(ang) * r) + 0.5;
        const dz = Math.floor(playerPos.z + Math.sin(ang) * r) + 0.5;
        const dPos = this.findDolphinSpawnPos(dx, dz);
        if (dPos) {
          this.spawnDolphin(dPos);
          dolphinsPlaced++;
        }
      }
    }

    // Spawn sea turtles on any coastal sandy beaches near spawn
    this.spawnBeachTurtlesNear(playerPos, 2, false);

    // Spawn coastal seagulls over nearby water & land songbirds over meadows/forests
    this.spawnBirdsNear(playerPos, 3, 4);
  }

  public exportMobs(centerPos: THREE.Vector3, maxDistance = 96, maxCount = 64): SavedMob[] {
    const maxDistSq = maxDistance * maxDistance;
    const candidates: Array<{ distSq: number; agent: AIAgent }> = [];
    for (const a of this.agents) {
      if (a.dead) continue;
      const dx = a.pos.x - centerPos.x;
      const dz = a.pos.z - centerPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > maxDistSq) continue;
      candidates.push({ distSq, agent: a });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);

    const out: SavedMob[] = [];
    for (let i = 0; i < Math.min(candidates.length, maxCount); i++) {
      const a = candidates[i].agent;
      const entry: SavedMob = {
        kind: a.kind,
        species: a.species,
        x: Math.round(a.pos.x * 100) / 100,
        y: Math.round(a.pos.y * 100) / 100,
        z: Math.round(a.pos.z * 100) / 100,
        yaw: Math.round(a.yaw * 1000) / 1000,
        hp: Math.round(a.hp * 10) / 10,
      };
      if (a.isBaby) entry.isBaby = true;
      if (a.kind === 'skeleton' && a.skeletonWeapon) entry.skeletonWeapon = a.skeletonWeapon;
      if (a.age > 0) entry.age = Math.round(a.age * 10) / 10;
      if (a.playerFamiliarity > 0) {
        entry.playerFamiliarity = Math.round(a.playerFamiliarity * 100) / 100;
      }
      if (a.tamed) entry.tamed = true;
      if (a.sitting) entry.sitting = true;
      if (a.collarColor) entry.collarColor = a.collarColor;
      if (a.breedCooldown && a.breedCooldown > 0) entry.breedCooldown = Math.round(a.breedCooldown * 10) / 10;
      if (a.growthTimer && a.growthTimer > 0) entry.growthTimer = Math.round(a.growthTimer * 10) / 10;
      if (a.kind === 'turtle' && a.turtle) {
        if (a.turtle.homeBeachPos) {
          entry.homeBeach = [
            Math.round(a.turtle.homeBeachPos.x * 100) / 100,
            Math.round(a.turtle.homeBeachPos.y * 100) / 100,
            Math.round(a.turtle.homeBeachPos.z * 100) / 100,
          ];
        }
        if (a.turtle.phase === 'nesting' || a.turtle.eggCooldown <= 0) {
          entry.hasEggClutch = true;
        }
      }
      out.push(entry);
    }
    return out;
  }

  public loadSavedMobs(savedMobs: SavedMob[]): number {
    let restored = 0;
    const validAnimals = new Set<AnimalSpecies>(['pig', 'cow', 'sheep', 'chicken']);
    const validFish = new Set<FishSpecies>(['cod', 'salmon', 'clownfish', 'pufferfish']);
    const validBirds = new Set<BirdSpecies>(['seagull', 'songbird']);

    for (const m of savedMobs) {
      if (!Number.isFinite(m.x) || !Number.isFinite(m.y) || !Number.isFinite(m.z)) continue;
      const pos = new THREE.Vector3(m.x, clamp(m.y, 1, CHUNK_HEIGHT - 2), m.z);
      let agent: AIAgent | null = null;

      if (m.kind === 'animal') {
        const sp = validAnimals.has(m.species as AnimalSpecies)
          ? (m.species as AnimalSpecies)
          : 'sheep';
        agent = this.spawnAnimal(sp, pos, Boolean(m.isBaby));
      } else if (m.kind === 'zombie') {
        agent = this.spawnZombie(pos);
      } else if (m.kind === 'skeleton') {
        const weapon: SkeletonWeapon = m.skeletonWeapon === 'bow' || m.skeletonWeapon === 'sword' ? m.skeletonWeapon : 'bow';
        agent = this.spawnSkeleton(pos, weapon);
      } else if (m.kind === 'spider') {
        agent = this.spawnSpider(pos);
      } else if (m.kind === 'creeper') {
        agent = this.spawnCreeper(pos);
      } else if (m.kind === 'wolf') {
        agent = this.spawnWolf(pos, Boolean(m.isBaby), Boolean(m.tamed), Boolean(m.sitting));
      } else if (m.kind === 'fish') {
        const sp = validFish.has(m.species as FishSpecies) ? (m.species as FishSpecies) : 'cod';
        agent = this.spawnFish(sp, pos);
      } else if (m.kind === 'dolphin') {
        agent = this.spawnDolphin(pos);
      } else if (m.kind === 'turtle') {
        const home = m.homeBeach
          ? new THREE.Vector3(m.homeBeach[0], m.homeBeach[1], m.homeBeach[2])
          : pos;
        agent = this.spawnTurtle(pos, Boolean(m.isBaby), home, Boolean(m.hasEggClutch));
      } else if (m.kind === 'bird') {
        const sp = validBirds.has(m.species as BirdSpecies) ? (m.species as BirdSpecies) : 'songbird';
        agent = this.spawnBird(sp, pos);
      }

      if (!agent) continue;

      agent.yaw = Number.isFinite(m.yaw) ? m.yaw : 0;
      agent.rig.root.rotation.y = agent.yaw;
      agent.hp = clamp(Number.isFinite(m.hp) ? m.hp : agent.maxHp, 0.5, agent.maxHp);
      if (typeof m.age === 'number' && Number.isFinite(m.age) && m.age >= 0) {
        agent.age = m.age;
      }
      if (typeof m.playerFamiliarity === 'number' && Number.isFinite(m.playerFamiliarity)) {
        agent.playerFamiliarity = clamp(m.playerFamiliarity, 0, 1);
      }
      if (typeof m.collarColor === 'string') agent.collarColor = m.collarColor;
      if (typeof m.breedCooldown === 'number' && Number.isFinite(m.breedCooldown) && m.breedCooldown > 0) {
        agent.breedCooldown = m.breedCooldown;
      }
      if (typeof m.growthTimer === 'number' && Number.isFinite(m.growthTimer) && m.growthTimer > 0) {
        agent.growthTimer = m.growthTimer;
      }

      const cx = Math.floor(pos.x / CHUNK_SIZE);
      const cz = Math.floor(pos.z / CHUNK_SIZE);
      const ck = `${cx},${cz}`;
      if (agent.kind === 'animal') this.populatedWildlifeChunks.add(ck);
      else if (agent.kind === 'wolf') this.populatedWolfChunks.add(ck);
      else if (agent.kind === 'fish') this.populatedFishChunks.add(ck);
      else if (agent.kind === 'dolphin') this.populatedDolphinChunks.add(ck);
      else if (agent.kind === 'turtle') this.populatedTurtleChunks.add(ck);
      else if (agent.kind === 'bird') this.populatedBirdChunks.add(ck);

      restored++;
    }
    return restored;
  }

  public spawnFish(species: FishSpecies, pos: THREE.Vector3): AIAgent {
    const rig = createFishRig(species);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id: this.nextEntityId++,
      kind: 'fish',
      species,
      bowDrawTimer: 0,
      isBaby: false,
      pos: pos.clone(),
      vel: new THREE.Vector3(Math.sin(Math.random() * Math.PI * 2) * 1.1, 0, Math.cos(Math.random() * Math.PI * 2) * 1.1),
      yaw: Math.random() * Math.PI * 2,
      hp: 4,
      maxHp: 4,
      hunger: 0.3,
      age: Math.random() * 100,
      onGround: false,
      burning: false,
      rig,
      traits: {
        curiosity: 0.4 + Math.random() * 0.5,
        timidity: 0.5 + Math.random() * 0.4,
        sociability: 0.7 + Math.random() * 0.3,
        metabolism: 0.3,
        stamina: 0.8,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0,
      currentGoal: 'swim',
      candidateGoal: 'swim',
      candidateGoalTime: 0,
      currentAction: 'swim',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Dormant',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6.28,
      blinkTimer: 99,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: 999999,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 999999,
      nextUtilityTick: 999999,
    };
    this.agents.push(agent);
    return agent;
  }

  private findFishSpawnPos(wx: number, wz: number): THREE.Vector3 | null {
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    if (!this.world.isWater(bx, WATER_LEVEL, bz)) return null;
    if (!this.world.isWater(bx, WATER_LEVEL - 1, bz)) return null;
    const isDeep = this.world.isWater(bx, WATER_LEVEL - 2, bz);
    const spawnY = isDeep ? WATER_LEVEL - 1.1 : WATER_LEVEL - 0.55;
    if (this.world.isSolid(bx, Math.floor(spawnY), bz)) return null;
    return new THREE.Vector3(bx + 0.5, spawnY, bz + 0.5);
  }

  public spawnDolphin(pos: THREE.Vector3): AIAgent {
    const rig = createDolphinRig();
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id: this.nextEntityId++,
      kind: 'dolphin',
      species: 'dolphin',
      bowDrawTimer: 0,
      isBaby: false,
      pos: pos.clone(),
      vel: new THREE.Vector3(Math.sin(Math.random() * Math.PI * 2) * 3.0, 0, Math.cos(Math.random() * Math.PI * 2) * 3.0),
      yaw: Math.random() * Math.PI * 2,
      hp: 14,
      maxHp: 14,
      hunger: 0.3,
      age: Math.random() * 100,
      onGround: false,
      burning: false,
      rig,
      traits: {
        curiosity: 0.85,
        timidity: 0.2,
        sociability: 0.9,
        metabolism: 0.4,
        stamina: 0.95,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0.7,
      currentGoal: 'swim',
      candidateGoal: 'swim',
      candidateGoalTime: 0,
      currentAction: 'swim',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Dormant',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 2.5 + Math.random() * 5.0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6.28,
      blinkTimer: 99,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 4 + Math.random() * 9,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 999999,
      nextUtilityTick: 999999,
    };
    this.agents.push(agent);
    return agent;
  }

  private findDolphinSpawnPos(wx: number, wz: number): THREE.Vector3 | null {
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    if (!this.world.isWater(bx, WATER_LEVEL, bz)) return null;
    if (!this.world.isWater(bx, WATER_LEVEL - 1, bz)) return null;
    if (!this.world.isWater(bx, WATER_LEVEL - 2, bz)) return null;
    const oceanBlend = getOceanBlend(bx, bz, this.world.seed);
    if (oceanBlend < 0.34) {
      // Only allow in non-ocean basins if large open deep water (4+ blocks wide)
      for (const [dx, dz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
        if (!this.world.isWater(bx + dx, WATER_LEVEL - 1, bz + dz)) return null;
      }
    }
    const spawnY = WATER_LEVEL - 0.85;
    if (this.world.isSolid(bx, Math.floor(spawnY), bz)) return null;
    return new THREE.Vector3(bx + 0.5, spawnY, bz + 0.5);
  }

  public spawnTurtle(
    pos: THREE.Vector3,
    isBaby = false,
    homeBeachPos?: THREE.Vector3,
    readyToNest = false
  ): AIAgent {
    const rig = createTurtleRig(isBaby);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const homePt = homeBeachPos
      ? { x: homeBeachPos.x, y: homeBeachPos.y, z: homeBeachPos.z }
      : { x: pos.x, y: pos.y, z: pos.z };
    const turtleState = isBaby
      ? createHatchlingTurtleState(homePt)
      : createAdultTurtleState(homePt, readyToNest, AI_CONFIG.turtleEggLayCooldownSec);

    const agent: AIAgent = {
      id: this.nextEntityId++,
      kind: 'turtle',
      species: 'turtle',
      bowDrawTimer: 0,
      isBaby,
      turtle: turtleState,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: isBaby ? 6 : 16,
      maxHp: isBaby ? 6 : 16,
      hunger: 0.3,
      age: isBaby ? 0 : 40 + Math.random() * 120,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.45 + Math.random() * 0.35,
        timidity: 0.4 + Math.random() * 0.3,
        sociability: 0.55,
        metabolism: 0.3,
        stamina: 0.9,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0.6,
      currentGoal: turtleState.phase,
      candidateGoal: turtleState.phase,
      candidateGoalTime: 0,
      currentAction: getTurtlePhaseLabel(turtleState.phase, 'de'),
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Dormant',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6.28,
      blinkTimer: 2 + Math.random() * 4,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 8 + Math.random() * 14,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 999999,
      nextUtilityTick: 999999,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnTurtleNest(
    pos: THREE.Vector3,
    eggCount = 2 + Math.floor(Math.random() * 2),
    incubationSec: number = AI_CONFIG.turtleEggIncubationSec
  ): TurtleNestEntity | null {
    if (this.turtleNests.length >= AI_CONFIG.maxTurtleNests) return null;
    const clampedCount = Math.max(1, Math.min(3, eggCount));
    const mesh = createTurtleEggClutchMesh(clampedCount);
    mesh.position.copy(pos);
    this.scene.add(mesh);

    const nest: TurtleNestEntity = {
      id: this.nextEntityId++,
      pos: pos.clone(),
      mesh,
      eggCount: clampedCount,
      incubationTimer: incubationSec,
      maxIncubation: Math.max(1, incubationSec),
      wobblePhase: Math.random() * 6.28,
    };
    this.turtleNests.push(nest);
    return nest;
  }

  public spawnBeachTurtlesNear(centerPos: THREE.Vector3, maxCount = 3, withSampleNest = true): number {
    const activeTurtles = this.agents.filter((a) => a.kind === 'turtle' && !a.dead).length;
    if (activeTurtles >= AI_CONFIG.maxTurtles) return 0;

    const chosenSpots: THREE.Vector3[] = [];
    for (let r = 3; r <= 28 && chosenSpots.length < maxCount + (withSampleNest ? 1 : 0); r += 3) {
      for (let k = 0; k < 14 && chosenSpots.length < maxCount + (withSampleNest ? 1 : 0); k++) {
        const ang = (k / 14) * Math.PI * 2 + r * 0.27;
        const wx = Math.floor(centerPos.x + Math.cos(ang) * r) + 0.5;
        const wz = Math.floor(centerPos.z + Math.sin(ang) * r) + 0.5;
        const pt = selectBeachTurtleSpawn(this.world, wx, wz, WATER_LEVEL);
        if (!pt) continue;
        if (chosenSpots.some((p) => Math.hypot(p.x - pt.x, p.z - pt.z) < 4.0)) continue;
        chosenSpots.push(new THREE.Vector3(pt.x, pt.y, pt.z));
      }
    }

    let placed = 0;
    for (let i = 0; i < Math.min(maxCount, chosenSpots.length); i++) {
      if (activeTurtles + placed >= AI_CONFIG.maxTurtles) break;
      const spot = chosenSpots[i];
      this.spawnTurtle(spot, false, spot, i === 0);
      placed++;
    }

    if (withSampleNest && chosenSpots.length > maxCount) {
      const nestSpot = chosenSpots[maxCount];
      this.spawnTurtleNest(nestSpot, 2, AI_CONFIG.turtleEggIncubationSec * 0.55);
    } else if (withSampleNest && chosenSpots.length >= 2) {
      const first = chosenSpots[0];
      const nestAlt = findNearestBeachSandCell(this.world, first.x + 1.5, first.z + 1.5, WATER_LEVEL, 4);
      if (nestAlt) {
        this.spawnTurtleNest(
          new THREE.Vector3(nestAlt.x, nestAlt.y, nestAlt.z),
          2,
          AI_CONFIG.turtleEggIncubationSec * 0.55
        );
      }
    }
    return placed;
  }

  public spawnBird(species: BirdSpecies, pos: THREE.Vector3): AIAgent {
    const rig = createBirdRig(species);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const id = this.nextEntityId++;
    const flight = createBirdFlightState(species, id * 1.73 + Math.random() * 2.5);
    const maxHp = species === 'seagull' ? 6 : 4;
    const initSpeed = species === 'seagull' ? 6.5 : 5.8;
    const initYaw = Math.random() * Math.PI * 2;

    const agent: AIAgent = {
      id,
      kind: 'bird',
      species,
      bowDrawTimer: 0,
      isBaby: false,
      bird: flight,
      pos: pos.clone(),
      vel: new THREE.Vector3(Math.sin(initYaw) * initSpeed, 0, Math.cos(initYaw) * initSpeed),
      yaw: initYaw,
      hp: maxHp,
      maxHp,
      hunger: 0.25,
      age: Math.random() * 120,
      onGround: false,
      burning: false,
      rig,
      traits: {
        curiosity: 0.55 + Math.random() * 0.35,
        timidity: 0.75,
        sociability: 0.65,
        metabolism: 0.4,
        stamina: 0.95,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0.3,
      currentGoal: flight.phase,
      candidateGoal: flight.phase,
      candidateGoalTime: 0,
      currentAction: getBirdPhaseLabel(species, flight.phase, 'de'),
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Dormant',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: flight.wingPhase,
      blinkTimer: 2 + Math.random() * 4,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 2.5 + Math.random() * 7,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 999999,
      nextUtilityTick: 999999,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnBirdsNear(centerPos: THREE.Vector3, maxSeagulls = 3, maxSongbirds = 4): void {
    const activeBirds = this.agents.filter((a) => a.kind === 'bird' && !a.dead);
    let currentTotal = activeBirds.length;
    if (currentTotal >= AI_CONFIG.maxBirds) return;

    let gullsPlaced = 0;
    let songbirdsPlaced = 0;

    for (let r = 8; r <= 44 && (gullsPlaced < maxSeagulls || songbirdsPlaced < maxSongbirds); r += 6) {
      for (let k = 0; k < 12 && (gullsPlaced < maxSeagulls || songbirdsPlaced < maxSongbirds); k++) {
        if (currentTotal >= AI_CONFIG.maxBirds) return;
        const ang = (k / 12) * Math.PI * 2 + r * 0.37;
        const wx = centerPos.x + Math.cos(ang) * r;
        const wz = centerPos.z + Math.sin(ang) * r;

        if (gullsPlaced < maxSeagulls) {
          const gPt = selectBirdSpawnPosition(this.world, wx, wz, WATER_LEVEL, 'seagull', ((k * 3 + r) % 10) / 10);
          if (gPt) {
            this.spawnBird('seagull', new THREE.Vector3(gPt.x, gPt.y, gPt.z));
            gullsPlaced++;
            currentTotal++;
            continue;
          }
        }
        if (songbirdsPlaced < maxSongbirds && currentTotal < AI_CONFIG.maxBirds) {
          const sPt = selectBirdSpawnPosition(this.world, wx, wz, WATER_LEVEL, 'songbird', ((k * 7 + r) % 10) / 10);
          if (sPt) {
            this.spawnBird('songbird', new THREE.Vector3(sPt.x, sPt.y, sPt.z));
            songbirdsPlaced++;
            currentTotal++;
          }
        }
      }
    }
  }

  public spawnAnimal(species: AnimalSpecies, pos: THREE.Vector3, isBaby = false): AIAgent {
    const rig = createAnimalRig(species, isBaby);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const maxHp = species === 'cow' ? 12 : species === 'sheep' || species === 'pig' ? 10 : 5;
    const agent: AIAgent = {
      id: this.nextEntityId++,
      kind: 'animal',
      species,
      bowDrawTimer: 0,
      isBaby,
      growthTimer: isBaby ? AI_CONFIG.babyGrowthDurationSec : 0,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: maxHp,
      maxHp,
      hunger: 0.25 + Math.random() * 0.45,
      age: isBaby ? 0 : 40 + Math.random() * 180,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.2 + Math.random() * 0.7,
        timidity: 0.35 + Math.random() * 0.55,
        sociability: 0.45 + Math.random() * 0.5,
        metabolism: 0.4 + Math.random() * 0.5,
        stamina: 0.6 + Math.random() * 0.4,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0.1,
      currentGoal: 'feed',
      candidateGoal: 'feed',
      candidateGoalTime: 0,
      currentAction: 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Dormant',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 50 + Math.random() * 70,
      walkPhase: Math.random() * 6,
      blinkTimer: 1.5 + Math.random() * 3.5,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 4 + Math.random() * 12,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnZombie(pos: THREE.Vector3): AIAgent {
    const id = this.nextEntityId++;
    const rig = createZombieRig(id);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id,
      kind: 'zombie',
      species: 'zombie',
      bowDrawTimer: 0,
      isBaby: false,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: 20,
      maxHp: 20,
      hunger: 1,
      age: 0,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.5 + Math.random() * 0.4,
        timidity: 0.1 + Math.random() * 0.2,
        sociability: 0.6 + Math.random() * 0.3,
        metabolism: 0.5,
        stamina: 0.85,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0,
      currentGoal: 'explore',
      candidateGoal: 'explore',
      candidateGoalTime: 0,
      currentAction: 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Wander',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 6,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6,
      blinkTimer: 2 + Math.random() * 4,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 5 + Math.random() * 10,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnSkeleton(pos: THREE.Vector3, weapon?: SkeletonWeapon): AIAgent {
    const id = this.nextEntityId++;
    const chosenWeapon: SkeletonWeapon = weapon ?? (Math.random() < AI_CONFIG.skeletonBowChance ? 'bow' : 'sword');
    const rig = createSkeletonRig(id, chosenWeapon);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id,
      kind: 'skeleton',
      species: 'skeleton',
      skeletonWeapon: chosenWeapon,
      bowDrawTimer: 0,
      isBaby: false,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: 16,
      maxHp: 16,
      hunger: 1,
      age: 0,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.55 + Math.random() * 0.35,
        timidity: chosenWeapon === 'bow' ? 0.35 : 0.1,
        sociability: 0.45 + Math.random() * 0.3,
        metabolism: 0.4,
        stamina: 0.9,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0,
      currentGoal: 'explore',
      candidateGoal: 'explore',
      candidateGoalTime: 0,
      currentAction: 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Wander',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6,
      blinkTimer: 99,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 6 + Math.random() * 11,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnSpider(pos: THREE.Vector3): AIAgent {
    const id = this.nextEntityId++;
    const rig = createSpiderRig();
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id,
      kind: 'spider',
      species: 'spider',
      bowDrawTimer: 0,
      isBaby: false,
      climbing: false,
      provokedUntil: 0,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: 16,
      maxHp: 16,
      hunger: 1,
      age: 0,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.65,
        timidity: 0.1,
        sociability: 0.25,
        metabolism: 0.4,
        stamina: 0.95,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0,
      currentGoal: 'explore',
      candidateGoal: 'explore',
      candidateGoalTime: 0,
      currentAction: 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Wander',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6,
      blinkTimer: 99,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 8 + Math.random() * 14,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnCreeper(pos: THREE.Vector3): AIAgent {
    const id = this.nextEntityId++;
    const rig = createCreeperRig();
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const agent: AIAgent = {
      id,
      kind: 'creeper',
      species: 'creeper',
      bowDrawTimer: 0,
      isBaby: false,
      fuseTimer: 0,
      ignited: false,
      fuseSoundPlayed: false,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: 20,
      maxHp: 20,
      hunger: 1,
      age: 0,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.7,
        timidity: 0.05,
        sociability: 0.1,
        metabolism: 0.3,
        stamina: 0.85,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: 0,
      currentGoal: 'explore',
      candidateGoal: 'explore',
      candidateGoalTime: 0,
      currentAction: 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Wander',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6,
      blinkTimer: 99,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 9999,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  public spawnWolf(pos: THREE.Vector3, isBaby = false, tamed = false, sitting = false): AIAgent {
    const id = this.nextEntityId++;
    const rig = createWolfRig(isBaby, tamed);
    rig.root.position.copy(pos);
    this.scene.add(rig.root);

    const maxHp = tamed ? 20 : 12;
    const agent: AIAgent = {
      id,
      kind: 'wolf',
      species: 'wolf',
      bowDrawTimer: 0,
      isBaby,
      tamed,
      sitting: tamed && sitting,
      collarColor: '#dc2626',
      provokedUntil: 0,
      growthTimer: isBaby ? AI_CONFIG.babyGrowthDurationSec : 0,
      combatTargetId: null,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      hp: maxHp,
      maxHp,
      hunger: 0.3,
      age: isBaby ? 0 : 40 + Math.random() * 140,
      onGround: true,
      burning: false,
      rig,
      traits: {
        curiosity: 0.72,
        timidity: 0.15,
        sociability: 0.85,
        metabolism: 0.45,
        stamina: 0.95,
      },
      blackboard: {},
      detection: 0,
      lastKnownPlayerPos: null,
      lastKnownPlayerTime: -999,
      memoryRing: [],
      dangerMap: [],
      pathCache: new Map(),
      playerFamiliarity: tamed ? 1 : 0.2,
      currentGoal: tamed ? (sitting ? 'sit' : 'wolf_follow') : 'wander',
      candidateGoal: tamed ? (sitting ? 'sit' : 'wolf_follow') : 'wander',
      candidateGoalTime: 0,
      currentAction: tamed ? (sitting ? 'sit' : 'wolf_follow') : 'wander',
      actionCommitUntil: 0,
      htnQueue: [],
      zombieState: 'Wander',
      packRole: 'none',
      tacticPenalty: {},
      path: [],
      pathIndex: 0,
      lastPathGoal: null,
      lastPathWorldVer: 0,
      stuckTimer: 0,
      lastProgressPos: pos.clone(),
      attackCooldown: 0,
      attackWindup: 0,
      lungeCooldown: 0,
      lastRallyTime: -999,
      strafeTimer: 0,
      strafeDir: 1,
      digProgress: 0,
      digTarget: null,
      pillarBlocks: 0,
      enclosedTimer: 0,
      panicUntil: 0,
      sleepPhase: false,
      eggTimer: 0,
      walkPhase: Math.random() * 6,
      blinkTimer: 2 + Math.random() * 4,
      blinking: 0,
      eatAnimTimer: 0,
      hitFlashTimer: 0,
      callAnimTimer: 0,
      nextCallTime: this.simTime + 8 + Math.random() * 14,
      dead: false,
      deathTimer: 0,
      nextPerceptionTick: 0,
      nextUtilityTick: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  private spawnRandomHostile(pos: THREE.Vector3): AIAgent {
    const r = Math.random();
    if (r < AI_CONFIG.spiderSpawnWeight) {
      return this.spawnSpider(pos);
    }
    if (r < AI_CONFIG.spiderSpawnWeight + AI_CONFIG.creeperSpawnWeight) {
      return this.spawnCreeper(pos);
    }
    if (Math.random() < AI_CONFIG.skeletonSpawnChance) {
      return this.spawnSkeleton(pos);
    }
    return this.spawnZombie(pos);
  }

  public hasHostilesNear(pos: THREE.Vector3, radius = 8): boolean {
    const rSq = radius * radius;
    for (const a of this.agents) {
      if (a.dead) continue;
      if (a.pos.distanceToSquared(pos) > rSq) continue;
      if (a.kind === 'zombie' || a.kind === 'skeleton' || a.kind === 'creeper') {
        return true;
      }
      if (a.kind === 'spider') {
        const sheltered = !this.world.isSkyExposed(a.pos.x, a.pos.y + 0.5, a.pos.z);
        if (isSpiderHostileAt(this.currentSunElevation, a.provokedUntil ?? 0, this.simTime, sheltered)) {
          return true;
        }
      }
      if (a.kind === 'wolf' && !a.tamed && (a.provokedUntil ?? 0) > this.simTime) {
        return true;
      }
    }
    return false;
  }

  public notifyPlayerCombat(targetAgentId: number | null): void {
    if (targetAgentId === null) return;
    const target = this.agents.find((x) => x.id === targetAgentId && !x.dead);
    if (!target || target.kind === 'creeper') return; // Wolves avoid triggering Creeper explosions
    if (target.kind === 'wolf' && target.tamed) return;
    for (const w of this.agents) {
      if (w.dead || w.kind !== 'wolf' || !w.tamed || w.sitting) continue;
      if (w.pos.distanceTo(target.pos) <= 24) {
        w.combatTargetId = target.id;
        w.htnQueue = [];
      }
    }
  }

  public interactWithAgent(
    agent: AIAgent,
    heldItemId: string | null
  ): {
    handled: boolean;
    consumeItem: boolean;
    toastKey?: 'toastWolfTamed' | 'toastWolfSit' | 'toastWolfFollow' | 'toastWolfHealed' | 'toastAnimalLove';
  } {
    if (agent.dead) return { handled: false, consumeItem: false };

    if (agent.kind === 'wolf') {
      if (!agent.tamed) {
        if (!canTameWolfItem(heldItemId)) return { handled: false, consumeItem: false };
        if (Math.random() < AI_CONFIG.wolfTameChance) {
          agent.tamed = true;
          agent.sitting = false;
          agent.provokedUntil = 0;
          agent.maxHp = 20;
          agent.hp = 20;
          agent.collarColor = '#dc2626';
          agent.playerFamiliarity = 1;
          agent.htnQueue = [];
          this.particles.spawnHearts(agent.pos.x, agent.pos.y + 0.9, agent.pos.z, 7);
          this.audio.playHeartChime(agent.pos);
          this.audio.playWolfBark(agent.pos, false);
          return { handled: true, consumeItem: true, toastKey: 'toastWolfTamed' };
        }
        this.particles.spawnSmokePuffs(agent.pos.x, agent.pos.y + 0.85, agent.pos.z, 5);
        this.audio.playWolfWhine(agent.pos);
        return { handled: true, consumeItem: true };
      }

      // Tamed wolf: meat heals or enters love mode
      const healAmt = getWolfMeatHealAmount(heldItemId);
      if (healAmt > 0) {
        if (agent.hp < agent.maxHp - 0.1) {
          agent.hp = Math.min(agent.maxHp, agent.hp + healAmt);
          this.particles.spawnHearts(agent.pos.x, agent.pos.y + 0.9, agent.pos.z, 5);
          this.audio.playHeartChime(agent.pos);
          return { handled: true, consumeItem: true, toastKey: 'toastWolfHealed' };
        }
        if (!agent.isBaby && !(agent.breedCooldown && agent.breedCooldown > 0) && !(agent.loveTimer && agent.loveTimer > 0)) {
          agent.loveTimer = AI_CONFIG.animalLoveDurationSec;
          agent.lastHeartEmit = 0;
          this.particles.spawnHearts(agent.pos.x, agent.pos.y + 0.9, agent.pos.z, 6);
          this.audio.playHeartChime(agent.pos);
          return { handled: true, consumeItem: true, toastKey: 'toastAnimalLove' };
        }
      }

      // Toggle sit / follow
      agent.sitting = !agent.sitting;
      agent.combatTargetId = null;
      agent.path = [];
      agent.htnQueue = [];
      this.audio.playWolfBark(agent.pos, false);
      return { handled: true, consumeItem: false, toastKey: agent.sitting ? 'toastWolfSit' : 'toastWolfFollow' };
    }

    if (agent.kind === 'animal' && canFeedAnimalItem(agent.species, heldItemId)) {
      if (agent.isBaby || (agent.breedCooldown && agent.breedCooldown > 0) || (agent.loveTimer && agent.loveTimer > 0)) {
        return { handled: false, consumeItem: false };
      }
      agent.loveTimer = AI_CONFIG.animalLoveDurationSec;
      agent.lastHeartEmit = 0;
      agent.panicUntil = 0;
      agent.playerFamiliarity = clamp(agent.playerFamiliarity + 0.35, 0, 1);
      agent.htnQueue = [];
      this.particles.spawnHearts(agent.pos.x, agent.pos.y + 0.95, agent.pos.z, 6);
      this.audio.playHeartChime(agent.pos);
      this.audio.playAnimalSound(agent.species as AnimalSpecies, agent.pos, false);
      return { handled: true, consumeItem: true, toastKey: 'toastAnimalLove' };
    }

    return { handled: false, consumeItem: false };
  }

  public spawnDroppedItem(
    itemId: string,
    count: number,
    pos: THREE.Vector3,
    mesh: THREE.Group,
    rareGlow = false,
    options?: { vel?: THREE.Vector3; pickupDelay?: number; durability?: number }
  ): void {
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.droppedItems.push({
      id: this.nextEntityId++,
      itemId,
      count,
      pos: pos.clone(),
      vel: options?.vel
        ? options.vel.clone()
        : new THREE.Vector3((Math.random() - 0.5) * 2.2, 3.2, (Math.random() - 0.5) * 2.2),
      mesh,
      age: 0,
      rareGlow,
      pickupDelay: options?.pickupDelay,
      durability: options?.durability,
    });
  }

  public damageAgent(agent: AIAgent, amount: number, attackerPos: THREE.Vector3, isPlayer = true): void {
    if (agent.dead) return;
    agent.hp -= amount;
    agent.hitFlashTimer = 0.14;
    this.audio.playDamage(agent.pos);

    // Push knockback away from attacker (works crisply both on land and in water)
    const inWater =
      this.world.isWater(agent.pos.x, agent.pos.y + 0.08, agent.pos.z) ||
      this.world.isWater(agent.pos.x, agent.pos.y + 0.42, agent.pos.z);
    agent.sleepPhase = false;
    const push = new THREE.Vector3().subVectors(agent.pos, attackerPos).setY(0);
    if (push.lengthSq() > 0.001) {
      push.normalize();
    } else {
      push.set(Math.sin(agent.yaw), 0, Math.cos(agent.yaw));
    }
    const kbSpeed = inWater ? 6.8 : 5.5;
    agent.vel.x = push.x * kbSpeed;
    agent.vel.z = push.z * kbSpeed;
    agent.vel.y = inWater ? 2.5 : 3.4;
    agent.knockbackTimer = inWater ? 0.52 : 0.34;
    agent.onGround = false;
    if (inWater) {
      this.particles.spawnBurst(agent.pos.x, agent.pos.y + 0.5, agent.pos.z, _turtleSplashCol, 10, 3.2, 0.14, 0.5);
    }

    // Record local danger node (§8, §9)
    agent.dangerMap.push({
      x: Math.floor(agent.pos.x),
      y: Math.floor(agent.pos.y),
      z: Math.floor(agent.pos.z),
      weight: 2.5,
      timestamp: this.simTime,
    });
    if (agent.dangerMap.length > 16) agent.dangerMap.shift();

    if (agent.kind === 'fish' || agent.kind === 'dolphin' || agent.kind === 'turtle') {
      agent.panicUntil = this.simTime + 6.0;
    } else if (agent.kind === 'bird') {
      agent.panicUntil = this.simTime + 6.5;
      if (agent.bird) {
        agent.bird.phase = 'flap';
        agent.bird.phaseTimer = 2.6;
        agent.bird.targetAltOffset = 10.5;
      }
      this.audio.playSpatialBirdCall(agent.species as BirdSpecies, agent.pos, agent.id);
      this.audio.playBirdWingFlap(agent.pos, agent.species === 'seagull');
    } else if (agent.kind === 'animal') {
      agent.playerFamiliarity = 0; // Hit resets habituation immediately
      agent.panicUntil = this.simTime + 8.5;
      agent.callAnimTimer = 0.35;
      this.audio.playAnimalSound(agent.species as AnimalSpecies, agent.pos, true);
      this.emitSound(agent.pos, 'animal_alarm', 1.0, agent.id);
      // Contagious panic wave to nearby kin with short delay (§8)
      for (const other of this.agents) {
        if (other.id !== agent.id && other.kind === 'animal' && other.species === agent.species && !other.dead) {
          if (other.pos.distanceTo(agent.pos) <= AI_CONFIG.soundRadii.animal_alarm) {
            other.panicUntil = Math.max(other.panicUntil, this.simTime + 7.0);
            other.dangerMap.push({
              x: Math.floor(agent.pos.x),
              y: Math.floor(agent.pos.y),
              z: Math.floor(agent.pos.z),
              weight: 1.5,
              timestamp: this.simTime + AI_CONFIG.panicWaveDelaySec,
            });
          }
        }
      }
    } else if (agent.kind === 'wolf') {
      if (agent.tamed) {
        this.audio.playWolfWhine(agent.pos);
      } else if (isPlayer) {
        agent.provokedUntil = this.simTime + 38;
        agent.detection = 1.0;
        agent.lastKnownPlayerPos = attackerPos.clone();
        agent.lastKnownPlayerTime = this.simTime;
        this.audio.playWolfBark(agent.pos, true);
        // Rally nearby wild packmates
        for (const other of this.agents) {
          if (other.id !== agent.id && other.kind === 'wolf' && !other.tamed && !other.dead && other.pos.distanceTo(agent.pos) < 15) {
            other.provokedUntil = this.simTime + 38;
            other.detection = 1.0;
            other.lastKnownPlayerPos = attackerPos.clone();
            other.lastKnownPlayerTime = this.simTime;
          }
        }
      }
    } else {
      // Hostiles: Zombie / Skeleton / Spider / Creeper
      agent.strafeTimer = agent.kind === 'creeper' ? 0.25 : 0.55;
      agent.strafeDir = Math.random() < 0.5 ? -1 : 1;
      agent.detection = 1.0;
      agent.lastKnownPlayerPos = attackerPos.clone();
      agent.lastKnownPlayerTime = this.simTime;
      if (agent.kind === 'skeleton') {
        agent.bowDrawTimer = Math.max(0, agent.bowDrawTimer - 0.35);
        this.audio.playSkeletonRattle(agent.pos);
      } else if (agent.kind === 'spider') {
        agent.provokedUntil = this.simTime + 45;
        this.audio.playSpiderHiss(agent.pos);
      } else if (agent.kind === 'zombie') {
        this.rallyNearbyZombies(agent, attackerPos);
      }
      if (isPlayer) {
        this.directorStats.lastFightAgoSec = 0;
        this.notifyPlayerCombat(agent.id);
      }
    }

    if (agent.hp <= 0) {
      agent.dead = true;
      agent.deathTimer = 0.45;
      if (isPlayer) {
        if (agent.kind === 'zombie' || agent.kind === 'spider' || agent.kind === 'creeper') {
          this.playerProfile.zombiesKilled++;
        } else if (agent.kind === 'skeleton') {
          this.playerProfile.skeletonsKilled = (this.playerProfile.skeletonsKilled ?? 0) + 1;
        } else {
          this.playerProfile.animalsKilled++;
        }
      }
      // Inherit danger-map & successful path-cache to nearby same-kind kin (§9, §10.7)
      for (const kin of this.agents) {
        if (kin.id !== agent.id && kin.kind === agent.kind && !kin.dead && kin.pos.distanceTo(agent.pos) < 28) {
          for (const dn of agent.dangerMap) {
            kin.dangerMap.push({ ...dn, weight: dn.weight * AI_CONFIG.dangerNodeInheritanceDecay });
          }
          for (const [k, v] of agent.pathCache.entries()) {
            if (!kin.pathCache.has(k)) kin.pathCache.set(k, v);
          }
        }
      }
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerLookDir: THREE.Vector3,
    playerHealth: number,
    playerHunger: number,
    sunElevation: number,
    isCreative: boolean,
    renderScale: number,
    createItemMeshFn: (itemId: string) => THREE.Group,
    onDamagePlayer: (dmg: number, sourcePos: THREE.Vector3) => void,
    playerInBoat = false,
    onShootArrow?: (origin: THREE.Vector3, dir: THREE.Vector3, speed: number, damage: number, agentId: number) => void,
    heldItemId: string | null = null
  ): void {
    this.simTime += dt;
    this.currentSunElevation = sunElevation;
    this.currentHeldItemId = heldItemId;
    this.directorStats.lastFightAgoSec += dt;

    // 1. Update player scent trail & smoothed velocity estimate every 0.2s
    this.trailTimer += dt;
    if (this.trailTimer >= AI_CONFIG.playerTrailIntervalSec) {
      this.trailTimer = 0;
      const prevNode = this.playerTrail[this.playerTrail.length - 1];
      if (prevNode) {
        const dtTrail = Math.max(0.05, this.simTime - prevNode.timestamp);
        const instantVx = (playerPos.x - prevNode.pos.x) / dtTrail;
        const instantVz = (playerPos.z - prevNode.pos.z) / dtTrail;
        this.playerEstVel.x = THREE.MathUtils.lerp(this.playerEstVel.x, instantVx, 0.5);
        this.playerEstVel.z = THREE.MathUtils.lerp(this.playerEstVel.z, instantVz, 0.5);
      }
      this.playerTrail.push({ pos: playerPos.clone(), timestamp: this.simTime });
      if (this.playerTrail.length > AI_CONFIG.playerTrailMaxNodes) {
        this.playerTrail.shift();
      }
    }

    // Prune expired sound events
    while (this.soundEvents.length > 0 && this.simTime - this.soundEvents[0].timestamp > 3.0) {
      this.soundEvents.shift();
    }

    // 2. Enclosed-shelter check (for Zombie Siege mode §9)
    this.enclosedCheckTimer -= dt;
    if (this.enclosedCheckTimer <= 0) {
      this.enclosedCheckTimer = 1.5;
      this.playerEnclosed = this.checkPlayerEnclosed(playerPos);
      if (this.playerEnclosed) this.playerProfile.enclosedShelterEvents++;
    }

    // 3. AI-Director Pacing & Sector Spawning (§10.8)
    this.updateDirector(dt, playerPos, playerLookDir, playerHealth, playerHunger, sunElevation, renderScale);

    // 4. Spatial hash busy tiles for group collision penalty (skip aquatic & flying creatures)
    this.pathServer.clearBusyTiles();
    for (const a of this.agents) {
      if (!a.dead && a.kind !== 'fish' && a.kind !== 'dolphin' && a.kind !== 'turtle' && a.kind !== 'bird') {
        this.pathServer.markBusyTile(a.pos.x, a.pos.z);
      }
    }

    // 5. Auction-based Pack Role Assignment for Zombies (§9 & §10.6)
    this.auctionTimer -= dt;
    if (this.auctionTimer <= 0) {
      this.auctionTimer = 0.8;
      this.assignZombiePackRoles(playerPos);
    }

    // 6. Layer 1: Perception (budgeted raycasts)
    const tP0 = performance.now();
    let raycastsRemaining: number = AI_CONFIG.maxPerceptionRaycastsPerFrame;
    const isNight = sunElevation < -0.05;
    const isDawnOrDay = sunElevation > 0.08;

    for (const a of this.agents) {
      if (a.dead || a.kind === 'fish' || a.kind === 'dolphin' || a.kind === 'turtle' || a.kind === 'bird') continue;
      if (this.simTime >= a.nextPerceptionTick) {
        const dist = a.pos.distanceTo(playerPos);
        const interval = dist > AI_CONFIG.lodHalfDist ? 1 / AI_CONFIG.farTickHz : dist > AI_CONFIG.lodFullDist ? 0.4 : 1 / AI_CONFIG.perceptionHz;
        a.nextPerceptionTick = this.simTime + interval * (0.85 + Math.random() * 0.3);
        raycastsRemaining = this.updatePerception(a, playerPos, isNight, isDawnOrDay, isCreative, raycastsRemaining);
      }
    }
    this.lastPerceptionMs = performance.now() - tP0;

    // 7. Layer 2: Utility & Layer 3: HTN
    const tU0 = performance.now();
    for (const a of this.agents) {
      if (a.dead || a.kind === 'fish' || a.kind === 'dolphin' || a.kind === 'turtle' || a.kind === 'bird') continue;
      if (this.simTime >= a.nextUtilityTick) {
        const dist = a.pos.distanceTo(playerPos);
        a.nextUtilityTick = this.simTime + (dist > AI_CONFIG.lodHalfDist ? 2.0 : 0.32 + Math.random() * 0.12);
        this.evaluateUtility(a, playerPos, playerLookDir, isNight, isDawnOrDay, isCreative);
      }
    }
    this.lastUtilityMs = performance.now() - tU0;

    const tH0 = performance.now();
    for (const a of this.agents) {
      if (a.dead || a.kind === 'fish' || a.kind === 'dolphin' || a.kind === 'turtle' || a.kind === 'bird') continue;
      this.stepHTN(a, playerPos, playerLookDir, isDawnOrDay, dt, onDamagePlayer, onShootArrow);
    }
    this.lastHTNMs = performance.now() - tH0;

    // 7b. Incubate & Hatch Sea Turtle Egg Nests on Beaches
    this.updateTurtleNests(dt, playerPos);

    // 8. Layer 4: Path Server Budget
    this.lastPathMs = this.pathServer.processBudget(this.world, this.simTime, dt);

    // 9. Locomotion, Boids, Physics, Burning, & Procedural Animation (60 Hz)
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      if (a.dead) {
        a.deathTimer -= dt;
        a.rig.root.rotation.z = THREE.MathUtils.lerp(a.rig.root.rotation.z, Math.PI * 0.48, Math.min(1, dt * 10));
        if (a.deathTimer <= 0) {
          this.handleAgentDeathCleanup(a, createItemMeshFn);
          this.agents.splice(i, 1);
        }
        continue;
      }

      // Despawn far idle hostiles (§9), distant wild animals, and far fish
      const distP = a.pos.distanceTo(playerPos);
      if (isHostileKind(a.kind) && distP > AI_CONFIG.zombieDespawnDist && this.simTime - a.lastKnownPlayerTime > AI_CONFIG.zombieDespawnIdleSec) {
        this.removeAgentScene(a);
        this.agents.splice(i, 1);
        continue;
      }
      if (a.kind === 'animal' && distP > 84) {
        this.removeAgentScene(a);
        this.agents.splice(i, 1);
        continue;
      }
      if (a.kind === 'wolf' && !a.tamed && distP > 96) {
        this.removeAgentScene(a);
        this.agents.splice(i, 1);
        continue;
      }
      if (a.kind === 'fish') {
        if (distP > 72) {
          this.removeAgentScene(a);
          this.agents.splice(i, 1);
          continue;
        }
        this.updateFishLocomotionAndAnim(a, dt, playerPos);
        continue;
      }
      if (a.kind === 'dolphin') {
        if (distP > 96) {
          this.removeAgentScene(a);
          this.agents.splice(i, 1);
          continue;
        }
        this.updateDolphinLocomotionAndAnim(a, dt, playerPos, playerInBoat);
        continue;
      }
      if (a.kind === 'turtle') {
        const homeDist = a.turtle?.homeBeachPos
          ? Math.hypot(a.turtle.homeBeachPos.x - playerPos.x, a.turtle.homeBeachPos.z - playerPos.z)
          : distP;
        if (distP > 110 && homeDist > 110) {
          this.removeAgentScene(a);
          this.agents.splice(i, 1);
          continue;
        }
        this.updateTurtleLocomotionAndAnim(a, dt, playerPos);
        continue;
      }
      if (a.kind === 'bird') {
        if (distP > 112) {
          this.removeAgentScene(a);
          this.agents.splice(i, 1);
          continue;
        }
        this.updateBirdLocomotionAndAnim(a, dt, playerPos, sunElevation);
        continue;
      }

      this.updateLocomotionAndAnim(a, dt, playerPos, isDawnOrDay, isCreative, createItemMeshFn);
      if (a.detonated) {
        this.removeAgentScene(a);
        this.agents.splice(i, 1);
      }
    }

    // 10. Dropped Item Physics, Despawn Timer (~3 min) & Magnetic Pickup (handled in GameEngine)
    this.stepDroppedItems(dt);
  }

  public stepDroppedItems(dt: number): void {
    for (let i = this.droppedItems.length - 1; i >= 0; i--) {
      const d = this.droppedItems[i];
      d.age += dt;
      if (d.age >= DROPPED_ITEM_DESPAWN_SEC) {
        this.scene.remove(d.mesh);
        d.mesh.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
        });
        this.droppedItems.splice(i, 1);
        continue;
      }

      const ITEM_HALF_H = 0.18;
      const ITEM_RADIUS = 0.12;
      const inWater = this.world.isWater(d.pos.x, d.pos.y, d.pos.z);

      d.vel.y -= (inWater ? 4.5 : 18) * dt;
      if (inWater && d.vel.y < -1.4) {
        d.vel.y = -1.4;
      }

      const nx = d.pos.x + d.vel.x * dt;
      const nz = d.pos.z + d.vel.z * dt;
      // Separate-axis horizontal wall check with item radius so thrown items bounce softly off walls
      const checkY = Math.floor(d.pos.y);
      const probeX = nx + (d.vel.x > 0 ? ITEM_RADIUS : d.vel.x < 0 ? -ITEM_RADIUS : 0);
      const wallTopX = this.world.sampleSolidTopY(probeX, checkY, d.pos.z);
      if (wallTopX !== null && wallTopX > d.pos.y + 0.08) {
        d.vel.x *= -0.2;
        if (Math.abs(d.vel.x) < 0.08) d.vel.x = 0;
      } else {
        d.pos.x = nx;
      }
      const probeZ = nz + (d.vel.z > 0 ? ITEM_RADIUS : d.vel.z < 0 ? -ITEM_RADIUS : 0);
      const wallTopZ = this.world.sampleSolidTopY(d.pos.x, checkY, probeZ);
      if (wallTopZ !== null && wallTopZ > d.pos.y + 0.08) {
        d.vel.z *= -0.2;
        if (Math.abs(d.vel.z) < 0.08) d.vel.z = 0;
      } else {
        d.pos.z = nz;
      }

      // Check both current foot cell (for fractional snow layers) and cell below (for full solid blocks)
      const ny = d.pos.y + d.vel.y * dt;
      const footY = ny - ITEM_HALF_H;
      const footCellY = Math.floor(footY);
      const topSame = this.world.sampleSolidTopY(d.pos.x, footCellY, d.pos.z);
      const topBelow = this.world.sampleSolidTopY(d.pos.x, footCellY - 1, d.pos.z);
      let groundTop: number | null = null;
      if (topSame !== null && topSame <= d.pos.y + 0.05) {
        groundTop = topSame;
      }
      if (topBelow !== null && topBelow <= d.pos.y + 0.05 && (groundTop === null || topBelow > groundTop)) {
        groundTop = topBelow;
      }

      let grounded = false;
      if (groundTop !== null && d.vel.y <= 0 && footY <= groundTop + 0.03) {
        d.vel.y = 0;
        d.pos.y = groundTop + ITEM_HALF_H;
        grounded = true;
      } else {
        d.pos.y = Math.max(1.2, ny);
      }

      // Frame-rate independent drag: crisp ground stop, medium water drag, gentle air drag
      const horizDrag = grounded
        ? Math.exp(-14 * dt)
        : inWater
        ? Math.exp(-6 * dt)
        : Math.exp(-1.4 * dt);
      d.vel.x *= horizDrag;
      d.vel.z *= horizDrag;
      if (grounded && d.vel.x * d.vel.x + d.vel.z * d.vel.z < 0.01) {
        d.vel.x = 0;
        d.vel.z = 0;
      }

      // Gentle shrink-out fade in the final 0.6s before 3-minute despawn
      const remainingLife = DROPPED_ITEM_DESPAWN_SEC - d.age;
      if (remainingLife < 0.6) {
        const s = clamp(remainingLife / 0.6, 0.01, 1);
        d.mesh.scale.setScalar(s);
      }

      d.mesh.position.set(d.pos.x, d.pos.y + Math.sin(d.age * 3.2) * 0.08, d.pos.z);
      d.mesh.rotation.y += dt * 1.8;
    }
  }

  private checkPlayerEnclosed(playerPos: THREE.Vector3): boolean {
    const px = Math.floor(playerPos.x);
    const py = Math.floor(playerPos.y);
    const pz = Math.floor(playerPos.z);
    if (this.world.isSkyExposed(px, py + 1, pz)) return false;
    // Small bounded flood-fill horizontally to see if walls surround player
    let wallHits = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let d = 1; d <= 5; d++) {
        if (this.world.isSolid(px + dx * d, py, pz + dz * d) || this.world.isSolid(px + dx * d, py + 1, pz + dz * d)) {
          wallHits++;
          break;
        }
      }
    }
    return wallHits >= 3;
  }

  private updateDirector(
    dt: number,
    playerPos: THREE.Vector3,
    playerLookDir: THREE.Vector3,
    playerHealth: number,
    playerHunger: number,
    sunElevation: number,
    renderScale: number
  ): void {
    const isNight = sunElevation < -0.04;
    const style = computePreferredStyle(this.playerProfile);

    // Pacing aggression adapts to player health/hunger/calm duration & GPU load
    const vitalsFactor = (playerHealth / 20) * 0.5 + (playerHunger / 20) * 0.5;
    const calmBonus = Math.min(0.4, this.directorStats.lastFightAgoSec / 180);
    const targetAgg = clamp(vitalsFactor * 0.65 + calmBonus + (style === 'fighter' ? 0.15 : 0), 0.2, 1.0);
    this.directorStats.aggressionLevel = THREE.MathUtils.lerp(this.directorStats.aggressionLevel, targetAgg, dt * 0.1);

    // Decay sector heat over time
    for (let s = 0; s < 8; s++) {
      this.directorStats.sectorHeat[s] = Math.max(0, this.directorStats.sectorHeat[s] - dt * 0.02);
    }

    // Dynamic moderated hostile budget (Zombies + Skeletons) coupled to GPU renderScale (§10.8)
    const gpuScaleFactor = renderScale < 0.8 ? 0.55 : 1.0;
    const playerSurfY = this.world.getSurfaceY(playerPos.x, playerPos.z);
    const playerUnderground =
      !this.world.isSkyExposed(playerPos.x, playerPos.y + 1.4, playerPos.z) ||
      playerPos.y < playerSurfY - 5;
    const nightCap = computeHostileNightCap(
      this.directorStats.aggressionLevel,
      isNight,
      gpuScaleFactor,
      playerUnderground
    );
    // Even during sunlit daytime on the surface, allow up to 2–3 monsters to lurk inside nearby dark caves
    const caveCap = playerUnderground
      ? nightCap
      : Math.max(nightCap, Math.round(3 * gpuScaleFactor));

    const hostileCount = this.agents.filter((a) => isHostileKind(a.kind) && !a.dead).length;
    let animalAgents = this.agents.filter((a) => a.kind === 'animal' && !a.dead);
    let nearbyAnimals = animalAgents.filter((a) => a.pos.distanceTo(playerPos) < 64).length;
    const fishAgents = this.agents.filter((a) => a.kind === 'fish' && !a.dead);
    const fishCap = Math.round(AI_CONFIG.maxFish * (renderScale < 0.8 ? 0.72 : 1.0));
    const dolphinAgents = this.agents.filter((a) => a.kind === 'dolphin' && !a.dead);
    const dolphinCap = Math.round(AI_CONFIG.maxDolphins * (renderScale < 0.8 ? 0.75 : 1.0));
    const turtleAgents = this.agents.filter((a) => a.kind === 'turtle' && !a.dead);
    const turtleCap = Math.round(AI_CONFIG.maxTurtles * (renderScale < 0.8 ? 0.75 : 1.0));
    const birdAgents = this.agents.filter((a) => a.kind === 'bird' && !a.dead);
    const birdCap = Math.round(AI_CONFIG.maxBirds * (renderScale < 0.8 ? 0.75 : 1.0));
    const wolfAgents = this.agents.filter((a) => a.kind === 'wolf' && !a.dead);

    // Prune unloaded chunks from wildlife/wolf/fish/dolphin/turtle/bird memory so revisiting areas later repopulates cleanly
    for (const cKey of this.populatedWildlifeChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedWildlifeChunks.delete(cKey);
      }
    }
    for (const cKey of this.populatedWolfChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedWolfChunks.delete(cKey);
      }
    }
    for (const cKey of this.populatedFishChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedFishChunks.delete(cKey);
      }
    }
    for (const cKey of this.populatedDolphinChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedDolphinChunks.delete(cKey);
      }
    }
    for (const cKey of this.populatedTurtleChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedTurtleChunks.delete(cKey);
      }
    }
    for (const cKey of this.populatedBirdChunks) {
      if (!this.world.chunks.has(cKey)) {
        this.populatedBirdChunks.delete(cKey);
      }
    }

    // Populate water chunks with swimming fish shoals, ocean dolphin pods & beach sea turtles
    for (const chunk of this.world.chunks.values()) {
      if (!chunk.generated) continue;
      if (!this.populatedFishChunks.has(chunk.key)) {
        this.populatedFishChunks.add(chunk.key);
        if (fishAgents.length < fishCap) {
          const fishSpeciesList: FishSpecies[] = ['cod', 'salmon', 'clownfish', 'pufferfish'];
          const sp = fishSpeciesList[Math.abs(chunk.cx * 7 + chunk.cz * 13) % fishSpeciesList.length];
          let placedInChunk = 0;
          for (let attempt = 0; attempt < 6 && placedInChunk < 2 && fishAgents.length < fishCap; attempt++) {
            const fx = chunk.cx * CHUNK_SIZE + 2 + Math.floor(hash2D(chunk.cx + attempt, chunk.cz, this.world.seed + 8111) * 12);
            const fz = chunk.cz * CHUNK_SIZE + 2 + Math.floor(hash2D(chunk.cx, chunk.cz + attempt, this.world.seed + 8123) * 12);
            const fPos = this.findFishSpawnPos(fx, fz);
            if (fPos) {
              const f = this.spawnFish(sp, fPos);
              fishAgents.push(f);
              placedInChunk++;
            }
          }
        }
      }

      if (!this.populatedDolphinChunks.has(chunk.key)) {
        this.populatedDolphinChunks.add(chunk.key);
        if (dolphinAgents.length < dolphinCap && hash2D(chunk.cx, chunk.cz, this.world.seed + 8443) < 0.52) {
          let placedDolphins = 0;
          for (let attempt = 0; attempt < 5 && placedDolphins < 2 && dolphinAgents.length < dolphinCap; attempt++) {
            const dx = chunk.cx * CHUNK_SIZE + 3 + Math.floor(hash2D(chunk.cx + attempt, chunk.cz, this.world.seed + 8467) * 10);
            const dz = chunk.cz * CHUNK_SIZE + 3 + Math.floor(hash2D(chunk.cx, chunk.cz + attempt, this.world.seed + 8479) * 10);
            const dPos = this.findDolphinSpawnPos(dx, dz);
            if (dPos) {
              const dol = this.spawnDolphin(dPos);
              dolphinAgents.push(dol);
              placedDolphins++;
            }
          }
        }
      }

      if (!this.populatedTurtleChunks.has(chunk.key)) {
        this.populatedTurtleChunks.add(chunk.key);
        if (turtleAgents.length < turtleCap && hash2D(chunk.cx, chunk.cz, this.world.seed + 8713) < 0.58) {
          let placedTurtles = 0;
          for (let attempt = 0; attempt < 7 && placedTurtles < 2 && turtleAgents.length < turtleCap; attempt++) {
            const tx = chunk.cx * CHUNK_SIZE + 2 + Math.floor(hash2D(chunk.cx + attempt, chunk.cz, this.world.seed + 8731) * 12);
            const tz = chunk.cz * CHUNK_SIZE + 2 + Math.floor(hash2D(chunk.cx, chunk.cz + attempt, this.world.seed + 8747) * 12);
            const beachPt = selectBeachTurtleSpawn(this.world, tx, tz, WATER_LEVEL);
            if (beachPt) {
              const tPos = new THREE.Vector3(beachPt.x, beachPt.y, beachPt.z);
              const t = this.spawnTurtle(tPos, false, tPos, placedTurtles === 0 && hash2D(chunk.cx, chunk.cz, this.world.seed + 8761) < 0.45);
              turtleAgents.push(t);
              placedTurtles++;
            }
          }
        }
      }

      if (!this.populatedBirdChunks.has(chunk.key)) {
        this.populatedBirdChunks.add(chunk.key);
        if (birdAgents.length < birdCap && hash2D(chunk.cx, chunk.cz, this.world.seed + 9011) < 0.46) {
          const bx = chunk.cx * CHUNK_SIZE + 4 + Math.floor(hash2D(chunk.cx, chunk.cz, this.world.seed + 9041) * 8);
          const bz = chunk.cz * CHUNK_SIZE + 4 + Math.floor(hash2D(chunk.cx, chunk.cz, this.world.seed + 9067) * 8);
          const jitter = hash2D(chunk.cx, chunk.cz, this.world.seed + 9091);
          const isWaterChunk = this.world.isWater(bx, WATER_LEVEL, bz);
          const sp: BirdSpecies = isWaterChunk ? 'seagull' : 'songbird';
          const pt = selectBirdSpawnPosition(this.world, bx, bz, WATER_LEVEL, sp, jitter);
          if (pt) {
            const b = this.spawnBird(sp, new THREE.Vector3(pt.x, pt.y, pt.z));
            birdAgents.push(b);
          }
        }
      }
    }

    // Populate newly generated/loaded exploration chunks with deterministic wildlife herds
    for (const chunk of this.world.chunks.values()) {
      if (!chunk.generated || this.populatedWildlifeChunks.has(chunk.key)) continue;
      this.populatedWildlifeChunks.add(chunk.key);

      // Avoid doubling up on the initial (0,0) spawn herd right at game start
      const centerX = chunk.cx * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      const centerZ = chunk.cz * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      if (this.simTime < 15 && Math.hypot(centerX, centerZ) < 22) continue;

      if (nearbyAnimals >= 18 || animalAgents.length >= AI_CONFIG.maxAnimals) continue;

      const pick = selectWildlifeChunkSpawnCoords(chunk.cx, chunk.cz, this.world.seed);
      if (!pick.spawn) continue;
      if (getBiomeBlend(pick.wx, pick.wz, this.world.seed) > 0.70) continue;

      const baseY = this.findAnimalSpawnSurfaceY(pick.wx, pick.wz);
      if (baseY === null) continue;

      for (let i = 0; i < pick.count && animalAgents.length < AI_CONFIG.maxAnimals && nearbyAnimals < 18; i++) {
        const ax = pick.wx + (i === 0 ? 0.5 : (Math.random() - 0.5) * 5.0);
        const az = pick.wz + (i === 0 ? 0.5 : (Math.random() - 0.5) * 5.0);
        const ay = this.findAnimalSpawnSurfaceY(ax, az);
        if (ay === null) continue;
        const spawned = this.spawnAnimal(
          pick.species,
          new THREE.Vector3(ax, ay, az),
          i === pick.count - 1 && pick.species !== 'chicken' && Math.random() < 0.35
        );
        animalAgents.push(spawned);
        nearbyAnimals++;
      }
    }

    // Populate Taiga & Birch Forest chunks with wild Wolf packs (2-3 wolves)
    for (const chunk of this.world.chunks.values()) {
      if (!chunk.generated || this.populatedWolfChunks.has(chunk.key)) continue;
      this.populatedWolfChunks.add(chunk.key);
      if (wolfAgents.length >= AI_CONFIG.maxWolves) continue;
      const cxMid = chunk.cx * CHUNK_SIZE + 8;
      const czMid = chunk.cz * CHUNK_SIZE + 8;
      const biome = getBiomeIdAt(cxMid, czMid, this.world.seed);
      if (biome !== 'taiga' && biome !== 'birch_forest') continue;
      if (hash2D(chunk.cx, chunk.cz, this.world.seed + 9377) >= (biome === 'taiga' ? 0.34 : 0.2)) continue;
      const packCount = 2 + (hash2D(chunk.cx + 3, chunk.cz - 2, this.world.seed + 9391) < 0.45 ? 1 : 0);
      for (let k = 0; k < packCount && wolfAgents.length < AI_CONFIG.maxWolves; k++) {
        const wx = cxMid + (k === 0 ? 0.5 : (Math.random() - 0.5) * 6);
        const wz = czMid + (k === 0 ? 0.5 : (Math.random() - 0.5) * 6);
        const sy = this.world.getSurfaceY(wx, wz);
        if (sy <= WATER_LEVEL + 1 || this.world.isWater(wx, sy, wz)) continue;
        const w = this.spawnWolf(new THREE.Vector3(wx, sy, wz), false, false, false);
        wolfAgents.push(w);
      }
    }

    this.spawnCheckTimer -= dt;
    if (this.spawnCheckTimer <= 0) {
      this.spawnCheckTimer =
        isNight || playerUnderground
          ? AI_CONFIG.hostileSpawnIntervalNightSec * (0.85 + Math.random() * 0.3)
          : AI_CONFIG.hostileSpawnIntervalDaySec * 0.65;

      // Spawn Zombie or Skeleton in dark underground caves (day or night) or on the night surface
      const activeCap = Math.max(nightCap, caveCap);
      if (hostileCount < activeCap) {
        let spawnedHostile = false;

        // 1. Dark cave spawning: probe underground caverns whenever underground, during daytime, or ~45% of night ticks
        const tryCaveSpawn = playerUnderground || !isNight || Math.random() < 0.45;
        if (tryCaveSpawn && hostileCount < caveCap) {
          const caveMinDist = 12;
          const caveMaxDist = 36;
          const preferredY = playerUnderground
            ? Math.floor(playerPos.y)
            : Math.max(8, Math.floor(playerSurfY - 22));
          const verticalSpan = playerUnderground ? 24 : 32;

          for (let probe = 0; probe < 14; probe++) {
            const ang = Math.random() * Math.PI * 2;
            const dist = caveMinDist + Math.random() * (caveMaxDist - caveMinDist);
            const bx = Math.floor(playerPos.x + Math.cos(ang) * dist);
            const bz = Math.floor(playerPos.z + Math.sin(ang) * dist);
            const cChunk = this.world.chunks.get(
              chunkKey(Math.floor(bx / CHUNK_SIZE), Math.floor(bz / CHUNK_SIZE))
            );
            if (!cChunk || !cChunk.generated) continue;
            const colSurfY = this.world.getSurfaceY(bx, bz);
            const caveY = findDarkCaveSpawnY(
              this.world,
              bx,
              bz,
              colSurfY,
              preferredY,
              verticalSpan,
              CAVE_SPAWN_MAX_BLOCK_LIGHT
            );
            if (caveY === null) continue;
            const spawnPt = new THREE.Vector3(bx + 0.5, caveY, bz + 0.5);
            const dist3D = spawnPt.distanceTo(playerPos);
            if (dist3D < 11 || dist3D > 42) continue;

            this.spawnRandomHostile(spawnPt);
            const sec = ((Math.round((ang / (Math.PI * 2)) * 8) % 8) + 8) % 8;
            this.directorStats.sectorHeat[sec] += 1.0;
            this.directorStats.totalSpawns++;
            spawnedHostile = true;
            break;
          }
        }

        // 2. Surface night spawning (respects block light so torchlit player bases remain safe)
        if (!spawnedHostile && hostileCount < nightCap) {
          let bestSector = 0;
          let bestScore = Infinity;
          for (let s = 0; s < 8; s++) {
            const ang = (s / 8) * Math.PI * 2;
            const dirX = Math.cos(ang);
            const dirZ = Math.sin(ang);
            const dotFront = dirX * playerLookDir.x + dirZ * playerLookDir.z;
            const fovPenalty = dotFront > 0.35 ? 10 : 0;
            const score = this.directorStats.sectorHeat[s] + fovPenalty + Math.random() * 0.6;
            if (score < bestScore) {
              bestScore = score;
              bestSector = s;
            }
          }
          const ang = (bestSector / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
          const dist =
            AI_CONFIG.zombieSpawnMinDist +
            Math.random() * (AI_CONFIG.zombieSpawnMaxDist - AI_CONFIG.zombieSpawnMinDist);
          const sx = playerPos.x + Math.cos(ang) * dist;
          const sz = playerPos.z + Math.sin(ang) * dist;
          const sy = this.world.getSurfaceY(sx, sz);
          const bx = Math.floor(sx);
          const by = Math.floor(sy);
          const bz = Math.floor(sz);
          const darkEnough = this.world.getBlockLight(bx, by, bz) <= CAVE_SPAWN_MAX_BLOCK_LIGHT + 1;
          // Never spawn underwater; daytime spawns only in shade; torchlit spots stay safe
          if (
            sy > WATER_LEVEL &&
            !this.world.isWater(sx, sy, sz) &&
            darkEnough &&
            (isNight || !this.world.isSkyExposed(sx, sy, sz))
          ) {
            this.spawnRandomHostile(new THREE.Vector3(sx, sy, sz));
            this.directorStats.sectorHeat[bestSector] += 1.0;
            this.directorStats.totalSpawns++;
          }
        }
      }

      // Dynamic local wildlife replenishment around the player's current position
      if (nearbyAnimals < 14) {
        // Recycle the farthest off-range animal if global cap is saturated
        if (animalAgents.length >= AI_CONFIG.maxAnimals) {
          let farthest: AIAgent | null = null;
          let maxD = 56;
          for (const a of animalAgents) {
            const d = a.pos.distanceTo(playerPos);
            if (d > maxD) {
              maxD = d;
              farthest = a;
            }
          }
          if (farthest) {
            this.removeAgentScene(farthest);
            const idx = this.agents.indexOf(farthest);
            if (idx >= 0) this.agents.splice(idx, 1);
            animalAgents = animalAgents.filter((a) => a !== farthest);
          }
        }

        if (animalAgents.length < AI_CONFIG.maxAnimals) {
          for (let attempt = 0; attempt < 5; attempt++) {
            const lookAng = Math.atan2(playerLookDir.z, playerLookDir.x);
            const ang = attempt < 3 ? lookAng + (Math.random() - 0.5) * 2.1 : Math.random() * Math.PI * 2;
            const dist = 20 + Math.random() * 26;
            const ax = playerPos.x + Math.cos(ang) * dist;
            const az = playerPos.z + Math.sin(ang) * dist;
            if (getBiomeBlend(ax, az, this.world.seed) >= 0.68) continue;
            const ay = this.findAnimalSpawnSurfaceY(ax, az);
            if (ay === null) continue;

            const speciesList: AnimalSpecies[] = ['pig', 'cow', 'sheep', 'chicken'];
            const sp = speciesList[Math.floor(Math.random() * speciesList.length)];
            const herdSize = sp === 'chicken' ? 3 : 2;
            for (let k = 0; k < herdSize && animalAgents.length < AI_CONFIG.maxAnimals; k++) {
              const hx = ax + (k === 0 ? 0 : (Math.random() - 0.5) * 4.5);
              const hz = az + (k === 0 ? 0 : (Math.random() - 0.5) * 4.5);
              const hy = this.findAnimalSpawnSurfaceY(hx, hz);
              if (hy !== null) {
                const spawned = this.spawnAnimal(sp, new THREE.Vector3(hx, hy, hz), k === herdSize - 1 && sp !== 'chicken' && Math.random() < 0.3);
                animalAgents.push(spawned);
              }
            }
            break;
          }
        }
      }

      // Replenish nearby coastal gulls & land songbirds as player explores
      const nearbyBirds = birdAgents.filter((b) => b.pos.distanceTo(playerPos) < 62).length;
      if (nearbyBirds < 5 && birdAgents.length < birdCap) {
        this.spawnBirdsNear(playerPos, 2, 2);
      }
    }
  }

  private findAnimalSpawnSurfaceY(wx: number, wz: number): number | null {
    const sy = this.world.getSurfaceY(wx, wz);
    if (sy <= WATER_LEVEL + 1) return null;
    const ground = this.world.getBlock(wx, sy - 1, wz);
    if (ground !== BLOCK_IDS.GRASS_BLOCK && ground !== BLOCK_IDS.DIRT) return null;
    if (this.world.isSolid(wx, sy, wz) || this.world.isSolid(wx, sy + 1, wz)) return null;
    return sy;
  }

  private assignZombiePackRoles(playerPos: THREE.Vector3): void {
    const active = this.agents.filter(
      (a) =>
        (a.kind === 'zombie' || (a.kind === 'skeleton' && a.skeletonWeapon === 'sword')) &&
        !a.dead &&
        (a.detection > 0.35 || a.zombieState === 'Hunt' || a.zombieState === 'Siege' || a.zombieState === 'Attack')
    );
    if (active.length < 3) {
      for (const z of active) z.packRole = 'none';
      return;
    }
    // Auction: closest zombie wins 'binder' (frontal), next 1-2 win 'flanker', rest 'rear' (§9, §10.6)
    active.sort((a, b) => a.pos.distanceTo(playerPos) - b.pos.distanceTo(playerPos));
    active[0].packRole = 'binder';
    active[1].packRole = 'flanker';
    active[2].packRole = 'flanker';
    for (let i = 3; i < active.length; i++) {
      active[i].packRole = 'rear';
    }
  }

  private updatePerception(
    a: AIAgent,
    playerPos: THREE.Vector3,
    isNight: boolean,
    isDawnOrDay: boolean,
    isCreative: boolean,
    rayBudget: number
  ): number {
    const now = this.simTime;
    const hostile = isHostileKind(a.kind);
    const sightRange = (hostile ? AI_CONFIG.zombieSightRange : AI_CONFIG.animalSightRange) * (isNight && a.kind === 'animal' ? 0.55 : 1.0);
    const fovCos = Math.cos(THREE.MathUtils.degToRad((hostile ? AI_CONFIG.zombieFovDeg : AI_CONFIG.animalFovDeg) * 0.5));

    const toPlayer = new THREE.Vector3().subVectors(playerPos, a.pos);
    const dist = toPlayer.length();
    const forward = new THREE.Vector3(Math.sin(a.yaw), 0, Math.cos(a.yaw));
    const dirXZ = toPlayer.clone().setY(0).normalize();
    const inCone = dist < sightRange && (dist < 3.2 || forward.dot(dirXZ) >= fovCos);

    let hasLos = false;
    if (inCone && rayBudget > 0 && !isCreative) {
      rayBudget--;
      const eyeA = a.pos.clone().add(new THREE.Vector3(0, hostile ? 1.5 : 0.7, 0));
      const eyeP = playerPos.clone().add(new THREE.Vector3(0, 1.3, 0));
      hasLos = this.world.hasLineOfSight(eyeA, eyeP);
    }

    // Gradual detection meter for Hostiles + Horde Rally on full lock
    if (hasLos && !isCreative) {
      const rate = 1.0 / THREE.MathUtils.lerp(AI_CONFIG.zombieDetectionCloseSec, AI_CONFIG.zombieDetectionFarSec, clamp(dist / sightRange, 0, 1));
      const prevDet = a.detection;
      a.detection = clamp(a.detection + rate * 0.25, 0, 1);
      a.lastKnownPlayerPos = playerPos.clone();
      a.lastKnownPlayerTime = now;
      a.blackboard.player_sight = { value: playerPos.clone(), confidence: a.detection, timestamp: now, source: 'vision' };
      a.memoryRing.push({ entityId: 0, pos: playerPos.clone(), vel: this.playerEstVel.clone(), confidence: 1.0, time: now });
      if (a.memoryRing.length > 10) a.memoryRing.shift();

      if (a.kind === 'zombie' && prevDet < 0.85 && a.detection >= 0.85) {
        this.rallyNearbyZombies(a, playerPos);
      }

      if (a.kind === 'animal') {
        a.playerFamiliarity = clamp(a.playerFamiliarity + AI_CONFIG.habituationRate * 0.2, 0, 0.75);
      }
    } else {
      a.detection = Math.max(0, a.detection - 0.08);
      if (a.blackboard.player_sight) {
        a.blackboard.player_sight.confidence = Math.max(0, a.blackboard.player_sight.confidence - 0.1);
      }
    }

    // Hearing Sound-Events -> Sound-Node with uncertainty disk (§10.2)
    let bestSoundConf = 0;
    let bestSoundNode: THREE.Vector3 | null = null;
    for (const se of this.soundEvents) {
      if (now - se.timestamp > 2.5) continue;
      const d = a.pos.distanceTo(se.pos);
      const earScale = hostile ? 1.15 : 0.75;
      if (d <= se.radius * earScale) {
        const conf = (1 - d / (se.radius * earScale)) * se.intensity;
        if (conf > bestSoundConf) {
          bestSoundConf = conf;
          const jitterR = Math.min(4.5, d * 0.22);
          const ang = Math.random() * Math.PI * 2;
          bestSoundNode = new THREE.Vector3(se.pos.x + Math.cos(ang) * jitterR, se.pos.y, se.pos.z + Math.sin(ang) * jitterR);
        }
      }
    }
    if (bestSoundNode) {
      a.blackboard.sound_node = { value: bestSoundNode, confidence: bestSoundConf, timestamp: now, source: 'hearing' };
      if (hostile && bestSoundConf > 0.45 && (!a.lastKnownPlayerPos || now - a.lastKnownPlayerTime > 4)) {
        a.lastKnownPlayerPos = bestSoundNode;
        a.lastKnownPlayerTime = now;
      }
    }

    // Scent Trail sampling for Hostiles (§9 & §10.2)
    if (hostile && !hasLos && !isCreative) {
      let freshest: TrailNode | null = null;
      for (let i = this.playerTrail.length - 1; i >= 0; i--) {
        const tn = this.playerTrail[i];
        if (now - tn.timestamp > 20) break;
        if (a.pos.distanceTo(tn.pos) < 12) {
          freshest = tn;
          break;
        }
      }
      if (freshest) {
        a.blackboard.scent_trail = {
          value: freshest.pos.clone(),
          confidence: clamp(1 - (now - freshest.timestamp) / 20, 0.1, 1),
          timestamp: now,
          source: 'scent',
        };
      }
    }

    // Sun exposure check for Undead only (Zombies & Skeletons; Spiders & Creepers do not burn)
    const sunExposed = isUndeadKind(a.kind) && isDawnOrDay && this.world.isSkyExposed(a.pos.x, a.pos.y + 1.5, a.pos.z);
    a.blackboard.sun_exposed = { value: sunExposed, confidence: 1, timestamp: now, source: 'self' };
    a.blackboard.self_hp = { value: a.hp / a.maxHp, confidence: 1, timestamp: now, source: 'self' };
    a.blackboard.has_los = { value: hasLos, confidence: 1, timestamp: now, source: 'vision' };

    return rayBudget;
  }

  private evaluateUtility(
    a: AIAgent,
    playerPos: THREE.Vector3,
    _playerLookDir: THREE.Vector3,
    isNight: boolean,
    isDawnOrDay: boolean,
    isCreative: boolean
  ): void {
    const now = this.simTime;
    const dist = a.pos.distanceTo(playerPos);

    if (a.kind === 'animal') {
      a.hunger = clamp(a.hunger + a.traits.metabolism * 0.015, 0, 1);
      const holdingFood = !isCreative && dist < 10.5 && canFeedAnimalItem(a.species, this.currentHeldItemId);
      const inLove = Boolean(a.loveTimer && a.loveTimer > 0);
      const fleeThreat =
        a.panicUntil > now
          ? 1.0
          : holdingFood || inLove
            ? 0
            : !isCreative && dist < 8.5 * (1 - a.playerFamiliarity * 0.55) * a.traits.timidity + 3.0
              ? 0.65
              : 0;

      // Find herd centroid
      let herdCount = 0;
      const centroid = new THREE.Vector3();
      for (const other of this.agents) {
        if (other.id !== a.id && other.kind === 'animal' && other.species === a.species && !other.dead) {
          if (other.pos.distanceTo(a.pos) < 28) {
            centroid.add(other.pos);
            herdCount++;
          }
        }
      }
      if (herdCount > 0) centroid.divideScalar(herdCount);
      const herdDist = herdCount > 0 ? a.pos.distanceTo(centroid) : 0;

      const scores: Record<string, number> = {
        flee: fleeThreat * a.traits.timidity * 1.45,
        breed: inLove && a.panicUntil <= now ? 1.85 : 0,
        follow_food: holdingFood && a.panicUntil <= now ? 1.55 : 0,
        graze: a.hunger * (isDawnOrDay ? 1.0 : 0.25) * (1 - fleeThreat) * 0.9,
        sleep: (isNight ? 0.95 : 0.05) * (1 - fleeThreat) * 0.88,
        regroup: clamp(herdDist / AI_CONFIG.herdCohesionRadius, 0, 1.2) * a.traits.sociability * (1 - fleeThreat * 0.3),
        wander: 0.28 + a.traits.curiosity * 0.22,
      };

      let bestAct = 'wander';
      let bestScore = -1;
      for (const [act, sc] of Object.entries(scores)) {
        if (sc > bestScore) {
          bestScore = sc;
          bestAct = act;
        }
      }

      const immediateAnimal = bestAct === 'flee' || bestAct === 'breed' || bestAct === 'follow_food';
      if (now >= a.actionCommitUntil || immediateAnimal) {
        if (bestAct !== a.candidateGoal) {
          a.candidateGoal = bestAct;
          a.candidateGoalTime = now;
        } else if (now - a.candidateGoalTime >= AI_CONFIG.goalSwitchHysteresisSec || immediateAnimal) {
          if (a.currentAction !== bestAct) {
            a.currentAction = bestAct;
            a.currentGoal = bestAct;
            a.actionCommitUntil = now + AI_CONFIG.actionMinCommitSec;
            a.htnQueue = [];
          }
        }
      }
      a.sleepPhase = a.currentAction === 'sleep';
      return;
    }

    if (a.kind === 'wolf') {
      let nextAct = 'wander';
      if (a.tamed) {
        if (a.sitting) {
          nextAct = 'sit';
        } else if (a.loveTimer && a.loveTimer > 0) {
          nextAct = 'breed';
        } else {
          const target = a.combatTargetId ? this.agents.find((x) => x.id === a.combatTargetId && !x.dead && x.kind !== 'creeper') : null;
          if (target && target.pos.distanceTo(a.pos) <= 24) {
            nextAct = 'wolf_attack';
          } else {
            a.combatTargetId = null;
            nextAct = dist > 4.2 ? 'wolf_follow' : 'wander';
          }
        }
      } else {
        const provoked = (a.provokedUntil ?? 0) > now && !isCreative;
        if (provoked) {
          nextAct = dist <= AI_CONFIG.zombieAttackRange + 0.35 ? 'attack' : 'chase';
          a.zombieState = nextAct === 'attack' ? 'Attack' : 'Hunt';
        } else if (!isCreative && dist < 10.5 && canTameWolfItem(this.currentHeldItemId)) {
          nextAct = 'follow_food';
          a.zombieState = 'Wander';
        } else {
          nextAct = 'wander';
          a.zombieState = 'Wander';
        }
      }
      if (a.currentAction !== nextAct) {
        a.currentAction = nextAct;
        a.currentGoal = nextAct;
        a.htnQueue = [];
      }
      return;
    }

    // HOSTILE UTILITY (ZOMBIE, SKELETON, SPIDER, CREEPER) (§10.4)
    const sunExposed = Boolean(a.blackboard.sun_exposed?.value);
    const hasLos = Boolean(a.blackboard.has_los?.value);
    const soundConf = a.blackboard.sound_node?.confidence ?? 0;
    const scentConf = a.blackboard.scent_trail?.confidence ?? 0;
    const memAge = now - a.lastKnownPlayerTime;
    const hasRecentMem = a.lastKnownPlayerPos !== null && memAge < AI_CONFIG.zombieSearchDurationSec;

    if (a.kind === 'spider') {
      const sheltered = !this.world.isSkyExposed(a.pos.x, a.pos.y + 0.5, a.pos.z);
      const spiderHostile = isSpiderHostileAt(this.currentSunElevation, a.provokedUntil ?? 0, now, sheltered);
      if (!spiderHostile) {
        a.detection = 0;
        if (a.currentAction !== 'wander') {
          a.currentAction = 'wander';
          a.currentGoal = 'wander';
          a.zombieState = 'Wander';
          a.htnQueue = [];
        }
        return;
      }
    }

    if (sunExposed) {
      a.enclosedTimer = 0;
    }
    if (this.playerEnclosed && !isCreative && (hasLos || hasRecentMem)) {
      a.enclosedTimer += 0.35;
    } else {
      a.enclosedTimer = Math.max(0, a.enclosedTimer - 0.2);
    }

    const isBowSkeleton = a.kind === 'skeleton' && a.skeletonWeapon === 'bow';
    const isCreeper = a.kind === 'creeper';
    const scores: Record<string, number> = isBowSkeleton
      ? {
          seek_shade: sunExposed ? 1.85 : 0,
          kite_back: !isCreative && hasLos && dist < AI_CONFIG.skeletonPreferredRangeMin - 1.5 ? 1.62 : 0,
          shoot_bow:
            !isCreative &&
            hasLos &&
            dist >= AI_CONFIG.skeletonPreferredRangeMin - 1.5 &&
            dist <= AI_CONFIG.skeletonShootRange
              ? 1.58
              : 0,
          chase: !isCreative && (a.detection > 0.35 || hasLos || soundConf > 0.6) ? 1.15 * Math.max(a.detection, soundConf) : 0,
          investigate: !isCreative && (hasRecentMem || soundConf > 0.25 || scentConf > 0.2) ? 0.78 : 0,
          wander: 0.22,
        }
      : {
          seek_shade: sunExposed ? 1.85 : 0,
          siege: !isCreative && a.kind === 'zombie' && a.enclosedTimer >= AI_CONFIG.zombieSiegeDelaySec ? 1.35 : 0,
          attack: !isCreative && !isCreeper && dist <= AI_CONFIG.zombieAttackRange + 0.3 && hasLos ? 1.55 : 0,
          flank: !isCreative && a.kind === 'zombie' && a.packRole === 'flanker' && dist > 6 && (hasLos || hasRecentMem) ? 1.28 : 0,
          chase: !isCreative && (a.detection > 0.35 || hasLos || soundConf > 0.6) ? 1.2 * Math.max(a.detection, soundConf, hasLos ? 0.85 : 0) : 0,
          investigate: !isCreative && (hasRecentMem || soundConf > 0.25 || scentConf > 0.2) ? 0.78 : 0,
          wander: 0.22,
        };

    // Anti-repetition penalty (§10.7)
    for (const k of Object.keys(scores)) {
      const pen = a.tacticPenalty[k] ?? 0;
      if (pen > now) scores[k] *= 0.65;
    }

    let bestAct = 'wander';
    let bestScore = -1;
    for (const [act, sc] of Object.entries(scores)) {
      if (sc > bestScore) {
        bestScore = sc;
        bestAct = act;
      }
    }

    const immediateAct = bestAct === 'seek_shade' || bestAct === 'attack' || bestAct === 'shoot_bow' || bestAct === 'kite_back';
    if (now >= a.actionCommitUntil || immediateAct) {
      if (bestAct !== a.candidateGoal) {
        a.candidateGoal = bestAct;
        a.candidateGoalTime = now;
      } else if (now - a.candidateGoalTime >= AI_CONFIG.goalSwitchHysteresisSec || immediateAct) {
        if (a.currentAction !== bestAct) {
          a.htnQueue = [];
        }
        a.currentAction = bestAct;
        a.currentGoal = bestAct;
        a.actionCommitUntil = now + AI_CONFIG.actionMinCommitSec;
        if (bestAct === 'seek_shade') a.zombieState = sunExposed && a.burning ? 'Burn' : 'Retreat';
        else if (bestAct === 'siege') a.zombieState = 'Siege';
        else if (bestAct === 'attack' || bestAct === 'shoot_bow') a.zombieState = 'Attack';
        else if (bestAct === 'chase' || bestAct === 'flank' || bestAct === 'kite_back') a.zombieState = 'Hunt';
        else if (bestAct === 'investigate') a.zombieState = soundConf > 0.45 ? 'Investigate' : 'Suspicious';
        else a.zombieState = 'Wander';
      }
    }
  }

  private stepHTN(
    a: AIAgent,
    playerPos: THREE.Vector3,
    playerLookDir: THREE.Vector3,
    isDawnOrDay: boolean,
    dt: number,
    onDamagePlayer: (dmg: number, sourcePos: THREE.Vector3) => void,
    onShootArrow?: (origin: THREE.Vector3, dir: THREE.Vector3, speed: number, damage: number, agentId: number) => void
  ): void {
    // Build HTN task list if empty or precondition broken (§10.5)
    if (a.htnQueue.length === 0) {
      a.htnQueue = this.buildHTNPlan(a, playerPos, playerLookDir, isDawnOrDay);
    }
    const task = a.htnQueue[0];
    if (!task) return;
    if (!task.precondition()) {
      a.bowDrawTimer = 0;
      a.htnQueue = this.buildHTNPlan(a, playerPos, playerLookDir, isDawnOrDay);
      return;
    }

    // Execute current HTN task
    if (task.name === 'SitStay') {
      return;
    }

    if (task.name === 'WolfAttackTarget') {
      const target = a.combatTargetId ? this.agents.find((x) => x.id === a.combatTargetId && !x.dead) : null;
      if (!target || target.kind === 'creeper') {
        a.combatTargetId = null;
        a.htnQueue.shift();
        return;
      }
      const distT = a.pos.distanceTo(target.pos);
      if (distT <= 2.15 && a.attackCooldown <= 0) {
        a.attackCooldown = 0.85;
        a.callAnimTimer = 0.25;
        this.audio.playWolfBark(a.pos, true);
        this.damageAgent(target, 4.5, a.pos, false);
        return;
      }
      task.targetPos = target.pos.clone();
    }

    if (task.name === 'AttackPlayer') {
      const dist = a.pos.distanceTo(playerPos);
      const isSwordSkeleton = a.kind === 'skeleton' && a.skeletonWeapon === 'sword';
      if (a.attackWindup > 0) {
        a.attackWindup -= dt;
        if (a.attackWindup <= 0) {
          if (dist <= AI_CONFIG.zombieAttackRange + 0.85) {
            a.attackCooldown = isSwordSkeleton ? 0.9 : a.kind === 'spider' ? 0.85 : AI_CONFIG.zombieAttackCooldownSec;
            a.callAnimTimer = 0.24;
            const dmg = isSwordSkeleton
              ? AI_CONFIG.skeletonSwordDamage
              : a.kind === 'spider'
                ? 2.5
                : 3.5;
            onDamagePlayer(dmg, a.pos);
            if (isHostileKind(a.kind)) {
              this.notifyPlayerCombat(a.id);
            }
            a.tacticPenalty.attack = this.simTime + 2.0;
          } else {
            a.htnQueue.shift();
          }
        }
        return;
      }
      if (dist <= AI_CONFIG.zombieAttackRange + 0.35 && a.attackCooldown <= 0) {
        // Begin visible overhead strike windup telegraph
        a.attackWindup = isSwordSkeleton ? 0.24 : a.kind === 'spider' ? 0.18 : 0.28;
        a.callAnimTimer = 0.32;
        if (a.kind === 'skeleton') {
          this.audio.playSkeletonRattle(a.pos);
        } else if (a.kind === 'spider') {
          this.audio.playSpiderHiss(a.pos);
        } else if (a.kind === 'wolf') {
          this.audio.playWolfBark(a.pos, true);
        } else {
          this.audio.playZombieGrowl(a.pos);
        }
      } else if (dist > AI_CONFIG.zombieAttackRange + 0.55) {
        a.htnQueue.shift(); // Repair plan by dropping attack and moving closer
      }
      return;
    }

    if (task.name === 'ShootArrowAtPlayer') {
      const dist = a.pos.distanceTo(playerPos);
      const hasLos = Boolean(a.blackboard.has_los?.value);
      if (!hasLos || dist > AI_CONFIG.skeletonShootRange + 2.0 || dist < AI_CONFIG.skeletonPreferredRangeMin - 2.0) {
        a.bowDrawTimer = 0;
        a.htnQueue.shift();
        return;
      }
      // Aim directly at player while drawing
      const targetYaw = Math.atan2(playerPos.x - a.pos.x, playerPos.z - a.pos.z);
      let diff = targetYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 8);

      if (a.attackCooldown <= 0) {
        const prevDraw = a.bowDrawTimer;
        a.bowDrawTimer += dt;
        if (prevDraw === 0) {
          this.audio.playBowDraw(a.pos, 'hostiles');
        }
        if (a.bowDrawTimer >= AI_CONFIG.skeletonDrawDurationSec) {
          a.bowDrawTimer = 0;
          a.attackCooldown = AI_CONFIG.skeletonShootCooldownSec * (0.85 + Math.random() * 0.3);
          a.callAnimTimer = 0.25;

          const origin = new THREE.Vector3(a.pos.x, a.pos.y + 1.48, a.pos.z);
          const aimTarget = new THREE.Vector3(
            playerPos.x,
            playerPos.y + 1.12 + dist * 0.048,
            playerPos.z
          );
          const dir = aimTarget.sub(origin).normalize();
          // Fair slight spread so strafing players can dodge
          dir.x += (Math.random() - 0.5) * 0.085;
          dir.y += (Math.random() - 0.5) * 0.045;
          dir.z += (Math.random() - 0.5) * 0.085;
          dir.normalize();

          this.audio.playBowShoot(0.85, origin, 'hostiles');
          this.emitSound(origin, 'bow_shoot', 0.9, a.id);
          onShootArrow?.(origin, dir, 24.0, AI_CONFIG.skeletonArrowDamage, a.id);
        }
      }
      return;
    }

    if (task.name === 'GrazeGrass') {
      a.eatAnimTimer = 0.25;
      if (this.simTime - task.startedAt > 2.4) {
        this.world.markBlockGrazed(a.pos.x, Math.floor(a.pos.y) - 1, a.pos.z);
        a.hunger = Math.max(0, a.hunger - 0.55);
        a.hp = Math.min(a.maxHp, a.hp + 2);
        a.htnQueue.shift();
      }
      return;
    }

    if (task.name === 'RestSleep') {
      // Remain resting until night ends or panic wakes animal
      if (this.simTime - task.startedAt > 6.0) a.htnQueue.shift();
      return;
    }

    if (task.targetPos) {
      const distGoal = Math.hypot(task.targetPos.x - a.pos.x, task.targetPos.z - a.pos.z);
      const goalMoved = a.lastPathGoal ? a.lastPathGoal.distanceTo(task.targetPos) > AI_CONFIG.replanMoveThreshold : true;
      const needReplan = a.path.length === 0 || goalMoved || a.lastPathWorldVer !== this.world.worldVersion || a.stuckTimer > AI_CONFIG.replanStuckSec;

      if (needReplan) {
        a.lastPathGoal = task.targetPos.clone();
        a.lastPathWorldVer = this.world.worldVersion;
        a.stuckTimer = 0;
        const hostile = isHostileKind(a.kind);
        this.pathServer.requestPath({
          agentId: a.id,
          start: a.pos.clone(),
          goal: task.targetPos.clone(),
          allowDig: false,
          allowTwoBlockDrop: hostile,
          dangerMap: a.dangerMap,
          priority: hostile ? (a.zombieState === 'Hunt' || a.zombieState === 'Siege' ? 10 : 5) : (a.currentAction === 'flee' ? 9 : 3),
          callback: (path) => {
            if (path && path.length > 0) {
              a.path = path;
              a.pathIndex = 0;
            }
          },
        });
      }

      if (distGoal < 1.35) {
        a.htnQueue.shift();
      }
    }
    void dt;
  }

  private buildHTNPlan(a: AIAgent, playerPos: THREE.Vector3, playerLookDir: THREE.Vector3, _isDawnOrDay: boolean): HTNTask[] {
    const now = this.simTime;
    if (a.kind === 'animal') {
      if (a.currentAction === 'breed') {
        let mate: AIAgent | null = null;
        let bestD = 16;
        for (const other of this.agents) {
          if (other.id !== a.id && other.kind === 'animal' && other.species === a.species && !other.dead && !other.isBaby && (other.loveTimer ?? 0) > 0) {
            const d = other.pos.distanceTo(a.pos);
            if (d < bestD) {
              bestD = d;
              mate = other;
            }
          }
        }
        if (mate) {
          return [{ name: 'SeekMate', targetPos: mate.pos.clone(), precondition: () => (a.loveTimer ?? 0) > 0, startedAt: now }];
        }
      }
      if (a.currentAction === 'follow_food') {
        const toP = new THREE.Vector3().subVectors(playerPos, a.pos).setY(0);
        const d = toP.length();
        const stopPt = d > 2.4 ? playerPos.clone().addScaledVector(toP.normalize(), -2.0) : a.pos.clone();
        stopPt.y = this.world.getSurfaceY(stopPt.x, stopPt.z);
        return [{ name: 'FollowFood', targetPos: stopPt, precondition: () => canFeedAnimalItem(a.species, this.currentHeldItemId), startedAt: now }];
      }
      if (a.currentAction === 'flee') {
        const away = new THREE.Vector3().subVectors(a.pos, playerPos).setY(0);
        if (away.lengthSq() < 0.01) away.set(1, 0, 0);
        away.normalize();
        const fleeTarget = a.pos.clone().addScaledVector(away, 14);
        fleeTarget.y = this.world.getSurfaceY(fleeTarget.x, fleeTarget.z);
        return [{ name: 'FleeMove', targetPos: fleeTarget, precondition: () => a.panicUntil > this.simTime || a.pos.distanceTo(playerPos) < 12, startedAt: now }];
      }
      if (a.currentAction === 'graze') {
        const gx = Math.floor(a.pos.x + (Math.random() - 0.5) * 10);
        const gz = Math.floor(a.pos.z + (Math.random() - 0.5) * 10);
        const gy = this.world.getSurfaceY(gx, gz);
        return [
          { name: 'WalkToGrass', targetPos: new THREE.Vector3(gx + 0.5, gy, gz + 0.5), precondition: () => true, startedAt: now },
          { name: 'GrazeGrass', precondition: () => this.world.getBlock(a.pos.x, Math.floor(a.pos.y) - 1, a.pos.z) === BLOCK_IDS.GRASS_BLOCK, startedAt: now },
        ];
      }
      if (a.currentAction === 'sleep') {
        // Chickens roost on elevated ground in evening/night
        if (a.species === 'chicken') {
          let bestPos = a.pos.clone();
          let bestY = a.pos.y;
          for (let k = 0; k < 6; k++) {
            const rx = Math.floor(a.pos.x + (Math.random() - 0.5) * 12);
            const rz = Math.floor(a.pos.z + (Math.random() - 0.5) * 12);
            const ry = this.world.getSurfaceY(rx, rz);
            if (ry > bestY) {
              bestY = ry;
              bestPos = new THREE.Vector3(rx + 0.5, ry, rz + 0.5);
            }
          }
          return [
            { name: 'MoveToRoost', targetPos: bestPos, precondition: () => true, startedAt: now },
            { name: 'RestSleep', precondition: () => a.sleepPhase, startedAt: now },
          ];
        }
        return [{ name: 'RestSleep', precondition: () => a.sleepPhase, startedAt: now }];
      }
      if (a.currentAction === 'regroup') {
        // Baby follows nearest adult; chicken follows oldest surviving chicken
        let target: AIAgent | null = null;
        let bestMetric = a.species === 'chicken' ? -1 : Infinity;
        for (const other of this.agents) {
          if (other.id !== a.id && other.kind === 'animal' && other.species === a.species && !other.dead && !other.isBaby) {
            if (a.species === 'chicken' && !a.isBaby) {
              if (other.age > bestMetric) {
                bestMetric = other.age;
                target = other;
              }
            } else {
              const d = other.pos.distanceTo(a.pos);
              if (d < bestMetric) {
                bestMetric = d;
                target = other;
              }
            }
          }
        }
        if (target) {
          return [{ name: 'FollowKin', targetPos: target.pos.clone(), precondition: () => true, startedAt: now }];
        }
      }
      const wx = Math.floor(a.pos.x + (Math.random() - 0.5) * 14);
      const wz = Math.floor(a.pos.z + (Math.random() - 0.5) * 14);
      return [{ name: 'WanderMove', targetPos: new THREE.Vector3(wx + 0.5, this.world.getSurfaceY(wx, wz), wz + 0.5), precondition: () => true, startedAt: now }];
    }

    if (a.kind === 'wolf') {
      if (a.currentAction === 'sit') {
        return [{ name: 'SitStay', precondition: () => Boolean(a.tamed && a.sitting), startedAt: now }];
      }
      if (a.currentAction === 'breed') {
        let mate: AIAgent | null = null;
        let bestD = 16;
        for (const other of this.agents) {
          if (other.id !== a.id && other.kind === 'wolf' && other.tamed && !other.dead && !other.isBaby && (other.loveTimer ?? 0) > 0) {
            const d = other.pos.distanceTo(a.pos);
            if (d < bestD) {
              bestD = d;
              mate = other;
            }
          }
        }
        if (mate) {
          return [{ name: 'SeekMate', targetPos: mate.pos.clone(), precondition: () => (a.loveTimer ?? 0) > 0, startedAt: now }];
        }
      }
      if (a.currentAction === 'wolf_attack') {
        const target = a.combatTargetId ? this.agents.find((x) => x.id === a.combatTargetId && !x.dead) : null;
        if (target) {
          return [{ name: 'WolfAttackTarget', targetPos: target.pos.clone(), precondition: () => !target.dead, startedAt: now }];
        }
      }
      if (a.currentAction === 'wolf_follow') {
        const offAng = (a.id % 5) * 1.1;
        const followPt = new THREE.Vector3(playerPos.x + Math.cos(offAng) * 2.4, playerPos.y, playerPos.z + Math.sin(offAng) * 2.4);
        followPt.y = this.world.getSurfaceY(followPt.x, followPt.z);
        return [{ name: 'FollowOwner', targetPos: followPt, precondition: () => Boolean(a.tamed && !a.sitting), startedAt: now }];
      }
      if (a.currentAction === 'follow_food') {
        const toP = new THREE.Vector3().subVectors(playerPos, a.pos).setY(0);
        const stopPt = toP.length() > 2.5 ? playerPos.clone().addScaledVector(toP.normalize(), -2.2) : a.pos.clone();
        stopPt.y = this.world.getSurfaceY(stopPt.x, stopPt.z);
        return [{ name: 'FollowFood', targetPos: stopPt, precondition: () => canTameWolfItem(this.currentHeldItemId), startedAt: now }];
      }
      if (a.currentAction === 'attack') {
        return [{ name: 'AttackPlayer', precondition: () => a.pos.distanceTo(playerPos) <= AI_CONFIG.zombieAttackRange + 0.6, startedAt: now }];
      }
      if (a.currentAction === 'chase') {
        return [{ name: 'CloseToPlayer', targetPos: playerPos.clone(), precondition: () => (a.provokedUntil ?? 0) > this.simTime, startedAt: now }];
      }
      const wx = Math.floor(a.pos.x + (Math.random() - 0.5) * 14);
      const wz = Math.floor(a.pos.z + (Math.random() - 0.5) * 14);
      return [{ name: 'WanderMove', targetPos: new THREE.Vector3(wx + 0.5, this.world.getSurfaceY(wx, wz), wz + 0.5), precondition: () => true, startedAt: now }];
    }

    // HOSTILE HTN PLANS (ZOMBIE & SKELETON) (§10.5)
    if (a.currentAction === 'seek_shade') {
      const shadePos = this.findNearestShade(a.pos);
      if (shadePos) {
        return [{ name: 'MoveToShade', targetPos: shadePos, precondition: () => true, startedAt: now }];
      }
    }
    if (a.currentAction === 'shoot_bow') {
      return [
        {
          name: 'ShootArrowAtPlayer',
          precondition: () =>
            Boolean(a.blackboard.has_los?.value) &&
            a.pos.distanceTo(playerPos) <= AI_CONFIG.skeletonShootRange + 2.0,
          startedAt: now,
        },
      ];
    }
    if (a.currentAction === 'kite_back') {
      const away = new THREE.Vector3().subVectors(a.pos, playerPos).setY(0);
      if (away.lengthSq() < 0.01) away.set(1, 0, 0);
      away.normalize();
      const perp = new THREE.Vector3(-away.z, 0, away.x).multiplyScalar((a.id % 2 === 0 ? 1 : -1) * 3.0);
      const kitePt = a.pos.clone().addScaledVector(away, 7.5).add(perp);
      kitePt.y = this.world.getSurfaceY(kitePt.x, kitePt.z);
      return [
        {
          name: 'KiteBack',
          targetPos: kitePt,
          precondition: () => a.pos.distanceTo(playerPos) < AI_CONFIG.skeletonPreferredRangeMin + 1.5,
          startedAt: now,
        },
      ];
    }
    if (a.currentAction === 'attack') {
      return [{ name: 'AttackPlayer', precondition: () => a.pos.distanceTo(playerPos) <= AI_CONFIG.zombieAttackRange + 0.6, startedAt: now }];
    }
    if (a.currentAction === 'siege') {
      // Find weakest nearby wall block toward player
      const dir = new THREE.Vector3().subVectors(playerPos, a.pos).setY(0).normalize();
      const target = playerPos.clone().addScaledVector(dir, -1.5);
      return [
        { name: 'SiegeApproach', targetPos: target, precondition: () => true, startedAt: now },
        { name: 'AttackPlayer', precondition: () => a.pos.distanceTo(playerPos) <= AI_CONFIG.zombieAttackRange + 0.6, startedAt: now },
      ];
    }
    if (a.currentAction === 'flank') {
      const dist = a.pos.distanceTo(playerPos);
      const lead = clamp(dist * 0.22, 0, 3.2);
      const predPlayer = playerPos.clone().addScaledVector(this.playerEstVel, lead);
      const perp = new THREE.Vector3(-playerLookDir.z, 0, playerLookDir.x).normalize();
      const sideSign = a.id % 2 === 0 ? 1 : -1;
      const flankPt = predPlayer.clone().addScaledVector(perp, sideSign * 6.0).addScaledVector(playerLookDir, -3.2);
      flankPt.y = this.world.getSurfaceY(flankPt.x, flankPt.z);
      return [
        { name: 'FlankApproach', targetPos: flankPt, precondition: () => true, startedAt: now },
        { name: 'CloseToPlayer', targetPos: predPlayer, precondition: () => true, startedAt: now },
      ];
    }
    if (a.currentAction === 'chase') {
      const dist = a.pos.distanceTo(playerPos);
      const lead = clamp(dist * 0.24, 0, 3.5);
      const interceptPos = playerPos.clone().addScaledVector(this.playerEstVel, lead);
      interceptPos.y = this.world.getSurfaceY(interceptPos.x, interceptPos.z);
      return [
        { name: 'CloseToPlayer', targetPos: interceptPos, precondition: () => true, startedAt: now },
        { name: 'AttackPlayer', precondition: () => a.pos.distanceTo(playerPos) <= AI_CONFIG.zombieAttackRange + 0.6, startedAt: now },
      ];
    }
    if (a.currentAction === 'investigate') {
      const target = a.lastKnownPlayerPos?.clone() ?? (a.blackboard.scent_trail?.value as THREE.Vector3 | undefined)?.clone() ?? playerPos.clone();
      // Ambush: if suspicious at >20 blocks without sight, steer behind player's facing direction (§9)
      if (!a.blackboard.has_los?.value && a.pos.distanceTo(playerPos) > 20) {
        target.addScaledVector(playerLookDir, -6.0);
      }
      return [{ name: 'InvestigateNode', targetPos: target, precondition: () => true, startedAt: now }];
    }

    const wx = Math.floor(a.pos.x + (Math.random() - 0.5) * 18);
    const wz = Math.floor(a.pos.z + (Math.random() - 0.5) * 18);
    return [{ name: 'WanderMove', targetPos: new THREE.Vector3(wx + 0.5, this.world.getSurfaceY(wx, wz), wz + 0.5), precondition: () => true, startedAt: now }];
  }

  private findNearestShade(origin: THREE.Vector3): THREE.Vector3 | null {
    const ox = Math.floor(origin.x);
    const oz = Math.floor(origin.z);
    for (let r = 2; r <= 18; r += 2) {
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        const tx = Math.round(ox + Math.cos(ang) * r);
        const tz = Math.round(oz + Math.sin(ang) * r);
        const ty = this.world.getSurfaceY(tx, tz);
        // Check under tree canopy or cave overhang
        for (let y = ty; y < ty + 6; y++) {
          if (!this.world.isSkyExposed(tx, y, tz) && !this.world.isSolid(tx, y, tz) && !this.world.isSolid(tx, y + 1, tz) && this.world.isSolid(tx, y - 1, tz)) {
            return new THREE.Vector3(tx + 0.5, y, tz + 0.5);
          }
        }
      }
    }
    return null;
  }

  private stepBreedingAndGrowth(a: AIAgent, dt: number): void {
    if (a.breedCooldown && a.breedCooldown > 0) {
      a.breedCooldown = Math.max(0, a.breedCooldown - dt);
    }

    // Baby-to-adult growth for animals & tamed wolves
    if (a.isBaby && (a.kind === 'animal' || a.kind === 'wolf')) {
      a.growthTimer = (a.growthTimer ?? AI_CONFIG.babyGrowthDurationSec) - dt;
      if (a.growthTimer <= 0) {
        a.isBaby = false;
        a.growthTimer = 0;
        const oldRoot = a.rig.root;
        this.scene.remove(oldRoot);
        oldRoot.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) (obj as THREE.Mesh).geometry.dispose();
        });
        if (oldRoot.userData?.ownsMaterials) {
          for (const m of a.rig.materials) m.dispose();
        }
        a.rig =
          a.kind === 'wolf'
            ? createWolfRig(false, Boolean(a.tamed))
            : createAnimalRig(a.species as AnimalSpecies, false);
        a.rig.root.position.copy(a.pos);
        a.rig.root.rotation.y = a.yaw;
        this.scene.add(a.rig.root);
        this.particles.spawnHearts(a.pos.x, a.pos.y + 0.9, a.pos.z, 4);
      }
    }

    // Love mode heart emission & baby spawning
    if (a.loveTimer && a.loveTimer > 0) {
      a.loveTimer = Math.max(0, a.loveTimer - dt);
      if (this.simTime - (a.lastHeartEmit ?? 0) > 0.75) {
        a.lastHeartEmit = this.simTime;
        this.particles.spawnHearts(a.pos.x, a.pos.y + 0.95, a.pos.z, 2);
      }
      // Look for compatible partner within 2.3m
      for (const other of this.agents) {
        if (other.id <= a.id || other.dead || other.isBaby) continue;
        if (other.kind !== a.kind || other.species !== a.species) continue;
        if (a.kind === 'wolf' && (!a.tamed || !other.tamed)) continue;
        if (!(other.loveTimer && other.loveTimer > 0)) continue;
        if (a.pos.distanceTo(other.pos) <= 2.35) {
          const mid = a.pos.clone().add(other.pos).multiplyScalar(0.5);
          mid.y = this.world.getSurfaceY(mid.x, mid.z);
          if (a.kind === 'wolf') {
            this.spawnWolf(mid, true, true, false);
          } else {
            this.spawnAnimal(a.species as AnimalSpecies, mid, true);
          }
          a.loveTimer = 0;
          other.loveTimer = 0;
          a.breedCooldown = AI_CONFIG.animalBreedCooldownSec;
          other.breedCooldown = AI_CONFIG.animalBreedCooldownSec;
          this.particles.spawnHearts(mid.x, mid.y + 0.85, mid.z, 8);
          this.audio.playHeartChime(mid);
          this.onBabyBorn?.(a.species);
          break;
        }
      }
    }
  }

  private updateLocomotionAndAnim(
    a: AIAgent,
    dt: number,
    playerPos: THREE.Vector3,
    isDawnOrDay: boolean,
    isCreative: boolean,
    _createItemMeshFn: (itemId: string) => THREE.Group
  ): void {
    a.age += dt;
    a.attackCooldown = Math.max(0, a.attackCooldown - dt);
    a.lungeCooldown = Math.max(0, a.lungeCooldown - dt);
    a.hitFlashTimer = Math.max(0, a.hitFlashTimer - dt);
    a.callAnimTimer = Math.max(0, a.callAnimTimer - dt);
    a.eatAnimTimer = Math.max(0, a.eatAnimTimer - dt);

    if (a.kind === 'animal' || a.kind === 'wolf') {
      this.stepBreedingAndGrowth(a, dt);
    }

    // Periodic ambient vocalization (Creepers are completely silent until fuse!)
    if (a.kind !== 'creeper' && this.simTime >= a.nextCallTime && !a.sleepPhase) {
      a.nextCallTime = this.simTime + (a.kind === 'animal' || a.kind === 'wolf' ? 8 + Math.random() * 14 : 6 + Math.random() * 11);
      a.callAnimTimer = 0.4;
      if (a.pos.distanceTo(playerPos) < 30) {
        if (a.kind === 'animal') this.audio.playAnimalSound(a.species as AnimalSpecies, a.pos, a.panicUntil > this.simTime);
        else if (a.kind === 'wolf') this.audio.playWolfBark(a.pos, !a.tamed && (a.provokedUntil ?? 0) > this.simTime);
        else if (a.kind === 'spider') this.audio.playSpiderHiss(a.pos);
        else if (a.kind === 'skeleton') this.audio.playSkeletonRattle(a.pos);
        else this.audio.playZombieGrowl(a.pos);
      }
    }

    // Chicken egg laying in sheltered/dim spots (§8)
    if (a.species === 'chicken' && !a.isBaby) {
      a.eggTimer -= dt;
      if (a.eggTimer <= 0) {
        a.eggTimer = 85 + Math.random() * 90;
        if (!this.world.isSkyExposed(a.pos.x, a.pos.y, a.pos.z) || Math.random() < 0.35) {
          this.spawnDroppedItem('egg', 1, a.pos.clone().add(new THREE.Vector3(0, 0.3, 0)), _createItemMeshFn('egg'), false);
        }
      }
    }

    // Undead (Zombie & Skeleton only) Sunlight Burning (§9)
    if (isUndeadKind(a.kind)) {
      const sunExposed = isDawnOrDay && this.world.isSkyExposed(a.pos.x, a.pos.y + 1.5, a.pos.z);
      a.burning = sunExposed;
      if (sunExposed) {
        a.hp -= 2.4 * dt;
        if (Math.random() < dt * 10) {
          this.particles.spawn(
            a.pos.x + (Math.random() - 0.5) * 0.5,
            a.pos.y + 0.8 + Math.random() * 1.1,
            a.pos.z + (Math.random() - 0.5) * 0.5,
            (Math.random() - 0.5) * 0.6,
            2.2,
            (Math.random() - 0.5) * 0.6,
            new THREE.Color(1.0, 0.45, 0.08),
            0.22,
            0.45,
            -0.25
          );
          if (Math.random() < 0.3) this.audio.playFireCrackle(a.pos);
        }
        if (a.hp <= 0) {
          a.dead = true;
          agentDeathCleanupCheck: {
            a.deathTimer = 0.45;
            break agentDeathCleanupCheck;
          }
          return;
        }
      }
    } else {
      a.burning = false;
    }

    const distToPlayer = a.pos.distanceTo(playerPos);

    // Tamed wolf companion teleport when owner gets far away
    if (a.kind === 'wolf' && a.tamed && !a.sitting && distToPlayer > AI_CONFIG.wolfTeleportDist) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const ang = (attempt / 8) * Math.PI * 2;
        const tx = Math.floor(playerPos.x + Math.cos(ang) * 2.5) + 0.5;
        const tz = Math.floor(playerPos.z + Math.sin(ang) * 2.5) + 0.5;
        const ty = this.world.getSurfaceY(tx, tz);
        if (ty > WATER_LEVEL && !this.world.isWater(tx, ty, tz) && !this.world.isSolid(tx, ty, tz)) {
          a.pos.set(tx, ty, tz);
          a.vel.set(0, 0, 0);
          a.path = [];
          break;
        }
      }
    }

    // Creeper Fuse State Machine (hiss -> swell & white strobe -> explode)
    if (a.kind === 'creeper') {
      const hasLos = Boolean(a.blackboard.has_los?.value);
      if (!isCreative && distToPlayer <= AI_CONFIG.creeperTriggerDist && (hasLos || distToPlayer <= 2.4)) {
        a.ignited = true;
      } else if (a.ignited && (isCreative || distToPlayer > AI_CONFIG.creeperCancelDist)) {
        a.ignited = false;
        a.fuseTimer = 0;
        a.fuseSoundPlayed = false;
      }
      if (a.ignited) {
        if (!a.fuseSoundPlayed) {
          a.fuseSoundPlayed = true;
          this.audio.playCreeperFuse(a.pos);
        }
        a.fuseTimer = (a.fuseTimer ?? 0) + dt;
        if (a.fuseTimer >= AI_CONFIG.creeperFuseSec) {
          a.detonated = true;
          a.dead = true;
          this.onCreeperExplode?.(a.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), AI_CONFIG.creeperExplosionRadius, a.id);
          return;
        }
      } else {
        a.fuseTimer = Math.max(0, (a.fuseTimer ?? 0) - dt * 2.0);
      }
    }

    // Follow path waypoints
    let desiredVx = 0;
    let desiredVz = 0;
    let moveSpeed = 0;
    const zombieHasLos = Boolean(a.blackboard.has_los?.value);
    const isLunging =
      (a.kind === 'zombie' || a.kind === 'spider') &&
      (a.zombieState === 'Hunt' || a.zombieState === 'Attack') &&
      zombieHasLos &&
      distToPlayer > 2.2 &&
      distToPlayer < (a.kind === 'spider' ? 6.2 : 8.8);

    // Agile lunge hop toward player (Zombies & Spiders)
    if (isLunging && a.onGround && a.lungeCooldown <= 0 && distToPlayer < 6.0) {
      a.lungeCooldown = a.kind === 'spider' ? 2.0 + Math.random() * 1.1 : 2.6 + Math.random() * 1.4;
      a.vel.y = a.kind === 'spider' ? 5.2 : 4.6;
      a.onGround = false;
      a.callAnimTimer = 0.25;
      if (a.kind === 'spider') this.audio.playSpiderHiss(a.pos);
      else this.audio.playZombieGrowl(a.pos);
    }

    const isShootingBow = a.kind === 'skeleton' && a.htnQueue[0]?.name === 'ShootArrowAtPlayer';
    const isSittingWolf = a.kind === 'wolf' && Boolean(a.tamed && a.sitting);
    const isIgnitedCreeper = a.kind === 'creeper' && Boolean(a.ignited);

    if (
      !a.sleepPhase &&
      !isShootingBow &&
      !isSittingWolf &&
      !isIgnitedCreeper &&
      a.htnQueue[0]?.name !== 'GrazeGrass' &&
      a.path.length > 0 &&
      a.pathIndex < a.path.length
    ) {
      const wp = a.path[a.pathIndex];
      const dx = wp.x - a.pos.x;
      const dz = wp.z - a.pos.z;
      const distWp = Math.hypot(dx, dz);
      if (distWp < 0.65 && a.pathIndex < a.path.length - 1) {
        a.pathIndex++;
      } else if (distWp > 0.15) {
        if (a.kind === 'skeleton') {
          moveSpeed =
            a.skeletonWeapon === 'sword' && (a.zombieState === 'Hunt' || a.zombieState === 'Attack' || a.zombieState === 'Burn')
              ? 3.85
              : a.zombieState === 'Hunt' || a.zombieState === 'Burn' || a.zombieState === 'Retreat'
              ? 2.95
              : 1.75;
        } else if (a.kind === 'zombie') {
          moveSpeed = isLunging
            ? 4.35
            : a.zombieState === 'Hunt' || a.zombieState === 'Siege' || a.zombieState === 'Burn'
            ? 3.45
            : 1.75;
        } else if (a.kind === 'spider') {
          moveSpeed = isLunging ? 4.8 : a.zombieState === 'Hunt' || a.zombieState === 'Attack' ? 4.1 : 2.1;
        } else if (a.kind === 'creeper') {
          moveSpeed = a.zombieState === 'Hunt' ? 3.1 : 1.55;
        } else if (a.kind === 'wolf') {
          moveSpeed =
            a.currentAction === 'wolf_attack' || a.currentAction === 'chase'
              ? 4.55
              : a.currentAction === 'wolf_follow'
                ? 4.15
                : a.currentAction === 'breed' || a.currentAction === 'follow_food'
                  ? 2.6
                  : 1.85;
        } else {
          moveSpeed =
            a.currentAction === 'flee'
              ? 4.6
              : a.currentAction === 'breed' || a.currentAction === 'follow_food'
                ? 2.35
                : 1.65;
        }
        desiredVx = (dx / distWp) * moveSpeed;
        desiredVz = (dz / distWp) * moveSpeed;
      }
    }

    // Subtle lateral strafe while bow skeleton holds aim so it feels tactical
    if (isShootingBow && a.bowDrawTimer > 0) {
      const side = a.id % 2 === 0 ? 1 : -1;
      desiredVx += -Math.cos(a.yaw) * side * 0.95;
      desiredVz += Math.sin(a.yaw) * side * 0.95;
    }

    // Hostile post-hit strafe dodge (§9)
    if (a.strafeTimer > 0) {
      a.strafeTimer -= dt;
      const perpX = -Math.cos(a.yaw) * a.strafeDir * 2.8;
      const perpZ = Math.sin(a.yaw) * a.strafeDir * 2.8;
      desiredVx += perpX;
      desiredVz += perpZ;
    }

    // Boids Separation & Alignment for Animals (§10.6)
    if (a.kind === 'animal') {
      for (const other of this.agents) {
        if (other.id === a.id || other.dead) continue;
        const dx = a.pos.x - other.pos.x;
        const dz = a.pos.z - other.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01 && d < AI_CONFIG.herdSeparationRadius) {
          const push = (1 - d / AI_CONFIG.herdSeparationRadius) * 2.4;
          desiredVx += (dx / d) * push;
          desiredVz += (dz / d) * push;
        }
      }
    }

    // Stuck detection (Zombies and Skeletons do NOT destroy or place blocks)
    if (moveSpeed > 0.2) {
      if (a.pos.distanceTo(a.lastProgressPos) > 0.35) {
        a.lastProgressPos.copy(a.pos);
        a.stuckTimer = 0;
      } else {
        a.stuckTimer += dt;
      }
    } else {
      a.stuckTimer = 0;
    }

    // Detect water immersion & exact water surface elevation
    const feetInWater = this.world.isWater(a.pos.x, a.pos.y + 0.08, a.pos.z);
    const chestInWater = this.world.isWater(a.pos.x, a.pos.y + 0.42, a.pos.z);
    const inWater = feetInWater || chestInWater;
    let waterSurfaceY = WATER_LEVEL + 0.88;
    if (inWater) {
      a.sleepPhase = false;
      let wy = Math.floor(a.pos.y + 0.42);
      while (wy < CHUNK_HEIGHT - 2 && this.world.isWater(a.pos.x, wy + 1, a.pos.z)) {
        wy++;
      }
      waterSurfaceY = wy + 0.88;

      // Active swimming steering when in water so animals never splash idly in place
      const hasDesiredDir = Math.hypot(desiredVx, desiredVz) > 0.25;
      const isPanicked = a.panicUntil > this.simTime || a.currentAction === 'flee';
      const targetSwimSpeed = isPanicked ? 3.25 : a.kind === 'animal' ? 1.95 : 2.15;

      if (!hasDesiredDir) {
        if (isPanicked) {
          const awayX = a.pos.x - playerPos.x;
          const awayZ = a.pos.z - playerPos.z;
          const awayLen = Math.hypot(awayX, awayZ);
          if (awayLen > 0.05) {
            desiredVx = (awayX / awayLen) * targetSwimSpeed;
            desiredVz = (awayZ / awayLen) * targetSwimSpeed;
            a.swimHeading = Math.atan2(desiredVx, desiredVz);
          }
        } else {
          // Look for nearby dry shore within 9 blocks first, otherwise cruise along swimHeading
          a.swimTurnTimer = (a.swimTurnTimer ?? 0) - dt;
          if (a.swimHeading === undefined || a.swimTurnTimer <= 0) {
            let bestShoreDir: [number, number] | null = null;
            let bestShoreDist = Infinity;
            const bx0 = Math.floor(a.pos.x);
            const bz0 = Math.floor(a.pos.z);
            for (let r = 2; r <= 9; r += 2) {
              for (let s = 0; s < 8; s++) {
                const ang = (s * Math.PI) / 4;
                const sx = bx0 + Math.round(Math.cos(ang) * r);
                const sz = bz0 + Math.round(Math.sin(ang) * r);
                const sy = Math.floor(waterSurfaceY);
                const dryBank =
                  !this.world.isWater(sx, sy, sz) &&
                  (this.world.isSolid(sx, sy - 1, sz) || this.world.isSolid(sx, sy, sz)) &&
                  !this.world.isSolid(sx, sy + 1, sz) &&
                  !this.world.isSolid(sx, sy + 2, sz);
                if (dryBank && r < bestShoreDist) {
                  bestShoreDist = r;
                  bestShoreDir = [sx + 0.5 - a.pos.x, sz + 0.5 - a.pos.z];
                }
              }
              if (bestShoreDir) break;
            }
            if (bestShoreDir) {
              a.swimHeading = Math.atan2(bestShoreDir[0], bestShoreDir[1]);
              a.swimTurnTimer = 1.8;
            } else {
              a.swimHeading =
                a.swimHeading !== undefined
                  ? a.swimHeading + (Math.random() - 0.5) * 1.4
                  : Math.random() * Math.PI * 2;
              a.swimTurnTimer = 2.6 + Math.random() * 2.2;
            }
          }
          // Steer smoothly around solid walls while swimming
          const aheadX = a.pos.x + Math.sin(a.swimHeading) * 1.1;
          const aheadZ = a.pos.z + Math.cos(a.swimHeading) * 1.1;
          if (this.world.isSolid(aheadX, Math.floor(waterSurfaceY + 0.2), aheadZ)) {
            a.swimHeading += (a.id % 2 === 0 ? 1 : -1) * 1.25;
            a.swimTurnTimer = 1.6;
          }
          desiredVx = Math.sin(a.swimHeading) * targetSwimSpeed;
          desiredVz = Math.cos(a.swimHeading) * targetSwimSpeed;
        }
      } else {
        // Normalize water swim speed so path-following animals move purposefully through water
        const curDesired = Math.hypot(desiredVx, desiredVz);
        const scale = Math.min(targetSwimSpeed, curDesired * 0.82) / Math.max(0.001, curDesired);
        desiredVx *= scale;
        desiredVz *= scale;
      }

      const submergeOffset = a.species === 'chicken' ? 0.24 : a.isBaby ? 0.28 : 0.44;
      const waterMotion = computeAnimalWaterMotion({
        posY: a.pos.y,
        waterSurfaceY,
        velX: a.vel.x,
        velY: a.vel.y,
        velZ: a.vel.z,
        desiredVx,
        desiredVz,
        knockbackTimer: a.knockbackTimer ?? 0,
        submergeOffset,
        dt,
      });
      a.vel.x = waterMotion.velX;
      a.vel.y = waterMotion.velY;
      a.vel.z = waterMotion.velZ;
      a.knockbackTimer = waterMotion.knockbackTimer;

      // Subtle swimming wake droplets
      const swimSpd = Math.hypot(a.vel.x, a.vel.z);
      if (swimSpd > 0.65 && this.simTime - (a.lastSplashTime ?? -99) > 0.38) {
        a.lastSplashTime = this.simTime;
        this.particles.spawn(
          a.pos.x + (Math.random() - 0.5) * 0.4,
          waterSurfaceY + 0.04,
          a.pos.z + (Math.random() - 0.5) * 0.4,
          -a.vel.x * 0.25 + (Math.random() - 0.5) * 0.6,
          0.9 + Math.random() * 0.5,
          -a.vel.z * 0.25 + (Math.random() - 0.5) * 0.6,
          _turtleSplashCol,
          0.09,
          0.35,
          0.9
        );
      }
    } else {
      const kbTimer = a.knockbackTimer ?? 0;
      const horizBlend = kbTimer > 0 ? Math.min(1, dt * 1.4) : Math.min(1, dt * 8);
      a.knockbackTimer = Math.max(0, kbTimer - dt);
      a.vel.x = THREE.MathUtils.lerp(a.vel.x, desiredVx, horizBlend);
      a.vel.z = THREE.MathUtils.lerp(a.vel.z, desiredVz, horizBlend);
      a.vel.y -= 24 * dt;
    }

    // Separate-axis horizontal collision + snow-aware smooth stepping & ledge jumping + shore climb-out
    const bodyHeight = isHostileKind(a.kind) ? 1.65 : a.species === 'chicken' || a.isBaby ? 0.75 : 1.15;
    const tryMoveAxis = (tx: number, tz: number): boolean => {
      const step = resolveCreatureHorizontalStep({
        posY: a.pos.y,
        onGround: a.onGround,
        inWater,
        bodyHeight,
        gravity: 24,
        sampleCell: (cellY) => {
          const topY = this.world.sampleSolidTopY(tx, cellY, tz);
          if (topY === null) return null;
          return {
            topY,
            isSnow: this.world.getBlock(tx, cellY, tz) === BLOCK_IDS.SNOW_LAYER,
          };
        },
      });
      if (step.moved) {
        a.pos.x = tx;
        a.pos.z = tz;
        if (step.nextY > a.pos.y) a.pos.y = step.nextY;
        if (step.jumpVelY !== null) a.vel.y = Math.max(a.vel.y, step.jumpVelY);
        return true;
      }
      if (step.jumpVelY !== null) {
        a.vel.y = step.jumpVelY;
        a.onGround = false;
      }
      return false;
    };

    const movedX = tryMoveAxis(a.pos.x + a.vel.x * dt, a.pos.z);
    const movedZ = tryMoveAxis(a.pos.x, a.pos.z + a.vel.z * dt);

    // Spider vertical wall climbing when blocked by a solid wall while moving
    if (a.kind === 'spider') {
      const blockedHoriz = (!movedX && Math.abs(desiredVx) > 0.35) || (!movedZ && Math.abs(desiredVz) > 0.35);
      if (blockedHoriz && !inWater) {
        a.climbing = true;
        a.vel.y = 4.3;
        a.onGround = false;
      } else {
        a.climbing = false;
      }
    }

    const ny = a.pos.y + a.vel.y * dt;
    const groundProbeY = ny - 0.05;
    const groundCellY = Math.floor(groundProbeY);
    const groundBid = this.world.getBlock(a.pos.x, groundCellY, a.pos.z);
    if (groundBid === BLOCK_IDS.SNOW_LAYER) {
      const snowTop = groundCellY + getSnowLayerHeight(this.world.getSnowLayers(a.pos.x, groundCellY, a.pos.z));
      if (a.vel.y <= 0 && ny <= snowTop + 0.03) {
        a.pos.y = snowTop;
        a.vel.y = 0;
        a.onGround = true;
      } else {
        a.pos.y = Math.max(2, ny);
        a.onGround = false;
      }
    } else if (a.vel.y < 0 && this.world.isSolid(a.pos.x, groundProbeY, a.pos.z)) {
      a.pos.y = groundCellY + 1;
      a.vel.y = 0;
      a.onGround = true;
    } else {
      a.pos.y = Math.max(2, ny);
      a.onGround = false;
    }

    // Keep creatures lifted if a snow layer accumulates/seeds directly beneath their feet
    const footCellY = Math.floor(a.pos.y + 0.02);
    if (this.world.getBlock(a.pos.x, footCellY, a.pos.z) === BLOCK_IDS.SNOW_LAYER) {
      const snowTop = footCellY + getSnowLayerHeight(this.world.getSnowLayers(a.pos.x, footCellY, a.pos.z));
      if (a.pos.y < snowTop) {
        a.pos.y = snowTop;
        a.vel.y = Math.max(0, a.vel.y);
        a.onGround = true;
      }
    }

    // Smooth yaw orientation (keep bow skeletons facing target while aiming/kiting)
    const horizSpeed = Math.hypot(a.vel.x, a.vel.z);
    if (isShootingBow) {
      const aimYaw = Math.atan2(playerPos.x - a.pos.x, playerPos.z - a.pos.z);
      let diff = aimYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 10);
    } else if (horizSpeed > 0.2) {
      const targetYaw = Math.atan2(a.vel.x, a.vel.z);
      let diff = targetYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 9);
    }

    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;

    // ------------------------------------------------------------------------
    // FULL PROCEDURAL ANIMATION: WALK, EAT, SLEEP, PANIC, BREATHE, BLINK, HEAD-TRACKING
    // ------------------------------------------------------------------------
    const t = this.simTime;
    const isMoving = horizSpeed > 0.25;
    const isPanic = a.panicUntil > t || a.burning;

    // Breathing torso subtle scale
    const breathFreq = a.sleepPhase ? 1.5 : isPanic ? 5.2 : 2.6;
    const breathAmt = a.sleepPhase ? 0.032 : 0.018;
    const bScale = 1.0 + Math.sin(t * breathFreq + a.id) * breathAmt;
    a.rig.torso.scale.set(bScale, 1 + (bScale - 1) * 0.5, 1);

    // Blinking eyelids
    a.blinkTimer -= dt;
    if (a.blinkTimer <= 0) {
      a.blinkTimer = (a.sleepPhase ? 1.2 : 2.4) + Math.random() * 3.8;
      a.blinking = 0.16;
    }
    a.blinking = Math.max(0, a.blinking - dt);
    const lidScale = a.sleepPhase ? 1.0 : a.blinking > 0 ? 1.0 : 0.05;
    for (const lid of a.rig.eyelids) {
      lid.scale.y = lidScale;
    }

    // Hit / burn / Creeper fuse white-flash emissive tint
    const creeperFuseFrac = a.kind === 'creeper' ? clamp((a.fuseTimer ?? 0) / AI_CONFIG.creeperFuseSec, 0, 1) : 0;
    const creeperFlash = a.kind === 'creeper' && Boolean(a.ignited) && Math.sin(t * (20 + creeperFuseFrac * 24)) > 0;
    for (const mat of a.rig.materials) {
      if (creeperFlash) mat.emissive.setHex(0xffffff);
      else if (a.hitFlashTimer > 0) mat.emissive.setHex(0xaa1818);
      else if (a.burning) mat.emissive.setHex(0x9a3412);
      else if (mat.color.getHex() === 0xb91c1c) mat.emissive.setHex(0x7f1d1d);
      else mat.emissive.setHex(0x000000);
    }

    // Creeper fuse swelling
    if (a.kind === 'creeper') {
      const swell = 1 + creeperFuseFrac * 0.28 + (a.ignited ? Math.sin(t * 28) * 0.04 : 0);
      a.rig.bodyPivot.scale.set(swell, 1 + creeperFuseFrac * 0.14, swell);
    }

    // Wolf visual state sync (collar visibility, angry eyes, health-based tail height, sitting pose)
    if (a.kind === 'wolf') {
      const visuals = a.rig.root.userData?.wolfVisuals as WolfRigVisuals | undefined;
      if (visuals) {
        visuals.collarGroup.visible = Boolean(a.tamed);
        const isAngry = !a.tamed && (a.provokedUntil ?? 0) > t;
        visuals.calmEyesGroup.visible = !isAngry;
        visuals.angryEyesGroup.visible = isAngry;
      }
      if (a.rig.tailPivot) {
        const hpRatio = clamp(a.hp / Math.max(1, a.maxHp), 0, 1);
        const targetTailPitch = -0.35 + (1 - hpRatio) * 0.9;
        a.rig.tailPivot.rotation.x = THREE.MathUtils.lerp(a.rig.tailPivot.rotation.x, targetTailPitch, Math.min(1, dt * 6));
        a.rig.tailPivot.rotation.y = Math.sin(t * (a.tamed ? 6.5 : 3.2) + a.id) * (a.tamed ? 0.32 : 0.16);
      }
      if (a.tamed && a.sitting) {
        a.rig.bodyPivot.position.y = THREE.MathUtils.lerp(a.rig.bodyPivot.position.y, -0.22, Math.min(1, dt * 8));
        a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, -0.42, Math.min(1, dt * 8));
        a.rig.headPivot.rotation.x = THREE.MathUtils.lerp(a.rig.headPivot.rotation.x, 0.28, Math.min(1, dt * 7));
        a.rig.legs.forEach((leg, idx) => {
          leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, idx >= 2 ? -1.05 : 0.15, Math.min(1, dt * 8));
        });
        return;
      }
    }

    // Sleeping fold pose
    if (a.sleepPhase) {
      a.rig.bodyPivot.position.y = THREE.MathUtils.lerp(a.rig.bodyPivot.position.y, -0.22, Math.min(1, dt * 6));
      a.rig.headPivot.rotation.x = THREE.MathUtils.lerp(a.rig.headPivot.rotation.x, 0.38, Math.min(1, dt * 5));
      for (const leg of a.rig.legs) {
        leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, 1.1, Math.min(1, dt * 6));
        if (leg.knee) leg.knee.rotation.x = THREE.MathUtils.lerp(leg.knee.rotation.x, -1.5, Math.min(1, dt * 6));
      }
      return;
    } else {
      a.rig.bodyPivot.position.y = THREE.MathUtils.lerp(a.rig.bodyPivot.position.y, 0, Math.min(1, dt * 8));
    }

    // Gait / Swimming / Spider Climbing Animation (opposite-phase hip + knee articulation)
    if (inWater) {
      a.walkPhase += Math.max(1.6, horizSpeed) * dt * 4.2;
      const amp = isPanic ? 0.85 : 0.58;
      a.rig.legs.forEach((leg, idx) => {
        const phase = idx % 2 === 0 ? a.walkPhase : a.walkPhase + Math.PI;
        leg.hip.rotation.x = Math.sin(phase) * amp + 0.24;
        if (leg.knee) {
          leg.knee.rotation.x = Math.max(0, -Math.cos(phase)) * 0.68;
        }
      });
      a.rig.bodyPivot.position.y = Math.sin(t * 3.2 + a.id) * 0.03;
      a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, -0.08, Math.min(1, dt * 6));
    } else if (a.kind === 'spider' && (isMoving || a.climbing)) {
      a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, a.climbing ? -0.58 : 0, Math.min(1, dt * 9));
      a.walkPhase += Math.max(2.6, horizSpeed) * dt * 4.2;
      a.rig.legs.forEach((leg, idx) => {
        const phase = idx % 2 === 0 ? a.walkPhase : a.walkPhase + Math.PI;
        leg.hip.rotation.y = Math.sin(phase) * 0.34;
        if (leg.knee) {
          leg.knee.rotation.z = Math.max(0, Math.cos(phase)) * 0.26 * (idx < 4 ? 1 : -1);
        }
      });
      a.rig.bodyPivot.position.y = Math.abs(Math.sin(a.walkPhase)) * 0.03;
    } else if (isMoving) {
      a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 6));
      a.walkPhase += horizSpeed * dt * (a.species === 'chicken' ? 3.8 : 2.4);
      const amp = isPanic ? 0.72 : 0.48;
      a.rig.legs.forEach((leg, idx) => {
        const phase = idx % 2 === 0 ? a.walkPhase : a.walkPhase + Math.PI;
        const swing = Math.sin(phase) * amp;
        leg.hip.rotation.x = swing;
        if (leg.knee) {
          leg.knee.rotation.x = Math.max(0, -Math.cos(phase)) * (isPanic ? 0.75 : 0.45);
        }
      });
      a.rig.bodyPivot.position.y = Math.abs(Math.sin(a.walkPhase)) * 0.045;
    } else {
      a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 6));
      for (const leg of a.rig.legs) {
        leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, 0, Math.min(1, dt * 10));
        if (leg.knee) leg.knee.rotation.x = THREE.MathUtils.lerp(leg.knee.rotation.x, 0, Math.min(1, dt * 10));
      }
    }

    // Animal / Wolf eating / head-bob / tail / ear / wing animation
    if (a.kind === 'animal' || a.kind === 'wolf') {
      if (inWater) {
        // Keep snout tilted slightly above waterline while swimming
        a.rig.headPivot.rotation.x = THREE.MathUtils.lerp(a.rig.headPivot.rotation.x, -0.18, Math.min(1, dt * 7));
        if (a.rig.jawPivot) a.rig.jawPivot.rotation.x = a.callAnimTimer > 0 ? 0.35 : 0;
      } else if (a.eatAnimTimer > 0) {
        a.rig.headPivot.rotation.x = THREE.MathUtils.lerp(a.rig.headPivot.rotation.x, 0.85, Math.min(1, dt * 8));
        if (a.rig.jawPivot) a.rig.jawPivot.rotation.x = 0.15 + Math.abs(Math.sin(t * 14)) * 0.25;
      } else {
        const idleDip = a.species === 'chicken' && !isMoving && Math.sin(t * 1.4 + a.id) > 0.88 ? 0.65 : 0;
        a.rig.headPivot.rotation.x = THREE.MathUtils.lerp(a.rig.headPivot.rotation.x, idleDip + (a.callAnimTimer > 0 ? -0.25 : 0), Math.min(1, dt * 7));
        if (a.rig.jawPivot) a.rig.jawPivot.rotation.x = a.callAnimTimer > 0 ? 0.35 : 0;
      }
      if (a.kind === 'animal' && a.rig.tailPivot) {
        a.rig.tailPivot.rotation.y = Math.sin(t * (isPanic || inWater ? 12 : 4) + a.id) * 0.25;
      }
      for (const w of a.rig.wingPivots) {
        w.rotation.z = (isPanic || a.callAnimTimer > 0 || inWater) ? Math.sin(t * (inWater ? 14 : 22)) * (inWater ? 0.35 : 0.55) : 0;
      }
    } else {
      // Zombie independent head-tracking toward player (§9) + arm animations
      if (a.blackboard.has_los?.value || a.detection > 0.3) {
        const toP = new THREE.Vector3().subVectors(playerPos, a.pos);
        const relYaw = Math.atan2(toP.x, toP.z) - a.yaw;
        const clampedYaw = clamp(((relYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI, -0.95, 0.95);
        a.rig.headPivot.rotation.y = THREE.MathUtils.lerp(a.rig.headPivot.rotation.y, clampedYaw, Math.min(1, dt * 7));
      } else {
        a.rig.headPivot.rotation.y = THREE.MathUtils.lerp(a.rig.headPivot.rotation.y, Math.sin(t * 1.2 + a.id) * 0.2, Math.min(1, dt * 4));
      }
      if (a.rig.jawPivot) a.rig.jawPivot.rotation.x = a.callAnimTimer > 0 ? 0.35 : 0.08 + Math.sin(t * 2) * 0.04;

      // Zombie / Skeleton arms
      const windupRaised = a.attackWindup > 0 ? -0.95 * (1 - a.attackWindup / 0.28) : 0;
      const attackSwing = a.attackCooldown > 0.65 ? Math.sin((1 - a.attackCooldown) * 18) * 1.15 : 0;
      if (a.rig.torso instanceof THREE.Group) {
        a.rig.torso.rotation.x = THREE.MathUtils.lerp(
          a.rig.torso.rotation.x,
          a.kind === 'skeleton'
            ? a.skeletonWeapon === 'bow' && (isShootingBow || a.bowDrawTimer > 0)
              ? 0.04
              : 0.1
            : isLunging
            ? 0.26
            : a.zombieState === 'Hunt'
            ? 0.16
            : 0.08,
          Math.min(1, dt * 7)
        );
      }

      if (a.kind === 'skeleton' && a.skeletonWeapon === 'bow') {
        const aiming = isShootingBow || a.bowDrawTimer > 0 || (a.zombieState === 'Hunt' && zombieHasLos);
        const drawFrac = clamp(a.bowDrawTimer / AI_CONFIG.skeletonDrawDurationSec, 0, 1);
        a.rig.arms.forEach((arm, idx) => {
          if (a.burning) {
            arm.shoulder.rotation.set(-2.2 + Math.sin(t * 16 + idx * 2) * 0.8, 0, 0);
          } else if (aiming) {
            if (idx === 0) {
              // Right arm holds bow extended toward player
              arm.shoulder.rotation.set(-Math.PI * 0.52, 0.08, 0);
              if (arm.elbow) arm.elbow.rotation.x = -0.15;
            } else {
              // Left arm draws bowstring back across chest
              arm.shoulder.rotation.set(-Math.PI * 0.48, -0.35 - drawFrac * 0.28, 0);
              if (arm.elbow) arm.elbow.rotation.x = -0.45 - drawFrac * 0.45;
            }
          } else {
            arm.shoulder.rotation.set(Math.sin(a.walkPhase + idx * Math.PI) * 0.38, 0, 0);
            if (arm.elbow) arm.elbow.rotation.x = -0.15;
          }
        });
      } else if (a.kind === 'skeleton' && a.skeletonWeapon === 'sword') {
        a.rig.arms.forEach((arm, idx) => {
          if (a.burning) {
            arm.shoulder.rotation.set(-2.2 + Math.sin(t * 16 + idx * 2) * 0.8, 0, 0);
          } else if (idx === 0) {
            // Sword arm: poised slash stance, overhead telegraph on windup, snappy chop on attack
            if (a.attackWindup > 0) {
              arm.shoulder.rotation.set(-2.15 + windupRaised * 0.5, 0, 0.15);
              if (arm.elbow) arm.elbow.rotation.x = -0.4;
            } else if (a.attackCooldown > 0.55) {
              arm.shoulder.rotation.set(-0.55 + attackSwing * 0.6, 0, -0.1);
              if (arm.elbow) arm.elbow.rotation.x = -0.15;
            } else if (a.zombieState === 'Hunt' || a.zombieState === 'Attack') {
              arm.shoulder.rotation.set(-1.12 + Math.sin(t * 5) * 0.12, 0, 0.12);
              if (arm.elbow) arm.elbow.rotation.x = -0.38;
            } else {
              arm.shoulder.rotation.set(Math.sin(a.walkPhase) * 0.35 - 0.2, 0, 0);
              if (arm.elbow) arm.elbow.rotation.x = -0.15;
            }
          } else {
            arm.shoulder.rotation.set(Math.sin(a.walkPhase + Math.PI) * 0.45, 0, -0.1);
            if (arm.elbow) arm.elbow.rotation.x = -0.2;
          }
        });
      } else {
        a.rig.arms.forEach((arm, idx) => {
          if (a.burning) {
            arm.shoulder.rotation.x = -2.2 + Math.sin(t * 16 + idx * 2) * 0.8;
          } else if (a.attackWindup > 0) {
            arm.shoulder.rotation.x = -1.55 + windupRaised;
            if (arm.elbow) arm.elbow.rotation.x = -0.55;
          } else if (a.zombieState === 'Hunt' || a.zombieState === 'Siege' || a.zombieState === 'Attack') {
            arm.shoulder.rotation.x = -1.45 + attackSwing + Math.sin(t * 4 + idx) * 0.12;
            if (arm.elbow) arm.elbow.rotation.x = -0.35;
          } else {
            arm.shoulder.rotation.x = Math.sin(a.walkPhase + idx * Math.PI) * 0.35;
          }
        });
      }
    }
  }

  private updateFishLocomotionAndAnim(a: AIAgent, dt: number, playerPos: THREE.Vector3): void {
    const t = this.simTime;
    a.hitFlashTimer = Math.max(0, a.hitFlashTimer - dt);
    const isPanic = a.panicUntil > t;

    // Gentle wandering & turning inside water
    a.strafeTimer -= dt;
    if (a.strafeTimer <= 0) {
      a.strafeTimer = 1.6 + Math.random() * 2.8;
      a.strafeDir = (Math.random() - 0.5) * 2.2; // desired yaw rate
    }

    const distToPlayer = a.pos.distanceTo(playerPos);
    let desiredSpeed = isPanic ? 3.4 : a.species === 'salmon' ? 1.55 : a.species === 'cod' ? 1.25 : 1.05;
    if (!isPanic && distToPlayer < 4.5) {
      desiredSpeed *= 1.5;
    }

    // Steer away from player when close or panicked
    if (distToPlayer < 5.5 && (isPanic || distToPlayer < 3.2)) {
      const awayYaw = Math.atan2(a.pos.x - playerPos.x, a.pos.z - playerPos.z);
      let diff = awayYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 5.0);
    } else {
      a.yaw += a.strafeDir * dt * 0.65;
    }

    // Look ahead to stay inside water and avoid solid terrain or shores
    const fwdX = Math.sin(a.yaw);
    const fwdZ = Math.cos(a.yaw);
    const probeX = a.pos.x + fwdX * 1.15;
    const probeZ = a.pos.z + fwdZ * 1.15;
    const probeY = Math.floor(a.pos.y);
    const probeIsWater = this.world.isWater(probeX, probeY, probeZ) && !this.world.isSolid(probeX, probeY, probeZ);

    if (!probeIsWater) {
      // Try left or right clear water, otherwise reverse smoothly
      const leftYaw = a.yaw + Math.PI * 0.45;
      const rightYaw = a.yaw - Math.PI * 0.45;
      const lx = a.pos.x + Math.sin(leftYaw) * 1.15;
      const lz = a.pos.z + Math.cos(leftYaw) * 1.15;
      const rx = a.pos.x + Math.sin(rightYaw) * 1.15;
      const rz = a.pos.z + Math.cos(rightYaw) * 1.15;
      if (this.world.isWater(lx, probeY, lz) && !this.world.isSolid(lx, probeY, lz)) {
        a.yaw += dt * 4.5;
      } else if (this.world.isWater(rx, probeY, rz) && !this.world.isSolid(rx, probeY, rz)) {
        a.yaw -= dt * 4.5;
      } else {
        a.yaw += Math.PI * 0.75 * dt * 4.0;
      }
      desiredSpeed *= 0.45;
    }

    const dirX = Math.sin(a.yaw);
    const dirZ = Math.cos(a.yaw);
    a.vel.x = THREE.MathUtils.lerp(a.vel.x, dirX * desiredSpeed, Math.min(1, dt * 5.0));
    a.vel.z = THREE.MathUtils.lerp(a.vel.z, dirZ * desiredSpeed, Math.min(1, dt * 5.0));

    // Vertical swimming target between surface - 0.35 and bottom
    const targetBandY = WATER_LEVEL - 0.55 + Math.sin(t * 0.9 + a.id * 1.7) * 0.45;
    const inWaterHere = this.world.isWater(a.pos.x, Math.floor(a.pos.y), a.pos.z);
    if (!inWaterHere) {
      // Flop down if above water
      a.vel.y -= 14 * dt;
    } else {
      a.vel.y = THREE.MathUtils.lerp(a.vel.y, (targetBandY - a.pos.y) * 1.4, Math.min(1, dt * 3.0));
    }

    const nx = a.pos.x + a.vel.x * dt;
    const ny = a.pos.y + a.vel.y * dt;
    const nz = a.pos.z + a.vel.z * dt;

    if (!this.world.isSolid(nx, Math.floor(a.pos.y), a.pos.z)) a.pos.x = nx;
    else a.yaw += Math.PI * 0.6;

    if (!this.world.isSolid(a.pos.x, Math.floor(a.pos.y), nz)) a.pos.z = nz;
    else a.yaw += Math.PI * 0.6;

    const clampedY = Math.min(WATER_LEVEL + 0.3, ny);
    if (!this.world.isSolid(a.pos.x, Math.floor(clampedY - 0.12), a.pos.z)) {
      a.pos.y = clampedY;
    } else {
      a.vel.y = Math.max(0.4, a.vel.y);
    }

    // Apply transform & procedural fin/tail animation
    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;

    const swimFreq = isPanic ? 18 : 8.5;
    const tailAmp = isPanic ? 0.55 : 0.34;
    a.walkPhase += dt * swimFreq;
    if (a.rig.tailPivot) {
      a.rig.tailPivot.rotation.y = Math.sin(a.walkPhase) * tailAmp;
    }
    a.rig.bodyPivot.rotation.y = Math.sin(a.walkPhase + Math.PI * 0.4) * 0.06;
    a.rig.bodyPivot.rotation.z = Math.sin(t * 2.2 + a.id) * 0.05;

    // Pectoral fins flutter
    for (let f = 0; f < a.rig.wingPivots.length; f++) {
      const sign = f === 0 ? -1 : 1;
      a.rig.wingPivots[f].rotation.y = sign * (0.18 + Math.sin(a.walkPhase * 0.8 + f) * 0.25);
    }

    // Pufferfish defensive inflation when threatened or player swims close
    if (a.species === 'pufferfish') {
      const puffTarget = isPanic || distToPlayer < 3.4 ? 1.42 : 1.0;
      const curScale = a.rig.bodyPivot.scale.x;
      const nextScale = THREE.MathUtils.lerp(curScale, puffTarget, Math.min(1, dt * 6));
      a.rig.bodyPivot.scale.setScalar(nextScale);
    }

    // Hit flash tint
    for (const mat of a.rig.materials) {
      if (a.hitFlashTimer > 0) mat.emissive.setHex(0xaa1818);
      else mat.emissive.setHex(0x000000);
    }
  }

  private updateDolphinLocomotionAndAnim(
    a: AIAgent,
    dt: number,
    playerPos: THREE.Vector3,
    playerInBoat: boolean
  ): void {
    const t = this.simTime;
    a.hitFlashTimer = Math.max(0, a.hitFlashTimer - dt);
    a.lungeCooldown = Math.max(0, a.lungeCooldown - dt);
    const isPanic = a.panicUntil > t;

    a.strafeTimer -= dt;
    if (a.strafeTimer <= 0) {
      a.strafeTimer = 1.8 + Math.random() * 2.4;
      a.strafeDir = (Math.random() - 0.5) * 1.4;
    }

    const distToPlayer = a.pos.distanceTo(playerPos);
    const playerNearWater = playerInBoat || this.world.isWater(playerPos.x, WATER_LEVEL, playerPos.z);

    // Occasional cheerful dolphin chirp near player
    if (t >= a.nextCallTime && distToPlayer < 26) {
      a.nextCallTime = t + 7 + Math.random() * 10;
      this.audio.playDolphinCall(a.pos);
    }

    let desiredSpeed = isPanic ? 6.0 : playerInBoat && distToPlayer < 24 ? 5.1 : 3.6;

    // Steering: flee if struck, playfully orbit boats/swimmers, otherwise cruise open ocean
    if (isPanic && distToPlayer < 20) {
      const awayYaw = Math.atan2(a.pos.x - playerPos.x, a.pos.z - playerPos.z);
      let diff = awayYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 4.5);
    } else if (playerNearWater && distToPlayer > 5.5 && distToPlayer < 28) {
      const orbitSide = a.id % 2 === 0 ? 1 : -1;
      const toPlayerYaw = Math.atan2(playerPos.x - a.pos.x, playerPos.z - a.pos.z);
      const orbitBias = distToPlayer < 10.5 ? orbitSide * 0.95 : 0;
      let diff = toPlayerYaw + orbitBias - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 2.8);
    } else {
      a.yaw += a.strafeDir * dt * 0.55;
    }

    // Water-only lookahead steering
    const fwdX = Math.sin(a.yaw);
    const fwdZ = Math.cos(a.yaw);
    const probeX = a.pos.x + fwdX * 2.2;
    const probeZ = a.pos.z + fwdZ * 2.2;
    const probeOk =
      this.world.isWater(probeX, WATER_LEVEL, probeZ) &&
      this.world.isWater(probeX, WATER_LEVEL - 1, probeZ) &&
      !this.world.isSolid(probeX, WATER_LEVEL - 1, probeZ);

    if (!probeOk) {
      const leftYaw = a.yaw + Math.PI * 0.45;
      const rightYaw = a.yaw - Math.PI * 0.45;
      const lOk = this.world.isWater(a.pos.x + Math.sin(leftYaw) * 2.2, WATER_LEVEL - 1, a.pos.z + Math.cos(leftYaw) * 2.2);
      const rOk = this.world.isWater(a.pos.x + Math.sin(rightYaw) * 2.2, WATER_LEVEL - 1, a.pos.z + Math.cos(rightYaw) * 2.2);
      if (lOk) a.yaw += dt * 4.2;
      else if (rOk) a.yaw -= dt * 4.2;
      else a.yaw += Math.PI * 0.8 * dt * 4.0;
      desiredSpeed *= 0.65;
    }

    const inWaterNow = this.world.isWater(a.pos.x, Math.floor(a.pos.y), a.pos.z);
    const wasAirborne = a.pos.y > WATER_LEVEL + 0.72;

    // Breaching leap out of open water!
    if (
      inWaterNow &&
      probeOk &&
      a.lungeCooldown <= 0 &&
      a.pos.y > WATER_LEVEL - 1.35 &&
      !this.world.isSolid(a.pos.x, WATER_LEVEL + 2, a.pos.z)
    ) {
      a.lungeCooldown = 5.5 + Math.random() * 6.5;
      a.vel.y = 6.6 + Math.random() * 1.4;
      desiredSpeed = 5.6;
      if (distToPlayer < 42) {
        this.audio.playWaterSplash(0.75, a.pos, true);
        if (Math.random() < 0.75) this.audio.playDolphinCall(a.pos);
        this.particles.spawnBurst(a.pos.x, WATER_LEVEL + 0.9, a.pos.z, new THREE.Color(0xdbf0ff), 10, 2.8, 0.12, 0.75);
      }
    }

    const dirX = Math.sin(a.yaw);
    const dirZ = Math.cos(a.yaw);
    a.vel.x = THREE.MathUtils.lerp(a.vel.x, dirX * desiredSpeed, Math.min(1, dt * 4.5));
    a.vel.z = THREE.MathUtils.lerp(a.vel.z, dirZ * desiredSpeed, Math.min(1, dt * 4.5));

    if (!inWaterNow || a.pos.y > WATER_LEVEL + 0.6) {
      // Airborne breaching arc
      a.vel.y -= 16.5 * dt;
    } else {
      const targetSwimY = WATER_LEVEL - 0.65 + Math.sin(t * 1.1 + a.id * 1.9) * 0.5;
      a.vel.y = THREE.MathUtils.lerp(a.vel.y, (targetSwimY - a.pos.y) * 1.8, Math.min(1, dt * 3.2));
    }

    const nx = a.pos.x + a.vel.x * dt;
    const ny = a.pos.y + a.vel.y * dt;
    const nz = a.pos.z + a.vel.z * dt;

    if (!this.world.isSolid(nx, Math.floor(Math.min(a.pos.y, WATER_LEVEL)), a.pos.z)) a.pos.x = nx;
    else a.yaw += Math.PI * 0.65;

    if (!this.world.isSolid(a.pos.x, Math.floor(Math.min(a.pos.y, WATER_LEVEL)), nz)) a.pos.z = nz;
    else a.yaw += Math.PI * 0.65;

    if (!this.world.isSolid(a.pos.x, Math.floor(ny - 0.2), a.pos.z)) {
      a.pos.y = ny;
    } else {
      a.vel.y = Math.max(0.6, a.vel.y);
    }

    const nowAirborne = a.pos.y > WATER_LEVEL + 0.72;
    if (wasAirborne && !nowAirborne && a.vel.y < -1.2 && distToPlayer < 42) {
      this.audio.playWaterSplash(0.85, a.pos, false);
      this.particles.spawnBurst(a.pos.x, WATER_LEVEL + 0.9, a.pos.z, new THREE.Color(0xdbf0ff), 12, 3.1, 0.13, 0.8);
    }

    // Apply transform, pitch along trajectory & cetacean vertical fluke animation
    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;

    const horizSpeed = Math.hypot(a.vel.x, a.vel.z);
    const targetPitch = -THREE.MathUtils.clamp(Math.atan2(a.vel.y, Math.max(1.2, horizSpeed)), -0.78, 0.78);
    a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, targetPitch, Math.min(1, dt * 8));

    a.walkPhase += dt * (isPanic ? 14 : 7.5);
    if (a.rig.tailPivot) {
      // Dolphins swim with vertical up/down fluke strokes!
      a.rig.tailPivot.rotation.x = Math.sin(a.walkPhase) * 0.42;
    }
    a.rig.headPivot.rotation.x = Math.sin(a.walkPhase + 0.9) * 0.08;
    for (let f = 0; f < a.rig.wingPivots.length; f++) {
      a.rig.wingPivots[f].rotation.x = Math.sin(a.walkPhase + 0.4) * 0.18;
    }

    for (const mat of a.rig.materials) {
      if (a.hitFlashTimer > 0) mat.emissive.setHex(0xaa1818);
      else mat.emissive.setHex(0x000000);
    }
  }

  private removeTurtleNestScene(nest: TurtleNestEntity): void {
    this.scene.remove(nest.mesh);
    nest.mesh.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
  }

  private updateTurtleNests(dt: number, playerPos: THREE.Vector3): void {
    for (let i = this.turtleNests.length - 1; i >= 0; i--) {
      const nest = this.turtleNests[i];
      nest.incubationTimer -= dt;

      // Gentle pre-hatch wiggle animation when close to hatching
      const progress = 1 - Math.max(0, nest.incubationTimer) / nest.maxIncubation;
      if (progress > 0.65) {
        nest.wobblePhase += dt * (10 + progress * 12);
        nest.mesh.rotation.z = Math.sin(nest.wobblePhase) * 0.06 * (progress - 0.65) * 3;
      }

      if (nest.incubationTimer <= 0) {
        const distP = nest.pos.distanceTo(playerPos);
        if (distP < 54) {
          this.audio.playTurtleSound(nest.pos, 'hatch');
          this.particles.spawnBurst(nest.pos.x, nest.pos.y + 0.18, nest.pos.z, _turtleShellCol, 10, 2.2, 0.08, 0.65);
          this.particles.spawnBurst(nest.pos.x, nest.pos.y + 0.12, nest.pos.z, _turtleSandCol, 8, 1.8, 0.08, 0.55);
        }

        const currentTurtles = this.agents.filter((a) => a.kind === 'turtle' && !a.dead).length;
        const hatchBudget = Math.max(1, Math.min(nest.eggCount, AI_CONFIG.maxTurtles + 4 - currentTurtles));
        for (let k = 0; k < hatchBudget; k++) {
          const ang = (k / hatchBudget) * Math.PI * 2 + Math.random() * 0.6;
          const spawnPos = new THREE.Vector3(
            nest.pos.x + Math.cos(ang) * 0.35,
            nest.pos.y + 0.04,
            nest.pos.z + Math.sin(ang) * 0.35
          );
          const baby = this.spawnTurtle(spawnPos, true, nest.pos);
          // Point newly hatched baby turtle immediately toward water if found
          const waterCell = findNearestWaterCell(this.world, spawnPos.x, spawnPos.z, WATER_LEVEL, 20);
          if (waterCell) {
            baby.yaw = Math.atan2(waterCell.x - spawnPos.x, waterCell.z - spawnPos.z);
          }
        }

        this.removeTurtleNestScene(nest);
        this.turtleNests.splice(i, 1);
      }
    }
  }

  private updateTurtleLocomotionAndAnim(a: AIAgent, dt: number, playerPos: THREE.Vector3): void {
    const t = this.simTime;
    const distToPlayer = a.pos.distanceTo(playerPos);
    if (a.hitFlashTimer > 0) a.hitFlashTimer = Math.max(0, a.hitFlashTimer - dt);

    if (!a.turtle) {
      a.turtle = createAdultTurtleState({ x: a.pos.x, y: a.pos.y, z: a.pos.z });
    }

    const inWater =
      this.world.isWater(a.pos.x, Math.floor(a.pos.y + 0.12), a.pos.z) ||
      this.world.isWater(a.pos.x, Math.floor(a.pos.y - 0.12), a.pos.z);
    const groundBlock = this.world.getBlock(Math.floor(a.pos.x), Math.floor(a.pos.y - 0.15), Math.floor(a.pos.z));
    const onSand = !inWater && groundBlock === BLOCK_IDS.SAND;

    const prevPhase = a.turtle.phase;
    const stepRes = stepTurtleLifecycle(a.turtle, {
      dt,
      pos: a.pos,
      inWater,
      onSand,
      swimDurationSec: AI_CONFIG.turtleSwimDurationSec,
      eggCooldownSec: AI_CONFIG.turtleEggLayCooldownSec,
      hatchlingGrowthSec: AI_CONFIG.turtleHatchlingGrowthSec,
    });
    a.turtle = stepRes.state;
    a.isBaby = stepRes.state.isBaby;
    a.currentGoal = stepRes.state.phase;
    a.currentAction = getTurtlePhaseLabel(stepRes.state.phase, 'de');

    // Smooth visual growth from hatchling (0.42) up to full adult sea turtle (1.0)
    const visualScale = 0.42 + 0.58 * stepRes.state.growthProgress;
    a.rig.root.scale.setScalar(visualScale);
    a.rig.headPivot.scale.setScalar(THREE.MathUtils.lerp(1.24, 1.0, stepRes.state.growthProgress));

    if (stepRes.layNestHere) {
      const sy = this.world.getSurfaceY(a.pos.x, a.pos.z);
      const nestPos = new THREE.Vector3(a.pos.x, Math.max(WATER_LEVEL + 1, sy), a.pos.z);
      this.spawnTurtleNest(nestPos, 2 + Math.floor(Math.random() * 2), AI_CONFIG.turtleEggIncubationSec);
      if (distToPlayer < 36) {
        this.audio.playTurtleSound(nestPos, 'dig');
        this.particles.spawnBurst(nestPos.x, nestPos.y + 0.15, nestPos.z, _turtleSandCol, 10, 1.9, 0.09, 0.6);
      }
    }

    if (prevPhase !== 'nesting' && a.turtle.phase === 'nesting' && distToPlayer < 30) {
      this.audio.playTurtleSound(a.pos, 'dig');
    }

    // Soft periodic vocalization near player
    if (t >= a.nextCallTime) {
      a.nextCallTime = t + 11 + Math.random() * 14;
      if (distToPlayer < 22 && a.turtle.phase !== 'ocean_swim') {
        this.audio.playTurtleSound(a.pos, a.turtle.phase === 'nesting' ? 'dig' : 'chirp');
      }
    }

    const isPanic = a.panicUntil > t;
    let desiredSpeed = 0;

    if (a.turtle.phase === 'nesting') {
      // Stationary while digging sand nest; kick up gentle sand bursts
      desiredSpeed = 0;
      if (Math.floor(a.turtle.nestDugTime * 2.2) !== Math.floor((a.turtle.nestDugTime - dt) * 2.2) && distToPlayer < 30) {
        this.particles.spawnBurst(a.pos.x, a.pos.y + 0.12, a.pos.z, _turtleSandCol, 4, 1.4, 0.07, 0.45);
        this.audio.playTurtleSound(a.pos, 'dig');
      }
    } else if (a.turtle.phase === 'sea_find') {
      // Baby hatchlings & post-nesting adults crawl purposefully toward nearest water
      const waterTarget = findNearestWaterCell(this.world, a.pos.x, a.pos.z, WATER_LEVEL, 20);
      if (waterTarget) {
        const targetYaw = Math.atan2(waterTarget.x - a.pos.x, waterTarget.z - a.pos.z);
        let diff = targetYaw - a.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        a.yaw += diff * Math.min(1, dt * 4.5);
      } else {
        a.yaw += Math.sin(t * 0.8 + a.id) * dt * 0.6;
      }
      desiredSpeed = (a.isBaby ? 1.08 : 0.95) * (isPanic ? 1.45 : 1.0);
    } else if (a.turtle.phase === 'return_home' && a.turtle.homeBeachPos) {
      // Natal homing back to birth/home beach coordinates!
      const hx = a.turtle.homeBeachPos.x;
      const hz = a.turtle.homeBeachPos.z;
      const targetYaw = Math.atan2(hx - a.pos.x, hz - a.pos.z);
      let diff = targetYaw - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.yaw += diff * Math.min(1, dt * 3.8);
      desiredSpeed = inWater ? (isPanic ? 2.6 : 1.95) : 0.92;
    } else if (a.turtle.phase === 'ocean_swim') {
      // Open-water sea turtle swimming with smooth obstacle/shore avoidance
      a.yaw += Math.sin(t * 0.45 + a.id * 2.3) * dt * 0.55;
      const aheadX = a.pos.x + Math.sin(a.yaw) * 2.4;
      const aheadZ = a.pos.z + Math.cos(a.yaw) * 2.4;
      const aheadWater = this.world.isWater(aheadX, WATER_LEVEL, aheadZ);
      if (!aheadWater) {
        const leftYaw = a.yaw + Math.PI * 0.45;
        const rightYaw = a.yaw - Math.PI * 0.45;
        const lOk = this.world.isWater(a.pos.x + Math.sin(leftYaw) * 2.4, WATER_LEVEL, a.pos.z + Math.cos(leftYaw) * 2.4);
        const rOk = this.world.isWater(a.pos.x + Math.sin(rightYaw) * 2.4, WATER_LEVEL, a.pos.z + Math.cos(rightYaw) * 2.4);
        if (lOk) a.yaw += dt * 3.8;
        else if (rOk) a.yaw -= dt * 3.8;
        else a.yaw += Math.PI * dt * 2.8;
      }
      desiredSpeed = (a.isBaby ? 1.45 : 1.85) * (isPanic ? 1.45 : 1.0);
    } else {
      // 'beach_bask': slow peaceful basking & wandering on sand
      const cycle = (t + a.id * 3.7) % 9.0;
      if (cycle < 4.5) {
        a.yaw += Math.sin(t * 0.6 + a.id * 1.4) * dt * 0.5;
        desiredSpeed = isPanic ? 1.25 : 0.58;
        // Keep basking turtles mostly near sand rather than wandering deep inland
        const nextX = a.pos.x + Math.sin(a.yaw) * 1.4;
        const nextZ = a.pos.z + Math.cos(a.yaw) * 1.4;
        const nextGround = this.world.getBlock(Math.floor(nextX), Math.floor(this.world.getSurfaceY(nextX, nextZ) - 0.01), Math.floor(nextZ));
        if (nextGround !== BLOCK_IDS.SAND && !this.world.isWater(nextX, WATER_LEVEL, nextZ)) {
          a.yaw += dt * 2.4;
        }
      } else {
        desiredSpeed = isPanic ? 1.25 : 0;
      }
    }

    const dirX = Math.sin(a.yaw);
    const dirZ = Math.cos(a.yaw);
    a.vel.x = THREE.MathUtils.lerp(a.vel.x, dirX * desiredSpeed, Math.min(1, dt * 6));
    a.vel.z = THREE.MathUtils.lerp(a.vel.z, dirZ * desiredSpeed, Math.min(1, dt * 6));

    const wasInWater = inWater;
    const nx = a.pos.x + a.vel.x * dt;
    const nz = a.pos.z + a.vel.z * dt;
    const canClimbShore = inWater && a.turtle.phase === 'return_home';

    // X & Z movement + snow-aware beach step-up (including 1-2 block shoreline climb when returning ashore)
    const tryTurtleStep = (tx: number, tz: number): boolean => {
      const step = resolveCreatureHorizontalStep({
        posY: a.pos.y,
        onGround: true,
        inWater,
        bodyHeight: 0.72,
        gravity: 24,
        sampleCell: (cellY) => {
          const topY = this.world.sampleSolidTopY(tx, cellY, tz);
          if (topY === null) return null;
          return {
            topY,
            isSnow: this.world.getBlock(tx, cellY, tz) === BLOCK_IDS.SNOW_LAYER,
          };
        },
      });
      if (step.moved) {
        a.pos.x = tx;
        a.pos.z = tz;
        if (step.nextY > a.pos.y) a.pos.y = step.nextY;
        return true;
      }
      if (step.jumpVelY !== null) {
        const surfY = this.world.getSurfaceY(tx, tz);
        if (surfY - a.pos.y <= 1.78) {
          a.pos.x = tx;
          a.pos.z = tz;
          a.pos.y = Math.max(a.pos.y, surfY + 0.02);
          return true;
        }
      }
      const curFootY = Math.floor(a.pos.y + 0.08);
      if (
        canClimbShore &&
        !this.world.isSolid(tx, curFootY + 2, tz) &&
        !this.world.isSolid(tx, curFootY + 3, tz)
      ) {
        a.pos.x = tx;
        a.pos.z = tz;
        a.pos.y = curFootY + 2.02;
        return true;
      }
      return false;
    };

    if (!tryTurtleStep(nx, a.pos.z)) {
      a.yaw += Math.PI * 0.45;
    }
    if (!tryTurtleStep(a.pos.x, nz)) {
      a.yaw += Math.PI * 0.45;
    }

    const nowInWater =
      this.world.isWater(a.pos.x, Math.floor(a.pos.y + 0.12), a.pos.z) ||
      (this.world.isWater(a.pos.x, WATER_LEVEL, a.pos.z) && a.pos.y <= WATER_LEVEL + 0.35);

    if (!wasInWater && nowInWater && distToPlayer < 36) {
      this.audio.playWaterSplash(0.28 * visualScale, a.pos, false);
      this.particles.spawnBurst(a.pos.x, WATER_LEVEL + 0.92, a.pos.z, _turtleSplashCol, 5, 1.6, 0.07, 0.45);
    }

    if (nowInWater) {
      const seabedWater = this.world.isWater(a.pos.x, WATER_LEVEL - 1, a.pos.z);
      const breathBob = Math.sin(t * 0.8 + a.id * 1.7) * 0.18;
      // Swim slightly below surface, rising up to the waterline when homing onto shore
      const targetSwimY =
        a.turtle.phase === 'return_home'
          ? WATER_LEVEL + 0.82
          : (seabedWater ? WATER_LEVEL - 0.55 : WATER_LEVEL - 0.15) + breathBob;
      a.vel.y = THREE.MathUtils.lerp(a.vel.y, (targetSwimY - a.pos.y) * 2.6, Math.min(1, dt * 4));
      const ny = a.pos.y + a.vel.y * dt;
      if (!this.world.isSolid(a.pos.x, Math.floor(ny - 0.05), a.pos.z)) {
        a.pos.y = ny;
      } else {
        a.pos.y = Math.floor(ny - 0.05) + 1.05;
        a.vel.y = 0;
      }
      a.onGround = false;
    } else {
      a.vel.y -= 20 * dt;
      const ny = a.pos.y + a.vel.y * dt;
      if (this.world.isSolid(a.pos.x, ny - 0.05, a.pos.z) && a.vel.y <= 0) {
        a.pos.y = Math.floor(ny - 0.05) + 1.0;
        a.vel.y = 0;
        a.onGround = true;
      } else {
        a.pos.y = ny;
        a.onGround = false;
      }
    }

    // Apply transform & amphibious flipper/crawl animations
    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;

    const speed = Math.hypot(a.vel.x, a.vel.z);
    if (nowInWater) {
      // Graceful sea-turtle pectoral wing strokes!
      a.walkPhase += dt * (4.6 + speed * 2.2);
      const wingSweep = Math.sin(a.walkPhase);
      const wingFeather = Math.cos(a.walkPhase);
      if (a.rig.wingPivots.length >= 2) {
        a.rig.wingPivots[0].rotation.set(wingFeather * 0.25, -wingFeather * 0.28, wingSweep * 0.52);
        a.rig.wingPivots[1].rotation.set(wingFeather * 0.25, wingFeather * 0.28, -wingSweep * 0.52);
      }
      if (a.rig.arms.length >= 2) {
        a.rig.arms[0].shoulder.rotation.set(wingSweep * 0.18, 0.2, 0);
        a.rig.arms[1].shoulder.rotation.set(-wingSweep * 0.18, -0.2, 0);
      }
      a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, -a.vel.y * 0.18, Math.min(1, dt * 6));
      a.rig.bodyPivot.rotation.z = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.z, 0, Math.min(1, dt * 6));
    } else {
      // Terrestrial beach crawl + nesting dig wiggle
      const isDigging = a.turtle.phase === 'nesting';
      a.walkPhase += dt * (isDigging ? 8.5 : speed * 7.2);
      const crawl = Math.sin(a.walkPhase);
      const moveAmp = isDigging ? 0.52 : Math.min(1, speed * 1.15);
      if (a.rig.wingPivots.length >= 2) {
        a.rig.wingPivots[0].rotation.set(0, crawl * 0.48 * moveAmp, 0.08 * moveAmp);
        a.rig.wingPivots[1].rotation.set(0, crawl * 0.48 * moveAmp, -0.08 * moveAmp);
      }
      if (a.rig.arms.length >= 2) {
        a.rig.arms[0].shoulder.rotation.set(0, -crawl * 0.42 * moveAmp, 0);
        a.rig.arms[1].shoulder.rotation.set(0, -crawl * 0.42 * moveAmp, 0);
      }
      a.rig.bodyPivot.rotation.x = isDigging ? 0.14 : 0;
      a.rig.bodyPivot.rotation.z = Math.sin(a.walkPhase * 0.5) * (isDigging ? 0.12 : 0.06 * moveAmp);
    }

    a.rig.headPivot.rotation.y = Math.sin(t * 0.9 + a.id * 1.3) * 0.14;
    a.rig.headPivot.rotation.x = nowInWater ? -0.08 : 0.04 + Math.sin(t * 1.2 + a.id) * 0.05;
    if (a.rig.tailPivot) {
      a.rig.tailPivot.rotation.y = Math.sin(a.walkPhase) * 0.15;
    }

    // Eye blink & hit flash
    a.blinkTimer -= dt;
    if (a.blinkTimer <= 0) {
      a.blinking = 0.14;
      a.blinkTimer = 2.5 + Math.random() * 4.5;
    }
    if (a.blinking > 0) a.blinking -= dt;
    const lidScale = a.blinking > 0 ? 1.0 : 0.05;
    for (const lid of a.rig.eyelids) {
      lid.scale.y = lidScale;
    }

    for (const mat of a.rig.materials) {
      if (a.hitFlashTimer > 0) mat.emissive.setHex(0xaa1818);
      else mat.emissive.setHex(0x000000);
    }
  }

  private updateBirdLocomotionAndAnim(
    a: AIAgent,
    dt: number,
    playerPos: THREE.Vector3,
    sunElevation: number
  ): void {
    const t = this.simTime;
    const distToPlayer = a.pos.distanceTo(playerPos);
    if (a.hitFlashTimer > 0) a.hitFlashTimer = Math.max(0, a.hitFlashTimer - dt);

    const species: BirdSpecies = a.species === 'seagull' ? 'seagull' : 'songbird';
    if (!a.bird) {
      a.bird = createBirdFlightState(species, a.id * 1.7);
    }

    const groundY = this.world.getSurfaceY(a.pos.x, a.pos.z);
    const inWaterCol = this.world.isWater(a.pos.x, WATER_LEVEL, a.pos.z);
    const probeDist = species === 'seagull' ? 5.5 : 4.2;
    const aheadX = a.pos.x + Math.sin(a.yaw) * probeDist;
    const aheadZ = a.pos.z + Math.cos(a.yaw) * probeDist;
    const aheadGroundY = this.world.getSurfaceY(aheadX, aheadZ);
    const aheadIsWater = this.world.isWater(aheadX, WATER_LEVEL, aheadZ);
    const isNight = sunElevation < -0.16;

    const flightRes = stepBirdFlight(a.bird, {
      dt,
      posY: a.pos.y,
      groundY,
      waterLevel: WATER_LEVEL,
      inWaterCol,
      aheadGroundY,
      aheadIsWater,
      inRainOrStorm: false,
    });
    a.bird = flightRes.state;
    a.currentGoal = flightRes.state.phase;
    a.currentAction = getBirdPhaseLabel(species, flightRes.state.phase, 'de');

    // Wingbeat burst audio when taking off or flying close overhead
    if (flightRes.flapBurstTriggered && distToPlayer < 26) {
      this.audio.playBirdWingFlap(a.pos, species === 'seagull');
    }

    // Spatial bird calls (Seagulls cry along coast anytime; songbirds sing actively from dawn to dusk)
    if (t >= a.nextCallTime) {
      const canSing = species === 'seagull' || !isNight;
      a.nextCallTime =
        t +
        (species === 'seagull'
          ? 5.0 + Math.random() * 8.5
          : isNight
            ? 14.0 + Math.random() * 12.0
            : 3.8 + Math.random() * 6.5);
      if (canSing && distToPlayer < 56) {
        a.callAnimTimer = 0.45;
        this.audio.playSpatialBirdCall(species, a.pos, a.id + Math.floor(t * 0.25));
      }
    }
    a.callAnimTimer = Math.max(0, a.callAnimTimer - dt);

    const isPanic = a.panicUntil > t;
    const desiredSpeed = flightRes.desiredSpeed * (isPanic ? 1.45 : 1.0);
    a.yaw += flightRes.yawTurnRate * dt;

    // Scare perched songbirds into flight if player approaches closely
    if (a.bird.phase === 'perch' && distToPlayer < 5.5) {
      a.bird.phase = 'flap';
      a.bird.phaseTimer = 2.2;
      a.vel.y = 3.2;
      this.audio.playBirdWingFlap(a.pos, false);
      this.audio.playSpatialBirdCall('songbird', a.pos, a.id);
    }

    const dirX = Math.sin(a.yaw);
    const dirZ = Math.cos(a.yaw);
    a.vel.x = THREE.MathUtils.lerp(a.vel.x, dirX * desiredSpeed, Math.min(1, dt * 4.5));
    a.vel.z = THREE.MathUtils.lerp(a.vel.z, dirZ * desiredSpeed, Math.min(1, dt * 4.5));
    a.vel.y = THREE.MathUtils.lerp(a.vel.y, flightRes.desiredVy + (isPanic ? 1.4 : 0), Math.min(1, dt * 4.2));

    const nx = a.pos.x + a.vel.x * dt;
    const nz = a.pos.z + a.vel.z * dt;
    const ny = Math.max(WATER_LEVEL + 1.05, Math.min(CHUNK_HEIGHT - 6, a.pos.y + a.vel.y * dt));

    if (!this.world.isSolid(nx, Math.floor(a.pos.y + 0.12), a.pos.z)) {
      a.pos.x = nx;
    } else {
      a.yaw += Math.PI * 0.45;
    }
    if (!this.world.isSolid(a.pos.x, Math.floor(a.pos.y + 0.12), nz)) {
      a.pos.z = nz;
    } else {
      a.yaw += Math.PI * 0.45;
    }

    const minSafeY = Math.max(WATER_LEVEL + (inWaterCol ? 1.5 : 0.05), groundY);
    if (a.bird.phase === 'perch' && !inWaterCol) {
      a.pos.y = Math.max(groundY, ny);
    } else if (!this.world.isSolid(a.pos.x, Math.floor(ny), a.pos.z)) {
      a.pos.y = Math.max(minSafeY, ny);
    } else {
      a.pos.y = groundY + 1.2;
      a.vel.y = Math.max(2.0, a.vel.y);
    }

    // Apply Transform, Turn Banking, Pitch & Wing Articulation
    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;

    const horizSpeed = Math.hypot(a.vel.x, a.vel.z);
    const targetBank =
      a.bird.phase === 'perch' ? 0 : THREE.MathUtils.clamp(-flightRes.yawTurnRate * 0.34, -0.52, 0.52);
    a.bird.bankAngle = THREE.MathUtils.lerp(a.bird.bankAngle, targetBank, Math.min(1, dt * 6));
    a.rig.bodyPivot.rotation.z = a.bird.bankAngle;

    const targetPitch =
      a.bird.phase === 'perch'
        ? 0
        : -THREE.MathUtils.clamp(Math.atan2(a.vel.y, Math.max(1.5, horizSpeed)), -0.45, 0.45);
    a.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(a.rig.bodyPivot.rotation.x, targetPitch, Math.min(1, dt * 6));

    // Wingbeat & Soaring Dihedral
    a.bird.wingPhase += dt * (flightRes.wingFlapFreq * (isPanic ? 1.25 : 1.0));
    if (a.rig.wingPivots.length >= 2) {
      const lw = a.rig.wingPivots[0];
      const rw = a.rig.wingPivots[1];
      if (a.bird.phase === 'perch' && Math.abs(a.pos.y - groundY) < 0.25) {
        // Fold wings neatly alongside body when perched
        lw.rotation.set(0, -0.22, -1.05);
        rw.rotation.set(0, 0.22, 1.05);
      } else if (flightRes.isGliding) {
        // Gentle seagull V-dihedral or quick songbird wing-tuck glide
        const dihedral = species === 'seagull' ? 0.14 + Math.sin(t * 1.4 + a.id) * 0.04 : -0.35;
        lw.rotation.set(0, 0, dihedral);
        rw.rotation.set(0, 0, -dihedral);
      } else {
        const amp = species === 'seagull' ? 0.62 : 0.78;
        const flap = Math.sin(a.bird.wingPhase) * amp;
        const twist = Math.cos(a.bird.wingPhase) * 0.16;
        lw.rotation.set(twist, 0, flap);
        rw.rotation.set(twist, 0, -flap);
      }
    }

    // Tail stabilizing fan & head curiosity scan
    if (a.rig.tailPivot) {
      a.rig.tailPivot.rotation.x = a.bird.phase === 'perch' ? Math.sin(t * 3 + a.id) * 0.12 : -a.vel.y * 0.08;
    }
    a.rig.headPivot.rotation.y =
      a.bird.phase === 'perch' ? Math.sin(t * 2.2 + a.id) * 0.45 : Math.sin(t * 1.1 + a.id) * 0.12;
    a.rig.headPivot.rotation.x = a.callAnimTimer > 0 ? -0.25 : 0;

    // Legs tucked in flight, vertical when perched
    const legPitch = a.bird.phase === 'perch' && Math.abs(a.pos.y - groundY) < 0.35 ? 0 : 0.95;
    for (const leg of a.rig.legs) {
      leg.hip.rotation.x = THREE.MathUtils.lerp(leg.hip.rotation.x, legPitch, Math.min(1, dt * 8));
    }

    // Eye blink & hit emissive flash
    a.blinkTimer -= dt;
    if (a.blinkTimer <= 0) {
      a.blinking = 0.14;
      a.blinkTimer = 2.5 + Math.random() * 4.5;
    }
    if (a.blinking > 0) a.blinking -= dt;
    const lidScale = a.blinking > 0 ? 1.0 : 0.05;
    for (const lid of a.rig.eyelids) {
      lid.scale.y = lidScale;
    }
    for (const mat of a.rig.materials) {
      if (a.hitFlashTimer > 0) mat.emissive.setHex(0xaa1818);
      else mat.emissive.setHex(0x000000);
    }
  }

  private rallyNearbyZombies(caller: AIAgent, targetPos: THREE.Vector3): void {
    if (this.simTime - caller.lastRallyTime < 4.5) return;
    caller.lastRallyTime = this.simTime;
    this.audio.playZombieGrowl(caller.pos);
    this.emitSound(caller.pos, 'zombie_rally', 1.0, caller.id);
    for (const other of this.agents) {
      if (other.id !== caller.id && other.kind === 'zombie' && !other.dead && other.pos.distanceTo(caller.pos) < 22) {
        other.detection = Math.max(other.detection, 0.72);
        other.lastKnownPlayerPos = targetPos.clone();
        other.lastKnownPlayerTime = this.simTime;
      }
    }
  }

  private handleAgentDeathCleanup(a: AIAgent, createItemMeshFn: (itemId: string) => THREE.Group): void {
    // Drops (§8, §9)
    if (a.kind === 'animal') {
      const sp = a.species as AnimalSpecies;
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.4, 0));
      if (sp === 'pig') {
        this.spawnDroppedItem('raw_pork', 1 + (Math.random() < 0.5 ? 1 : 0), dropPos, createItemMeshFn('raw_pork'));
      } else if (sp === 'cow') {
        this.spawnDroppedItem('raw_beef', 1 + (Math.random() < 0.6 ? 1 : 0), dropPos, createItemMeshFn('raw_beef'));
        this.spawnDroppedItem('leather', 1, dropPos.clone().add(new THREE.Vector3(0.2, 0, 0)), createItemMeshFn('leather'), true);
      } else if (sp === 'sheep') {
        this.spawnDroppedItem('raw_mutton', 1, dropPos, createItemMeshFn('raw_mutton'));
        this.spawnDroppedItem('wool', 1, dropPos.clone().add(new THREE.Vector3(-0.2, 0, 0)), createItemMeshFn('wool'));
      } else if (sp === 'chicken') {
        this.spawnDroppedItem('raw_chicken', 1, dropPos, createItemMeshFn('raw_chicken'));
        this.spawnDroppedItem('feather', 1 + (Math.random() < 0.5 ? 1 : 0), dropPos.clone().add(new THREE.Vector3(0.2, 0, 0)), createItemMeshFn('feather'));
      }
    } else if (a.kind === 'fish') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.2, 0));
      const dropItem =
        a.species === 'cod'
          ? 'raw_cod'
          : a.species === 'salmon'
            ? 'raw_salmon'
            : a.species === 'clownfish'
              ? 'clownfish'
              : 'pufferfish';
      this.spawnDroppedItem(dropItem, 1, dropPos, createItemMeshFn(dropItem));
    } else if (a.kind === 'dolphin') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.25, 0));
      this.spawnDroppedItem('raw_cod', 1 + (Math.random() < 0.5 ? 1 : 0), dropPos, createItemMeshFn('raw_cod'));
    } else if (a.kind === 'turtle') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.22, 0));
      this.spawnDroppedItem('seagrass', 1 + (Math.random() < 0.45 ? 1 : 0), dropPos, createItemMeshFn('seagrass'));
    } else if (a.kind === 'bird') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.22, 0));
      const count = a.species === 'seagull' ? 1 + (Math.random() < 0.55 ? 1 : 0) : 1;
      this.spawnDroppedItem('feather', count, dropPos, createItemMeshFn('feather'));
    } else if (a.kind === 'skeleton') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.45, 0));
      const boneCount = 1 + (Math.random() < 0.55 ? 1 : 0);
      this.spawnDroppedItem('bone', boneCount, dropPos.clone().add(new THREE.Vector3(0, 0, 0.18)), createItemMeshFn('bone'));
      if (a.skeletonWeapon === 'bow') {
        const arrowCount = 1 + (Math.random() < 0.55 ? 1 : 0);
        this.spawnDroppedItem('arrow', arrowCount, dropPos, createItemMeshFn('arrow'));
        if (Math.random() < 0.35) {
          const extra = Math.random() < 0.5 ? 'flint' : 'sticks';
          this.spawnDroppedItem(extra, 1, dropPos.clone().add(new THREE.Vector3(0.2, 0, 0)), createItemMeshFn(extra));
        }
      } else {
        this.spawnDroppedItem('sticks', 1 + (Math.random() < 0.45 ? 1 : 0), dropPos, createItemMeshFn('sticks'));
        if (Math.random() < 0.5) {
          this.spawnDroppedItem('flint', 1, dropPos.clone().add(new THREE.Vector3(-0.2, 0, 0)), createItemMeshFn('flint'));
        }
      }
    } else if (a.kind === 'spider') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.35, 0));
      const strCount = 1 + (Math.random() < 0.65 ? 1 : 0);
      this.spawnDroppedItem('string', strCount, dropPos, createItemMeshFn('string'));
    } else if (a.kind === 'creeper') {
      const dropPos = a.pos.clone().add(new THREE.Vector3(0, 0.45, 0));
      const gpCount = 1 + (Math.random() < 0.6 ? 1 : 0);
      this.spawnDroppedItem('gunpowder', gpCount, dropPos, createItemMeshFn('gunpowder'));
    }
    this.particles.spawnBurst(a.pos.x, a.pos.y + 0.6, a.pos.z, new THREE.Color(0.85, 0.85, 0.85), 10, 2.2, 0.16);
    this.removeAgentScene(a);
  }

  private removeAgentScene(a: AIAgent): void {
    this.scene.remove(a.rig.root);
    a.rig.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
    if (a.rig.root.userData?.ownsMaterials) {
      for (const mat of a.rig.materials) {
        mat.dispose();
      }
    }
  }

  public clearAgents(filter: 'all' | 'hostile' | 'passive' = 'all'): number {
    let removed = 0;
    const kept: AIAgent[] = [];
    for (const a of this.agents) {
      const hostile = isHostileKind(a.kind);
      const shouldRemove =
        filter === 'all' || (filter === 'hostile' && hostile) || (filter === 'passive' && !hostile);
      if (shouldRemove) {
        a.dead = true;
        this.removeAgentScene(a);
        removed++;
      } else {
        kept.push(a);
      }
    }
    this.agents = kept;
    return removed;
  }

  public getDebugSnapshot(playerPos: THREE.Vector3): AIDebugSnapshot {
    let animals = 0;
    let zombies = 0;
    let skeletons = 0;
    let hunting = 0;
    let sieging = 0;
    const animalActs: Record<string, number> = {};
    const zombieActs: Record<string, number> = {};
    let closest: AIAgent | null = null;
    let closestDist = Infinity;

    for (const a of this.agents) {
      if (a.dead) continue;
      if (a.kind === 'animal' || a.kind === 'fish' || a.kind === 'dolphin' || a.kind === 'turtle' || a.kind === 'bird') {
        animals++;
        animalActs[a.currentAction] = (animalActs[a.currentAction] || 0) + 1;
      } else {
        if (a.kind === 'skeleton') skeletons++;
        else zombies++;
        zombieActs[a.currentAction] = (zombieActs[a.currentAction] || 0) + 1;
        if (a.zombieState === 'Hunt' || a.zombieState === 'Attack') hunting++;
        if (a.zombieState === 'Siege') sieging++;
      }
      const d = a.pos.distanceTo(playerPos);
      if (d < closestDist) {
        closestDist = d;
        closest = a;
      }
    }

    const topKey = (m: Record<string, number>) =>
      Object.entries(m).sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'idle';

    return {
      totalAgents: animals + zombies + skeletons,
      animalCount: animals,
      zombieCount: zombies,
      skeletonCount: skeletons,
      huntingCount: hunting,
      siegingCount: sieging,
      topAnimalAction: topKey(animalActs),
      topZombieAction: topKey(zombieActs),
      perceptionMs: this.lastPerceptionMs,
      utilityMs: this.lastUtilityMs,
      htnMs: this.lastHTNMs,
      pathMs: this.lastPathMs,
      pathRequestsPerSec: this.pathServer.requestsLastSec,
      closestAgentDump: closest
        ? {
            id: closest.id,
            label:
              closest.kind === 'skeleton'
                ? `skeleton (${closest.skeletonWeapon === 'bow' ? 'Bogen' : 'Schwert'})`
                : `${closest.species}${closest.isBaby ? ' (Jungtier)' : ''}`,
            goal: closest.currentGoal,
            action: closest.currentAction,
            role:
              isHostileKind(closest.kind)
                ? `${closest.zombieState} / ${closest.packRole}`
                : closest.kind === 'turtle' && closest.turtle
                  ? getTurtlePhaseLabel(closest.turtle.phase, 'de')
                  : closest.kind === 'bird' && closest.bird
                    ? getBirdPhaseLabel(closest.species as BirdSpecies, closest.bird.phase, 'de')
                    : `Fam:${closest.playerFamiliarity.toFixed(2)}`,
            detection: closest.detection,
            hp: closest.hp,
            htnTasks: closest.htnQueue.map((t) => t.name),
            blackboardKeys: Object.entries(closest.blackboard).map(([k, v]) => [k, `c=${v.confidence.toFixed(2)} (${v.source})`]),
            pathPoints: closest.path.slice(closest.pathIndex).map((p) => [p.x, p.y, p.z]),
          }
        : null,
      recentSoundNodes: this.soundEvents.slice(-6).map((s) => ({
        x: s.pos.x,
        y: s.pos.y,
        z: s.pos.z,
        radius: s.radius,
        tag: s.tag,
      })),
      directorSectorHeat: [...this.directorStats.sectorHeat],
      directorAggression: this.directorStats.aggressionLevel,
    };
  }

  public dispose(): void {
    for (const a of this.agents) this.removeAgentScene(a);
    this.agents = [];
    for (const n of this.turtleNests) this.removeTurtleNestScene(n);
    this.turtleNests = [];
    for (const d of this.droppedItems) {
      this.scene.remove(d.mesh);
    }
    this.droppedItems = [];
  }
}
