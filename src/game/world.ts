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
  type BlockId,
} from './constants';
import { clamp, getBiomeBlend, getTerrainHeight, hash2D, hash3D, smoothstep } from './noise';
import { getTileUVRect, type PBRAtlasSet } from './textures';

export interface Chunk {
  cx: number;
  cz: number;
  key: string;
  blocks: Uint8Array;
  skyTop: Uint8Array; // Highest opaque block Y per (x,z) column
  opaqueMesh: THREE.Mesh | null;
  cutoutMesh: THREE.Mesh | null;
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
  public blockMeta = new Map<string, { facing?: 'N' | 'S' | 'E' | 'W'; lit?: boolean }>();
  public worldVersion = 1;

  public sceneGroup = new THREE.Group();
  private atlas: PBRAtlasSet;
  private opaqueMat: THREE.Material;
  private cutoutMat: THREE.Material;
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
    cutoutMat: THREE.Material
  ) {
    this.seed = seed;
    this.atlas = atlas;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
  }

  public setMaterials(atlas: PBRAtlasSet, opaqueMat: THREE.Material, cutoutMat: THREE.Material): void {
    this.atlas = atlas;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    for (const geo of this.fallingGeos.values()) geo.dispose();
    this.fallingGeos.clear();
    for (const fb of this.fallingBlocks) {
      fb.mesh.material = opaqueMat;
      fb.mesh.geometry = this.getFallingBlockGeo(fb.blockId);
    }
    for (const chunk of this.chunks.values()) {
      if (chunk.opaqueMesh) chunk.opaqueMesh.material = opaqueMat;
      if (chunk.cutoutMesh) chunk.cutoutMesh.material = cutoutMat;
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
    if (id === BLOCK_IDS.AIR) return false;
    return BLOCKS[id]?.solid ?? false;
  }

  public isOpaque(wx: number, wy: number, wz: number): boolean {
    const id = this.getBlock(wx, wy, wz);
    if (id === BLOCK_IDS.AIR) return false;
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
    if (blockId === BLOCK_IDS.AIR) {
      for (let yy = by + 1; yy < Math.min(CHUNK_HEIGHT, by + 24); yy++) {
        const above = this.getBlock(bx, yy, bz);
        if (BLOCKS[above]?.gravity) {
          this.enqueueFalling(bx, yy, bz);
        } else if (above === BLOCK_IDS.TALL_GRASS || above === BLOCK_IDS.ROSE) {
          // Break unsupported plants
          this.setBlock(bx, yy, bz, BLOCK_IDS.AIR, recordDiff, false);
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
    meta: { facing?: 'N' | 'S' | 'E' | 'W'; lit?: boolean } | null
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
        const surfaceNoise = hash2D(wx, wz, this.seed + 911);

        blocks[localIndex(lx, 0, lz)] = BLOCK_IDS.BEDROCK;

        for (let y = 1; y < h - 3; y++) {
          const pocket = hash3D(wx >> 1, y >> 1, wz >> 1, this.seed + 333);
          blocks[localIndex(lx, y, lz)] = pocket > 0.93 && y < h - 5 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
        }

        const isDesertSurface = biome > 0.62 || (biome > 0.35 && surfaceNoise < (biome - 0.35) * 3.5);
        for (let y = Math.max(1, h - 3); y < h; y++) {
          blocks[localIndex(lx, y, lz)] = isDesertSurface ? BLOCK_IDS.SAND : BLOCK_IDS.DIRT;
        }

        // Top layer
        if (isDesertSurface) {
          blocks[localIndex(lx, h, lz)] = BLOCK_IDS.SAND;
          // Smooth weathered stone outcrops in desert (clustered, never 1x1 needles)
          if (biome > 0.75 && Math.hypot(wx, wz) > 36) {
            const rockCluster = hash2D(wx >> 2, wz >> 2, this.seed + 2027);
            if (rockCluster > 0.94 && surfaceNoise > 0.32) {
              blocks[localIndex(lx, h + 1, lz)] = surfaceNoise > 0.7 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
            }
          }
        } else {
          const gravelPatch = hash2D(wx >> 2, wz >> 2, this.seed + 1777) > 0.91 && surfaceNoise > 0.35;
          blocks[localIndex(lx, h, lz)] = gravelPatch ? BLOCK_IDS.GRAVEL : BLOCK_IDS.GRASS_BLOCK;

          // Tall grass & wild roses in Plains & transition zone
          if (!gravelPatch && Math.hypot(wx, wz) > 3.5) {
            const vegRoll = hash2D(wx, wz, this.seed + 1889);
            const density = 1.0 - smoothstep(0.35, 0.7, biome);
            if (vegRoll < 0.015 * density) {
              blocks[localIndex(lx, h + 1, lz)] = BLOCK_IDS.ROSE;
            } else if (vegRoll < 0.16 * density) {
              blocks[localIndex(lx, h + 1, lz)] = BLOCK_IDS.TALL_GRASS;
            }
          }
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
        if (biome > 0.52) continue;
        if (hash2D(wx, wz, this.seed + 3121) > 0.62) continue;

        const groundY = getTerrainHeight(wx, wz, this.seed);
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

    // Apply persisted block diffs
    const dMap = this.diffs.get(key);
    if (dMap) {
      for (const [idx, bid] of dMap.entries()) {
        blocks[idx] = bid;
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
    for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
      for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
        if (dx * dx + dz * dz <= radiusChunks * radiusChunks + 1) {
          const c = this.generateChunkData(ccx + dx, ccz + dz);
          if (c.dirty) this.meshChunk(c);
        }
      }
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

    // 4. Mesh dirty chunks (nearest first) within 4ms total frame budget
    if (performance.now() - t0 < 4.0) {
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
      if (bestChunk) {
        this.meshChunk(bestChunk);
      }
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
        uvRect.push(rect.u0, rect.v0, rw, rh);
      }
      idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
    }

    const geo = this.buildBufferGeo(pos, norm, uv, ao, sky, tint, sway, uvRect, idx);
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
      const belowEmpty = below === BLOCK_IDS.AIR || below === BLOCK_IDS.TALL_GRASS || below === BLOCK_IDS.ROSE;
      // Also collapse if the block below is already detached/falling
      const belowFalling = this.fallingBlocks.some((f) => f.x === bx && f.z === bz && Math.abs(f.y - (by - 1)) < 1.15);
      if (!belowEmpty && !belowFalling) continue;

      // Clear unsupported plant below first if present
      if (below === BLOCK_IDS.TALL_GRASS || below === BLOCK_IDS.ROSE) {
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
        if (atLand === BLOCK_IDS.TALL_GRASS || atLand === BLOCK_IDS.ROSE) {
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
    return id === BLOCK_IDS.AIR || id === BLOCK_IDS.TALL_GRASS || id === BLOCK_IDS.ROSE;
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
      const topY = this.getSurfaceY(rx, rz) - 1;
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
    const oUvRect: number[] = [];
    const oIdx: number[] = [];

    const cPos: number[] = [];
    const cNorm: number[] = [];
    const cUv: number[] = [];
    const cAO: number[] = [];
    const cSky: number[] = [];
    const cTint: number[] = [];
    const cSway: number[] = [];
    const cUvRect: number[] = [];
    const cIdx: number[] = [];

    const baseWx = chunk.cx * CHUNK_SIZE;
    const baseWz = chunk.cz * CHUNK_SIZE;

    for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = baseWz + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const bid = chunk.blocks[localIndex(lx, ly, lz)] as BlockId;
          if (bid === BLOCK_IDS.AIR) continue;
          const def = BLOCKS[bid];
          if (!def) continue;
          const wx = baseWx + lx;

          // Cross-Billboard plants (Tall Grass & Rose)
          if (def.crossBillboard) {
            const tile = def.tileTop;
            const rect = getTileUVRect(tile, this.atlas);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;
            const skyExposed = this.isSkyExposed(wx, ly, wz) ? 1.0 : 0.45;
            const tint: [number, number, number] = def.tintTop
              ? this.sampleGrassTint(wx, wz, ly)
              : [1.0, 1.0, 1.0];

            const jx = (hash2D(wx, wz, 51) - 0.5) * 0.24;
            const jz = (hash2D(wx, wz, 79) - 0.5) * 0.24;
            const planes: [[number, number], [number, number]][] = [
              [[0.15, 0.15], [0.85, 0.85]],
              [[0.15, 0.85], [0.85, 0.15]],
            ];
            for (const [p0, p1] of planes) {
              const vStart = cPos.length / 3;
              const pts: [number, number, number, number, number, number][] = [
                [lx + p0[0] + jx, ly, lz + p0[1] + jz, rect.u0, rect.v1, 0.0],
                [lx + p1[0] + jx, ly, lz + p1[1] + jz, rect.u1, rect.v1, 0.0],
                [lx + p1[0] + jx, ly + 0.95, lz + p1[1] + jz, rect.u1, rect.v0, 1.0],
                [lx + p0[0] + jx, ly + 0.95, lz + p0[1] + jz, rect.u0, rect.v0, 1.0],
              ];
              for (const [px, py, pz, u, v, sway] of pts) {
                cPos.push(px, py, pz);
                cNorm.push(0, 1, 0);
                cUv.push(u, v);
                cAO.push(sway > 0.5 ? 1.0 : 0.72);
                cSky.push(skyExposed);
                cTint.push(tint[0], tint[1], tint[2]);
                cSway.push(sway);
                cUvRect.push(rect.u0, rect.v0, rw, rh);
              }
              cIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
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
          const rectArr = isCutout ? cUvRect : oUvRect;
          const idxArr = isCutout ? cIdx : oIdx;

          for (const face of FACE_DIRS) {
            const nx = wx + face.dir[0];
            const ny = ly + face.dir[1];
            const nz = wz + face.dir[2];

            const neighborId = this.getBlock(nx, ny, nz);
            const neighborTransparent = neighborId === BLOCK_IDS.AIR || (BLOCKS[neighborId]?.transparent ?? false);
            if (!neighborTransparent) continue;
            // Cull internal faces between adjacent leaves only partially? Keep outer/air-facing crisp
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

            const skyExposed = this.isSkyExposed(nx, ny, nz) ? 1.0 : 0.32;
            const useTint = (def.tintTop && face.faceKind === 'top') || bid === BLOCK_IDS.LEAVES;
            const tint: [number, number, number] = useTint
              ? this.sampleGrassTint(wx, wz, ly)
              : [1.0, 1.0, 1.0];

            const vStart = posArr.length / 3;
            const cornerAOs: number[] = [];

            for (let ci = 0; ci < 4; ci++) {
              const c = face.corners[ci];
              const uv = face.uvs[ci];
              posArr.push(lx + c[0], ly + c[1], lz + c[2]);
              normArr.push(face.dir[0], face.dir[1], face.dir[2]);
              uvArr.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);

              // 3-Neighbor Vertex AO sampling in the plane adjacent to face
              const vx = wx + c[0];
              const vy = ly + c[1];
              const vz = wz + c[2];
              let aoVal = 1.0;
              if (!isCutout) {
                const sdx = c[0] === 0 ? -1 : 1;
                const sdy = c[1] === 0 ? -1 : 1;
                const sdz = c[2] === 0 ? -1 : 1;
                if (face.dir[1] !== 0) {
                  const s1 = this.isOpaque(vx + (c[0] === 0 ? -1 : 0), ny, wz);
                  const s2 = this.isOpaque(wx, ny, vz + (c[2] === 0 ? -1 : 0));
                  const cr = this.isOpaque(wx + sdx, ny, wz + sdz);
                  aoVal = this.vertexAO(s1, s2, cr);
                } else if (face.dir[0] !== 0) {
                  const s1 = this.isOpaque(nx, ly + sdy, wz);
                  const s2 = this.isOpaque(nx, ly, wz + sdz);
                  const cr = this.isOpaque(nx, ly + sdy, wz + sdz);
                  aoVal = this.vertexAO(s1, s2, cr);
                } else {
                  const s1 = this.isOpaque(wx + sdx, ly, nz);
                  const s2 = this.isOpaque(wx, ly + sdy, nz);
                  const cr = this.isOpaque(wx + sdx, ly + sdy, nz);
                  aoVal = this.vertexAO(s1, s2, cr);
                }
              }
              const combinedAO = clamp(aoVal * face.shade, 0.28, 1.0);
              cornerAOs.push(combinedAO);
              aoArr.push(combinedAO);
              skyArr.push(skyExposed);
              tintArr.push(tint[0], tint[1], tint[2]);
              swayArr.push(isCutout ? 0.16 : 0.0);
              rectArr.push(rect.u0, rect.v0, rw, rh);
            }

            // Flip quad diagonal to avoid AO anisotropy artifacts
            if (cornerAOs[0] + cornerAOs[2] > cornerAOs[1] + cornerAOs[3]) {
              idxArr.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            } else {
              idxArr.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
            }
          }
        }
      }
    }

    if (oPos.length > 0) {
      const geo = this.buildBufferGeo(oPos, oNorm, oUv, oAO, oSky, oTint, oSway, oUvRect, oIdx);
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
      const geo = this.buildBufferGeo(cPos, cNorm, cUv, cAO, cSky, cTint, cSway, cUvRect, cIdx);
      const mesh = new THREE.Mesh(geo, this.cutoutMat);
      mesh.position.set(baseWx, 0, baseWz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunk.cutoutMesh = mesh;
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

  // Fast Amanatides-Woo DDA Voxel Raycast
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
        if (bid !== BLOCK_IDS.AIR) {
          return { wx: bx, wy: by, wz: bz, nx, ny, nz, blockId: bid, distance: dist };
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
    const dir = new THREE.Vector3().subVectors(b, a);
    const dist = dir.length();
    if (dist < 0.25) return true;
    const hit = this.raycast(a, dir, dist - 0.15);
    if (!hit) return true;
    const hitDef = BLOCKS[hit.blockId];
    return hitDef ? !hitDef.solid : true;
  }
}
