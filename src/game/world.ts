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
  TILE_INDEX,
  WATER_LEVEL,
  isLandPlant,
  isWaterLoggedPlant,
  type BlockId,
} from './constants';
import { clamp, getBiomeBlend, getOceanBlend, getTerrainHeight, hash2D, hash3D, smoothstep } from './noise';
import {
  CACTUS_INSET,
  SNOW_MAX_LAYERS,
  SNOW_NATURAL_MAX_LAYERS,
  SUNKEN_RUIN_REGION_SIZE,
  canSnowAccumulateOn,
  getBuriedTreasureSiteForRuin,
  getRuinSiteForRegion,
  getSnowLayerHeight,
  isCactusSupportedOn,
  isLandPlantSupportedOn,
  isSnowLayerSupportedOn,
  isTorchSupportedOn,
  isWaterLoggedPlantSupportedOn,
  stepSnowLayerGrowth,
  stepSnowLayerMelt,
} from './rules';
import { getTileUVRect, type PBRAtlasSet } from './textures';

export { isWaterLoggedPlant } from './constants';

const _losDir = new THREE.Vector3();
const _cornerAOs = [1, 1, 1, 1];
const WATER_SURFACE_Y = 0.88;

const PLAINS_FLOWERS: BlockId[] = [
  BLOCK_IDS.DANDELION,
  BLOCK_IDS.DAISY,
  BLOCK_IDS.CORNFLOWER,
  BLOCK_IDS.ROSE,
  BLOCK_IDS.TULIP_ORANGE,
  BLOCK_IDS.BLUEBELL,
  BLOCK_IDS.LAVENDER,
];

const BORDER_FLOWERS: BlockId[] = [
  BLOCK_IDS.LAVENDER,
  BLOCK_IDS.TULIP_ORANGE,
  BLOCK_IDS.DANDELION,
  BLOCK_IDS.CORNFLOWER,
  BLOCK_IDS.ROSE,
];

export function pickMeadowFlower(wx: number, wz: number, biome: number, seed: number): BlockId {
  const pool = biome >= 0.24 ? BORDER_FLOWERS : PLAINS_FLOWERS;
  const patchRoll = hash2D(wx >> 3, wz >> 3, seed + 1933);
  const localMix = hash2D(wx, wz, seed + 1951);
  // 76% dominant species per ~8x8 meadow patch, 24% companion wildflower variety
  const pickRoll = localMix < 0.76 ? patchRoll : hash2D(wx, wz, seed + 1979);
  const idx = Math.min(pool.length - 1, Math.floor(pickRoll * pool.length));
  return pool[idx];
}

export interface Chunk {
  cx: number;
  cz: number;
  key: string;
  blocks: Uint8Array;
  skyTop: Uint8Array; // Highest opaque block Y per (x,z) column
  opaqueMesh: THREE.Mesh | null;
  cutoutMesh: THREE.Mesh | null;
  waterMesh: THREE.Mesh | null;
  dirty: boolean;
  generated: boolean;
  version: number;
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

interface FallingBlockEntity {
  x: number; // block grid x
  y: number; // continuous bottom Y
  z: number; // block grid z
  vy: number;
  delay: number;
  blockId: BlockId;
  mesh: THREE.Mesh;
}

const FACE_DIRS: Array<{
  dir: [number, number, number];
  corners: [number, number, number][];
  uvs: [number, number][];
  faceKind: 'top' | 'bottom' | 'side';
  cardinal?: 'N' | 'S' | 'E' | 'W';
  shade: number;
}> = [
  // +Y Top
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    faceKind: 'top',
    shade: 1.0,
  },
  // -Y Bottom
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    faceKind: 'bottom',
    shade: 0.56,
  },
  // +X East
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    cardinal: 'E',
    shade: 0.84,
  },
  // -X West
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    cardinal: 'W',
    shade: 0.84,
  },
  // +Z South
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    cardinal: 'S',
    shade: 0.74,
  },
  // -Z North
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    cardinal: 'N',
    shade: 0.74,
  },
];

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
  public blockMeta = new Map<string, { facing?: 'UP' | 'N' | 'S' | 'E' | 'W'; lit?: boolean }>();
  public torchPositions = new Set<string>(); // "wx,wy,wz" of active placed torches for dynamic lighting
  public snowLayers = new Map<string, number>(); // "wx,wy,wz" -> 1..8 layers
  public generatedChests = new Map<string, { kind: 'ruin' | 'buried'; ruinX?: number; ruinZ?: number }>();
  public newlyGeneratedChests: Array<{
    key: string;
    kind: 'ruin' | 'buried';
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
  private fallingQueue: Array<[number, number, number]> = [];
  private fallingQueueSet = new Set<string>();
  private fallingBlocks: FallingBlockEntity[] = [];
  private fallingGeos = new Map<BlockId, THREE.BufferGeometry>();
  private landedEvents: LandedBlockEvent[] = [];
  private simTime = 0;
  private randomTickAccum = 0;

  constructor(
    seed: number,
    atlas: PBRAtlasSet,
    opaqueMat: THREE.Material,
    cutoutMat: THREE.Material,
    waterMat: THREE.Material
  ) {
    this.seed = seed;
    this.atlas = atlas;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    this.waterMat = waterMat;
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
      fb.mesh.material = opaqueMat;
      fb.mesh.geometry = this.getFallingBlockGeo(fb.blockId);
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
    const id = this.getBlock(wx, wy, wz);
    if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER) return false;
    return BLOCKS[id]?.solid ?? false;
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
    } else if (!this.snowLayers.has(posKey)) {
      this.snowLayers.set(posKey, 1);
    }

    if (byPlayer && blockId !== BLOCK_IDS.AIR) {
      this.playerPlacedBlocks.add(posKey);
    } else if (blockId === BLOCK_IDS.AIR) {
      this.playerPlacedBlocks.delete(posKey);
      this.grazedAt.delete(posKey);
      this.blockMeta.delete(posKey);
    }

    // Mark adjacent chunks dirty if on chunk edge for cross-chunk face culling & AO
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) this.markDirty(cx, cz + 1);

    // Trigger gravity checks for this block and column above
    if (BLOCKS[blockId]?.gravity) {
      this.enqueueFalling(bx, by, bz);
    }
    if (!isTorchSupportedOn(blockId)) {
      // Break floor torch directly above if its support disappeared
      if (by + 1 < CHUNK_HEIGHT && this.getBlock(bx, by + 1, bz) === BLOCK_IDS.TORCH) {
        const upFacing = this.blockMeta.get(`${bx},${by + 1},${bz}`)?.facing ?? 'UP';
        if (upFacing === 'UP') {
          this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
        }
      }
      // Break wall-mounted torches attached to the 4 side faces of this block
      const wallChecks: Array<[number, number, 'E' | 'W' | 'S' | 'N']> = [
        [bx + 1, bz, 'E'],
        [bx - 1, bz, 'W'],
        [bx, bz + 1, 'S'],
        [bx, bz - 1, 'N'],
      ];
      for (const [nx, nz, expectedFacing] of wallChecks) {
        if (this.getBlock(nx, by, nz) === BLOCK_IDS.TORCH) {
          const nf = this.blockMeta.get(`${nx},${by},${nz}`)?.facing ?? 'UP';
          if (nf === expectedFacing) {
            this.setBlock(nx, by, nz, BLOCK_IDS.AIR, recordDiff, false);
          }
        }
      }
    }
    if (blockId !== BLOCK_IDS.AIR && by + 1 < CHUNK_HEIGHT) {
      const aboveImmediate = this.getBlock(bx, by + 1, bz);
      if (aboveImmediate === BLOCK_IDS.CACTUS && !isCactusSupportedOn(blockId)) {
        this.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, recordDiff, false);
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

  private markDirty(cx: number, cz: number): void {
    const c = this.chunks.get(chunkKey(cx, cz));
    if (c) c.dirty = true;
  }

  public setBlockMeta(
    wx: number,
    wy: number,
    wz: number,
    meta: { facing?: 'UP' | 'N' | 'S' | 'E' | 'W'; lit?: boolean } | null
  ): void {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    const posKey = `${bx},${by},${bz}`;
    if (meta === null) {
      this.blockMeta.delete(posKey);
    } else {
      const prev = this.blockMeta.get(posKey) ?? {};
      this.blockMeta.set(posKey, { ...prev, ...meta });
    }
    this.markDirty(Math.floor(bx / CHUNK_SIZE), Math.floor(bz / CHUNK_SIZE));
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
        return y + 1;
      }
    }
    return 28;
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

  public generateChunkData(cx: number, cz: number): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing && existing.generated) return existing;

    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
    const skyTop = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
    const baseWx = cx * CHUNK_SIZE;
    const baseWz = cz * CHUNK_SIZE;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseWz + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseWx + lx;
        const h = getTerrainHeight(wx, wz, this.seed);
        const biome = getBiomeBlend(wx, wz, this.seed);
        const oceanBlend = getOceanBlend(wx, wz, this.seed);
        const surfaceNoise = hash2D(wx, wz, this.seed + 911);

        blocks[localIndex(lx, 0, lz)] = BLOCK_IDS.BEDROCK;

        for (let y = 1; y < h - 3; y++) {
          const pocket = hash3D(wx >> 1, y >> 1, wz >> 1, this.seed + 333);
          const coalVein = hash3D(wx >> 1, y >> 1, wz >> 1, this.seed + 557);
          const coalFine = hash3D(wx, y, wz, this.seed + 571);
          if (y >= 2 && coalVein > 0.91 && coalFine > 0.24) {
            blocks[localIndex(lx, y, lz)] = BLOCK_IDS.COAL_ORE;
          } else {
            blocks[localIndex(lx, y, lz)] = pocket > 0.93 && y < h - 5 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
          }
        }

        const isDesertSurface = biome > 0.62 || (biome > 0.35 && surfaceNoise < (biome - 0.35) * 3.5);
        for (let y = Math.max(1, h - 3); y < h; y++) {
          blocks[localIndex(lx, y, lz)] = isDesertSurface || oceanBlend > 0.32 ? BLOCK_IDS.SAND : BLOCK_IDS.DIRT;
        }

        // Top layer & underwater riverbed / ocean seafloor
        if (h < WATER_LEVEL) {
          // Lakebed/Seafloor: sand in shallows, rounded gravel pockets in deeper beds
          const deepBed = h <= WATER_LEVEL - 3 && hash2D(wx >> 1, wz >> 1, this.seed + 1597) > 0.45;
          blocks[localIndex(lx, h, lz)] = deepBed ? BLOCK_IDS.GRAVEL : BLOCK_IDS.SAND;
          if (h >= 2) {
            blocks[localIndex(lx, h - 1, lz)] = BLOCK_IDS.SAND;
          }
          for (let wy = h + 1; wy <= WATER_LEVEL; wy++) {
            blocks[localIndex(lx, wy, lz)] = BLOCK_IDS.WATER;
          }
          // Underwater Seagrass & Coral Reefs (at least 1 full water block above so top surface stays seamless)
          if (h <= WATER_LEVEL - 2) {
            const distSpawnLake = Math.hypot(wx - 21, wz - 15);
            const reefCluster = hash2D(wx >> 2, wz >> 2, this.seed + 2411);
            const floraRoll = hash2D(wx, wz, this.seed + 2473);
            const coralRoll = hash2D(wx, wz, this.seed + 2503);
            const inCoralZone =
              distSpawnLake < 11.5 ||
              reefCluster > 0.64 ||
              (oceanBlend > 0.45 && reefCluster > 0.40);

            const coralChance = oceanBlend > 0.45 ? 0.24 : 0.19;
            const grassChance = distSpawnLake < 12 ? 0.52 : oceanBlend > 0.45 ? 0.48 : 0.34;
            if (inCoralZone && floraRoll < coralChance) {
              const coralId =
                coralRoll < 0.36
                  ? BLOCK_IDS.CORAL_RED
                  : coralRoll < 0.70
                  ? BLOCK_IDS.CORAL_BLUE
                  : BLOCK_IDS.CORAL_GOLD;
              blocks[localIndex(lx, h + 1, lz)] = coralId;
            } else if (floraRoll < grassChance) {
              blocks[localIndex(lx, h + 1, lz)] = BLOCK_IDS.SEAGRASS;
            }
          }
        } else if (isDesertSurface) {
          blocks[localIndex(lx, h, lz)] = BLOCK_IDS.SAND;
          // Smooth weathered stone & coal-bearing outcrops in desert (clustered, never 1x1 needles)
          if (biome > 0.75 && Math.hypot(wx, wz) > 36) {
            const rockCluster = hash2D(wx >> 2, wz >> 2, this.seed + 2027);
            if (rockCluster > 0.94 && surfaceNoise > 0.32) {
              blocks[localIndex(lx, h + 1, lz)] =
                surfaceNoise > 0.84
                  ? BLOCK_IDS.COAL_ORE
                  : surfaceNoise > 0.68
                  ? BLOCK_IDS.GRAVEL
                  : BLOCK_IDS.STONE;
            }
          }
        } else if (h === WATER_LEVEL || (oceanBlend > 0.18 && h <= WATER_LEVEL + 3)) {
          // Sandy/pebbly shoreline & coastal beach
          blocks[localIndex(lx, h, lz)] = surfaceNoise > 0.80 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.SAND;
        } else {
          const shoreSand = h === WATER_LEVEL + 1 && surfaceNoise > 0.56;
          const gravelPatch = !shoreSand && hash2D(wx >> 2, wz >> 2, this.seed + 1777) > 0.91 && surfaceNoise > 0.35;
          const hillRockSeam =
            !shoreSand &&
            !gravelPatch &&
            h >= WATER_LEVEL + 5 &&
            Math.hypot(wx, wz) > 14 &&
            hash2D(wx >> 2, wz >> 2, this.seed + 2617) > 0.91 &&
            surfaceNoise > 0.34;
          blocks[localIndex(lx, h, lz)] = shoreSand
            ? BLOCK_IDS.SAND
            : gravelPatch
            ? BLOCK_IDS.GRAVEL
            : hillRockSeam
            ? surfaceNoise > 0.68
              ? BLOCK_IDS.COAL_ORE
              : BLOCK_IDS.STONE
            : BLOCK_IDS.GRASS_BLOCK;

          // Tall grass & clustered multi-species wildflowers in Plains & transition zone (above shoreline)
          if (!shoreSand && !gravelPatch && !hillRockSeam && oceanBlend <= 0.22 && Math.hypot(wx, wz) > 3.5) {
            const vegRoll = hash2D(wx, wz, this.seed + 1889);
            const density = 1.0 - smoothstep(0.35, 0.7, biome);
            const meadowBoost = hash2D(wx >> 3, wz >> 3, this.seed + 1913) > 0.65 ? 1.55 : 1.0;
            if (vegRoll < 0.038 * density * meadowBoost) {
              blocks[localIndex(lx, h + 1, lz)] = pickMeadowFlower(wx, wz, biome, this.seed);
            } else if (vegRoll < 0.17 * density) {
              blocks[localIndex(lx, h + 1, lz)] = BLOCK_IDS.TALL_GRASS;
            }
          }
        }
      }
    }

    // Desert Cacti (spaced 1..3 block columns standing on open dry desert sand dunes)
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseWz + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseWx + lx;
        if (Math.hypot(wx, wz) < 10) continue;

        // Jittered 5x5 grid guarantees cacti never spawn directly adjacent to each other
        const cellX = Math.floor(wx / 5);
        const cellZ = Math.floor(wz / 5);
        const targetX = cellX * 5 + 1 + Math.floor(hash2D(cellX, cellZ, this.seed + 4177) * 3);
        const targetZ = cellZ * 5 + 1 + Math.floor(hash2D(cellX, cellZ, this.seed + 4189) * 3);
        if (wx !== targetX || wz !== targetZ) continue;

        const biome = getBiomeBlend(wx, wz, this.seed);
        if (biome <= 0.56 || getOceanBlend(wx, wz, this.seed) >= 0.22) continue;
        if (hash2D(wx, wz, this.seed + 4211) > 0.42) continue;

        const groundY = getTerrainHeight(wx, wz, this.seed);
        if (groundY <= WATER_LEVEL + 1 || groundY + 4 >= CHUNK_HEIGHT) continue;
        if (blocks[localIndex(lx, groundY, lz)] !== BLOCK_IDS.SAND) continue;
        if (blocks[localIndex(lx, groundY + 1, lz)] !== BLOCK_IDS.AIR) continue;

        // Avoid clipping into desert stone outcrops right next to the base
        const hasAdjacentObstacle =
          (lx > 0 && blocks[localIndex(lx - 1, groundY + 1, lz)] !== BLOCK_IDS.AIR) ||
          (lx < CHUNK_SIZE - 1 && blocks[localIndex(lx + 1, groundY + 1, lz)] !== BLOCK_IDS.AIR) ||
          (lz > 0 && blocks[localIndex(lx, groundY + 1, lz - 1)] !== BLOCK_IDS.AIR) ||
          (lz < CHUNK_SIZE - 1 && blocks[localIndex(lx, groundY + 1, lz + 1)] !== BLOCK_IDS.AIR);
        if (hasAdjacentObstacle) continue;

        const heightRoll = hash2D(wx, wz, this.seed + 4231);
        const cactusH = heightRoll < 0.22 ? 1 : heightRoll < 0.66 ? 2 : 3;
        for (let dy = 1; dy <= cactusH; dy++) {
          blocks[localIndex(lx, groundY + dy, lz)] = BLOCK_IDS.CACTUS;
        }
      }
    }

    // Trees (deterministic across chunk borders by scanning 3-block halo)
    for (let tz = -3; tz < CHUNK_SIZE + 3; tz++) {
      const wz = baseWz + tz;
      for (let tx = -3; tx < CHUNK_SIZE + 3; tx++) {
        const wx = baseWx + tx;
        if (Math.hypot(wx, wz) < 7) continue; // Keep initial spawn vista clear
        // Grid spacing with jitter so trees don't collide tightly
        const cellX = Math.floor(wx / 7);
        const cellZ = Math.floor(wz / 7);
        const targetX = cellX * 7 + Math.floor(hash2D(cellX, cellZ, this.seed + 3101) * 5) + 1;
        const targetZ = cellZ * 7 + Math.floor(hash2D(cellX, cellZ, this.seed + 3109) * 5) + 1;
        if (wx !== targetX || wz !== targetZ) continue;

        const biome = getBiomeBlend(wx, wz, this.seed);
        if (biome > 0.52 || getOceanBlend(wx, wz, this.seed) > 0.22) continue;
        if (hash2D(wx, wz, this.seed + 3121) > 0.62) continue;

        const groundY = getTerrainHeight(wx, wz, this.seed);
        if (groundY <= WATER_LEVEL + 1) continue; // Never grow trees underwater or on wet sandbar
        const trunkH = 4 + Math.floor(hash2D(wx, wz, this.seed + 3137) * 3); // 4..6
        const leanX = hash2D(wx, wz, this.seed + 3163) > 0.75 ? 1 : 0;

        // Place trunk
        for (let y = 1; y <= trunkH; y++) {
          const ox = y >= trunkH - 1 ? leanX : 0;
          const lx = tx + ox;
          const lz = tz;
          if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
            blocks[localIndex(lx, groundY + y, lz)] = BLOCK_IDS.WOOD;
          }
        }

        // Organic layered leaf crown
        const crownBase = groundY + trunkH - 1;
        for (let dy = 0; dy <= 3; dy++) {
          const rad = dy === 0 || dy === 1 ? 2 : dy === 2 ? 2 : 1;
          for (let dz = -rad; dz <= rad; dz++) {
            for (let dx = -rad; dx <= rad; dx++) {
              const dist = Math.abs(dx) + Math.abs(dz);
              if (dy === 1 && dist > 3) continue;
              if (dy === 2 && dist > 2) continue;
              if (dy === 3 && dist > 1) continue;
              if (dy <= 1 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && hash2D(wx + dx, wz + dz, dy) > 0.45) {
                continue;
              }
              const lx = tx + leanX + dx;
              const lz = tz + dz;
              const ly = crownBase + dy;
              if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE && ly < CHUNK_HEIGHT) {
                const idx = localIndex(lx, ly, lz);
                if (blocks[idx] === BLOCK_IDS.AIR) {
                  blocks[idx] = BLOCK_IDS.LEAVES;
                }
              }
            }
          }
        }
      }
    }

    // Rare Sunken Ocean Ruins & Paired Buried Coastal Treasure Chests
    const minRx = Math.floor((baseWx - 160) / SUNKEN_RUIN_REGION_SIZE);
    const maxRx = Math.floor((baseWx + CHUNK_SIZE + 160) / SUNKEN_RUIN_REGION_SIZE);
    const minRz = Math.floor((baseWz - 160) / SUNKEN_RUIN_REGION_SIZE);
    const maxRz = Math.floor((baseWz + CHUNK_SIZE + 160) / SUNKEN_RUIN_REGION_SIZE);

    const placeChunkBlock = (wx: number, wy: number, wz: number, bid: BlockId): void => {
      if (wy < 1 || wy >= CHUNK_HEIGHT) return;
      const lx = wx - baseWx;
      const lz = wz - baseWz;
      if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        blocks[localIndex(lx, wy, lz)] = bid;
      }
    };

    for (let rz = minRz; rz <= maxRz; rz++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        const ruin = getRuinSiteForRegion(rx, rz, this.seed);
        if (!ruin) continue;

        // 1. Sunken Ruin masonry overlapping this chunk
        if (
          ruin.x + 3 >= baseWx &&
          ruin.x - 3 < baseWx + CHUNK_SIZE &&
          ruin.z + 3 >= baseWz &&
          ruin.z - 3 < baseWz + CHUNK_SIZE
        ) {
          const fy = ruin.floorY;
          for (let dz = -2; dz <= 2; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              const bx = ruin.x + dx;
              const bz = ruin.z + dz;
              // Stone foundation anchored into seabed
              for (let y = Math.max(1, fy - 2); y <= fy; y++) {
                const isAltarCenter = dx === 0 && dz === 0 && y === fy;
                placeChunkBlock(bx, y, bz, isAltarCenter ? BLOCK_IDS.RUIN_LANTERN : BLOCK_IDS.RUIN_BRICK);
              }
              // Clear aquatic plants above platform & keep underwater water intact
              for (let y = fy + 1; y <= Math.min(WATER_LEVEL, fy + 5); y++) {
                if (bx >= baseWx && bx < baseWx + CHUNK_SIZE && bz >= baseWz && bz < baseWz + CHUNK_SIZE) {
                  const lx = bx - baseWx;
                  const lz = bz - baseWz;
                  const cur = blocks[localIndex(lx, y, lz)];
                  if (isWaterLoggedPlant(cur) || cur === BLOCK_IDS.AIR) {
                    blocks[localIndex(lx, y, lz)] = BLOCK_IDS.WATER;
                  }
                }
              }
            }
          }

          // 4 weathered corner pillars + top archway beam & glowing sea lanterns
          const corners: [number, number, number][] = [
            [-2, -2, 3],
            [2, -2, 3],
            [-2, 2, 2],
            [2, 2, 3],
          ];
          for (const [cdx, cdz, ch] of corners) {
            const bx = ruin.x + cdx;
            const bz = ruin.z + cdz;
            for (let dy = 1; dy <= ch; dy++) {
              const block = dy === ch && cdx === -2 && cdz === -2 ? BLOCK_IDS.RUIN_LANTERN : BLOCK_IDS.RUIN_BRICK;
              placeChunkBlock(bx, fy + dy, bz, block);
            }
          }
          // Partial stone arch & second beacon lantern across north pillars
          placeChunkBlock(ruin.x - 1, fy + 3, ruin.z - 2, BLOCK_IDS.RUIN_BRICK);
          placeChunkBlock(ruin.x, fy + 4, ruin.z - 2, BLOCK_IDS.RUIN_LANTERN);
          placeChunkBlock(ruin.x + 1, fy + 3, ruin.z - 2, BLOCK_IDS.RUIN_BRICK);

          // Sunken Ruin Treasure Chest (contains Treasure Map!)
          if (
            ruin.chestX >= baseWx &&
            ruin.chestX < baseWx + CHUNK_SIZE &&
            ruin.chestZ >= baseWz &&
            ruin.chestZ < baseWz + CHUNK_SIZE
          ) {
            placeChunkBlock(ruin.chestX, ruin.chestY, ruin.chestZ, BLOCK_IDS.TREASURE_CHEST);
            const cKey = `${ruin.chestX},${ruin.chestY},${ruin.chestZ}`;
            if (!this.generatedChests.has(cKey)) {
              const info = { kind: 'ruin' as const, ruinX: ruin.x, ruinZ: ruin.z };
              this.generatedChests.set(cKey, info);
              this.newlyGeneratedChests.push({ key: cKey, ...info });
            }
          }
        }

        // 2. Paired Buried Coastal Treasure Chest (must be dug up 2 blocks deep)
        const treasure = getBuriedTreasureSiteForRuin(ruin.x, ruin.z, this.seed);
        if (
          treasure.x >= baseWx &&
          treasure.x < baseWx + CHUNK_SIZE &&
          treasure.z >= baseWz &&
          treasure.z < baseWz + CHUNK_SIZE
        ) {
          placeChunkBlock(treasure.x, treasure.y, treasure.z, BLOCK_IDS.TREASURE_CHEST);
          // Conceal chest smoothly under sand/gravel layers so digging is required
          for (let y = treasure.y + 1; y < treasure.surfaceY; y++) {
            placeChunkBlock(treasure.x, y, treasure.z, BLOCK_IDS.SAND);
          }
          placeChunkBlock(treasure.x, treasure.surfaceY, treasure.z, BLOCK_IDS.GRAVEL);
          // Remove any tall grass / rose right on the exact treasure tile so sand/gravel lies clean
          placeChunkBlock(treasure.x, treasure.surfaceY + 1, treasure.z, BLOCK_IDS.AIR);

          const tKey = `${treasure.x},${treasure.y},${treasure.z}`;
          if (!this.generatedChests.has(tKey)) {
            const info = { kind: 'buried' as const };
            this.generatedChests.set(tKey, info);
            this.newlyGeneratedChests.push({ key: tKey, ...info });
          }
        }
      }
    }

    // Apply persisted block diffs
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
      opaqueMesh: null,
      cutoutMesh: null,
      waterMesh: null,
      dirty: true,
      generated: true,
      version: 1,
    };

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        this.updateColumnSkyTop(chunk, lx, lz);
      }
    }

    this.chunks.set(key, chunk);
    // Mark neighbor chunks dirty so border faces re-cull cleanly
    this.markDirty(cx - 1, cz);
    this.markDirty(cx + 1, cz);
    this.markDirty(cx, cz - 1);
    this.markDirty(cx, cz + 1);
    return chunk;
  }

  public ensureAreaSync(centerX: number, centerZ: number, radiusChunks: number): void {
    const ccx = Math.floor(centerX / CHUNK_SIZE);
    const ccz = Math.floor(centerZ / CHUNK_SIZE);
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

  // Time-sliced async chunk streaming & meshing (<= 4ms/frame)
  public updateStreaming(playerX: number, playerZ: number, renderDistance: number, dt: number): void {
    this.simTime += dt;
    const t0 = performance.now();
    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);

    // 1. Unload distant chunks
    const maxDistSq = (renderDistance + 2) * (renderDistance + 2);
    for (const [key, chunk] of this.chunks.entries()) {
      const dx = chunk.cx - pcx;
      const dz = chunk.cz - pcz;
      if (dx * dx + dz * dz > maxDistSq) {
        this.disposeChunkMeshes(chunk);
        this.chunks.delete(key);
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
          if (!this.chunks.has(key) && !this.queuedSet.has(key)) {
            this.genQueue.push({ cx, cz });
            this.queuedSet.add(key);
          }
        }
      }
    }

    // 3. Generate chunks within 2.5ms slice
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

    // 4. Mesh dirty chunks (nearest first, up to 3 chunks) within 4ms total frame budget
    let meshedCount = 0;
    while (meshedCount < 3 && performance.now() - t0 < 4.0) {
      let bestChunk: Chunk | null = null;
      let bestDist = Infinity;
      for (const c of this.chunks.values()) {
        if (!c.dirty || !c.generated) continue;
        const d = (c.cx - pcx) * (c.cx - pcx) + (c.cz - pcz) * (c.cz - pcz);
        if (d < bestDist) {
          bestDist = d;
          bestChunk = c;
        }
      }
      if (!bestChunk) break;
      this.meshChunk(bestChunk);
      meshedCount++;
    }

    // 5. Step smooth falling Sand/Gravel entities
    this.stepFallingBlocks(dt);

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
        pos.push(c[0] - 0.5, c[1], c[2] - 0.5);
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

    const geo = this.buildBufferGeo(pos, norm, uv, ao, sky, tint, sway, snowWeight, uvRect, idx);
    this.fallingGeos.set(blockId, geo);
    return geo;
  }

  private stepFallingBlocks(dt: number): void {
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
      const mesh = new THREE.Mesh(this.getFallingBlockGeo(id), this.opaqueMat);
      mesh.position.set(bx + 0.5, by, bz + 0.5);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.sceneGroup.add(mesh);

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
        fb.mesh.position.x = fb.x + 0.5 + Math.sin(this.simTime * 42 + fb.y) * 0.015;
        continue;
      }
      fb.mesh.position.x = fb.x + 0.5;
      fb.vy = Math.max(maxFallSpeed, fb.vy - gravityAccel * dt);
      const nextY = fb.y + fb.vy * dt;
      const checkGridY = Math.floor(nextY);

      if (nextY <= 1 || !this.canFallThrough(fb.x, checkGridY, fb.z)) {
        let landY = Math.max(1, checkGridY + 1);
        while (landY < CHUNK_HEIGHT - 1 && !this.canFallThrough(fb.x, landY, fb.z)) {
          landY++;
        }
        // Clear any cross-plant at landing spot
        const atLand = this.getBlock(fb.x, landY, fb.z);
        if (isLandPlant(atLand)) {
          this.setBlock(fb.x, landY, fb.z, BLOCK_IDS.AIR, true, false);
        }
        this.sceneGroup.remove(fb.mesh);
        this.fallingBlocks.splice(i, 1);
        this.setBlock(fb.x, landY, fb.z, fb.blockId, true, false);
        this.landedEvents.push({
          x: fb.x + 0.5,
          y: landY,
          z: fb.z + 0.5,
          blockId: fb.blockId,
          impactSpeed: Math.abs(fb.vy),
        });
      } else {
        fb.y = nextY;
        fb.mesh.position.y = fb.y;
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
      } else if (bid === BLOCK_IDS.LEAVES) {
        // Check 3-block Manhattan radius for Wood
        let nearWood = false;
        for (let dy = -3; dy <= 3 && !nearWood; dy++) {
          for (let dz = -3; dz <= 3 && !nearWood; dz++) {
            for (let dx = -3; dx <= 3; dx++) {
              if (this.getBlock(rx + dx, topY + dy, rz + dz) === BLOCK_IDS.WOOD) {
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
        const cap = belowId === BLOCK_IDS.LEAVES ? Math.min(maxLayers, 2) : maxLayers;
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
        if (belowId === BLOCK_IDS.LEAVES) continue;
        return changed;
      }

      if (bid === BLOCK_IDS.LEAVES) {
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

      if (bid === BLOCK_IDS.WATER || isLandPlant(bid) || isWaterLoggedPlant(bid) || bid === BLOCK_IDS.CACTUS) {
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

  public stepSnowAccumulation(px: number, pz: number, sampleAttempts: number, maxLayers = SNOW_NATURAL_MAX_LAYERS): number {
    let changed = 0;
    const radius = 26;
    for (let i = 0; i < sampleAttempts; i++) {
      const wx = Math.floor(px + (Math.random() - 0.5) * radius * 2);
      const wz = Math.floor(pz + (Math.random() - 0.5) * radius * 2);
      if (this.depositSnowAt(wx, wz, maxLayers)) {
        changed++;
      }
    }
    return changed;
  }

  public stepSnowMelting(px: number, pz: number, sampleAttempts: number): number {
    let changed = 0;
    const radius = 26;
    for (let i = 0; i < sampleAttempts; i++) {
      const bx = Math.floor(px + (Math.random() - 0.5) * radius * 2);
      const bz = Math.floor(pz + (Math.random() - 0.5) * radius * 2);
      const cx = Math.floor(bx / CHUNK_SIZE);
      const cz = Math.floor(bz / CHUNK_SIZE);
      const chunk = this.chunks.get(chunkKey(cx, cz));
      if (!chunk || !chunk.generated) continue;
      const lx = bx - cx * CHUNK_SIZE;
      const lz = bz - cz * CHUNK_SIZE;
      for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
        const bid = chunk.blocks[localIndex(lx, y, lz)];
        if (bid === BLOCK_IDS.AIR || bid === BLOCK_IDS.LEAVES) continue;
        if (bid === BLOCK_IDS.SNOW_LAYER) {
          const belowId = this.getBlock(bx, y - 1, bz);
          const curLayers = this.getSnowLayers(bx, y, bz);
          const melt = stepSnowLayerMelt(bid, curLayers);
          if (melt.changed) {
            if (melt.nextBlockId === BLOCK_IDS.AIR) {
              this.setBlock(bx, y, bz, BLOCK_IDS.AIR, true, false);
            } else {
              this.setSnowLayer(bx, y, bz, melt.nextLayers, true, false);
            }
            changed++;
          }
          if (belowId === BLOCK_IDS.LEAVES) continue;
        }
        break;
      }
    }
    return changed;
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
            const tLayers = belowId === BLOCK_IDS.LEAVES ? Math.min(target, 2) : target;
            this.setSnowLayer(bx, y, bz, tLayers, true, false);
            placed++;
            if (belowId === BLOCK_IDS.LEAVES) continue;
          } else if (bid === BLOCK_IDS.LEAVES) {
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

  private vertexAO(side1: boolean, side2: boolean, corner: boolean): number {
    if (side1 && side2) return 0.45;
    const occ = (side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0);
    return 1.0 - occ * 0.17;
  }

  private sampleGrassTint(wx: number, wz: number, wy: number): [number, number, number] {
    const blend = getBiomeBlend(wx, wz, this.seed);
    const grazed = this.grazedAt.has(`${wx},${wy},${wz}`);
    // Lush emerald green -> warm dry olive at desert boundary
    let r = THREE.MathUtils.lerp(0.68, 1.02, blend);
    let g = THREE.MathUtils.lerp(1.0, 0.88, blend);
    let b = THREE.MathUtils.lerp(0.54, 0.46, blend);
    if (grazed) {
      r *= 0.85;
      g *= 0.72;
      b *= 0.65;
    }
    return [r, g, b];
  }

  public meshChunk(chunk: Chunk): void {
    chunk.dirty = false;
    this.disposeChunkMeshes(chunk);

    const oPos: number[] = [];
    const oNorm: number[] = [];
    const oUv: number[] = [];
    const oAO: number[] = [];
    const oSky: number[] = [];
    const oTint: number[] = [];
    const oSway: number[] = [];
    const oSnowWeight: number[] = [];
    const oUvRect: number[] = [];
    const oIdx: number[] = [];

    const cPos: number[] = [];
    const cNorm: number[] = [];
    const cUv: number[] = [];
    const cAO: number[] = [];
    const cSky: number[] = [];
    const cTint: number[] = [];
    const cSway: number[] = [];
    const cSnowWeight: number[] = [];
    const cUvRect: number[] = [];
    const cIdx: number[] = [];

    const wPos: number[] = [];
    const wNorm: number[] = [];
    const wUv: number[] = [];
    const wDepth: number[] = [];
    const wFoam: number[] = [];
    const wWaveMask: number[] = [];
    const wIdx: number[] = [];

    const baseWx = chunk.cx * CHUNK_SIZE;
    const baseWz = chunk.cz * CHUNK_SIZE;

    // Pre-cache cardinal neighbor chunks for fast cross-border lookups without Map/string churn
    const nE = this.chunks.get(chunkKey(chunk.cx + 1, chunk.cz));
    const nW = this.chunks.get(chunkKey(chunk.cx - 1, chunk.cz));
    const nS = this.chunks.get(chunkKey(chunk.cx, chunk.cz + 1));
    const nN = this.chunks.get(chunkKey(chunk.cx, chunk.cz - 1));

    const getFast = (lx: number, ly: number, lz: number): BlockId => {
      if (ly < 0) return BLOCK_IDS.BEDROCK;
      if (ly >= CHUNK_HEIGHT) return BLOCK_IDS.AIR;
      if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        return chunk.blocks[localIndex(lx, ly, lz)] as BlockId;
      }
      if (lx >= CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        if (!nE || !nE.generated) return BLOCK_IDS.AIR;
        return nE.blocks[localIndex(lx - CHUNK_SIZE, ly, lz)] as BlockId;
      }
      if (lx < 0 && lz >= 0 && lz < CHUNK_SIZE) {
        if (!nW || !nW.generated) return BLOCK_IDS.AIR;
        return nW.blocks[localIndex(lx + CHUNK_SIZE, ly, lz)] as BlockId;
      }
      if (lz >= CHUNK_SIZE && lx >= 0 && lx < CHUNK_SIZE) {
        if (!nS || !nS.generated) return BLOCK_IDS.AIR;
        return nS.blocks[localIndex(lx, ly, lz - CHUNK_SIZE)] as BlockId;
      }
      if (lz < 0 && lx >= 0 && lx < CHUNK_SIZE) {
        if (!nN || !nN.generated) return BLOCK_IDS.AIR;
        return nN.blocks[localIndex(lx, ly, lz + CHUNK_SIZE)] as BlockId;
      }
      return this.getBlock(baseWx + lx, ly, baseWz + lz);
    };

    const isOpaqueFast = (lx: number, ly: number, lz: number): boolean => {
      const id = getFast(lx, ly, lz);
      if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER) return false;
      return !(BLOCKS[id]?.transparent ?? true);
    };

    const isSolidFast = (lx: number, ly: number, lz: number): boolean => {
      const id = getFast(lx, ly, lz);
      if (id === BLOCK_IDS.AIR || id === BLOCK_IDS.WATER) return false;
      return BLOCKS[id]?.solid ?? false;
    };

    const isSkyFast = (lx: number, ly: number, lz: number): boolean => {
      if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        return ly > chunk.skyTop[lz * CHUNK_SIZE + lx];
      }
      if (lx >= CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE && nE?.generated) {
        return ly > nE.skyTop[lz * CHUNK_SIZE + (lx - CHUNK_SIZE)];
      }
      if (lx < 0 && lz >= 0 && lz < CHUNK_SIZE && nW?.generated) {
        return ly > nW.skyTop[lz * CHUNK_SIZE + (lx + CHUNK_SIZE)];
      }
      if (lz >= CHUNK_SIZE && lx >= 0 && lx < CHUNK_SIZE && nS?.generated) {
        return ly > nS.skyTop[(lz - CHUNK_SIZE) * CHUNK_SIZE + lx];
      }
      if (lz < 0 && lx >= 0 && lx < CHUNK_SIZE && nN?.generated) {
        return ly > nN.skyTop[(lz + CHUNK_SIZE) * CHUNK_SIZE + lx];
      }
      return this.isSkyExposed(baseWx + lx, ly, baseWz + lz);
    };

    for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = baseWz + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const bid = chunk.blocks[localIndex(lx, ly, lz)] as BlockId;
          if (bid === BLOCK_IDS.AIR) continue;
          const wx = baseWx + lx;

          // Dedicated Water Mesh Generation
          if (bid === BLOCK_IDS.WATER) {
            const aboveId = getFast(lx, ly + 1, lz);
            const hasWaterAbove = aboveId === BLOCK_IDS.WATER || isWaterLoggedPlant(aboveId);
            const topY = hasWaterAbove ? 1.0 : WATER_SURFACE_Y;

            // Compute water column depth downward for Beer-Lambert color absorption
            let depth = 1;
            for (let dy = 1; dy <= 7; dy++) {
              const belowId = getFast(lx, ly - dy, lz);
              if (belowId === BLOCK_IDS.WATER || isWaterLoggedPlant(belowId)) depth++;
              else break;
            }

            // Check horizontal neighbors for shoreline foam
            const touchN = isSolidFast(lx, ly, lz - 1);
            const touchS = isSolidFast(lx, ly, lz + 1);
            const touchE = isSolidFast(lx + 1, ly, lz);
            const touchW = isSolidFast(lx - 1, ly, lz);

            for (const face of FACE_DIRS) {
              const nlx = lx + face.dir[0];
              const nly = ly + face.dir[1];
              const nlz = lz + face.dir[2];

              if (face.faceKind === 'side') {
                const neighborUnloaded =
                  (nlx >= CHUNK_SIZE && (!nE || !nE.generated)) ||
                  (nlx < 0 && (!nW || !nW.generated)) ||
                  (nlz >= CHUNK_SIZE && (!nS || !nS.generated)) ||
                  (nlz < 0 && (!nN || !nN.generated));
                if (neighborUnloaded) continue;
              }

              const neighborId = getFast(nlx, nly, nlz);

              // Cull internal water-to-water / waterlogged-plant faces and faces buried against opaque solids
              if (neighborId === BLOCK_IDS.WATER || isWaterLoggedPlant(neighborId)) continue;
              const neighborDef = BLOCKS[neighborId];
              if (neighborId !== BLOCK_IDS.AIR && neighborDef && !neighborDef.transparent) continue;

              const vStart = wPos.length / 3;
              for (let ci = 0; ci < 4; ci++) {
                const c = face.corners[ci];
                const fuv = face.uvs[ci];
                const cy = c[1] > 0.5 ? topY : 0.0;
                wPos.push(lx + c[0], ly + cy, lz + c[2]);
                wNorm.push(face.dir[0], face.dir[1], face.dir[2]);
                wUv.push(fuv[0], fuv[1]);
                wDepth.push(depth);

                // Shoreline foam & wave-lock on top surface vertices touching land
                let foamVal = 0.0;
                let waveMask = 0.0;
                if (face.faceKind === 'top' && !hasWaterAbove) {
                  const ox = c[0] === 0 ? -1 : 1;
                  const oz = c[2] === 0 ? -1 : 1;
                  const cornerTouchesSolid =
                    (c[0] === 0 ? touchW : touchE) ||
                    (c[2] === 0 ? touchN : touchS) ||
                    isSolidFast(lx + ox, ly, lz + oz) ||
                    isSolidFast(lx + ox, ly + 1, lz) ||
                    isSolidFast(lx, ly + 1, lz + oz);
                  foamVal = cornerTouchesSolid ? 1.0 : depth <= 1 ? 0.28 : 0.0;
                  waveMask = cornerTouchesSolid ? 0.0 : 1.0;
                } else if (face.faceKind === 'side' && c[1] > 0.5 && !hasWaterAbove) {
                  foamVal = 0.25;
                }
                wFoam.push(foamVal);
                wWaveMask.push(waveMask);
              }
              wIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            }
            continue;
          }

          const def = BLOCKS[bid];
          if (!def) continue;

          // Cross-Billboard plants (Tall Grass, Rose, Seagrass, Corals)
          if (def.crossBillboard) {
            const tile = def.tileTop;
            const rect = getTileUVRect(tile, this.atlas);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;
            const isSubmerged = isWaterLoggedPlant(bid);
            const skyExposed = isSkyFast(lx, ly, lz) ? 1.0 : 0.45;
            const tint: [number, number, number] = def.tintTop
              ? this.sampleGrassTint(wx, wz, ly)
              : [1.0, 1.0, 1.0];

            const jx = (hash2D(wx, wz, 51) - 0.5) * 0.24;
            const jz = (hash2D(wx, wz, 79) - 0.5) * 0.24;
            const flowerScale =
              bid === BLOCK_IDS.LAVENDER
                ? 0.98
                : bid === BLOCK_IDS.DANDELION || bid === BLOCK_IDS.DAISY
                ? 0.86
                : 0.93;
            const topH = isSubmerged
              ? 0.78 + hash2D(wx, wz, 137) * 0.24
              : bid === BLOCK_IDS.TALL_GRASS
              ? 0.95
              : flowerScale + (hash2D(wx, wz, 137) - 0.5) * 0.08;
            const topSway = isSubmerged ? (bid === BLOCK_IDS.SEAGRASS ? 1.45 : 0.65) : 1.0;
            const planes: [[number, number], [number, number]][] = [
              [[0.15, 0.15], [0.85, 0.85]],
              [[0.15, 0.85], [0.85, 0.15]],
            ];
            for (const [p0, p1] of planes) {
              const vStart = cPos.length / 3;
              const pts: [number, number, number, number, number, number][] = [
                [lx + p0[0] + jx, ly, lz + p0[1] + jz, rect.u0, rect.v1, 0.0],
                [lx + p1[0] + jx, ly, lz + p1[1] + jz, rect.u1, rect.v1, 0.0],
                [lx + p1[0] + jx, ly + topH, lz + p1[1] + jz, rect.u1, rect.v0, topSway],
                [lx + p0[0] + jx, ly + topH, lz + p0[1] + jz, rect.u0, rect.v0, topSway],
              ];
              for (const [px, py, pz, u, v, sway] of pts) {
                cPos.push(px, py, pz);
                cNorm.push(0, 1, 0);
                cUv.push(u, v);
                cAO.push(sway > 0.1 ? 1.0 : 0.72);
                cSky.push(skyExposed);
                cTint.push(tint[0], tint[1], tint[2]);
                cSway.push(sway);
                cSnowWeight.push(0.0);
                cUvRect.push(rect.u0, rect.v0, rw, rh);
              }
              cIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            }
            continue;
          }

          // Inset 3D Cactus Column ([CACTUS_INSET .. 1 - CACTUS_INSET] on X/Z)
          if (bid === BLOCK_IDS.CACTUS) {
            const cMin = CACTUS_INSET;
            const cMax = 1.0 - CACTUS_INSET;
            const sideRect = getTileUVRect(TILE_INDEX.CACTUS_SIDE, this.atlas);
            const sideRw = sideRect.u1 - sideRect.u0;
            const sideRh = sideRect.v1 - sideRect.v0;
            const topRect = getTileUVRect(TILE_INDEX.CACTUS_TOP, this.atlas);
            const topRw = topRect.u1 - topRect.u0;
            const topRh = topRect.v1 - topRect.v0;

            const cactusFaces: Array<{
              dir: [number, number, number];
              corners: [number, number, number][];
              uvs: [number, number][];
              rect: { u0: number; v0: number };
              rw: number;
              rh: number;
              shade: number;
              skip: boolean;
            }> = [
              // +Y Top (only when no cactus stacked directly above)
              {
                dir: [0, 1, 0],
                corners: [
                  [cMin, 1, cMax],
                  [cMax, 1, cMax],
                  [cMax, 1, cMin],
                  [cMin, 1, cMin],
                ],
                uvs: [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 1],
                ],
                rect: topRect,
                rw: topRw,
                rh: topRh,
                shade: 1.0,
                skip: getFast(lx, ly + 1, lz) === BLOCK_IDS.CACTUS,
              },
              // -Y Bottom
              {
                dir: [0, -1, 0],
                corners: [
                  [cMin, 0, cMin],
                  [cMax, 0, cMin],
                  [cMax, 0, cMax],
                  [cMin, 0, cMax],
                ],
                uvs: [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 1],
                ],
                rect: topRect,
                rw: topRw,
                rh: topRh,
                shade: 0.58,
                skip: getFast(lx, ly - 1, lz) === BLOCK_IDS.CACTUS || isOpaqueFast(lx, ly - 1, lz),
              },
              // +X East (inset)
              {
                dir: [1, 0, 0],
                corners: [
                  [cMax, 0, cMax],
                  [cMax, 0, cMin],
                  [cMax, 1, cMin],
                  [cMax, 1, cMax],
                ],
                uvs: [
                  [0, 1],
                  [1, 1],
                  [1, 0],
                  [0, 0],
                ],
                rect: sideRect,
                rw: sideRw,
                rh: sideRh,
                shade: 0.86,
                skip: false,
              },
              // -X West (inset)
              {
                dir: [-1, 0, 0],
                corners: [
                  [cMin, 0, cMin],
                  [cMin, 0, cMax],
                  [cMin, 1, cMax],
                  [cMin, 1, cMin],
                ],
                uvs: [
                  [0, 1],
                  [1, 1],
                  [1, 0],
                  [0, 0],
                ],
                rect: sideRect,
                rw: sideRw,
                rh: sideRh,
                shade: 0.86,
                skip: false,
              },
              // +Z South (inset)
              {
                dir: [0, 0, 1],
                corners: [
                  [cMin, 0, cMax],
                  [cMax, 0, cMax],
                  [cMax, 1, cMax],
                  [cMin, 1, cMax],
                ],
                uvs: [
                  [0, 1],
                  [1, 1],
                  [1, 0],
                  [0, 0],
                ],
                rect: sideRect,
                rw: sideRw,
                rh: sideRh,
                shade: 0.78,
                skip: false,
              },
              // -Z North (inset)
              {
                dir: [0, 0, -1],
                corners: [
                  [cMax, 0, cMin],
                  [cMin, 0, cMin],
                  [cMin, 1, cMin],
                  [cMax, 1, cMin],
                ],
                uvs: [
                  [0, 1],
                  [1, 1],
                  [1, 0],
                  [0, 0],
                ],
                rect: sideRect,
                rw: sideRw,
                rh: sideRh,
                shade: 0.78,
                skip: false,
              },
            ];

            for (const cf of cactusFaces) {
              if (cf.skip) continue;
              const nlx = lx + cf.dir[0];
              const nly = ly + cf.dir[1];
              const nlz = lz + cf.dir[2];
              const skyExposed = isSkyFast(nlx, nly, nlz) ? 1.0 : 0.36;
              const vStart = oPos.length / 3;
              for (let ci = 0; ci < 4; ci++) {
                const c = cf.corners[ci];
                const uv = cf.uvs[ci];
                oPos.push(lx + c[0], ly + c[1], lz + c[2]);
                oNorm.push(cf.dir[0], cf.dir[1], cf.dir[2]);
                oUv.push(cf.rect.u0 + uv[0] * cf.rw, cf.rect.v0 + uv[1] * cf.rh);
                oAO.push(cf.shade);
                oSky.push(skyExposed);
                oTint.push(1.0, 1.0, 1.0);
                oSway.push(0.0);
                oSnowWeight.push(0.0);
                oUvRect.push(cf.rect.u0, cf.rect.v0, cf.rw, cf.rh);
              }
              oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            }
            continue;
          }

          // 3D Standing / Wall-Mounted Torch Post + Glowing Ember Crown
          if (bid === BLOCK_IDS.TORCH) {
            const facing = this.blockMeta.get(`${wx},${ly},${wz}`)?.facing ?? 'UP';
            let bx0 = 0.5;
            let by0 = 0.0;
            let bz0 = 0.5;
            let bx1 = 0.5;
            let by1 = 0.62;
            let bz1 = 0.5;
            if (facing === 'E') {
              bx0 = 0.06; by0 = 0.20; bz0 = 0.5;
              bx1 = 0.30; by1 = 0.78; bz1 = 0.5;
            } else if (facing === 'W') {
              bx0 = 0.94; by0 = 0.20; bz0 = 0.5;
              bx1 = 0.70; by1 = 0.78; bz1 = 0.5;
            } else if (facing === 'S') {
              bx0 = 0.5; by0 = 0.20; bz0 = 0.06;
              bx1 = 0.5; by1 = 0.78; bz1 = 0.30;
            } else if (facing === 'N') {
              bx0 = 0.5; by0 = 0.20; bz0 = 0.94;
              bx1 = 0.5; by1 = 0.78; bz1 = 0.70;
            }

            const rect = getTileUVRect(TILE_INDEX.TORCH, this.atlas);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;

            const pushTorchPrism = (
              px0: number,
              py0: number,
              pz0: number,
              px1: number,
              py1: number,
              pz1: number,
              w: number,
              vTopFrac: number,
              vBotFrac: number,
              tintRGB: [number, number, number]
            ) => {
              const b00: [number, number, number] = [px0 - w, py0, pz0 - w];
              const b10: [number, number, number] = [px0 + w, py0, pz0 - w];
              const b11: [number, number, number] = [px0 + w, py0, pz0 + w];
              const b01: [number, number, number] = [px0 - w, py0, pz0 + w];
              const t00: [number, number, number] = [px1 - w, py1, pz1 - w];
              const t10: [number, number, number] = [px1 + w, py1, pz1 - w];
              const t11: [number, number, number] = [px1 + w, py1, pz1 + w];
              const t01: [number, number, number] = [px1 - w, py1, pz1 + w];

              const faces: Array<{
                dir: [number, number, number];
                corners: [number, number, number][];
                uvs: [number, number][];
                shade: number;
              }> = [
                {
                  dir: [0, 1, 0],
                  corners: [t01, t11, t10, t00],
                  uvs: [
                    [0.25, vTopFrac],
                    [0.75, vTopFrac],
                    [0.75, Math.min(vBotFrac, vTopFrac + 0.16)],
                    [0.25, Math.min(vBotFrac, vTopFrac + 0.16)],
                  ],
                  shade: 1.0,
                },
                {
                  dir: [0, -1, 0],
                  corners: [b00, b10, b11, b01],
                  uvs: [
                    [0.3, Math.max(vTopFrac, vBotFrac - 0.14)],
                    [0.7, Math.max(vTopFrac, vBotFrac - 0.14)],
                    [0.7, vBotFrac],
                    [0.3, vBotFrac],
                  ],
                  shade: 0.72,
                },
                {
                  dir: [1, 0, 0],
                  corners: [b11, b10, t10, t11],
                  uvs: [
                    [0.22, vBotFrac],
                    [0.78, vBotFrac],
                    [0.78, vTopFrac],
                    [0.22, vTopFrac],
                  ],
                  shade: 0.96,
                },
                {
                  dir: [-1, 0, 0],
                  corners: [b00, b01, t01, t00],
                  uvs: [
                    [0.22, vBotFrac],
                    [0.78, vBotFrac],
                    [0.78, vTopFrac],
                    [0.22, vTopFrac],
                  ],
                  shade: 0.96,
                },
                {
                  dir: [0, 0, 1],
                  corners: [b01, b11, t11, t01],
                  uvs: [
                    [0.22, vBotFrac],
                    [0.78, vBotFrac],
                    [0.78, vTopFrac],
                    [0.22, vTopFrac],
                  ],
                  shade: 0.92,
                },
                {
                  dir: [0, 0, -1],
                  corners: [b10, b00, t00, t10],
                  uvs: [
                    [0.22, vBotFrac],
                    [0.78, vBotFrac],
                    [0.78, vTopFrac],
                    [0.22, vTopFrac],
                  ],
                  shade: 0.92,
                },
              ];

              for (const f of faces) {
                const vStart = oPos.length / 3;
                for (let ci = 0; ci < 4; ci++) {
                  const c = f.corners[ci];
                  const uv = f.uvs[ci];
                  oPos.push(lx + c[0], ly + c[1], lz + c[2]);
                  oNorm.push(f.dir[0], f.dir[1], f.dir[2]);
                  oUv.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);
                  oAO.push(f.shade);
                  oSky.push(1.0);
                  oTint.push(tintRGB[0], tintRGB[1], tintRGB[2]);
                  oSway.push(0.0);
                  oSnowWeight.push(0.0);
                  oUvRect.push(rect.u0, rect.v0, rw, rh);
                }
                oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
              }
            };

            // Wooden handle + iron collar + coal ember tip
            pushTorchPrism(bx0, by0, bz0, bx1, by1, bz1, 0.068, 0.04, 0.98, [1.22, 1.12, 0.96]);
            // Glowing flame tuft crowning the torch head
            pushTorchPrism(bx1, by1 - 0.01, bz1, bx1, by1 + 0.11, bz1, 0.048, 0.02, 0.22, [1.65, 1.38, 0.92]);
            continue;
          }

          // Variable-height Fractional Snow Layer ([0 .. layers/8] on Y)
          if (bid === BLOCK_IDS.SNOW_LAYER) {
            const layers = this.getSnowLayers(wx, ly, wz);
            const topH = getSnowLayerHeight(layers);
            const rect = getTileUVRect(TILE_INDEX.SNOW, this.atlas);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;
            const topSky = isSkyFast(lx, ly + 1, lz) ? 1.0 : 0.36;

            for (const face of FACE_DIRS) {
              const nlx = lx + face.dir[0];
              const nly = ly + face.dir[1];
              const nlz = lz + face.dir[2];
              const neighborId = getFast(nlx, nly, nlz);

              let botH = 0.0;
              if (face.faceKind === 'top') {
                if (layers >= SNOW_MAX_LAYERS && neighborId !== BLOCK_IDS.AIR && !(BLOCKS[neighborId]?.transparent)) {
                  continue;
                }
              } else if (face.faceKind === 'bottom') {
                if (neighborId !== BLOCK_IDS.AIR && !(BLOCKS[neighborId]?.transparent)) continue;
              } else {
                if (neighborId !== BLOCK_IDS.AIR && !(BLOCKS[neighborId]?.transparent)) continue;
                if (neighborId === BLOCK_IDS.SNOW_LAYER) {
                  const nLayers = this.getSnowLayers(baseWx + nlx, nly, baseWz + nlz);
                  if (nLayers >= layers) continue;
                  botH = getSnowLayerHeight(nLayers);
                }
              }

              const skyExposed = face.faceKind === 'top' ? topSky : isSkyFast(nlx, nly, nlz) ? 1.0 : 0.36;
              const vStart = oPos.length / 3;
              for (let ci = 0; ci < 4; ci++) {
                const c = face.corners[ci];
                const fuv = face.uvs[ci];
                const cy = face.faceKind === 'top' ? topH : face.faceKind === 'bottom' ? 0.0 : c[1] > 0.5 ? topH : botH;
                const uCoord = fuv[0];
                const vCoord =
                  face.faceKind === 'side' ? (c[1] > 0.5 ? 1.0 - topH : 1.0 - botH) : fuv[1];

                oPos.push(lx + c[0], ly + cy, lz + c[2]);
                oNorm.push(face.dir[0], face.dir[1], face.dir[2]);
                oUv.push(rect.u0 + uCoord * rw, rect.v0 + vCoord * rh);

                // Contact AO along neighboring walls / snow banks
                let aoVal = 1.0;
                const sdx = c[0] === 0 ? -1 : 1;
                const sdz = c[2] === 0 ? -1 : 1;
                if (face.faceKind === 'top') {
                  const aoY = layers >= SNOW_MAX_LAYERS ? ly + 1 : ly;
                  const s1 = isOpaqueFast(lx + sdx, aoY, lz);
                  const s2 = isOpaqueFast(lx, aoY, lz + sdz);
                  const cr = isOpaqueFast(lx + sdx, aoY, lz + sdz);
                  aoVal = this.vertexAO(s1, s2, cr);
                } else if (face.faceKind === 'side') {
                  const sdy = c[1] === 0 ? -1 : 1;
                  if (face.dir[0] !== 0) {
                    const s1 = isOpaqueFast(nlx, ly + sdy, lz);
                    const s2 = isOpaqueFast(nlx, ly, lz + sdz);
                    const cr = isOpaqueFast(nlx, ly + sdy, lz + sdz);
                    aoVal = this.vertexAO(s1, s2, cr);
                  } else {
                    const s1 = isOpaqueFast(lx + sdx, ly, nlz);
                    const s2 = isOpaqueFast(lx, ly + sdy, nlz);
                    const cr = isOpaqueFast(lx + sdx, ly + sdy, nlz);
                    aoVal = this.vertexAO(s1, s2, cr);
                  }
                }
                const combinedAO = clamp(aoVal * face.shade, 0.34, 1.0);
                _cornerAOs[ci] = combinedAO;
                oAO.push(combinedAO);
                oSky.push(skyExposed);
                oTint.push(1.0, 1.0, 1.0);
                oSway.push(0.0);
                oSnowWeight.push(0.0);
                oUvRect.push(rect.u0, rect.v0, rw, rh);
              }
              if (_cornerAOs[0] + _cornerAOs[2] > _cornerAOs[1] + _cornerAOs[3]) {
                oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
              } else {
                oIdx.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
              }
            }
            continue;
          }

          const isCutout = bid === BLOCK_IDS.LEAVES;
          const posArr = isCutout ? cPos : oPos;
          const normArr = isCutout ? cNorm : oNorm;
          const uvArr = isCutout ? cUv : oUv;
          const aoArr = isCutout ? cAO : oAO;
          const skyArr = isCutout ? cSky : oSky;
          const tintArr = isCutout ? cTint : oTint;
          const swayArr = isCutout ? cSway : oSway;
          const snowWeightArr = isCutout ? cSnowWeight : oSnowWeight;
          const rectArr = isCutout ? cUvRect : oUvRect;
          const idxArr = isCutout ? cIdx : oIdx;

          for (const face of FACE_DIRS) {
            const nlx = lx + face.dir[0];
            const nly = ly + face.dir[1];
            const nlz = lz + face.dir[2];

            const neighborId = getFast(nlx, nly, nlz);
            const neighborTransparent = neighborId === BLOCK_IDS.AIR || (BLOCKS[neighborId]?.transparent ?? false);
            if (!neighborTransparent) continue;
            // Cull internal faces between adjacent leaves selectively
            if (isCutout && neighborId === BLOCK_IDS.LEAVES && (face.dir[1] < 0 || hash3D(wx, ly, wz, 7) > 0.35)) {
              continue;
            }

            let tileIdx =
              face.faceKind === 'top'
                ? def.tileTop
                : face.faceKind === 'bottom'
                ? def.tileBottom
                : def.tileSide;
            if (face.faceKind === 'side' && def.tileFront !== undefined) {
              const meta = this.blockMeta.get(`${wx},${ly},${wz}`);
              const frontDir = meta?.facing ?? 'S';
              if (face.cardinal === frontDir) {
                tileIdx = meta?.lit && def.tileFrontLit !== undefined ? def.tileFrontLit : def.tileFront;
              }
            }
            const rect = getTileUVRect(tileIdx, this.atlas);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;

            const skyExposed = bid === BLOCK_IDS.RUIN_LANTERN ? 1.0 : isSkyFast(nlx, nly, nlz) ? 1.0 : 0.32;
            const useTint = (def.tintTop && face.faceKind === 'top') || bid === BLOCK_IDS.LEAVES;
            const tint: [number, number, number] = useTint
              ? this.sampleGrassTint(wx, wz, ly)
              : [1.0, 1.0, 1.0];

            const vStart = posArr.length / 3;

            for (let ci = 0; ci < 4; ci++) {
              const c = face.corners[ci];
              const uv = face.uvs[ci];
              posArr.push(lx + c[0], ly + c[1], lz + c[2]);
              normArr.push(face.dir[0], face.dir[1], face.dir[2]);
              uvArr.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);

              // 3-Neighbor Vertex AO sampling in the plane adjacent to face
              let aoVal = 1.0;
              if (!isCutout && bid !== BLOCK_IDS.RUIN_LANTERN) {
                const sdx = c[0] === 0 ? -1 : 1;
                const sdy = c[1] === 0 ? -1 : 1;
                const sdz = c[2] === 0 ? -1 : 1;
                if (face.dir[1] !== 0) {
                  const s1 = isOpaqueFast(lx + sdx, nly, lz);
                  const s2 = isOpaqueFast(lx, nly, lz + sdz);
                  const cr = isOpaqueFast(lx + sdx, nly, lz + sdz);
                  aoVal = this.vertexAO(s1, s2, cr);
                } else if (face.dir[0] !== 0) {
                  const s1 = isOpaqueFast(nlx, ly + sdy, lz);
                  const s2 = isOpaqueFast(nlx, ly, lz + sdz);
                  const cr = isOpaqueFast(nlx, ly + sdy, lz + sdz);
                  aoVal = this.vertexAO(s1, s2, cr);
                } else {
                  const s1 = isOpaqueFast(lx + sdx, ly, nlz);
                  const s2 = isOpaqueFast(lx, ly + sdy, nlz);
                  const cr = isOpaqueFast(lx + sdx, ly + sdy, nlz);
                  aoVal = this.vertexAO(s1, s2, cr);
                }
              }
              const combinedAO = bid === BLOCK_IDS.RUIN_LANTERN ? 1.0 : clamp(aoVal * face.shade, 0.28, 1.0);
              _cornerAOs[ci] = combinedAO;
              aoArr.push(combinedAO);
              skyArr.push(skyExposed);
              tintArr.push(tint[0], tint[1], tint[2]);
              swayArr.push(isCutout ? 0.16 : 0.0);
              snowWeightArr.push(bid === BLOCK_IDS.LEAVES ? 1.0 : 0.0);
              rectArr.push(rect.u0, rect.v0, rw, rh);
            }

            // Flip quad diagonal to avoid AO anisotropy artifacts
            if (_cornerAOs[0] + _cornerAOs[2] > _cornerAOs[1] + _cornerAOs[3]) {
              idxArr.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            } else {
              idxArr.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
            }
          }
        }
      }
    }

    if (oPos.length > 0) {
      const geo = this.buildBufferGeo(oPos, oNorm, oUv, oAO, oSky, oTint, oSway, oSnowWeight, oUvRect, oIdx);
      const mesh = new THREE.Mesh(geo, this.opaqueMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.opaqueMesh = mesh;
      this.sceneGroup.add(mesh);
    }

    if (cPos.length > 0) {
      const geo = this.buildBufferGeo(cPos, cNorm, cUv, cAO, cSky, cTint, cSway, cSnowWeight, cUvRect, cIdx);
      const mesh = new THREE.Mesh(geo, this.cutoutMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.cutoutMesh = mesh;
      this.sceneGroup.add(mesh);
    }

    if (wPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(wDepth, 1));
      geo.setAttribute('aFoam', new THREE.Float32BufferAttribute(wFoam, 1));
      geo.setAttribute('aWaveMask', new THREE.Float32BufferAttribute(wWaveMask, 1));
      geo.setIndex(wIdx);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.waterMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.waterMesh = mesh;
      this.sceneGroup.add(mesh);
    }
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
    for (const fb of this.fallingBlocks) {
      this.sceneGroup.remove(fb.mesh);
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

  // Fast Amanatides-Woo DDA Voxel Raycast (passes through Air and Water)
  public raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RaycastHit | null {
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
        if (bid !== BLOCK_IDS.AIR && bid !== BLOCK_IDS.WATER) {
          if (bid === BLOCK_IDS.SNOW_LAYER) {
            const topY = by + getSnowLayerHeight(this.getSnowLayers(bx, by, bz));
            const invX = vx !== 0 ? 1 / vx : 1e9;
            const invY = vy !== 0 ? 1 / vy : 1e9;
            const invZ = vz !== 0 ? 1 / vz : 1e9;
            const tx1 = (bx - origin.x) * invX;
            const tx2 = (bx + 1 - origin.x) * invX;
            const ty1 = (by - origin.y) * invY;
            const ty2 = (topY - origin.y) * invY;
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
