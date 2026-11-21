// ============================================================================
// CHUNK & VOXEL WORLD ENGINE: ASYNC WORLDGEN, CROSS-CHUNK MESHING, PHYSICS
// ============================================================================

import * as THREE from 'three';
import {
  AI_CONFIG,
  BLOCK_IDS,
  BLOCKS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  WATER_LEVEL,
  isDoorOrGateBlock,
  isLandPlant,
  isLeavesBlock,
  isSlabBlock,
  isWaterLoggedPlant,
  isWoodBlock,
  type BlockId,
} from './constants';
import { getBiomeBlend, getTerrainHeight, hash3D, isColdSnowyZoneAt, isPermanentSnowColumn } from './noise';
import {
  SNOW_MAX_LAYERS,
  SNOW_NATURAL_MAX_LAYERS,
  canSnowAccumulateOn,
  getBedPartnerOffset,
  getChunkSnowSweepColumn,
  getDoubleChestPartnerOffset,
  getSnowLayerHeight,
  isCactusSupportedOn,
  isDoorSupportedOn,
  isLadderSupportedOn,
  isLandPlantSupportedOn,
  isSnowLayerSupportedOn,
  isTorchSupportedOn,
  isWaterLoggedPlantSupportedOn,
  stepSnowLayerGrowth,
  stepSnowLayerMelt,
  type BlockMeta,
} from './rules';
import { getTileUVRect, type PBRAtlasSet } from './textures';
import {
  FACE_DIRS,
  NEIGHBOR_MASK_E,
  NEIGHBOR_MASK_N,
  NEIGHBOR_MASK_S,
  NEIGHBOR_MASK_W,
  PADDED_SIZE,
  buildChunkMeshBuffers,
  generateChunkBlocks,
  paddedBlockIndex,
  paddedSkyIndex,
  pickMeadowFlower,
  type AtlasLayout,
  type ChunkMeshInput,
  type ChunkMeshResult,
  type GeneratedChestInfo,
  type SolidMeshBuffers,
  type WaterMeshBuffers,
} from './chunkCore';
import type { ChunkWorkerPoolLike } from './chunkWorkerClient';
import {
  MAX_BLOCK_LIGHT,
  seedChunkBlockLight,
  updateBlockLightAt,
  type BlockLightAccessor,
} from './lighting';
import {
  WATER_LEVEL_SOURCE,
  WATER_TICK_INTERVAL_SEC,
  isWaterLikeBlock,
  stepWaterCell,
  type WaterWorldAccessor,
} from './water';

export { isWaterLoggedPlant } from './constants';
export { pickMeadowFlower } from './chunkCore';

const _losDir = new THREE.Vector3();

export interface Chunk {
  cx: number;
  cz: number;
  key: string;
  blocks: Uint8Array;
  skyTop: Uint8Array; // Highest opaque block Y per (x,z) column
  blockLight: Uint8Array; // Per-voxel flood-filled block light (0..15)
  opaqueMesh: THREE.Mesh | null;
  cutoutMesh: THREE.Mesh | null;
  waterMesh: THREE.Mesh | null;
  dirty: boolean;
  priorityMesh?: boolean;
  hasBlockLight?: boolean;
  generated: boolean;
  version: number;
  lastMeshedVersion?: number;
}

export interface RaycastHit {
  wx: number;
  wy: number;
  wz: number;
  nx: number;
  ny: number;
  nz: number;
  blockId: BlockId;
  distance: number;
}

export interface LandedBlockEvent {
  x: number;
  y: number;
  z: number;
  blockId: BlockId;
  impactSpeed: number;
}

export interface PoppedBlockEvent {
  wx: number;
  wy: number;
  wz: number;
  blockId: BlockId;
}

interface FallingBlockEntity {
  x: number; // block grid x
  y: number; // continuous bottom Y
  z: number; // block grid z
  vy: number;
  delay: number;
  blockId: BlockId;
  mesh: THREE.Mesh | null;
  shatterOnLand?: boolean;
}

// Face definitions live in ./chunkCore (shared with WebWorker)

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function localIndex(lx: number, ly: number, lz: number): number {
  return (ly * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
}

export class VoxelWorld {
  public seed: number;
  public chunks = new Map<string, Chunk>();
  public diffs = new Map<string, Map<number, number>>();
  public grazedAt = new Map<string, number>(); // "wx,wy,wz" -> simTime when grazed
  public playerPlacedBlocks = new Set<string>(); // tracks player-built blocks for Zombie siege/path logic
  public blockMeta = new Map<string, BlockMeta>();
  public torchPositions = new Set<string>(); // "wx,wy,wz" of active placed torches for ember particles
  public snowLayers = new Map<string, number>(); // "wx,wy,wz" -> 1..8 layers
  public waterLevels = new Map<string, number>(); // "wx,wy,wz" -> 1..8 (absent = source level 0)
  public generatedChests = new Map<string, { kind: 'ruin' | 'buried' | 'mine'; ruinX?: number; ruinZ?: number }>();
  public newlyGeneratedChests: Array<{
    key: string;
    kind: 'ruin' | 'buried' | 'mine';
    ruinX?: number;
    ruinZ?: number;
  }> = [];
  public worldVersion = 1;

  public sceneGroup = new THREE.Group();
  private atlas: PBRAtlasSet;
  private opaqueMat: THREE.Material;
  private cutoutMat: THREE.Material;
  private waterMat: THREE.Material;
  private genQueue: Array<{ cx: number; cz: number }> = [];
  private queuedSet = new Set<string>();
  private workerPool: ChunkWorkerPoolLike | null = null;
  private workerPendingGen = new Set<string>();
  private workerPendingMesh = new Map<string, number>();
  private lastStreamCenterCx = 0;
  private lastStreamCenterCz = 0;
  private lastStreamRenderDist = 6;
  private fallingQueue: Array<[number, number, number]> = [];
  private fallingQueueSet = new Set<string>();
  private fallingBlocks: FallingBlockEntity[] = [];
  private fallingGeos = new Map<BlockId, THREE.BufferGeometry>();
  private collapsingStalactite = false;
  private landedEvents: LandedBlockEvent[] = [];
  private poppedBlocks: PoppedBlockEvent[] = [];
  private waterQueue: Array<[number, number, number]> = [];
  private waterQueueSet = new Set<string>();
  private waterTickAccum = 0;
  private lightPriorityEdit = false;
  private coveredPlants = new Map<string, BlockId>(); // "wx,wy,wz" -> flower/tall grass buried under snow
  private snowSweepCursor = 0;
  private snowSweepEpoch = 0;
  private snowSweepTargetLayer = 1;
  private coldSnowSweepCursor = 0;
  private coldSnowSweepEpoch = 0;
  private coldSnowSweepTargetLayer = 2;
  private meltSweepCursor = 0;
  private meltSweepEpoch = 0;
  public activeSnowBlanketLayers = 0;
  public activeColdSnowLayers = 1;
  private simTime = 0;
  private randomTickAccum = 0;
  private readonly lightAccessor: BlockLightAccessor;
  private readonly waterAccessor: WaterWorldAccessor;

  constructor(
    seed: number,
    atlas: PBRAtlasSet,
    opaqueMat: THREE.Material,
    cutoutMat: THREE.Material,
    waterMat: THREE.Material,
    workerPool?: ChunkWorkerPoolLike | null
  ) {
    this.seed = seed;
    this.atlas = atlas;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    this.waterMat = waterMat;

    this.lightAccessor = {
      getBlock: (wx, wy, wz) => this.getBlock(wx, wy, wz),
      getBlockLight: (wx, wy, wz) => this.getBlockLight(wx, wy, wz),
      setBlockLight: (wx, wy, wz, level) => this.setBlockLight(wx, wy, wz, level),
      isLitFurnace: (wx, wy, wz) => Boolean(this.blockMeta.get(`${wx},${wy},${wz}`)?.lit),
      isLoaded: (wx, wz) => {
        const c = this.chunks.get(chunkKey(Math.floor(wx / CHUNK_SIZE), Math.floor(wz / CHUNK_SIZE)));
        return Boolean(c && c.generated);
      },
    };

    this.waterAccessor = {
      getBlock: (wx, wy, wz) => this.getBlock(wx, wy, wz),
      getWaterLevel: (wx, wy, wz) => this.getWaterLevel(wx, wy, wz),
      setWaterBlock: (wx, wy, wz, level) => {
        const bx = Math.floor(wx);
        const by = Math.floor(wy);
        const bz = Math.floor(wz);
        const posKey = `${bx},${by},${bz}`;
        const prev = this.getBlock(bx, by, bz);
        if (isWaterLoggedPlant(prev)) return;
        if (prev === BLOCK_IDS.TORCH) {
          this.poppedBlocks.push({ wx: bx, wy: by, wz: bz, blockId: BLOCK_IDS.TORCH });
        }
        if (level <= WATER_LEVEL_SOURCE) {
          this.waterLevels.delete(posKey);
        } else {
          this.waterLevels.set(posKey, level);
        }
        if (prev !== BLOCK_IDS.WATER) {
          this.setBlock(bx, by, bz, BLOCK_IDS.WATER, true, false);
        } else {
          this.markDirtyWithNeighbors(bx, bz, false);
          this.worldVersion++;
        }
      },
      clearWaterBlock: (wx, wy, wz) => {
        const bx = Math.floor(wx);
        const by = Math.floor(wy);
        const bz = Math.floor(wz);
        this.waterLevels.delete(`${bx},${by},${bz}`);
        if (this.getBlock(bx, by, bz) === BLOCK_IDS.WATER) {
          this.setBlock(bx, by, bz, BLOCK_IDS.AIR, true, false);
        }
      },
      isSolidSupport: (wx, wy, wz) => this.isSolid(wx, wy, wz),
      isLoaded: (wx, wz) => {
        const c = this.chunks.get(chunkKey(Math.floor(wx / CHUNK_SIZE), Math.floor(wz / CHUNK_SIZE)));
        return Boolean(c && c.generated);
      },
    };

    if (workerPool) {
      this.attachWorkerPool(workerPool);
    }
  }

  public attachWorkerPool(pool: ChunkWorkerPoolLike | null): void {
    this.workerPool = pool;
    this.workerPendingGen.clear();
    this.workerPendingMesh.clear();
    if (!pool) return;
    pool.setCallbacks({
      onGenerated: (msg) => this.handleWorkerGenerated(msg),
      onMeshed: (msg) => this.handleWorkerMeshed(msg),
    });
  }

  public get isWorkerEnabled(): boolean {
    return Boolean(this.workerPool?.isActive);
  }

  public setMaterials(
    atlas: PBRAtlasSet,
    opaqueMat: THREE.Material,
    cutoutMat: THREE.Material,
    waterMat?: THREE.Material
  ): void {
    this.atlas = atlas;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    if (waterMat) this.waterMat = waterMat;
    for (const geo of this.fallingGeos.values()) geo.dispose();
    this.fallingGeos.clear();
    for (const fb of this.fallingBlocks) {
      if (fb.mesh) {
        fb.mesh.material = opaqueMat;
        fb.mesh.geometry = this.getFallingBlockGeo(fb.blockId);
      }
    }
    for (const chunk of this.chunks.values()) {
      if (chunk.opaqueMesh) chunk.opaqueMesh.material = opaqueMat;
      if (chunk.cutoutMesh) chunk.cutoutMesh.material = cutoutMat;
      if (chunk.waterMesh && waterMat) chunk.waterMesh.material = waterMat;
      chunk.dirty = true;
    }
  }

  public loadDiffs(savedDiffs: Array<[string, Array<[number, number]>]>): void {
    this.diffs.clear();
    for (const [key, entries] of savedDiffs) {
      const m = new Map<number, number>();
      for (const [idx, bid] of entries) {
        m.set(idx, bid);
      }
      this.diffs.set(key, m);
    }
  }

  public exportDiffs(): Array<[string, Array<[number, number]>]> {
    const out: Array<[string, Array<[number, number]>]> = [];
    for (const [key, m] of this.diffs.entries()) {
      if (m.size > 0) {
        out.push([key, Array.from(m.entries())]);
      }
    }
    return out;
  }

  public loadSnowLayers(entries?: Array<[string, number]>): void {
    this.snowLayers.clear();
    if (!entries) return;
    for (const [posKey, layers] of entries) {
      const clamped = Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers)));
      this.snowLayers.set(posKey, clamped);
    }
  }

  public exportSnowLayers(): Array<[string, number]> {
    return Array.from(this.snowLayers.entries());
  }

  public getCoveredPlant(wx: number, wy: number, wz: number): BlockId | undefined {
    return this.coveredPlants.get(`${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`);
  }

  public loadCoveredPlants(entries?: Array<[string, number]>): void {
    this.coveredPlants.clear();
    if (!entries) return;
    for (const [posKey, blockId] of entries) {
      if (isLandPlant(blockId)) {
        this.coveredPlants.set(posKey, blockId as BlockId);
      }
    }
  }

  public exportCoveredPlants(): Array<[string, number]> {
    return Array.from(this.coveredPlants.entries());
  }

  public loadTorchFacings(entries?: Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']>): void {
    this.torchPositions.clear();
    if (!entries) return;
    for (const [posKey, facing] of entries) {
      const prev = this.blockMeta.get(posKey) ?? {};
      this.blockMeta.set(posKey, { ...prev, facing });
      this.torchPositions.add(posKey);
    }
  }

  public exportTorchFacings(): Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']> {
    const out: Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']> = [];
    for (const posKey of this.torchPositions) {
      const facing = this.blockMeta.get(posKey)?.facing ?? 'UP';
      out.push([posKey, facing]);
    }
    return out;
  }

  public loadBlockMeta(entries?: Array<[string, BlockMeta]>): void {
    if (!entries) return;
    for (const [posKey, meta] of entries) {
      if (!meta || typeof meta !== 'object') continue;
      const prev = this.blockMeta.get(posKey) ?? {};
      this.blockMeta.set(posKey, { ...prev, ...meta });
    }
  }

  public exportBlockMeta(): Array<[string, BlockMeta]> {
    const out: Array<[string, BlockMeta]> = [];
    for (const [posKey, meta] of this.blockMeta.entries()) {
      if (
        meta &&
        (meta.facing !== undefined ||
          meta.lit !== undefined ||
          meta.open !== undefined ||
          meta.half !== undefined ||
          meta.chestHalf !== undefined ||
          meta.bedPart !== undefined)
      ) {
        out.push([posKey, { ...meta }]);
      }
    }
    return out;
  }

  public loadWaterLevels(entries?: Array<[string, number]>): void {
    this.waterLevels.clear();
    if (!entries) return;
    for (const [posKey, level] of entries) {
      const clamped = Math.max(1, Math.min(8, Math.round(level)));
      this.waterLevels.set(posKey, clamped);
    }
  }

  public exportWaterLevels(): Array<[string, number]> {
    return Array.from(this.waterLevels.entries());
  }

  public getWaterLevel(wx: number, wy: number, wz: number): number {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const bid = this.getBlock(bx, by, bz);
    if (bid !== BLOCK_IDS.WATER && !isWaterLoggedPlant(bid)) return -1;
    return this.waterLevels.get(`${bx},${by},${bz}`) ?? WATER_LEVEL_SOURCE;
  }

  public getBlockLight(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return 0;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return 0;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    return chunk.blockLight[localIndex(lx, by, lz)];
  }

  public setBlockLight(wx: number, wy: number, wz: number, level: number): boolean {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return false;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return false;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    const idx = localIndex(lx, by, lz);
    const clamped = level <= 0 ? 0 : level >= MAX_BLOCK_LIGHT ? MAX_BLOCK_LIGHT : level;
    if (chunk.blockLight[idx] === clamped) return false;
    chunk.blockLight[idx] = clamped;
    if (clamped > 0) chunk.hasBlockLight = true;
    this.markDirtyWithNeighbors(bx, bz, this.lightPriorityEdit);
    return true;
  }

  private markDirtyWithNeighbors(bx: number, bz: number, priority = false): void {
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    this.markDirty(cx, cz, priority);
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    if (lx === 0) this.markDirty(cx - 1, cz, priority);
    if (lx === CHUNK_SIZE - 1) this.markDirty(cx + 1, cz, priority);
    if (lz === 0) this.markDirty(cx, cz - 1, priority);
    if (lz === CHUNK_SIZE - 1) this.markDirty(cx, cz + 1, priority);
  }

  public enqueueWaterCell(wx: number, wy: number, wz: number): void {
    if (wy <= 0 || wy >= CHUNK_HEIGHT - 1) return;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const k = `${bx},${by},${bz}`;
    if (this.waterQueueSet.has(k)) return;
    this.waterQueueSet.add(k);
    this.waterQueue.push([bx, by, bz]);
  }

  public enqueueWaterAround(wx: number, wy: number, wz: number): void {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const coords: Array<[number, number, number]> = [
      [bx, by, bz],
      [bx + 1, by, bz],
      [bx - 1, by, bz],
      [bx, by, bz + 1],
      [bx, by, bz - 1],
      [bx, by + 1, bz],
      [bx, by - 1, bz],
    ];
    for (const [cx, cy, cz] of coords) {
      if (cy <= 0 || cy >= CHUNK_HEIGHT - 1) continue;
      if (isWaterLikeBlock(this.getBlock(cx, cy, cz))) {
        this.enqueueWaterCell(cx, cy, cz);
      }
    }
  }

  public placeWaterSource(wx: number, wy: number, wz: number, byPlayer = true): void {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    if (by <= 0 || by >= CHUNK_HEIGHT - 1) return;
    const posKey = `${bx},${by},${bz}`;
    const prev = this.getBlock(bx, by, bz);
    if (prev === BLOCK_IDS.TORCH) {
      this.poppedBlocks.push({ wx: bx, wy: by, wz: bz, blockId: BLOCK_IDS.TORCH });
    }
    this.waterLevels.delete(posKey);
    if (prev !== BLOCK_IDS.WATER) {
      this.setBlock(bx, by, bz, BLOCK_IDS.WATER, true, byPlayer);
    } else {
      this.markDirtyWithNeighbors(bx, bz, byPlayer);
      this.worldVersion++;
    }
    this.enqueueWaterCell(bx, by, bz);
    this.enqueueWaterAround(bx, by, bz);
  }

  public scoopWaterSource(wx: number, wy: number, wz: number, byPlayer = true): boolean {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    if (this.getBlock(bx, by, bz) !== BLOCK_IDS.WATER) return false;
    if (this.getWaterLevel(bx, by, bz) !== WATER_LEVEL_SOURCE) return false;
    this.waterLevels.delete(`${bx},${by},${bz}`);
    this.setBlock(bx, by, bz, BLOCK_IDS.AIR, true, byPlayer);
    this.enqueueWaterAround(bx, by, bz);
    return true;
  }

  public stepWaterTickNow(maxCells = 64): number {
    if (this.waterQueue.length === 0) return 0;
    const waveSize = Math.min(maxCells, this.waterQueue.length);
    const nextNotify: Array<[number, number, number]> = [];
    let changedCount = 0;

    for (let i = 0; i < waveSize; i++) {
      const [wx, wy, wz] = this.waterQueue.shift()!;
      this.waterQueueSet.delete(`${wx},${wy},${wz}`);
      const res = stepWaterCell(this.waterAccessor, wx, wy, wz);
      if (res.changed) {
        changedCount++;
        for (const coord of res.notifyCoords) {
          nextNotify.push(coord);
        }
      }
    }

    for (const [nx, ny, nz] of nextNotify) {
      if (isWaterLikeBlock(this.getBlock(nx, ny, nz))) {
        this.enqueueWaterCell(nx, ny, nz);
      }
    }
    return changedCount;
  }

  public stepWaterFlow(dt: number, maxCellsPerTick = 64): number {
    if (this.waterQueue.length === 0) {
      this.waterTickAccum = 0;
      return 0;
    }
    this.waterTickAccum += dt;
    if (this.waterTickAccum < WATER_TICK_INTERVAL_SEC) return 0;
    this.waterTickAccum = Math.min(this.waterTickAccum - WATER_TICK_INTERVAL_SEC, WATER_TICK_INTERVAL_SEC);
    return this.stepWaterTickNow(maxCellsPerTick);
  }

  public consumePoppedBlocks(): PoppedBlockEvent[] {
    if (this.poppedBlocks.length === 0) return [];
    const copy = this.poppedBlocks;
    this.poppedBlocks = [];
    return copy;
  }

  public getTorchTipPosition(wx: number, wy: number, wz: number): [number, number, number] {
    const facing = this.blockMeta.get(`${wx},${wy},${wz}`)?.facing ?? 'UP';
    if (facing === 'E') return [wx + 0.30, wy + 0.86, wz + 0.5];
    if (facing === 'W') return [wx + 0.70, wy + 0.86, wz + 0.5];
    if (facing === 'S') return [wx + 0.5, wy + 0.86, wz + 0.30];
    if (facing === 'N') return [wx + 0.5, wy + 0.86, wz + 0.70];
    return [wx + 0.5, wy + 0.72, wz + 0.5];
  }

  public getSnowLayers(wx: number, wy: number, wz: number): number {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const saved = this.snowLayers.get(`${bx},${by},${bz}`);
    if (saved !== undefined) return saved;
    return this.getBlock(bx, by, bz) === BLOCK_IDS.SNOW_LAYER ? 1 : 0;
  }

  public setSnowLayer(
    wx: number,
    wy: number,
    wz: number,
    layers: number,
    recordDiff = true,
    byPlayer = false
  ): void {
    if (wy <= 0 || wy >= CHUNK_HEIGHT) return;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const clamped = Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers)));
    const posKey = `${bx},${by},${bz}`;
    const curBlock = this.getBlock(bx, by, bz);
    if (curBlock !== BLOCK_IDS.SNOW_LAYER) {
      this.snowLayers.set(posKey, clamped);
      this.setBlock(bx, by, bz, BLOCK_IDS.SNOW_LAYER, recordDiff, byPlayer);
      return;
    }
    const prevLayers = this.snowLayers.get(posKey) ?? 1;
    if (prevLayers === clamped) return;
    this.snowLayers.set(posKey, clamped);
    if (byPlayer) this.playerPlacedBlocks.add(posKey);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    this.markDirty(cx, cz);
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) this.markDirty(cx, cz + 1);
    this.worldVersion++;
  }

  public getChunk(cx: number, cz: number): Chunk | undefined {
    return this.chunks.get(chunkKey(cx, cz));
  }

  public getBlock(wx: number, wy: number, wz: number): BlockId {
    if (wy < 0) return BLOCK_IDS.BEDROCK;
    if (wy >= CHUNK_HEIGHT) return BLOCK_IDS.AIR;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return BLOCK_IDS.AIR;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    return chunk.blocks[localIndex(lx, by, lz)] as BlockId;
  }

  public isSolid(wx: number, wy: number, wz: number): boolean {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const id = this.getBlock(bx, by, bz);
    if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER) return false;
    if (isDoorOrGateBlock(id) && this.blockMeta.get(`${bx},${by},${bz}`)?.open) {
      return false;
    }
    return BLOCKS[id]?.solid ?? false;
  }

  /**
   * Returns the world Y top surface of block (bx, by, bz) if it is solid,
   * accounting for fractional snow layers, slabs, fences, and open doors/gates, or null if non-solid.
   */
  public sampleSolidTopY(bx: number, by: number, bz: number): number | null {
    const id = this.getBlock(bx, by, bz);
    if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER || !BLOCKS[id]?.solid) return null;
    const meta = this.blockMeta.get(`${bx},${by},${bz}`);
    if (isDoorOrGateBlock(id) && meta?.open) return null;
    if (id === BLOCK_IDS.SNOW_LAYER) {
      return by + getSnowLayerHeight(this.getSnowLayers(bx, by, bz));
    }
    if (isSlabBlock(id)) {
      return by + (meta?.half === 'top' || meta?.half === 'double' ? 1.0 : 0.5);
    }
    if (id === BLOCK_IDS.WOODEN_FENCE || id === BLOCK_IDS.FENCE_GATE) {
      return by + 1.55;
    }
    return by + 1;
  }

  public isWater(wx: number, wy: number, wz: number): boolean {
    const id = this.getBlock(wx, wy, wz);
    return id === BLOCK_IDS.WATER || isWaterLoggedPlant(id);
  }

  public isOpaque(wx: number, wy: number, wz: number): boolean {
    const id = this.getBlock(wx, wy, wz);
    if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER) return false;
    return !(BLOCKS[id]?.transparent ?? true);
  }

  public setBlock(wx: number, wy: number, wz: number, blockId: BlockId, recordDiff = true, byPlayer = false): void {
    if (wy <= 0 || wy >= CHUNK_HEIGHT) return;
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk || !chunk.generated) return;

    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    const idx = localIndex(lx, by, lz);
    const prev = chunk.blocks[idx];
    if (prev === blockId) return;

    chunk.blocks[idx] = blockId;
    chunk.version++;
    chunk.dirty = true;
    if (byPlayer) chunk.priorityMesh = true;
    this.worldVersion++;
    this.updateColumnSkyTop(chunk, lx, lz);

    if (recordDiff) {
      let dMap = this.diffs.get(key);
      if (!dMap) {
        dMap = new Map();
        this.diffs.set(key, dMap);
      }
      dMap.set(idx, blockId);
    }

    const posKey = `${bx},${by},${bz}`;
    if (blockId === BLOCK_IDS.TORCH) {
      this.torchPositions.add(posKey);
    } else if (prev === BLOCK_IDS.TORCH) {
      this.torchPositions.delete(posKey);
    }

    if (blockId !== BLOCK_IDS.SNOW_LAYER) {
      this.snowLayers.delete(posKey);
      if (byPlayer || blockId !== BLOCK_IDS.AIR) {
        this.coveredPlants.delete(posKey);
      }
    } else if (!this.snowLayers.has(posKey)) {
      this.snowLayers.set(posKey, 1);
    }

    if (blockId !== BLOCK_IDS.WATER) {
      this.waterLevels.delete(posKey);
    }

    if (byPlayer && blockId !== BLOCK_IDS.AIR) {
      this.playerPlacedBlocks.add(posKey);
    } else if (blockId === BLOCK_IDS.AIR) {
      const removedMeta = this.blockMeta.get(posKey);
      this.playerPlacedBlocks.delete(posKey);
      this.grazedAt.delete(posKey);
      this.blockMeta.delete(posKey);
      if (removedMeta?.chestHalf) {
        const [pdx, pdz] = getDoubleChestPartnerOffset(removedMeta.facing, removedMeta.chestHalf);
        const px = bx + pdx;
        const pz = bz + pdz;
        const pKey = `${px},${by},${pz}`;
        const pMeta = this.blockMeta.get(pKey);
        if (pMeta?.chestHalf && this.getBlock(px, by, pz) === BLOCK_IDS.STORAGE_CHEST) {
          this.setBlockMeta(px, by, pz, { ...pMeta, chestHalf: undefined });
        }
      }
    }

    // Mark adjacent chunks dirty if on chunk edge for cross-chunk face culling & AO
    if (lx === 0) this.markDirty(cx - 1, cz, byPlayer);
    if (lx === CHUNK_SIZE - 1) this.markDirty(cx + 1, cz, byPlayer);
    if (lz === 0) this.markDirty(cx, cz - 1, byPlayer);
    if (lz === CHUNK_SIZE - 1) this.markDirty(cx, cz + 1, byPlayer);

    // Propagate voxel block-light BFS incrementally
    const prevLightPrio = this.lightPriorityEdit;
    this.lightPriorityEdit = prevLightPrio || byPlayer;
    updateBlockLightAt(this.lightAccessor, bx, by, bz);
    this.lightPriorityEdit = prevLightPrio;

    // Always wake adjacent water cells when any block changes (e.g. digging tunnels, placing blocks above/below water)
    this.enqueueWaterAround(bx, by, bz);

    // Trigger gravity checks for this block and column above
    if (BLOCKS[blockId]?.gravity) {
      this.enqueueFalling(bx, by, bz);
    }
    if (!isTorchSupportedOn(blockId)) {
      // Break floor torch directly above if its support disappeared and emit drop event
      if (by + 1 < CHUNK_HEIGHT && this.getBlock(bx, by + 1, bz) === BLOCK_IDS.TORCH) {
        const upFacing = this.blockMeta.get(`${bx},${by + 1},${bz}`)?.facing ?? 'UP';
        if (upFacing === 'UP') {
          this.poppedBlocks.push({ wx: bx, wy: by + 1, wz: bz, blockId: BLOCK_IDS.TORCH });
          this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
        }
      }
      // Break wall-mounted torches & ladders attached to the 4 side faces of this block and emit drop events
      const wallChecks: Array<[number, number, 'E' | 'W' | 'S' | 'N']> = [
        [bx + 1, bz, 'E'],
        [bx - 1, bz, 'W'],
        [bx, bz + 1, 'S'],
        [bx, bz - 1, 'N'],
      ];
      for (const [nx, nz, expectedFacing] of wallChecks) {
        const nb = this.getBlock(nx, by, nz);
        if (nb === BLOCK_IDS.TORCH || (nb === BLOCK_IDS.LADDER && !isLadderSupportedOn(blockId))) {
          const nf = this.blockMeta.get(`${nx},${by},${nz}`)?.facing ?? 'UP';
          if (nf === expectedFacing) {
            this.poppedBlocks.push({ wx: nx, wy: by, wz: nz, blockId: nb });
            this.setBlock(nx, by, nz, BLOCK_IDS.AIR, recordDiff, false);
          }
        }
      }
    }
    if (!isTorchSupportedOn(blockId) && !this.collapsingStalactite) {
      this.checkStalactiteCollapseAround(bx, by, bz, recordDiff);
    }
    if (!isDoorSupportedOn(blockId) && by + 1 < CHUNK_HEIGHT) {
      if (this.getBlock(bx, by + 1, bz) === BLOCK_IDS.WOODEN_DOOR) {
        const dMeta = this.blockMeta.get(`${bx},${by + 1},${bz}`);
        if (dMeta?.half !== 'top') {
          this.poppedBlocks.push({ wx: bx, wy: by + 1, wz: bz, blockId: BLOCK_IDS.WOODEN_DOOR });
          this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
          if (by + 2 < CHUNK_HEIGHT && this.getBlock(bx, by + 2, bz) === BLOCK_IDS.WOODEN_DOOR) {
            this.setBlock(bx, by + 2, bz, BLOCK_IDS.AIR, recordDiff, false);
          }
        }
      }
    }
    if (blockId !== BLOCK_IDS.AIR && by + 1 < CHUNK_HEIGHT) {
      const aboveImmediate = this.getBlock(bx, by + 1, bz);
      if (aboveImmediate === BLOCK_IDS.CACTUS && !isCactusSupportedOn(blockId)) {
        for (let yy = by + 1; yy < Math.min(CHUNK_HEIGHT, by + 24); yy++) {
          if (this.getBlock(bx, yy, bz) !== BLOCK_IDS.CACTUS) break;
          this.poppedBlocks.push({ wx: bx, wy: yy, wz: bz, blockId: BLOCK_IDS.CACTUS });
          this.setBlock(bx, yy, bz, BLOCK_IDS.AIR, recordDiff, false);
        }
      } else if (aboveImmediate === BLOCK_IDS.SNOW_LAYER && !isSnowLayerSupportedOn(blockId, 0)) {
        this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
      } else if (isLandPlant(aboveImmediate) && !isLandPlantSupportedOn(blockId)) {
        this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
      } else if (isWaterLoggedPlant(aboveImmediate) && !isWaterLoggedPlantSupportedOn(blockId)) {
        const replacement = by + 1 <= WATER_LEVEL ? BLOCK_IDS.WATER : BLOCK_IDS.AIR;
        this.setBlock(bx, by + 1, bz, replacement, recordDiff, false);
      }
    }
    if (blockId === BLOCK_IDS.AIR) {
      for (let yy = by + 1; yy < Math.min(CHUNK_HEIGHT, by + 24); yy++) {
        const above = this.getBlock(bx, yy, bz);
        if (BLOCKS[above]?.gravity) {
          this.enqueueFalling(bx, yy, bz);
        } else if (isLandPlant(above) || isWaterLoggedPlant(above)) {
          // Break unsupported plants (restoring water if submerged)
          const replacement = yy <= WATER_LEVEL && isWaterLoggedPlant(above) ? BLOCK_IDS.WATER : BLOCK_IDS.AIR;
          this.setBlock(bx, yy, bz, replacement, recordDiff, false);
        } else if (above === BLOCK_IDS.SNOW_LAYER) {
          this.setBlock(bx, yy, bz, BLOCK_IDS.AIR, recordDiff, false);
        } else if (above === BLOCK_IDS.CACTUS) {
          const belowAbove = this.getBlock(bx, yy - 1, bz);
          if (!isCactusSupportedOn(belowAbove)) {
            this.poppedBlocks.push({ wx: bx, wy: yy, wz: bz, blockId: BLOCK_IDS.CACTUS });
            this.setBlock(bx, yy, bz, BLOCK_IDS.AIR, recordDiff, false);
          } else {
            break;
          }
        } else if (above !== BLOCK_IDS.AIR) {
          break;
        }
      }
    }
  }

  private enqueueFalling(bx: number, by: number, bz: number): void {
    const k = `${bx},${by},${bz}`;
    if (this.fallingQueueSet.has(k)) return;
    this.fallingQueueSet.add(k);
    this.fallingQueue.push([bx, by, bz]);
  }

  public getActiveFallingBlockCount(): number {
    return this.fallingBlocks.length;
  }

  /**
   * Collapses unsupported hanging stalactites below (bx, by, bz) or unsupported
   * rising stalagmites above (bx, by, bz) into falling dripstone entities that
   * shatter on impact into collectible dripstone drops.
   */
  private checkStalactiteCollapseAround(bx: number, by: number, bz: number, recordDiff: boolean): void {
    this.collapsingStalactite = true;
    try {
      // 1. Hanging stalactite chain below the removed ceiling/upper segment
      if (by - 1 >= 1 && this.getBlock(bx, by - 1, bz) === BLOCK_IDS.STALACTITE) {
        let chainBottom = by - 1;
        while (chainBottom > 1 && this.getBlock(bx, chainBottom - 1, bz) === BLOCK_IDS.STALACTITE) {
          chainBottom--;
        }
        const hasFloorAnchor =
          chainBottom - 1 >= 0 && isTorchSupportedOn(this.getBlock(bx, chainBottom - 1, bz));
        if (!hasFloorAnchor) {
          for (let sy = by - 1; sy >= chainBottom; sy--) {
            const delay = Math.min(0.14, (by - 1 - sy) * 0.025);
            this.spawnFallingDripstone(bx, sy, bz, delay, recordDiff);
          }
        }
      }

      // 2. Rising stalagmite chain above a removed floor/lower segment
      if (by + 1 < CHUNK_HEIGHT && this.getBlock(bx, by + 1, bz) === BLOCK_IDS.STALACTITE) {
        let chainTop = by + 1;
        while (chainTop + 1 < CHUNK_HEIGHT && this.getBlock(bx, chainTop + 1, bz) === BLOCK_IDS.STALACTITE) {
          chainTop++;
        }
        const hasCeilingAnchor =
          chainTop + 1 < CHUNK_HEIGHT && isTorchSupportedOn(this.getBlock(bx, chainTop + 1, bz));
        if (!hasCeilingAnchor) {
          for (let sy = by + 1; sy <= chainTop; sy++) {
            const delay = Math.min(0.14, (sy - (by + 1)) * 0.025);
            this.spawnFallingDripstone(bx, sy, bz, delay, recordDiff);
          }
        }
      }
    } finally {
      this.collapsingStalactite = false;
    }
  }

  private spawnFallingDripstone(
    bx: number,
    by: number,
    bz: number,
    delay: number,
    recordDiff: boolean
  ): void {
    this.setBlock(bx, by, bz, BLOCK_IDS.AIR, recordDiff, false);
    let mesh: THREE.Mesh | null = null;
    if (this.atlas && this.opaqueMat) {
      mesh = new THREE.Mesh(this.getFallingBlockGeo(BLOCK_IDS.STALACTITE), this.opaqueMat);
      mesh.position.set(bx + 0.5, by, bz + 0.5);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.sceneGroup.add(mesh);
    }
    this.fallingBlocks.push({
      x: bx,
      y: by,
      z: bz,
      vy: -0.6,
      delay,
      blockId: BLOCK_IDS.STALACTITE,
      mesh,
      shatterOnLand: true,
    });
  }

  private markDirty(cx: number, cz: number, priority = false): void {
    const c = this.chunks.get(chunkKey(cx, cz));
    if (c) {
      c.version++;
      c.dirty = true;
      if (priority) c.priorityMesh = true;
    }
  }

  public setBlockMeta(
    wx: number,
    wy: number,
    wz: number,
    meta: BlockMeta | null
  ): void {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const posKey = `${bx},${by},${bz}`;
    const prevLit = Boolean(this.blockMeta.get(posKey)?.lit);
    if (meta === null) {
      this.blockMeta.delete(posKey);
    } else {
      const prev = this.blockMeta.get(posKey) ?? {};
      this.blockMeta.set(posKey, { ...prev, ...meta });
    }
    const nextLit = Boolean(this.blockMeta.get(posKey)?.lit);
    this.markDirtyWithNeighbors(bx, bz, true);
    this.worldVersion++;
    if (prevLit !== nextLit) {
      const prevPrio = this.lightPriorityEdit;
      this.lightPriorityEdit = true;
      updateBlockLightAt(this.lightAccessor, bx, by, bz);
      this.lightPriorityEdit = prevPrio;
    }
  }

  private updateColumnSkyTop(chunk: Chunk, lx: number, lz: number): void {
    let top = 0;
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      const id = chunk.blocks[localIndex(lx, y, lz)];
      if (id !== BLOCK_IDS.AIR && !(BLOCKS[id]?.transparent)) {
        top = y;
        break;
      }
    }
    chunk.skyTop[lz * CHUNK_SIZE + lx] = top;
  }

  public getSurfaceY(wx: number, wz: number): number {
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return getTerrainHeight(bx, bz, this.seed) + 1;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
      const id = chunk.blocks[localIndex(lx, y, lz)];
      if (id !== BLOCK_IDS.AIR && BLOCKS[id]?.solid) {
        if (id === BLOCK_IDS.SNOW_LAYER) {
          return y + getSnowLayerHeight(this.getSnowLayers(bx, y, bz));
        }
        if (id === BLOCK_IDS.BED) {
          return y + 0.5625;
        }
        if (id === BLOCK_IDS.LILY_PAD) {
          return y + 0.06;
        }
        return y + 1;
      }
    }
    return WATER_LEVEL + 6;
  }

  /**
   * Carves an organic Creeper blast crater centered at (cx, cy, cz),
   * preserving bedrock and water while cleaning up paired beds/torches/metadata.
   */
  public applyExplosionCrater(
    cx: number,
    cy: number,
    cz: number,
    radius: number
  ): Array<{ wx: number; wy: number; wz: number; blockId: BlockId }> {
    const destroyed: Array<{ wx: number; wy: number; wz: number; blockId: BlockId }> = [];
    const rCeil = Math.ceil(radius + 0.5);
    const baseX = Math.floor(cx);
    const baseY = Math.floor(cy);
    const baseZ = Math.floor(cz);

    for (let dy = -rCeil; dy <= rCeil; dy++) {
      const wy = baseY + dy;
      if (wy <= 1 || wy >= CHUNK_HEIGHT - 1) continue;
      for (let dz = -rCeil; dz <= rCeil; dz++) {
        const wz = baseZ + dz;
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const wx = baseX + dx;
          const dist = Math.hypot(wx + 0.5 - cx, wy + 0.5 - cy, wz + 0.5 - cz);
          const jitter = 0.84 + hash3D(wx, wy, wz, this.seed + 9901) * 0.28;
          if (dist > radius * jitter) continue;

          const bid = this.getBlock(wx, wy, wz);
          if (bid === BLOCK_IDS.AIR || bid === BLOCK_IDS.BEDROCK || bid === BLOCK_IDS.WATER) {
            continue;
          }
          // Stone/ore resistance on the outer fringe
          const def = BLOCKS[bid];
          if (def && def.hardness >= 3.0 && dist > radius * 0.72) continue;

          if (bid === BLOCK_IDS.BED) {
            const bMeta = this.blockMeta.get(`${wx},${wy},${wz}`);
            if (bMeta?.bedPart) {
              const [pdx, pdz] = getBedPartnerOffset(bMeta.facing, bMeta.bedPart);
              if (this.getBlock(wx + pdx, wy, wz + pdz) === BLOCK_IDS.BED) {
                this.setBlock(wx + pdx, wy, wz + pdz, BLOCK_IDS.AIR, true, true);
              }
            }
          }
          this.setBlock(wx, wy, wz, BLOCK_IDS.AIR, true, true);
          destroyed.push({ wx, wy, wz, blockId: bid });
        }
      }
    }
    return destroyed;
  }

  public isSkyExposed(wx: number, wy: number, wz: number): boolean {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return true;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;
    return by > chunk.skyTop[lz * CHUNK_SIZE + lx];
  }

  private commitGeneratedChunk(
    cx: number,
    cz: number,
    blocks: Uint8Array,
    skyTop: Uint8Array,
    generatedChests: GeneratedChestInfo[]
  ): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing && existing.generated) return existing;

    const baseWx = cx * CHUNK_SIZE;
    const baseWz = cz * CHUNK_SIZE;

    for (const chest of generatedChests) {
      if (!this.generatedChests.has(chest.key)) {
        const info =
          chest.kind === 'ruin'
            ? { kind: 'ruin' as const, ruinX: chest.ruinX, ruinZ: chest.ruinZ }
            : chest.kind === 'mine'
            ? { kind: 'mine' as const }
            : { kind: 'buried' as const };
        this.generatedChests.set(chest.key, info);
        this.newlyGeneratedChests.push({ key: chest.key, ...info });
      }
    }

    // Track naturally generated torches (e.g. inside abandoned mineshafts)
    for (let idx = 0; idx < blocks.length; idx++) {
      if (blocks[idx] === BLOCK_IDS.TORCH) {
        const lx = idx % CHUNK_SIZE;
        const rem = (idx - lx) / CHUNK_SIZE;
        const lz = rem % CHUNK_SIZE;
        const ly = (rem - lz) / CHUNK_SIZE;
        this.torchPositions.add(`${baseWx + lx},${ly},${baseWz + lz}`);
      }
    }

    // Apply persisted block diffs & sync torch tracking
    const dMap = this.diffs.get(key);
    if (dMap) {
      for (const [idx, bid] of dMap.entries()) {
        blocks[idx] = bid;
        const lx = idx % CHUNK_SIZE;
        const rem = (idx - lx) / CHUNK_SIZE;
        const lz = rem % CHUNK_SIZE;
        const ly = (rem - lz) / CHUNK_SIZE;
        const pKey = `${baseWx + lx},${ly},${baseWz + lz}`;
        if (bid === BLOCK_IDS.TORCH) {
          this.torchPositions.add(pKey);
        } else {
          this.torchPositions.delete(pKey);
        }
      }
    }

    const chunk: Chunk = {
      cx,
      cz,
      key,
      blocks,
      skyTop,
      blockLight: new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE),
      opaqueMesh: null,
      cutoutMesh: null,
      waterMesh: null,
      dirty: true,
      generated: true,
      version: 1,
    };

    if (dMap && dMap.size > 0) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          this.updateColumnSkyTop(chunk, lx, lz);
        }
      }
    }

    this.chunks.set(key, chunk);
    if (!dMap || dMap.size === 0) {
      if (this.activeSnowBlanketLayers > 0) {
        this.applySnowBlanketToChunk(chunk, this.activeSnowBlanketLayers, false);
      } else if (this.activeColdSnowLayers > 1) {
        this.applySnowBlanketToChunk(chunk, this.activeColdSnowLayers, true);
      }
    }
    seedChunkBlockLight(this.lightAccessor, cx, cz);
    this.markDirty(cx - 1, cz);
    this.markDirty(cx + 1, cz);
    this.markDirty(cx, cz - 1);
    this.markDirty(cx, cz + 1);
    return chunk;
  }

  private handleWorkerGenerated(msg: {
    cx: number;
    cz: number;
    seed: number;
    blocks: Uint8Array;
    skyTop: Uint8Array;
    generatedChests: GeneratedChestInfo[];
  }): void {
    const key = chunkKey(msg.cx, msg.cz);
    this.workerPendingGen.delete(key);
    if (msg.seed !== this.seed) return;
    // Drop chunks that drifted out of streaming radius while worker was computing
    const dx = msg.cx - this.lastStreamCenterCx;
    const dz = msg.cz - this.lastStreamCenterCz;
    const maxDistSq = (this.lastStreamRenderDist + 2) * (this.lastStreamRenderDist + 2);
    if (dx * dx + dz * dz > maxDistSq) return;
    this.commitGeneratedChunk(msg.cx, msg.cz, msg.blocks, msg.skyTop, msg.generatedChests);
  }

  private handleWorkerMeshed(msg: {
    cx: number;
    cz: number;
    chunkVersion: number;
    result: ChunkMeshResult;
  }): void {
    const key = chunkKey(msg.cx, msg.cz);
    const pendingVer = this.workerPendingMesh.get(key);
    if (pendingVer === undefined || pendingVer <= msg.chunkVersion) {
      this.workerPendingMesh.delete(key);
    }
    const chunk = this.chunks.get(key);
    if (!chunk || !chunk.generated) return;
    // If chunk received newer edits while worker was meshing, keep it dirty for a follow-up pass,
    // but still apply the result if it is strictly newer than what is currently rendered so
    // continuously updating chunks (e.g., active snow accumulation) never starve on stale geometry.
    if (chunk.version !== msg.chunkVersion) {
      chunk.dirty = true;
      if (msg.chunkVersion > (chunk.lastMeshedVersion ?? 0)) {
        chunk.lastMeshedVersion = msg.chunkVersion;
        this.applyChunkMeshResult(chunk, msg.result);
      }
      return;
    }
    chunk.dirty = false;
    chunk.priorityMesh = false;
    chunk.lastMeshedVersion = msg.chunkVersion;
    this.applyChunkMeshResult(chunk, msg.result);
  }

  public generateChunkData(cx: number, cz: number): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing && existing.generated) return existing;

    const dMap = this.diffs.get(key);
    const diffList = dMap && dMap.size > 0 ? Array.from(dMap.entries()) : undefined;
    const res = generateChunkBlocks(cx, cz, this.seed, diffList);
    return this.commitGeneratedChunk(cx, cz, res.blocks, res.skyTop, res.generatedChests);
  }

  public ensureAreaSync(centerX: number, centerZ: number, radiusChunks: number): void {
    const ccx = Math.floor(centerX / CHUNK_SIZE);
    const ccz = Math.floor(centerZ / CHUNK_SIZE);
    this.lastStreamCenterCx = ccx;
    this.lastStreamCenterCz = ccz;
    this.lastStreamRenderDist = Math.max(this.lastStreamRenderDist, radiusChunks);
    const areaChunks: Chunk[] = [];
    for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
      for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
        if (dx * dx + dz * dz <= radiusChunks * radiusChunks + 1) {
          areaChunks.push(this.generateChunkData(ccx + dx, ccz + dz));
        }
      }
    }
    for (const c of areaChunks) {
      if (c.dirty) this.meshChunk(c);
    }
  }

  // Time-sliced / WebWorker-offloaded chunk streaming & meshing
  public updateStreaming(playerX: number, playerZ: number, renderDistance: number, dt: number): void {
    this.simTime += dt;
    const t0 = performance.now();
    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);
    this.lastStreamCenterCx = pcx;
    this.lastStreamCenterCz = pcz;
    this.lastStreamRenderDist = renderDistance;

    // 1. Unload distant chunks
    const maxDistSq = (renderDistance + 2) * (renderDistance + 2);
    for (const [key, chunk] of this.chunks.entries()) {
      const dx = chunk.cx - pcx;
      const dz = chunk.cz - pcz;
      if (dx * dx + dz * dz > maxDistSq) {
        this.disposeChunkMeshes(chunk);
        this.chunks.delete(key);
        this.workerPendingMesh.delete(key);
      }
    }

    // 2. Queue missing chunks sorted by distance to player
    for (let r = 0; r <= renderDistance; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dz * dz > renderDistance * renderDistance + 1) continue;
          const cx = pcx + dx;
          const cz = pcz + dz;
          const key = chunkKey(cx, cz);
          if (!this.chunks.has(key) && !this.queuedSet.has(key) && !this.workerPendingGen.has(key)) {
            this.genQueue.push({ cx, cz });
            this.queuedSet.add(key);
          }
        }
      }
    }

    const useWorker = Boolean(this.workerPool?.isActive);

    // 3. Generate chunks (via WebWorker pool when available, else <= 2.5ms main-thread slice)
    if (useWorker && this.workerPool) {
      const maxInflightGen = 6;
      while (
        this.genQueue.length > 0 &&
        this.workerPendingGen.size < maxInflightGen &&
        this.workerPool.totalInflight < 10
      ) {
        const item = this.genQueue.shift()!;
        const key = chunkKey(item.cx, item.cz);
        this.queuedSet.delete(key);
        if (this.chunks.has(key) || this.workerPendingGen.has(key)) continue;
        const dx = item.cx - pcx;
        const dz = item.cz - pcz;
        if (dx * dx + dz * dz <= (renderDistance + 1) * (renderDistance + 1) + 1) {
          const dMap = this.diffs.get(key);
          const diffList = dMap && dMap.size > 0 ? Array.from(dMap.entries()) : undefined;
          if (this.workerPool.submitGenerate(item.cx, item.cz, this.seed, diffList)) {
            this.workerPendingGen.add(key);
          } else {
            this.generateChunkData(item.cx, item.cz);
          }
        }
      }
    } else {
      while (this.genQueue.length > 0 && performance.now() - t0 < 2.5) {
        const item = this.genQueue.shift()!;
        const key = chunkKey(item.cx, item.cz);
        this.queuedSet.delete(key);
        const dx = item.cx - pcx;
        const dz = item.cz - pcz;
        if (dx * dx + dz * dz <= (renderDistance + 1) * (renderDistance + 1) + 1) {
          this.generateChunkData(item.cx, item.cz);
        }
      }
    }

    // 4. Mesh dirty chunks (player-edited priority chunks sync for 0-frame feel, streaming chunks via WebWorker)
    let meshedCount = 0;
    const maxMeshDispatch = useWorker ? 4 : 3;
    while (
      meshedCount < maxMeshDispatch &&
      (performance.now() - t0 < 4.0 || (useWorker && meshedCount < 2))
    ) {
      let bestChunk: Chunk | null = null;
      let bestDist = Infinity;
      let bestIsPriority = false;
      for (const c of this.chunks.values()) {
        if (!c.dirty || !c.generated) continue;
        if (!c.priorityMesh && this.workerPendingMesh.has(c.key)) continue;
        const d = (c.cx - pcx) * (c.cx - pcx) + (c.cz - pcz) * (c.cz - pcz);
        const isPrio = Boolean(c.priorityMesh);
        if (
          (isPrio && !bestIsPriority) ||
          (isPrio === bestIsPriority && d < bestDist)
        ) {
          bestDist = d;
          bestChunk = c;
          bestIsPriority = isPrio;
        }
      }
      if (!bestChunk) break;

      if (useWorker && this.workerPool && !bestChunk.priorityMesh) {
        if (this.workerPool.totalInflight >= 10) break;
        const meshInput = this.buildChunkMeshInput(bestChunk);
        const targetVer = bestChunk.version;
        if (this.workerPool.submitMesh(meshInput, targetVer)) {
          this.workerPendingMesh.set(bestChunk.key, targetVer);
        } else {
          this.meshChunk(bestChunk);
        }
      } else {
        this.meshChunk(bestChunk);
      }
      meshedCount++;
    }

    // 5. Step smooth falling Sand/Gravel entities & cellular flowing water
    this.stepFallingBlocks(dt);
    this.stepWaterFlow(dt);

    // 6. Periodic environmental ticks (grass spreading, grazed regrowth, leaf decay)
    this.randomTickAccum += dt;
    if (this.randomTickAccum >= 0.4) {
      this.randomTickAccum = 0;
      this.stepEnvironmentTicks(playerX, playerZ);
    }
  }

  public consumeLandedBlocks(): LandedBlockEvent[] {
    if (this.landedEvents.length === 0) return [];
    const copy = this.landedEvents;
    this.landedEvents = [];
    return copy;
  }

  private getFallingBlockGeo(blockId: BlockId): THREE.BufferGeometry {
    const cached = this.fallingGeos.get(blockId);
    if (cached) return cached;
    const def = BLOCKS[blockId];
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const ao: number[] = [];
    const sky: number[] = [];
    const tint: number[] = [];
    const sway: number[] = [];
    const snowWeight: number[] = [];
    const uvRect: number[] = [];
    const idx: number[] = [];

    const pushBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      for (const face of FACE_DIRS) {
        const tileIdx =
          face.faceKind === 'top'
            ? def.tileTop
            : face.faceKind === 'bottom'
            ? def.tileBottom
            : def.tileSide;
        const rect = getTileUVRect(tileIdx, this.atlas);
        const rw = rect.u1 - rect.u0;
        const rh = rect.v1 - rect.v0;
        const vStart = pos.length / 3;
        for (let ci = 0; ci < 4; ci++) {
          const c = face.corners[ci];
          const fuv = face.uvs[ci];
          const vx = x0 + c[0] * (x1 - x0);
          const vy = y0 + c[1] * (y1 - y0);
          const vz = z0 + c[2] * (z1 - z0);
          pos.push(vx - 0.5, vy, vz - 0.5);
          norm.push(face.dir[0], face.dir[1], face.dir[2]);
          uv.push(rect.u0 + fuv[0] * rw, rect.v0 + fuv[1] * rh);
          ao.push(face.shade);
          sky.push(1.0);
          tint.push(1.0, 1.0, 1.0);
          sway.push(0.0);
          snowWeight.push(0.0);
          uvRect.push(rect.u0, rect.v0, rw, rh);
        }
        idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
      }
    };

    if (blockId === BLOCK_IDS.STALACTITE) {
      // Tapered downward-pointing falling dripstone spike
      pushBox(0.26, 0.48, 0.26, 0.74, 1.0, 0.74);
      pushBox(0.38, 0.0, 0.38, 0.62, 0.48, 0.62);
    } else {
      pushBox(0, 0, 0, 1, 1, 1);
    }

    const geo = this.buildBufferGeo(pos, norm, uv, ao, sky, tint, sway, snowWeight, uvRect, idx);
    this.fallingGeos.set(blockId, geo);
    return geo;
  }

  public stepFallingBlocks(dt: number): void {
    // Convert unsupported queued gravity blocks into smooth falling entities (staggered column collapse)
    const budget = Math.min(12, this.fallingQueue.length);
    for (let i = 0; i < budget; i++) {
      const [bx, by, bz] = this.fallingQueue.shift()!;
      this.fallingQueueSet.delete(`${bx},${by},${bz}`);
      const id = this.getBlock(bx, by, bz);
      if (!BLOCKS[id]?.gravity || by <= 1) continue;

      const below = this.getBlock(bx, by - 1, bz);
      const belowEmpty = below === BLOCK_IDS.AIR || isLandPlant(below);
      // Also collapse if the block below is already detached/falling
      const belowFalling = this.fallingBlocks.some((f) => f.x === bx && f.z === bz && Math.abs(f.y - (by - 1)) < 1.15);
      if (!belowEmpty && !belowFalling) continue;

      // Clear unsupported plant below first if present
      if (isLandPlant(below)) {
        this.setBlock(bx, by - 1, bz, BLOCK_IDS.AIR, true, false);
      }

      // Compute slight natural stagger delay based on column height above active fallers
      const stackAbove = this.fallingBlocks.filter((f) => f.x === bx && f.z === bz && f.y < by).length;
      const delay = Math.min(0.22, stackAbove * 0.045);

      // Remove voxel from chunk and spawn smooth mesh entity
      this.setBlock(bx, by, bz, BLOCK_IDS.AIR, true, false);
      let mesh: THREE.Mesh | null = null;
      if (this.atlas && this.opaqueMat) {
        mesh = new THREE.Mesh(this.getFallingBlockGeo(id), this.opaqueMat);
        mesh.position.set(bx + 0.5, by, bz + 0.5);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.sceneGroup.add(mesh);
      }

      this.fallingBlocks.push({
        x: bx,
        y: by,
        z: bz,
        vy: -0.4,
        delay,
        blockId: id,
        mesh,
      });
    }

    // Advance active falling block entities under realistic gravity
    const gravityAccel = 18.0;
    const maxFallSpeed = -14.0;
    for (let i = this.fallingBlocks.length - 1; i >= 0; i--) {
      const fb = this.fallingBlocks[i];
      if (fb.delay > 0) {
        fb.delay -= dt;
        // Subtle wobble right before detaching
        if (fb.mesh) {
          fb.mesh.position.x = fb.x + 0.5 + Math.sin(this.simTime * 42 + fb.y) * 0.015;
        }
        continue;
      }
      if (fb.mesh) fb.mesh.position.x = fb.x + 0.5;
      fb.vy = Math.max(maxFallSpeed, fb.vy - gravityAccel * dt);
      const nextY = fb.y + fb.vy * dt;
      const checkGridY = Math.floor(nextY);

      if (nextY <= 1 || !this.canFallThrough(fb.x, checkGridY, fb.z)) {
        let landY = Math.max(1, checkGridY + 1);
        while (landY < CHUNK_HEIGHT - 1 && !this.canFallThrough(fb.x, landY, fb.z)) {
          landY++;
        }
        if (fb.mesh) this.sceneGroup.remove(fb.mesh);
        this.fallingBlocks.splice(i, 1);

        if (fb.shatterOnLand) {
          // Falling dripstone shatters on impact into collectible drops + stone dust/sound
          this.poppedBlocks.push({ wx: fb.x, wy: landY, wz: fb.z, blockId: fb.blockId });
          this.landedEvents.push({
            x: fb.x + 0.5,
            y: landY,
            z: fb.z + 0.5,
            blockId: fb.blockId,
            impactSpeed: Math.abs(fb.vy),
          });
        } else {
          // Clear any cross-plant at landing spot
          const atLand = this.getBlock(fb.x, landY, fb.z);
          if (isLandPlant(atLand)) {
            this.setBlock(fb.x, landY, fb.z, BLOCK_IDS.AIR, true, false);
          }
          this.setBlock(fb.x, landY, fb.z, fb.blockId, true, false);
          this.landedEvents.push({
            x: fb.x + 0.5,
            y: landY,
            z: fb.z + 0.5,
            blockId: fb.blockId,
            impactSpeed: Math.abs(fb.vy),
          });
        }
      } else {
        fb.y = nextY;
        if (fb.mesh) fb.mesh.position.y = fb.y;
      }
    }
  }

  private canFallThrough(bx: number, by: number, bz: number): boolean {
    if (by <= 0) return false;
    const id = this.getBlock(bx, by, bz);
    return id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER || isLandPlant(id) || isWaterLoggedPlant(id);
  }

  private stepEnvironmentTicks(px: number, pz: number): void {
    // Regrow grazed grass blocks
    for (const [posKey, grazedTime] of this.grazedAt.entries()) {
      if (this.simTime - grazedTime > AI_CONFIG.grassRegrowSec) {
        this.grazedAt.delete(posKey);
        const [gx, gy, gz] = posKey.split(',').map(Number);
        const cx = Math.floor(gx / CHUNK_SIZE);
        const cz = Math.floor(gz / CHUNK_SIZE);
        this.markDirty(cx, cz);
      }
    }

    // Sample a couple random blocks near player for grass spread & leaf decay
    const pcx = Math.floor(px / CHUNK_SIZE);
    const pcz = Math.floor(pz / CHUNK_SIZE);
    for (let k = 0; k < 4; k++) {
      const rx = pcx * CHUNK_SIZE + Math.floor(Math.random() * 48) - 16;
      const rz = pcz * CHUNK_SIZE + Math.floor(Math.random() * 48) - 16;
      const topY = Math.floor(this.getSurfaceY(rx, rz) - 0.01);
      const bid = this.getBlock(rx, topY, rz);
      if (bid === BLOCK_IDS.DIRT && this.isSkyExposed(rx, topY + 1, rz)) {
        // Spread grass if adjacent grass exists
        let hasGrassNeighbor = false;
        for (let dz = -1; dz <= 1 && !hasGrassNeighbor; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (this.getBlock(rx + dx, topY, rz + dz) === BLOCK_IDS.GRASS_BLOCK) {
              hasGrassNeighbor = true;
              break;
            }
          }
        }
        if (hasGrassNeighbor) {
          this.setBlock(rx, topY, rz, BLOCK_IDS.GRASS_BLOCK, true, false);
        }
      } else if (isLeavesBlock(bid)) {
        // Check 3-block Manhattan radius for Wood
        let nearWood = false;
        for (let dy = -3; dy <= 3 && !nearWood; dy++) {
          for (let dz = -3; dz <= 3 && !nearWood; dz++) {
            for (let dx = -3; dx <= 3; dx++) {
              if (isWoodBlock(this.getBlock(rx + dx, topY + dy, rz + dz))) {
                nearWood = true;
                break;
              }
            }
          }
        }
        if (!nearWood && Math.random() < 0.35) {
          this.setBlock(rx, topY, rz, BLOCK_IDS.AIR, true, false);
        }
      }
    }
  }

  public depositSnowAt(wx: number, wz: number, maxLayers = SNOW_NATURAL_MAX_LAYERS): boolean {
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    const cx = Math.floor(bx / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return false;
    const lx = bx - cx * CHUNK_SIZE;
    const lz = bz - cz * CHUNK_SIZE;

    let changed = false;
    for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
      const bid = chunk.blocks[localIndex(lx, y, lz)];
      if (bid === BLOCK_IDS.AIR) continue;

      if (bid === BLOCK_IDS.SNOW_LAYER) {
        if (!this.isSkyExposed(bx, y + 1, bz)) return changed;
        const curLayers = this.getSnowLayers(bx, y, bz);
        const belowId = this.getBlock(bx, y - 1, bz);
        const cap = isLeavesBlock(belowId) ? Math.min(maxLayers, 2) : maxLayers;
        const step = stepSnowLayerGrowth(
          bid,
          curLayers,
          belowId,
          getBiomeBlend(bx, bz, this.seed),
          cap
        );
        if (step.changed) {
          this.setSnowLayer(bx, y, bz, step.nextLayers, true, false);
          changed = true;
        }
        // Keep scanning downward through tree canopies so ground under trees also gets snow
        if (isLeavesBlock(belowId)) continue;
        return changed;
      }

      if (isLeavesBlock(bid)) {
        if (y + 1 < CHUNK_HEIGHT - 1) {
          const aboveId = chunk.blocks[localIndex(lx, y + 1, lz)];
          if (aboveId === BLOCK_IDS.AIR && this.isSkyExposed(bx, y + 1, bz)) {
            const step = stepSnowLayerGrowth(
              aboveId,
              0,
              bid,
              getBiomeBlend(bx, bz, this.seed),
              Math.min(maxLayers, 2)
            );
            if (step.changed) {
              this.setSnowLayer(bx, y + 1, bz, step.nextLayers, true, false);
              changed = true;
            }
          }
        }
        // Traverse past canopy leaves to deposit physical snow on ground beneath trees
        continue;
      }

      if (isLandPlant(bid)) {
        if (y >= 2 && this.isSkyExposed(bx, y, bz)) {
          const belowId = chunk.blocks[localIndex(lx, y - 1, lz)];
          const step = stepSnowLayerGrowth(bid, 0, belowId, getBiomeBlend(bx, bz, this.seed), maxLayers);
          if (step.changed) {
            this.coveredPlants.set(`${bx},${y},${bz}`, bid as BlockId);
            this.setSnowLayer(bx, y, bz, step.nextLayers, true, false);
            changed = true;
          }
        }
        return changed;
      }

      if (bid === BLOCK_IDS.WATER || isWaterLoggedPlant(bid) || bid === BLOCK_IDS.CACTUS) {
        return changed;
      }
      if (y + 1 >= CHUNK_HEIGHT - 1) return changed;
      const aboveId = chunk.blocks[localIndex(lx, y + 1, lz)];
      if (aboveId !== BLOCK_IDS.AIR || !this.isSkyExposed(bx, y + 1, bz)) return changed;
      const step = stepSnowLayerGrowth(aboveId, 0, bid, getBiomeBlend(bx, bz, this.seed), maxLayers);
      if (step.changed) {
        this.setSnowLayer(bx, y + 1, bz, step.nextLayers, true, false);
        changed = true;
      }
      return changed;
    }
    return changed;
  }

  private applySnowBlanketToChunk(chunk: Chunk, layers: number, onlyColdColumns = false): number {
    const target = Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers)));
    const baseWx = chunk.cx * CHUNK_SIZE;
    const baseWz = chunk.cz * CHUNK_SIZE;
    let placed = 0;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const bx = baseWx + lx;
        const bz = baseWz + lz;
        for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
          const bid = chunk.blocks[localIndex(lx, y, lz)];
          if (bid === BLOCK_IDS.AIR) continue;
          if (onlyColdColumns && !isColdSnowyZoneAt(bx, y, bz, this.seed)) {
            break;
          }
          if (bid === BLOCK_IDS.SNOW_LAYER) {
            const belowId = chunk.blocks[localIndex(lx, y - 1, lz)];
            const tLayers = isLeavesBlock(belowId) ? Math.min(target, 2) : target;
            this.setSnowLayer(bx, y, bz, tLayers, true, false);
            placed++;
            if (isLeavesBlock(belowId)) continue;
          } else if (isLeavesBlock(bid)) {
            if (
              y + 1 < CHUNK_HEIGHT - 1 &&
              chunk.blocks[localIndex(lx, y + 1, lz)] === BLOCK_IDS.AIR &&
              this.isSkyExposed(bx, y + 1, bz) &&
              canSnowAccumulateOn(bid, getBiomeBlend(bx, bz, this.seed))
            ) {
              this.setSnowLayer(bx, y + 1, bz, Math.min(target, 2), true, false);
              placed++;
            }
            continue;
          } else if (isLandPlant(bid)) {
            if (
              y >= 2 &&
              this.isSkyExposed(bx, y, bz) &&
              canSnowAccumulateOn(chunk.blocks[localIndex(lx, y - 1, lz)], getBiomeBlend(bx, bz, this.seed))
            ) {
              this.coveredPlants.set(`${bx},${y},${bz}`, bid as BlockId);
              this.setSnowLayer(bx, y, bz, target, true, false);
              placed++;
            }
          } else if (
            y + 1 < CHUNK_HEIGHT - 1 &&
            chunk.blocks[localIndex(lx, y + 1, lz)] === BLOCK_IDS.AIR &&
            this.isSkyExposed(bx, y + 1, bz) &&
            canSnowAccumulateOn(bid, getBiomeBlend(bx, bz, this.seed))
          ) {
            this.setSnowLayer(bx, y + 1, bz, target, true, false);
            placed++;
          }
          break;
        }
      }
    }
    return placed;
  }

  /**
   * Uniform world-wide snow accumulation: sweeps chunk-unique randomized columns simultaneously
   * across EVERY loaded generated chunk so snow builds organically without any visible grid pattern
   * across all visible hills, meadows, flowers, grass, and distant terrain.
   */
  public stepSnowAccumulation(
    _px: number,
    _pz: number,
    columnsPerChunk = 6,
    maxLayers = SNOW_NATURAL_MAX_LAYERS,
    onlyColdColumns = false
  ): number {
    const capMax = Math.max(1, Math.min(SNOW_MAX_LAYERS, maxLayers));
    const steps = Math.max(1, Math.min(32, Math.round(columnsPerChunk)));
    let changed = 0;

    if (onlyColdColumns) {
      // Cold biomes already have permanent layer-1 snow, so start thickening from layer 2 immediately
      // while also filling any bare/cleared cold columns with layer 1 on the first touch.
      const minColdTarget = Math.min(capMax, 2);
      if (this.coldSnowSweepTargetLayer < minColdTarget) {
        this.coldSnowSweepTargetLayer = minColdTarget;
      } else if (this.coldSnowSweepTargetLayer > capMax) {
        this.coldSnowSweepTargetLayer = capMax;
      }

      for (let s = 0; s < steps; s++) {
        for (const chunk of this.chunks.values()) {
          if (!chunk.generated) continue;
          const colIdx = getChunkSnowSweepColumn(
            chunk.cx,
            chunk.cz,
            this.coldSnowSweepCursor,
            this.coldSnowSweepEpoch + 3571,
            this.seed
          );
          const lx = colIdx & 15;
          const lz = colIdx >> 4;
          const bx = chunk.cx * CHUNK_SIZE + lx;
          const bz = chunk.cz * CHUNK_SIZE + lz;
          if (!isColdSnowyZoneAt(bx, this.getSurfaceY(bx, bz), bz, this.seed)) {
            continue;
          }
          if (this.depositSnowAt(bx, bz, this.coldSnowSweepTargetLayer)) {
            changed++;
          }
        }

        this.coldSnowSweepCursor++;
        if (this.coldSnowSweepCursor >= 256) {
          this.coldSnowSweepCursor = 0;
          this.coldSnowSweepEpoch++;
          this.activeColdSnowLayers = Math.max(this.activeColdSnowLayers, this.coldSnowSweepTargetLayer);
          if (this.coldSnowSweepTargetLayer < capMax) {
            this.coldSnowSweepTargetLayer++;
          }
        }
      }
      return changed;
    }

    if (this.snowSweepTargetLayer > capMax) {
      this.snowSweepTargetLayer = capMax;
    }

    for (let s = 0; s < steps; s++) {
      for (const chunk of this.chunks.values()) {
        if (!chunk.generated) continue;
        const colIdx = getChunkSnowSweepColumn(
          chunk.cx,
          chunk.cz,
          this.snowSweepCursor,
          this.snowSweepEpoch,
          this.seed
        );
        const lx = colIdx & 15;
        const lz = colIdx >> 4;
        const bx = chunk.cx * CHUNK_SIZE + lx;
        const bz = chunk.cz * CHUNK_SIZE + lz;
        const colTarget =
          this.snowSweepTargetLayer === 1 && isColdSnowyZoneAt(bx, this.getSurfaceY(bx, bz), bz, this.seed)
            ? Math.min(capMax, 2)
            : this.snowSweepTargetLayer;
        if (this.depositSnowAt(bx, bz, colTarget)) {
          changed++;
        }
      }

      this.snowSweepCursor++;
      if (this.snowSweepCursor >= 256) {
        this.snowSweepCursor = 0;
        this.snowSweepEpoch++;
        this.activeSnowBlanketLayers = Math.max(this.activeSnowBlanketLayers, this.snowSweepTargetLayer);
        this.activeColdSnowLayers = Math.max(this.activeColdSnowLayers, this.snowSweepTargetLayer);
        if (this.snowSweepTargetLayer < capMax) {
          this.snowSweepTargetLayer++;
        }
      }
    }
    return changed;
  }

  /**
   * Uniform world-wide snow melting across all loaded chunks using chunk-unique randomized columns.
   * Restores buried flowers and tall grass when the final snow layer melts back to bare ground.
   * When `preserveColdColumns` is true (e.g. global rainfall where cold zones are snowing instead),
   * snowy cold regions are left untouched so accumulating snow never melts during rain.
   */
  public stepSnowMelting(_px: number, _pz: number, columnsPerChunk = 6, preserveColdColumns = false): number {
    const steps = Math.max(1, Math.min(32, Math.round(columnsPerChunk)));
    let changed = 0;

    for (let s = 0; s < steps; s++) {
      for (const chunk of this.chunks.values()) {
        if (!chunk.generated) continue;
        const colIdx = getChunkSnowSweepColumn(
          chunk.cx,
          chunk.cz,
          this.meltSweepCursor,
          this.meltSweepEpoch + 7919,
          this.seed
        );
        const lx = colIdx & 15;
        const lz = colIdx >> 4;
        const bx = chunk.cx * CHUNK_SIZE + lx;
        const bz = chunk.cz * CHUNK_SIZE + lz;
        for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
          const bid = chunk.blocks[localIndex(lx, y, lz)];
          if (bid === BLOCK_IDS.AIR || isLeavesBlock(bid)) continue;
          if (bid === BLOCK_IDS.SNOW_LAYER) {
            const belowId = chunk.blocks[localIndex(lx, y - 1, lz)];
            if (preserveColdColumns && isColdSnowyZoneAt(bx, y - 1, bz, this.seed)) {
              if (isLeavesBlock(belowId)) continue;
              break;
            }
            const curLayers = this.getSnowLayers(bx, y, bz);
            // Keep permanent Taiga and high Mountain snow blankets (at least 1 layer) intact during sunny weather
            const isPermanentSnow = isPermanentSnowColumn(bx, bz, y - 1, this.seed);
            if (isPermanentSnow && curLayers <= 1) {
              if (isLeavesBlock(belowId)) continue;
              break;
            }
            const melt = stepSnowLayerMelt(bid, curLayers);
            if (melt.changed) {
              if (melt.nextBlockId === BLOCK_IDS.AIR) {
                const posKey = `${bx},${y},${bz}`;
                const buriedPlant = this.coveredPlants.get(posKey);
                this.coveredPlants.delete(posKey);
                if (buriedPlant !== undefined && isLandPlantSupportedOn(belowId)) {
                  this.setBlock(bx, y, bz, buriedPlant, true, false);
                } else {
                  this.setBlock(bx, y, bz, BLOCK_IDS.AIR, true, false);
                }
              } else {
                this.setSnowLayer(bx, y, bz, melt.nextLayers, true, false);
              }
              changed++;
            }
            if (isLeavesBlock(belowId)) continue;
          }
          break;
        }
      }

      this.meltSweepCursor++;
      if (this.meltSweepCursor >= 256) {
        this.meltSweepCursor = 0;
        this.meltSweepEpoch++;
        if (this.activeSnowBlanketLayers > 0) {
          this.activeSnowBlanketLayers--;
        }
        this.snowSweepTargetLayer = Math.max(1, this.activeSnowBlanketLayers + 1);
        if (!preserveColdColumns) {
          if (this.activeColdSnowLayers > 1) {
            this.activeColdSnowLayers--;
          }
          this.coldSnowSweepTargetLayer = Math.max(2, this.activeColdSnowLayers + 1);
        }
      }
    }
    return changed;
  }

  public seedSnowAllLoaded(layers: number): number {
    const target = Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers)));
    let placed = 0;
    const nearRemesh: Chunk[] = [];
    for (const chunk of this.chunks.values()) {
      if (!chunk.generated) continue;
      placed += this.applySnowBlanketToChunk(chunk, target);
      const dx = chunk.cx - this.lastStreamCenterCx;
      const dz = chunk.cz - this.lastStreamCenterCz;
      if (dx * dx + dz * dz <= 4 && chunk.opaqueMesh !== null) {
        nearRemesh.push(chunk);
      }
    }
    this.activeSnowBlanketLayers = target;
    this.snowSweepTargetLayer = Math.min(SNOW_NATURAL_MAX_LAYERS, target + 1);
    this.snowSweepCursor = 0;
    for (const c of nearRemesh) {
      this.meshChunk(c);
    }
    return placed;
  }

  public seedSnowAround(px: number, pz: number, layers: number, radius = 28): number {
    const target = Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers)));
    let placed = 0;
    const minX = Math.floor(px - radius);
    const maxX = Math.floor(px + radius);
    const minZ = Math.floor(pz - radius);
    const maxZ = Math.floor(pz + radius);
    const rSq = radius * radius;
    for (let bz = minZ; bz <= maxZ; bz++) {
      for (let bx = minX; bx <= maxX; bx++) {
        const dx = bx - px;
        const dz = bz - pz;
        if (dx * dx + dz * dz > rSq) continue;
        const cx = Math.floor(bx / CHUNK_SIZE);
        const cz = Math.floor(bz / CHUNK_SIZE);
        const chunk = this.chunks.get(chunkKey(cx, cz));
        if (!chunk || !chunk.generated) continue;
        const lx = bx - cx * CHUNK_SIZE;
        const lz = bz - cz * CHUNK_SIZE;
        for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
          const bid = chunk.blocks[localIndex(lx, y, lz)];
          if (bid === BLOCK_IDS.AIR) continue;
          if (bid === BLOCK_IDS.SNOW_LAYER) {
            const belowId = this.getBlock(bx, y - 1, bz);
            const tLayers = isLeavesBlock(belowId) ? Math.min(target, 2) : target;
            this.setSnowLayer(bx, y, bz, tLayers, true, false);
            placed++;
            if (isLeavesBlock(belowId)) continue;
          } else if (isLeavesBlock(bid)) {
            if (
              y + 1 < CHUNK_HEIGHT - 1 &&
              chunk.blocks[localIndex(lx, y + 1, lz)] === BLOCK_IDS.AIR &&
              this.isSkyExposed(bx, y + 1, bz) &&
              canSnowAccumulateOn(bid, getBiomeBlend(bx, bz, this.seed))
            ) {
              this.setSnowLayer(bx, y + 1, bz, Math.min(target, 2), true, false);
              placed++;
            }
            continue;
          } else if (isLandPlant(bid)) {
            if (
              y >= 2 &&
              this.isSkyExposed(bx, y, bz) &&
              canSnowAccumulateOn(chunk.blocks[localIndex(lx, y - 1, lz)], getBiomeBlend(bx, bz, this.seed))
            ) {
              this.coveredPlants.set(`${bx},${y},${bz}`, bid as BlockId);
              this.setSnowLayer(bx, y, bz, target, true, false);
              placed++;
            }
          } else if (
            y + 1 < CHUNK_HEIGHT - 1 &&
            chunk.blocks[localIndex(lx, y + 1, lz)] === BLOCK_IDS.AIR &&
            this.isSkyExposed(bx, y + 1, bz) &&
            canSnowAccumulateOn(bid, getBiomeBlend(bx, bz, this.seed))
          ) {
            this.setSnowLayer(bx, y + 1, bz, target, true, false);
            placed++;
          }
          break;
        }
      }
    }
    return placed;
  }

  public markBlockGrazed(wx: number, wy: number, wz: number): void {
    const key = `${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`;
    this.grazedAt.set(key, this.simTime);
    this.markDirty(Math.floor(wx / CHUNK_SIZE), Math.floor(wz / CHUNK_SIZE));
  }

  private getAtlasLayout(): AtlasLayout {
    return {
      tileSize: this.atlas.tileSize,
      pad: this.atlas.pad,
      gridCols: this.atlas.gridCols,
      atlasPx: this.atlas.atlasPx,
    };
  }

  private buildChunkMeshInput(chunk: Chunk): ChunkMeshInput {
    const baseWx = chunk.cx * CHUNK_SIZE;
    const baseWz = chunk.cz * CHUNK_SIZE;

    const paddedBlocks = new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE);
    const paddedSkyTop = new Uint8Array(PADDED_SIZE * PADDED_SIZE);

    const nE = this.chunks.get(chunkKey(chunk.cx + 1, chunk.cz));
    const nW = this.chunks.get(chunkKey(chunk.cx - 1, chunk.cz));
    const nS = this.chunks.get(chunkKey(chunk.cx, chunk.cz + 1));
    const nN = this.chunks.get(chunkKey(chunk.cx, chunk.cz - 1));
    const nNE = this.chunks.get(chunkKey(chunk.cx + 1, chunk.cz - 1));
    const nNW = this.chunks.get(chunkKey(chunk.cx - 1, chunk.cz - 1));
    const nSE = this.chunks.get(chunkKey(chunk.cx + 1, chunk.cz + 1));
    const nSW = this.chunks.get(chunkKey(chunk.cx - 1, chunk.cz + 1));

    const needsBlockLight = Boolean(
      chunk.hasBlockLight ||
        nE?.hasBlockLight ||
        nW?.hasBlockLight ||
        nS?.hasBlockLight ||
        nN?.hasBlockLight ||
        nNE?.hasBlockLight ||
        nNW?.hasBlockLight ||
        nSE?.hasBlockLight ||
        nSW?.hasBlockLight
    );
    const paddedBlockLight = needsBlockLight
      ? new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE)
      : undefined;

    let neighborLoadedMask = 0;
    if (nE?.generated) neighborLoadedMask |= NEIGHBOR_MASK_E;
    if (nW?.generated) neighborLoadedMask |= NEIGHBOR_MASK_W;
    if (nS?.generated) neighborLoadedMask |= NEIGHBOR_MASK_S;
    if (nN?.generated) neighborLoadedMask |= NEIGHBOR_MASK_N;

    // Copy center chunk blocks, optional blockLight & skyTop
    for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const srcRow = localIndex(0, ly, lz);
        const dstRow = paddedBlockIndex(0, ly, lz);
        paddedBlocks.set(chunk.blocks.subarray(srcRow, srcRow + CHUNK_SIZE), dstRow);
        if (paddedBlockLight) {
          paddedBlockLight.set(chunk.blockLight.subarray(srcRow, srcRow + CHUNK_SIZE), dstRow);
        }
      }
    }
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        paddedSkyTop[paddedSkyIndex(lx, lz)] = chunk.skyTop[lz * CHUNK_SIZE + lx];
      }
    }

    // Copy 4 cardinal 1-block borders + 4 diagonal corner columns
    for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
      if (nE?.generated) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          const sIdx = localIndex(0, ly, lz);
          const dIdx = paddedBlockIndex(CHUNK_SIZE, ly, lz);
          paddedBlocks[dIdx] = nE.blocks[sIdx];
          if (paddedBlockLight) paddedBlockLight[dIdx] = nE.blockLight[sIdx];
        }
      }
      if (nW?.generated) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          const sIdx = localIndex(CHUNK_SIZE - 1, ly, lz);
          const dIdx = paddedBlockIndex(-1, ly, lz);
          paddedBlocks[dIdx] = nW.blocks[sIdx];
          if (paddedBlockLight) paddedBlockLight[dIdx] = nW.blockLight[sIdx];
        }
      }
      if (nS?.generated) {
        const src = localIndex(0, ly, 0);
        const dst = paddedBlockIndex(0, ly, CHUNK_SIZE);
        paddedBlocks.set(nS.blocks.subarray(src, src + CHUNK_SIZE), dst);
        if (paddedBlockLight) {
          paddedBlockLight.set(nS.blockLight.subarray(src, src + CHUNK_SIZE), dst);
        }
      }
      if (nN?.generated) {
        const src = localIndex(0, ly, CHUNK_SIZE - 1);
        const dst = paddedBlockIndex(0, ly, -1);
        paddedBlocks.set(nN.blocks.subarray(src, src + CHUNK_SIZE), dst);
        if (paddedBlockLight) {
          paddedBlockLight.set(nN.blockLight.subarray(src, src + CHUNK_SIZE), dst);
        }
      }
      if (nNE?.generated) {
        const s = localIndex(0, ly, CHUNK_SIZE - 1);
        const d = paddedBlockIndex(CHUNK_SIZE, ly, -1);
        paddedBlocks[d] = nNE.blocks[s];
        if (paddedBlockLight) paddedBlockLight[d] = nNE.blockLight[s];
      }
      if (nNW?.generated) {
        const s = localIndex(CHUNK_SIZE - 1, ly, CHUNK_SIZE - 1);
        const d = paddedBlockIndex(-1, ly, -1);
        paddedBlocks[d] = nNW.blocks[s];
        if (paddedBlockLight) paddedBlockLight[d] = nNW.blockLight[s];
      }
      if (nSE?.generated) {
        const s = localIndex(0, ly, 0);
        const d = paddedBlockIndex(CHUNK_SIZE, ly, CHUNK_SIZE);
        paddedBlocks[d] = nSE.blocks[s];
        if (paddedBlockLight) paddedBlockLight[d] = nSE.blockLight[s];
      }
      if (nSW?.generated) {
        const s = localIndex(CHUNK_SIZE - 1, ly, 0);
        const d = paddedBlockIndex(-1, ly, CHUNK_SIZE);
        paddedBlocks[d] = nSW.blocks[s];
        if (paddedBlockLight) paddedBlockLight[d] = nSW.blockLight[s];
      }
    }

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      if (nE?.generated) paddedSkyTop[paddedSkyIndex(CHUNK_SIZE, lz)] = nE.skyTop[lz * CHUNK_SIZE];
      if (nW?.generated) paddedSkyTop[paddedSkyIndex(-1, lz)] = nW.skyTop[lz * CHUNK_SIZE + (CHUNK_SIZE - 1)];
    }
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      if (nS?.generated) paddedSkyTop[paddedSkyIndex(lx, CHUNK_SIZE)] = nS.skyTop[lx];
      if (nN?.generated) paddedSkyTop[paddedSkyIndex(lx, -1)] = nN.skyTop[(CHUNK_SIZE - 1) * CHUNK_SIZE + lx];
    }
    if (nNE?.generated) paddedSkyTop[paddedSkyIndex(CHUNK_SIZE, -1)] = nNE.skyTop[(CHUNK_SIZE - 1) * CHUNK_SIZE];
    if (nNW?.generated) paddedSkyTop[paddedSkyIndex(-1, -1)] = nNW.skyTop[(CHUNK_SIZE - 1) * CHUNK_SIZE + (CHUNK_SIZE - 1)];
    if (nSE?.generated) paddedSkyTop[paddedSkyIndex(CHUNK_SIZE, CHUNK_SIZE)] = nSE.skyTop[0];
    if (nSW?.generated) paddedSkyTop[paddedSkyIndex(-1, CHUNK_SIZE)] = nSW.skyTop[CHUNK_SIZE - 1];

    // Collect compact local metadata slices (snowLayers, blockMeta, grazed, waterLevels)
    const minX = baseWx - 1;
    const maxX = baseWx + CHUNK_SIZE;
    const minZ = baseWz - 1;
    const maxZ = baseWz + CHUNK_SIZE;

    const snowLayers: Array<[number, number, number, number]> = [];
    if (this.snowLayers.size > 0) {
      for (const [posKey, layers] of this.snowLayers.entries()) {
        const parts = posKey.split(',');
        const wx = Number(parts[0]);
        const wy = Number(parts[1]);
        const wz = Number(parts[2]);
        if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
          snowLayers.push([wx, wy, wz, layers]);
        }
      }
    }

    const coveredPlants: Array<[number, number, number, BlockId]> = [];
    if (this.coveredPlants.size > 0) {
      for (const [posKey, plantId] of this.coveredPlants.entries()) {
        const parts = posKey.split(',');
        const wx = Number(parts[0]);
        const wy = Number(parts[1]);
        const wz = Number(parts[2]);
        if (wx >= baseWx && wx < baseWx + CHUNK_SIZE && wz >= baseWz && wz < baseWz + CHUNK_SIZE) {
          coveredPlants.push([wx, wy, wz, plantId]);
        }
      }
    }

    const blockMeta: ChunkMeshInput['blockMeta'] = [];
    if (this.blockMeta.size > 0) {
      for (const [posKey, meta] of this.blockMeta.entries()) {
        const parts = posKey.split(',');
        const wx = Number(parts[0]);
        const wy = Number(parts[1]);
        const wz = Number(parts[2]);
        if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
          blockMeta.push([wx, wy, wz, meta.facing ?? 'S', Boolean(meta.lit), meta.open, meta.half, meta.chestHalf, meta.bedPart]);
        }
      }
    }

    const grazed: Array<[number, number, number]> = [];
    if (this.grazedAt.size > 0) {
      for (const posKey of this.grazedAt.keys()) {
        const parts = posKey.split(',');
        const wx = Number(parts[0]);
        const wy = Number(parts[1]);
        const wz = Number(parts[2]);
        if (wx >= baseWx && wx < baseWx + CHUNK_SIZE && wz >= baseWz && wz < baseWz + CHUNK_SIZE) {
          grazed.push([wx, wy, wz]);
        }
      }
    }

    const waterLevels: Array<[number, number, number, number]> = [];
    if (this.waterLevels.size > 0) {
      for (const [posKey, lvl] of this.waterLevels.entries()) {
        const parts = posKey.split(',');
        const wx = Number(parts[0]);
        const wy = Number(parts[1]);
        const wz = Number(parts[2]);
        if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
          waterLevels.push([wx, wy, wz, lvl]);
        }
      }
    }

    return {
      cx: chunk.cx,
      cz: chunk.cz,
      seed: this.seed,
      paddedBlocks,
      paddedSkyTop,
      paddedBlockLight,
      neighborLoadedMask,
      atlasLayout: this.getAtlasLayout(),
      snowLayers,
      coveredPlants,
      blockMeta,
      grazed,
      waterLevels,
    };
  }

  public meshChunk(chunk: Chunk): void {
    chunk.dirty = false;
    chunk.priorityMesh = false;
    chunk.lastMeshedVersion = chunk.version;
    this.workerPendingMesh.delete(chunk.key);
    const input = this.buildChunkMeshInput(chunk);
    const result = buildChunkMeshBuffers(input);
    this.applyChunkMeshResult(chunk, result);
  }

  private applyChunkMeshResult(chunk: Chunk, result: ChunkMeshResult): void {
    this.disposeChunkMeshes(chunk);
    const baseWx = chunk.cx * CHUNK_SIZE;
    const baseWz = chunk.cz * CHUNK_SIZE;

    if (result.opaque) {
      const geo = this.buildBufferGeoFromTyped(result.opaque);
      const mesh = new THREE.Mesh(geo, this.opaqueMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.opaqueMesh = mesh;
      this.sceneGroup.add(mesh);
    }

    if (result.cutout) {
      const geo = this.buildBufferGeoFromTyped(result.cutout);
      const mesh = new THREE.Mesh(geo, this.cutoutMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.cutoutMesh = mesh;
      this.sceneGroup.add(mesh);
    }

    if (result.water) {
      const geo = this.buildWaterGeoFromTyped(result.water);
      const mesh = new THREE.Mesh(geo, this.waterMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.waterMesh = mesh;
      this.sceneGroup.add(mesh);
    }
  }

  private buildBufferGeoFromTyped(buf: SolidMeshBuffers): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(buf.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(buf.norm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(buf.uv, 2));
    geo.setAttribute('aAO', new THREE.BufferAttribute(buf.ao, 1));
    geo.setAttribute('aSkyOcc', new THREE.BufferAttribute(buf.sky, 1));
    geo.setAttribute('aBlockLight', new THREE.BufferAttribute(buf.blockLight, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(buf.tint, 3));
    geo.setAttribute('aSway', new THREE.BufferAttribute(buf.sway, 1));
    geo.setAttribute('aSnowWeight', new THREE.BufferAttribute(buf.snowWeight, 1));
    geo.setAttribute('aUvRect', new THREE.BufferAttribute(buf.uvRect, 4));
    geo.setIndex(new THREE.BufferAttribute(buf.idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  private buildWaterGeoFromTyped(buf: WaterMeshBuffers): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(buf.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(buf.norm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(buf.uv, 2));
    geo.setAttribute('aDepth', new THREE.BufferAttribute(buf.depth, 1));
    geo.setAttribute('aFoam', new THREE.BufferAttribute(buf.foam, 1));
    geo.setAttribute('aWaveMask', new THREE.BufferAttribute(buf.waveMask, 1));
    geo.setAttribute('aSkyOcc', new THREE.BufferAttribute(buf.sky, 1));
    geo.setAttribute('aBlockLight', new THREE.BufferAttribute(buf.blockLight, 1));
    geo.setIndex(new THREE.BufferAttribute(buf.idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  private buildBufferGeo(
    pos: number[],
    norm: number[],
    uv: number[],
    ao: number[],
    sky: number[],
    tint: number[],
    sway: number[],
    snowWeight: number[],
    uvRect: number[],
    idx: number[]
  ): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1));
    geo.setAttribute('aSkyOcc', new THREE.Float32BufferAttribute(sky, 1));
    geo.setAttribute('aBlockLight', new THREE.BufferAttribute(new Float32Array(pos.length / 3), 1));
    geo.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 3));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
    geo.setAttribute('aSnowWeight', new THREE.Float32BufferAttribute(snowWeight, 1));
    geo.setAttribute('aUvRect', new THREE.Float32BufferAttribute(uvRect, 4));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  }

  private disposeChunkMeshes(chunk: Chunk): void {
    if (chunk.opaqueMesh) {
      this.sceneGroup.remove(chunk.opaqueMesh);
      chunk.opaqueMesh.geometry.dispose();
      chunk.opaqueMesh = null;
    }
    if (chunk.cutoutMesh) {
      this.sceneGroup.remove(chunk.cutoutMesh);
      chunk.cutoutMesh.geometry.dispose();
      chunk.cutoutMesh = null;
    }
    if (chunk.waterMesh) {
      this.sceneGroup.remove(chunk.waterMesh);
      chunk.waterMesh.geometry.dispose();
      chunk.waterMesh = null;
    }
  }

  public dispose(): void {
    this.workerPendingGen.clear();
    this.workerPendingMesh.clear();
    this.genQueue = [];
    this.queuedSet.clear();
    for (const fb of this.fallingBlocks) {
      if (fb.mesh) this.sceneGroup.remove(fb.mesh);
    }
    this.fallingBlocks = [];
    for (const geo of this.fallingGeos.values()) {
      geo.dispose();
    }
    this.fallingGeos.clear();
    for (const chunk of this.chunks.values()) {
      this.disposeChunkMeshes(chunk);
    }
    this.chunks.clear();
  }

  // Fast Amanatides-Woo DDA Voxel Raycast (passes through Air, and optionally Water)
  public raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, includeWater = false): RaycastHit | null {
    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const vx = dx / len;
    const vy = dy / len;
    const vz = dz / len;

    let bx = Math.floor(origin.x);
    let by = Math.floor(origin.y);
    let bz = Math.floor(origin.z);

    const stepX = vx > 0 ? 1 : -1;
    const stepY = vy > 0 ? 1 : -1;
    const stepZ = vz > 0 ? 1 : -1;

    const tDeltaX = vx !== 0 ? Math.abs(1 / vx) : 1e9;
    const tDeltaY = vy !== 0 ? Math.abs(1 / vy) : 1e9;
    const tDeltaZ = vz !== 0 ? Math.abs(1 / vz) : 1e9;

    let tMaxX = vx !== 0 ? ((vx > 0 ? bx + 1 - origin.x : origin.x - bx) * tDeltaX) : 1e9;
    let tMaxY = vy !== 0 ? ((vy > 0 ? by + 1 - origin.y : origin.y - by) * tDeltaY) : 1e9;
    let tMaxZ = vz !== 0 ? ((vz > 0 ? bz + 1 - origin.z : origin.z - bz) * tDeltaZ) : 1e9;

    let nx = 0, ny = 0, nz = 0;
    let dist = 0;

    for (let step = 0; step < 96 && dist <= maxDist; step++) {
      if (by >= 0 && by < CHUNK_HEIGHT) {
        const bid = this.getBlock(bx, by, bz);
        if (bid !== BLOCK_IDS.AIR && (includeWater || bid !== BLOCK_IDS.WATER)) {
          if (bid === BLOCK_IDS.SNOW_LAYER || isSlabBlock(bid) || bid === BLOCK_IDS.BED || bid === BLOCK_IDS.LILY_PAD) {
            const slabHalf = isSlabBlock(bid) ? (this.blockMeta.get(`${bx},${by},${bz}`)?.half ?? 'bottom') : null;
            const boxMinY = slabHalf === 'top' ? by + 0.5 : by;
            const boxMaxY =
              bid === BLOCK_IDS.SNOW_LAYER
                ? by + getSnowLayerHeight(this.getSnowLayers(bx, by, bz))
                : bid === BLOCK_IDS.BED
                ? by + 0.5625
                : bid === BLOCK_IDS.LILY_PAD
                ? by + 0.08
                : slabHalf === 'bottom'
                ? by + 0.5
                : by + 1.0;
            const invX = vx !== 0 ? 1 / vx : 1e9;
            const invY = vy !== 0 ? 1 / vy : 1e9;
            const invZ = vz !== 0 ? 1 / vz : 1e9;
            const tx1 = (bx - origin.x) * invX;
            const tx2 = (bx + 1 - origin.x) * invX;
            const ty1 = (boxMinY - origin.y) * invY;
            const ty2 = (boxMaxY - origin.y) * invY;
            const tz1 = (bz - origin.z) * invZ;
            const tz2 = (bz + 1 - origin.z) * invZ;
            const txMin = Math.min(tx1, tx2);
            const tyMin = Math.min(ty1, ty2);
            const tzMin = Math.min(tz1, tz2);
            const tEnter = Math.max(txMin, tyMin, tzMin);
            const tExit = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
            if (tExit >= Math.max(0, tEnter) && Math.max(0, tEnter) <= maxDist) {
              let hnx = nx;
              let hny = ny;
              let hnz = nz;
              if (tEnter >= 0) {
                if (tyMin >= txMin && tyMin >= tzMin) {
                  hnx = 0; hny = vy > 0 ? -1 : 1; hnz = 0;
                } else if (txMin >= tzMin) {
                  hnx = vx > 0 ? -1 : 1; hny = 0; hnz = 0;
                } else {
                  hnx = 0; hny = 0; hnz = vz > 0 ? -1 : 1;
                }
              }
              return { wx: bx, wy: by, wz: bz, nx: hnx, ny: hny, nz: hnz, blockId: bid, distance: Math.max(0, tEnter) };
            }
          } else {
            return { wx: bx, wy: by, wz: bz, nx, ny, nz, blockId: bid, distance: dist };
          }
        }
      }
      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          dist = tMaxX;
          bx += stepX;
          tMaxX += tDeltaX;
          nx = -stepX; ny = 0; nz = 0;
        } else {
          dist = tMaxZ;
          bz += stepZ;
          tMaxZ += tDeltaZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          dist = tMaxY;
          by += stepY;
          tMaxY += tDeltaY;
          nx = 0; ny = -stepY; nz = 0;
        } else {
          dist = tMaxZ;
          bz += stepZ;
          tMaxZ += tDeltaZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      }
    }
    return null;
  }

  // Occlusion check between two 3D points (for AI line-of-sight)
  public hasLineOfSight(a: THREE.Vector3, b: THREE.Vector3): boolean {
    _losDir.subVectors(b, a);
    const dist = _losDir.length();
    if (dist < 0.25) return true;
    const hit = this.raycast(a, _losDir, dist - 0.15);
    if (!hit) return true;
    const hitDef = BLOCKS[hit.blockId];
    return hitDef ? !hitDef.solid : true;
  }
}
