// ============================================================================
// PURE CHUNK TERRAIN GENERATION & MESH BUFFER BUILDER (MAIN THREAD & WEBWORKER)
// Zero Three.js or DOM dependencies so WebWorkers stay ultra-lightweight (~15KB).
// ============================================================================

import {
  BLOCK_IDS,
  BLOCKS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  TILE_INDEX,
  WATER_LEVEL,
  isLeavesBlock,
  isSlabBlock,
  isStairBlock,
  isWaterLoggedPlant,
  type BlockId,
} from './constants';
import {
  CAVE_WATER_LEVEL,
  clamp,
  getBiomeBlend,
  getOceanBlend,
  getTerrainHeight,
  hash2D,
  hash3D,
  isPermanentSnowColumn,
  sampleBiomeProfile,
  sampleCaveAt,
  sampleCaveColumnInfo,
  smoothstep,
  type CaveType,
} from './noise';
import {
  CACTUS_INSET,
  SNOW_MAX_LAYERS,
  SUNKEN_RUIN_REGION_SIZE,
  getBedPartnerOffset,
  getBuriedTreasureSiteForRuin,
  getDoubleChestPartnerOffset,
  getRuinSiteForRegion,
  getSnowLayerHeight,
  normalizeCardinalFacing,
  resolveConnectedStairUpperBoxes,
  type BlockMeta,
  type CardinalFacing,
} from './rules';
import { blockLightToGlow, getBlockLightEmission } from './lighting';
import { WATER_LEVEL_FALLING, WATER_LEVEL_SOURCE, getWaterSurfaceHeight } from './water';

export const WATER_SURFACE_Y = 0.88;
export const PADDED_SIZE = CHUNK_SIZE + 2;

export const NEIGHBOR_MASK_E = 1;
export const NEIGHBOR_MASK_W = 2;
export const NEIGHBOR_MASK_S = 4;
export const NEIGHBOR_MASK_N = 8;

export interface AtlasLayout {
  tileSize: number;
  pad: number;
  gridCols: number;
  atlasPx: number;
}

export interface GeneratedChestInfo {
  key: string;
  kind: 'ruin' | 'buried' | 'mine';
  ruinX?: number;
  ruinZ?: number;
}

export interface ChunkTerrainResult {
  blocks: Uint8Array;
  skyTop: Uint8Array;
  generatedChests: GeneratedChestInfo[];
}

export interface SolidMeshBuffers {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  ao: Float32Array;
  sky: Float32Array;
  blockLight: Float32Array;
  tint: Float32Array;
  sway: Float32Array;
  snowWeight: Float32Array;
  uvRect: Float32Array;
  idx: Uint32Array;
}

export interface WaterMeshBuffers {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  depth: Float32Array;
  foam: Float32Array;
  waveMask: Float32Array;
  sky: Float32Array;
  blockLight: Float32Array;
  idx: Uint32Array;
}

export interface ChunkMeshResult {
  opaque: SolidMeshBuffers | null;
  cutout: SolidMeshBuffers | null;
  water: WaterMeshBuffers | null;
}

export interface ChunkMeshInput {
  cx: number;
  cz: number;
  seed: number;
  paddedBlocks: Uint8Array;
  paddedSkyTop: Uint8Array;
  paddedBlockLight?: Uint8Array;
  neighborLoadedMask: number;
  atlasLayout: AtlasLayout;
  /** [wx, wy, wz, layers] entries within chunk + 1-block border */
  snowLayers: Array<[number, number, number, number]>;
  /** [wx, wy, wz, plantBlockId] flowers / tall grass covered by snow layers within chunk */
  coveredPlants?: Array<[number, number, number, BlockId]>;
  /** [wx, wy, wz, facing, lit, open?, half?, chestHalf?, bedPart?] entries within chunk + 1-block border */
  blockMeta: Array<
    [
      number,
      number,
      number,
      'UP' | 'N' | 'S' | 'E' | 'W',
      boolean,
      boolean?,
      ('bottom' | 'top' | 'double')?,
      ('left' | 'right')?,
      ('head' | 'foot')?
    ]
  >;
  /** [wx, wy, wz] grazed grass blocks within chunk */
  grazed: Array<[number, number, number]>;
  /** [wx, wy, wz, level] flowing water overrides (1..8) within chunk + 1-block border */
  waterLevels?: Array<[number, number, number, number]>;
}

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

export const FACE_DIRS: Array<{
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

export function chunkLocalIndex(lx: number, ly: number, lz: number): number {
  return (ly * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
}

export function paddedBlockIndex(lx: number, ly: number, lz: number): number {
  return (ly * PADDED_SIZE + (lz + 1)) * PADDED_SIZE + (lx + 1);
}

export function paddedSkyIndex(lx: number, lz: number): number {
  return (lz + 1) * PADDED_SIZE + (lx + 1);
}

export function getTileUVRectFromLayout(
  tileIdx: number,
  layout: AtlasLayout
): { u0: number; v0: number; u1: number; v1: number } {
  const col = tileIdx % layout.gridCols;
  const row = Math.floor(tileIdx / layout.gridCols);
  const slotSize = layout.tileSize + layout.pad * 2;
  const x0 = col * slotSize + layout.pad;
  const y0 = row * slotSize + layout.pad;
  return {
    u0: x0 / layout.atlasPx,
    v0: y0 / layout.atlasPx,
    u1: (x0 + layout.tileSize) / layout.atlasPx,
    v1: (y0 + layout.tileSize) / layout.atlasPx,
  };
}

export function pickMeadowFlower(wx: number, wz: number, biome: number, seed: number): BlockId {
  const pool = biome >= 0.24 ? BORDER_FLOWERS : PLAINS_FLOWERS;
  const patchRoll = hash2D(wx >> 3, wz >> 3, seed + 1933);
  const localMix = hash2D(wx, wz, seed + 1951);
  // 76% dominant species per ~8x8 meadow patch, 24% companion wildflower variety
  const pickRoll = localMix < 0.76 ? patchRoll : hash2D(wx, wz, seed + 1979);
  const idx = Math.min(pool.length - 1, Math.floor(pickRoll * pool.length));
  return pool[idx];
}

export function computeSkyTop(blocks: Uint8Array, skyTop: Uint8Array): void {
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      let top = 0;
      for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
        const id = blocks[chunkLocalIndex(lx, y, lz)];
        if (id !== BLOCK_IDS.AIR && !(BLOCKS[id]?.transparent)) {
          top = y;
          break;
        }
      }
      skyTop[lz * CHUNK_SIZE + lx] = top;
    }
  }
}

export function generateChunkBlocks(
  cx: number,
  cz: number,
  seed: number,
  diffs?: Array<[number, number]>
): ChunkTerrainResult {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
  const skyTop = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
  const generatedChests: GeneratedChestInfo[] = [];
  const chestSeen = new Set<string>();
  const baseWx = cx * CHUNK_SIZE;
  const baseWz = cz * CHUNK_SIZE;

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseWz + lz;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseWx + lx;
      const h = getTerrainHeight(wx, wz, seed);
      const profile = sampleBiomeProfile(wx, wz, seed);
      const biome = profile.desertBlend;
      const oceanBlend = profile.oceanBlend;
      const isMountain =
        profile.id === 'mountains' || (profile.mountainWeight > 0.44 && profile.desertBlend < 0.5);
      const isTaiga = profile.id === 'taiga';
      const isBirch = profile.id === 'birch_forest';
      const isSwamp = profile.id === 'swamp';
      const surfaceNoise = hash2D(wx, wz, seed + 911);

      blocks[chunkLocalIndex(lx, 0, lz)] = BLOCK_IDS.BEDROCK;

      for (let y = 1; y < h - 3; y++) {
        const pocket = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 333);
        const coalVein = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 557);
        const coalFine = hash3D(wx, y, wz, seed + 571);
        const ironVein = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 691);
        const ironFine = hash3D(wx, y, wz, seed + 709);
        const goldVein = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 823);
        const goldFine = hash3D(wx, y, wz, seed + 839);
        const diaVein = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 947);
        const diaFine = hash3D(wx, y, wz, seed + 967);
        if (y >= 2 && y <= 13 && y < h - 20 && diaVein > 0.99948 && diaFine > 0.66) {
          blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.DIAMOND_ORE;
        } else if (y >= 2 && y <= 20 && y < h - 16 && goldVein > 0.99895 && goldFine > 0.64) {
          blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.GOLD_ORE;
        } else if (y >= 4 && y <= 44 && y < h - 10 && ironVein > 0.99882 && ironFine > 0.62) {
          blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.IRON_ORE;
        } else if (y >= 6 && y < h - 4 && coalVein > 0.99840 && coalFine > 0.56) {
          blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.COAL_ORE;
        } else if (
          isMountain &&
          y >= WATER_LEVEL + 6 &&
          y < h - 1 &&
          hash3D(wx >> 1, y >> 1, wz >> 1, seed + 2801) > 0.92 &&
          hash3D(wx, y, wz, seed + 2819) > 0.44
        ) {
          // Exposed mountain cliff ore veins (coal, iron & high-altitude gold)
          const orePick = hash3D(wx >> 2, y >> 2, wz >> 2, seed + 2837);
          blocks[chunkLocalIndex(lx, y, lz)] =
            y >= WATER_LEVEL + 24 && orePick > 0.82
              ? BLOCK_IDS.GOLD_ORE
              : orePick > 0.44
              ? BLOCK_IDS.IRON_ORE
              : BLOCK_IDS.COAL_ORE;
        } else {
          blocks[chunkLocalIndex(lx, y, lz)] = pocket > 0.93 && y < h - 5 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
        }
      }

      const isDesertSurface = biome > 0.62 || (biome > 0.35 && surfaceNoise < (biome - 0.35) * 3.5);
      // Estimate local terrain slope for exposed mountain cliffs
      let isRockyCliff = false;
      if (isMountain && h >= WATER_LEVEL + 10) {
        const hE = getTerrainHeight(wx + 1, wz, seed);
        const hS = getTerrainHeight(wx, wz + 1, seed);
        const slope = Math.max(Math.abs(h - hE), Math.abs(h - hS));
        isRockyCliff = slope >= 2 || h >= WATER_LEVEL + 20 || (h >= WATER_LEVEL + 13 && surfaceNoise > 0.42);
      }

      for (let y = Math.max(1, h - 3); y < h; y++) {
        if (isRockyCliff) {
          const cliffVein = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 2851);
          const cliffFine = hash3D(wx, y, wz, seed + 2861);
          if (cliffVein > 0.88 && cliffFine > 0.46) {
            const oreKind = hash3D(wx >> 2, y >> 2, wz >> 2, seed + 2879);
            blocks[chunkLocalIndex(lx, y, lz)] =
              y >= WATER_LEVEL + 24 && oreKind > 0.82
                ? BLOCK_IDS.GOLD_ORE
                : oreKind > 0.44
                ? BLOCK_IDS.IRON_ORE
                : BLOCK_IDS.COAL_ORE;
          } else {
            blocks[chunkLocalIndex(lx, y, lz)] = surfaceNoise > 0.86 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
          }
        } else if (isSwamp && h <= WATER_LEVEL + 2) {
          blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.SWAMP_MUD;
        } else {
          blocks[chunkLocalIndex(lx, y, lz)] = isDesertSurface || oceanBlend > 0.32 ? BLOCK_IDS.SAND : BLOCK_IDS.DIRT;
        }
      }

      // Top layer & underwater riverbed / ocean seafloor
      if (h < WATER_LEVEL) {
        if (isSwamp) {
          blocks[chunkLocalIndex(lx, h, lz)] = surfaceNoise > 0.32 ? BLOCK_IDS.SWAMP_MUD : BLOCK_IDS.DIRT;
          if (h >= 2) {
            blocks[chunkLocalIndex(lx, h - 1, lz)] = BLOCK_IDS.SWAMP_MUD;
          }
          for (let wy = h + 1; wy <= WATER_LEVEL; wy++) {
            blocks[chunkLocalIndex(lx, wy, lz)] = BLOCK_IDS.WATER;
          }
          // Floating Swamp Lily Pads on calm shallow marsh water
          if (WATER_LEVEL + 1 < CHUNK_HEIGHT) {
            const padCluster = hash2D(wx >> 2, wz >> 2, seed + 2903);
            const padRoll = hash2D(wx, wz, seed + 2917);
            if (padCluster > 0.46 && padRoll < 0.24) {
              blocks[chunkLocalIndex(lx, WATER_LEVEL + 1, lz)] = BLOCK_IDS.LILY_PAD;
            }
          }
          if (h <= WATER_LEVEL - 2 && hash2D(wx, wz, seed + 2927) < 0.30) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.SEAGRASS;
          }
        } else {
          const deepBed = h <= WATER_LEVEL - 3 && hash2D(wx >> 1, wz >> 1, seed + 1597) > 0.45;
          blocks[chunkLocalIndex(lx, h, lz)] = deepBed ? BLOCK_IDS.GRAVEL : BLOCK_IDS.SAND;
          if (h >= 2) {
            blocks[chunkLocalIndex(lx, h - 1, lz)] = BLOCK_IDS.SAND;
          }
          for (let wy = h + 1; wy <= WATER_LEVEL; wy++) {
            blocks[chunkLocalIndex(lx, wy, lz)] = BLOCK_IDS.WATER;
          }
          if (h <= WATER_LEVEL - 2) {
            const distSpawnLake = Math.hypot(wx - 21, wz - 15);
            const reefCluster = hash2D(wx >> 2, wz >> 2, seed + 2411);
            const floraRoll = hash2D(wx, wz, seed + 2473);
            const coralRoll = hash2D(wx, wz, seed + 2503);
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
              blocks[chunkLocalIndex(lx, h + 1, lz)] = coralId;
            } else if (floraRoll < grassChance) {
              blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.SEAGRASS;
            }
          }
        }
      } else if (isRockyCliff) {
        // Rocky Mountain cliff top with exposed surface ore veins
        const surfVein = hash3D(wx >> 1, h >> 1, wz >> 1, seed + 2887);
        if (surfVein > 0.87 && surfaceNoise > 0.40) {
          const orePick = hash2D(wx >> 2, wz >> 2, seed + 2897);
          blocks[chunkLocalIndex(lx, h, lz)] =
            h >= WATER_LEVEL + 24 && orePick > 0.80
              ? BLOCK_IDS.GOLD_ORE
              : orePick > 0.42
              ? BLOCK_IDS.IRON_ORE
              : BLOCK_IDS.COAL_ORE;
        } else {
          blocks[chunkLocalIndex(lx, h, lz)] = surfaceNoise > 0.84 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.STONE;
        }
        // Permanent alpine snow blanket on high mountain peaks
        if (isPermanentSnowColumn(wx, wz, h, seed) && h + 1 < CHUNK_HEIGHT) {
          blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.SNOW_LAYER;
        }
      } else if (isDesertSurface) {
        blocks[chunkLocalIndex(lx, h, lz)] = BLOCK_IDS.SAND;
        if (biome > 0.75 && Math.hypot(wx, wz) > 36) {
          const rockCluster = hash2D(wx >> 2, wz >> 2, seed + 2027);
          if (rockCluster > 0.94 && surfaceNoise > 0.32) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] =
              surfaceNoise > 0.84
                ? BLOCK_IDS.COAL_ORE
                : surfaceNoise > 0.68
                ? BLOCK_IDS.GRAVEL
                : BLOCK_IDS.STONE;
          }
        }
      } else if (isSwamp && h <= WATER_LEVEL + 2) {
        // Muddy bog banks & mossy swamp turf
        const isMudBank = h === WATER_LEVEL || (h === WATER_LEVEL + 1 && surfaceNoise > 0.38) || surfaceNoise > 0.74;
        blocks[chunkLocalIndex(lx, h, lz)] = isMudBank ? BLOCK_IDS.SWAMP_MUD : BLOCK_IDS.GRASS_BLOCK;
        if (h + 1 < CHUNK_HEIGHT && Math.hypot(wx, wz) > 6) {
          const vegRoll = hash2D(wx, wz, seed + 1889);
          if (!isMudBank && vegRoll < 0.032) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] = surfaceNoise > 0.5 ? BLOCK_IDS.BLUEBELL : BLOCK_IDS.LAVENDER;
          } else if (vegRoll < 0.24) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.TALL_GRASS;
          }
        }
      } else if (h === WATER_LEVEL || (oceanBlend > 0.18 && h <= WATER_LEVEL + 3)) {
        blocks[chunkLocalIndex(lx, h, lz)] = surfaceNoise > 0.80 ? BLOCK_IDS.GRAVEL : BLOCK_IDS.SAND;
      } else {
        const shoreSand = !isTaiga && !isSwamp && h === WATER_LEVEL + 1 && surfaceNoise > 0.56;
        const gravelPatch = !shoreSand && hash2D(wx >> 2, wz >> 2, seed + 1777) > 0.91 && surfaceNoise > 0.35;
        const hillRockSeam =
          !shoreSand &&
          !gravelPatch &&
          h >= WATER_LEVEL + 5 &&
          Math.hypot(wx, wz) > 14 &&
          hash2D(wx >> 2, wz >> 2, seed + 2617) > 0.91 &&
          surfaceNoise > 0.34;
        blocks[chunkLocalIndex(lx, h, lz)] = shoreSand
          ? BLOCK_IDS.SAND
          : gravelPatch
          ? BLOCK_IDS.GRAVEL
          : hillRockSeam
          ? surfaceNoise > 0.68
            ? BLOCK_IDS.COAL_ORE
            : BLOCK_IDS.STONE
          : BLOCK_IDS.GRASS_BLOCK;

        if (isPermanentSnowColumn(wx, wz, h, seed) && h + 1 < CHUNK_HEIGHT) {
          // Permanent Taiga & alpine snow blanket
          blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.SNOW_LAYER;
        } else if (!shoreSand && !gravelPatch && !hillRockSeam && oceanBlend <= 0.22 && Math.hypot(wx, wz) > 3.5) {
          const vegRoll = hash2D(wx, wz, seed + 1889);
          const density = 1.0 - smoothstep(0.35, 0.7, biome);
          const meadowBoost =
            isBirch
              ? 1.95
              : hash2D(wx >> 3, wz >> 3, seed + 1913) > 0.65
              ? 1.55
              : 1.0;
          if (vegRoll < 0.038 * density * meadowBoost) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] = pickMeadowFlower(wx, wz, biome, seed);
          } else if (vegRoll < (isBirch ? 0.22 : 0.17) * density) {
            blocks[chunkLocalIndex(lx, h + 1, lz)] = BLOCK_IDS.TALL_GRASS;
          }
        }
      }
    }
  }

  // Procedural 3D Caves: 8 Distinct Cave Types (Tunnel, Grotto, Ravine, Dripstone Hall,
  // Lush Oasis, Coral Grotto, Sandstone Catacomb & Abandoned Mineshaft)
  const CAVE_CODE: Record<CaveType, number> = {
    none: 0,
    tunnel: 1,
    grotto: 2,
    ravine: 3,
    dripstone_hall: 4,
    lush_oasis: 5,
    coral_grotto: 6,
    sandstone_catacomb: 7,
    abandoned_mine: 8,
  };
  const terrainHeights = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
  const caveTypes = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseWz + lz;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseWx + lx;
      const h = getTerrainHeight(wx, wz, seed);
      terrainHeights[lz * CHUNK_SIZE + lx] = h;
      const biome = getBiomeBlend(wx, wz, seed);
      const oceanBlend = getOceanBlend(wx, wz, seed);
      const colInfo = sampleCaveColumnInfo(wx, wz, h, oceanBlend, seed, biome);

      for (let y = 2; y <= h; y++) {
        const cave = sampleCaveAt(wx, y, wz, h, oceanBlend, seed, biome, colInfo);
        if (!cave.carved) continue;
        const idx = chunkLocalIndex(lx, y, lz);
        caveTypes[idx] = CAVE_CODE[cave.caveType];

        if (cave.caveType === 'abandoned_mine') {
          const part = cave.minePart ?? 'air';
          if (part === 'beam' || part === 'bridge') {
            blocks[idx] = BLOCK_IDS.PLANKS;
          } else if (part === 'post') {
            blocks[idx] = BLOCK_IDS.WOODEN_FENCE;
          } else if (part === 'torch') {
            blocks[idx] = BLOCK_IDS.TORCH;
            if (y > 1) {
              const belowIdx = chunkLocalIndex(lx, y - 1, lz);
              const belowId = blocks[belowIdx];
              if (!BLOCKS[belowId]?.solid || BLOCKS[belowId]?.transparent) {
                blocks[belowIdx] = BLOCK_IDS.PLANKS;
              }
            }
          } else if (part === 'chest') {
            blocks[idx] = BLOCK_IDS.TREASURE_CHEST;
            if (y > 1) {
              const belowIdx = chunkLocalIndex(lx, y - 1, lz);
              const belowId = blocks[belowIdx];
              if (!BLOCKS[belowId]?.solid || BLOCKS[belowId]?.transparent) {
                blocks[belowIdx] = BLOCK_IDS.PLANKS;
              }
            }
            const cKey = `${wx},${y},${wz}`;
            if (!chestSeen.has(cKey)) {
              chestSeen.add(cKey);
              generatedChests.push({ key: cKey, kind: 'mine' });
            }
          } else {
            blocks[idx] = BLOCK_IDS.AIR;
          }
        } else {
          blocks[idx] = cave.hasAquiferWater ? BLOCK_IDS.WATER : BLOCK_IDS.AIR;
          // Clear surface flora above hillside cave mouth & ravine breaches
          if (y === h && h + 1 < CHUNK_HEIGHT) {
            const aboveIdx = chunkLocalIndex(lx, h + 1, lz);
            const aboveId = blocks[aboveIdx];
            if (aboveId !== BLOCK_IDS.WATER && !BLOCKS[aboveId]?.solid) {
              blocks[aboveIdx] = BLOCK_IDS.AIR;
            }
          }
        }
      }
    }
  }

  // Cave Decorations & Biome Dressing (strictly using existing BLOCK_IDS)
  const LUSH_CAVE_FLOWERS: readonly BlockId[] = [
    BLOCK_IDS.BLUEBELL,
    BLOCK_IDS.LAVENDER,
    BLOCK_IDS.DAISY,
    BLOCK_IDS.CORNFLOWER,
    BLOCK_IDS.ROSE,
    BLOCK_IDS.DANDELION,
  ];
  const isMineralFloor = (id: number): boolean =>
    id === BLOCK_IDS.STONE ||
    id === BLOCK_IDS.DIRT ||
    id === BLOCK_IDS.COBBLESTONE ||
    id === BLOCK_IDS.GRAVEL ||
    id === BLOCK_IDS.SAND;

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseWz + lz;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseWx + lx;
      const h = terrainHeights[lz * CHUNK_SIZE + lx];
      const maxDecorY = Math.min(CHUNK_HEIGHT - 3, h - 2);
      if (maxDecorY < 3) continue;

      const stalRoll = hash2D(wx, wz, seed + 6101);
      const stagRoll = hash2D(wx, wz, seed + 6133);
      const floorRoll = hash2D(wx, wz, seed + 6197);
      const vineRoll = hash2D(wx, wz, seed + 6211);

      for (let y = 2; y <= maxDecorY; y++) {
        const idx = chunkLocalIndex(lx, y, lz);
        const cur = blocks[idx];
        const ct = caveTypes[idx];

        if (cur === BLOCK_IDS.AIR && ct !== 0) {
          const belowIdx = chunkLocalIndex(lx, y - 1, lz);
          const aboveIdx = chunkLocalIndex(lx, y + 1, lz);
          const belowId = blocks[belowIdx];
          const aboveId = blocks[aboveIdx];

          // --- LUSH OASIS (5): Underground grass meadows, flowers, hanging leaves vines & wood roots ---
          if (ct === 5) {
            if (isMineralFloor(belowId)) {
              blocks[belowIdx] = BLOCK_IDS.GRASS_BLOCK;
              if (y >= 3 && blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.STONE) {
                blocks[chunkLocalIndex(lx, y - 2, lz)] = BLOCK_IDS.DIRT;
              }
              if (aboveId === BLOCK_IDS.AIR) {
                const plantRoll = hash3D(wx, y, wz, seed + 6301);
                if (plantRoll < 0.14) {
                  const fIdx = Math.min(
                    LUSH_CAVE_FLOWERS.length - 1,
                    Math.floor(hash3D(wx, y, wz, seed + 6317) * LUSH_CAVE_FLOWERS.length)
                  );
                  blocks[idx] = LUSH_CAVE_FLOWERS[fIdx];
                } else if (plantRoll < 0.44) {
                  blocks[idx] = BLOCK_IDS.TALL_GRASS;
                }
              }
            } else if (
              aboveId === BLOCK_IDS.STONE &&
              y >= 5 &&
              blocks[belowIdx] === BLOCK_IDS.AIR &&
              blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.AIR
            ) {
              if (vineRoll < 0.035 && y >= 6 && blocks[chunkLocalIndex(lx, y - 3, lz)] === BLOCK_IDS.AIR) {
                blocks[idx] = BLOCK_IDS.WOOD;
                blocks[belowIdx] = BLOCK_IDS.LEAVES;
              } else if (vineRoll < 0.34) {
                const vLen = hash3D(wx, y, wz, seed + 6329) < 0.45 ? 1 : hash3D(wx, y, wz, seed + 6337) < 0.78 ? 2 : 3;
                for (let d = 0; d < vLen; d++) {
                  const sy = y - d;
                  if (sy <= 4 || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                  if (blocks[chunkLocalIndex(lx, sy - 1, lz)] !== BLOCK_IDS.AIR) break;
                  if (blocks[chunkLocalIndex(lx, sy - 2, lz)] !== BLOCK_IDS.AIR) break;
                  blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.LEAVES;
                }
              }
            }
          }
          // --- DRIPSTONE HALL (4): Dense long cathedral stalactites, tall stalagmites & cobble/gravel floor ---
          else if (ct === 4) {
            if (belowId === BLOCK_IDS.STONE) {
              if (floorRoll < 0.28) blocks[belowIdx] = BLOCK_IDS.COBBLESTONE;
              else if (floorRoll < 0.40) blocks[belowIdx] = BLOCK_IDS.GRAVEL;
            }
            if (
              stalRoll < 0.28 &&
              (aboveId === BLOCK_IDS.STONE || aboveId === BLOCK_IDS.COBBLESTONE) &&
              y >= 4 &&
              belowId === BLOCK_IDS.AIR &&
              blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.AIR
            ) {
              const lenRoll = hash3D(wx, y, wz, seed + 6151);
              const targetLen = lenRoll < 0.25 ? 2 : lenRoll < 0.58 ? 3 : lenRoll < 0.84 ? 4 : 5;
              for (let d = 0; d < targetLen; d++) {
                const sy = y - d;
                if (sy <= 3 || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                if (blocks[chunkLocalIndex(lx, sy - 1, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            } else if (
              stagRoll < 0.16 &&
              (blocks[belowIdx] === BLOCK_IDS.STONE || blocks[belowIdx] === BLOCK_IDS.COBBLESTONE) &&
              aboveId === BLOCK_IDS.AIR &&
              y + 2 <= maxDecorY &&
              blocks[chunkLocalIndex(lx, y + 2, lz)] === BLOCK_IDS.AIR
            ) {
              const lenRoll = hash3D(wx, y, wz, seed + 6173);
              const len = lenRoll < 0.35 ? 1 : lenRoll < 0.78 ? 2 : 3;
              for (let d = 0; d < len; d++) {
                const sy = y + d;
                if (sy > maxDecorY || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                if (sy + 1 <= maxDecorY && blocks[chunkLocalIndex(lx, sy + 1, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            }
          }
          // --- RAVINE (3): Canyon cobblestone/gravel scree floor & overhang stalactites ---
          else if (ct === 3) {
            if (belowId === BLOCK_IDS.STONE) {
              if (floorRoll < 0.38) blocks[belowIdx] = BLOCK_IDS.COBBLESTONE;
              else if (floorRoll < 0.60) blocks[belowIdx] = BLOCK_IDS.GRAVEL;
            }
            if (
              stalRoll < 0.09 &&
              aboveId === BLOCK_IDS.STONE &&
              y >= 4 &&
              belowId === BLOCK_IDS.AIR &&
              blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.AIR
            ) {
              const targetLen = hash3D(wx, y, wz, seed + 6151) > 0.55 ? 2 : 1;
              for (let d = 0; d < targetLen; d++) {
                const sy = y - d;
                if (sy <= 3 || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                if (blocks[chunkLocalIndex(lx, sy - 1, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            }
          }
          // --- SANDSTONE CATACOMB (7): Layered sand drifts, gravel talus & short dry spikes ---
          else if (ct === 7) {
            if (belowId === BLOCK_IDS.STONE || belowId === BLOCK_IDS.GRAVEL) {
              if (floorRoll < 0.78) blocks[belowIdx] = BLOCK_IDS.SAND;
              else if (floorRoll < 0.90) blocks[belowIdx] = BLOCK_IDS.GRAVEL;
            }
            if (
              stalRoll < 0.06 &&
              (aboveId === BLOCK_IDS.STONE || aboveId === BLOCK_IDS.SAND) &&
              y >= 5 &&
              belowId === BLOCK_IDS.AIR &&
              blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.AIR
            ) {
              const targetLen = hash3D(wx, y, wz, seed + 6151) > 0.65 ? 2 : 1;
              for (let d = 0; d < targetLen; d++) {
                const sy = y - d;
                if (sy <= 4 || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                if (blocks[chunkLocalIndex(lx, sy - 1, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            }
          }
          // --- ABANDONED MINE (8): Weathered cobblestone & planks ties, bridge safety ---
          else if (ct === 8) {
            if (belowId === BLOCK_IDS.STONE && caveTypes[belowIdx] === 0) {
              if (floorRoll < 0.18) blocks[belowIdx] = BLOCK_IDS.COBBLESTONE;
              else if (floorRoll < 0.25) blocks[belowIdx] = BLOCK_IDS.PLANKS;
            }
          }
          // --- CLASSIC TUNNEL (1), GROTTO (2) & CORAL GROTTO AIR DOME (6) ---
          else {
            if (
              stalRoll < 0.085 &&
              aboveId === BLOCK_IDS.STONE &&
              y >= 4 &&
              belowId === BLOCK_IDS.AIR &&
              blocks[chunkLocalIndex(lx, y - 2, lz)] === BLOCK_IDS.AIR
            ) {
              const lenRoll = hash3D(wx, y, wz, seed + 6151);
              const targetLen = lenRoll < 0.45 ? 1 : lenRoll < 0.82 ? 2 : 3;
              for (let d = 0; d < targetLen; d++) {
                const sy = y - d;
                if (sy <= 3 || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                if (blocks[chunkLocalIndex(lx, sy - 1, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            } else if (
              stagRoll < 0.036 &&
              belowId === BLOCK_IDS.STONE &&
              aboveId === BLOCK_IDS.AIR &&
              y + 2 <= maxDecorY &&
              blocks[chunkLocalIndex(lx, y + 2, lz)] === BLOCK_IDS.AIR
            ) {
              const len = hash3D(wx, y, wz, seed + 6173) > 0.6 ? 2 : 1;
              for (let d = 0; d < len; d++) {
                const sy = y + d;
                if (sy > maxDecorY || blocks[chunkLocalIndex(lx, sy, lz)] !== BLOCK_IDS.AIR) break;
                blocks[chunkLocalIndex(lx, sy, lz)] = BLOCK_IDS.STALACTITE;
              }
            }
          }
        }
        // --- SUBMERGED CORAL GROTTO (6) & LUSH SPRING WATER (5) ---
        else if (cur === BLOCK_IDS.WATER && (ct === 6 || ct === 5)) {
          const belowIdx = chunkLocalIndex(lx, y - 1, lz);
          const aboveIdx = chunkLocalIndex(lx, y + 1, lz);
          const belowId = blocks[belowIdx];
          if (isMineralFloor(belowId)) {
            if (ct === 6) {
              if (floorRoll < 0.038) {
                blocks[belowIdx] = BLOCK_IDS.RUIN_LANTERN;
              } else if (floorRoll < 0.11) {
                blocks[belowIdx] = BLOCK_IDS.RUIN_BRICK;
              } else if (floorRoll < 0.68) {
                blocks[belowIdx] = BLOCK_IDS.SAND;
              } else {
                blocks[belowIdx] = BLOCK_IDS.GRAVEL;
              }
              if (blocks[aboveIdx] === BLOCK_IDS.WATER) {
                const aquaRoll = hash3D(wx, y, wz, seed + 6353);
                if (aquaRoll < 0.24) {
                  const cPick = hash3D(wx, y, wz, seed + 6367);
                  blocks[idx] =
                    cPick < 0.34
                      ? BLOCK_IDS.CORAL_RED
                      : cPick < 0.68
                      ? BLOCK_IDS.CORAL_BLUE
                      : BLOCK_IDS.CORAL_GOLD;
                } else if (aquaRoll < 0.56) {
                  blocks[idx] = BLOCK_IDS.SEAGRASS;
                }
              }
            } else {
              blocks[belowIdx] = floorRoll < 0.6 ? BLOCK_IDS.SAND : BLOCK_IDS.GRAVEL;
              if (blocks[aboveIdx] === BLOCK_IDS.WATER && hash3D(wx, y, wz, seed + 6379) < 0.35) {
                blocks[idx] = BLOCK_IDS.SEAGRASS;
              }
            }
          }
        }
        // --- EXPOSED CAVE-WALL DRESSING & DEEP RARE ORE SEAMS ---
        else if (cur === BLOCK_IDS.STONE && y <= maxDecorY) {
          let touchCave = 0;
          const upCt = caveTypes[chunkLocalIndex(lx, y + 1, lz)];
          const dnCt = caveTypes[chunkLocalIndex(lx, y - 1, lz)];
          if (upCt !== 0) touchCave = upCt;
          else if (dnCt !== 0) touchCave = dnCt;
          else if (lx > 0 && caveTypes[chunkLocalIndex(lx - 1, y, lz)] !== 0) {
            touchCave = caveTypes[chunkLocalIndex(lx - 1, y, lz)];
          } else if (lx < CHUNK_SIZE - 1 && caveTypes[chunkLocalIndex(lx + 1, y, lz)] !== 0) {
            touchCave = caveTypes[chunkLocalIndex(lx + 1, y, lz)];
          } else if (lz > 0 && caveTypes[chunkLocalIndex(lx, y, lz - 1)] !== 0) {
            touchCave = caveTypes[chunkLocalIndex(lx, y, lz - 1)];
          } else if (lz < CHUNK_SIZE - 1 && caveTypes[chunkLocalIndex(lx, y, lz + 1)] !== 0) {
            touchCave = caveTypes[chunkLocalIndex(lx, y, lz + 1)];
          }

          if (touchCave !== 0) {
            const wallRoll = hash3D(wx, y, wz, seed + 6287);
            const veinRoll = hash3D(wx >> 1, y >> 1, wz >> 1, seed + 6221);
            const fineRoll = hash3D(wx, y, wz, seed + 6247);

            // Cave-biome specific wall materials & rare deep exposed ore seams
            if (touchCave === 7) {
              // Sandstone Catacomb: stratified sand & cobble walls with occasional deep gold
              if (y <= 20 && veinRoll > 0.9992 && fineRoll > 0.68) {
                blocks[idx] = BLOCK_IDS.GOLD_ORE;
              } else if ((y & 1) === 0 ? wallRoll < 0.56 : wallRoll < 0.34) {
                blocks[idx] = BLOCK_IDS.SAND;
              } else if (wallRoll > 0.86) {
                blocks[idx] = BLOCK_IDS.COBBLESTONE;
              }
            } else if (touchCave === 8) {
              // Abandoned Mine: masonry reinforcements & rare deep exposed ore seams
              if (y <= 13 && veinRoll > 0.9996 && fineRoll > 0.70) {
                blocks[idx] = BLOCK_IDS.DIAMOND_ORE;
              } else if (y <= 20 && veinRoll > 0.9992 && fineRoll > 0.68) {
                blocks[idx] = BLOCK_IDS.GOLD_ORE;
              } else if (y <= 44 && veinRoll > 0.9986 && fineRoll > 0.64) {
                blocks[idx] = BLOCK_IDS.IRON_ORE;
              } else if (wallRoll < 0.05) {
                blocks[idx] = BLOCK_IDS.STONE_BRICKS;
              } else if (wallRoll < 0.12) {
                blocks[idx] = BLOCK_IDS.COBBLESTONE;
              } else if (wallRoll < 0.15) {
                blocks[idx] = BLOCK_IDS.RUIN_BRICK;
              }
            } else if (touchCave === 6) {
              // Coral Grotto: glowing sea-lantern crystals & ruin bricks embedded in wet cavern walls
              if (y <= CAVE_WATER_LEVEL + 4 && wallRoll < 0.022) {
                blocks[idx] = BLOCK_IDS.RUIN_LANTERN;
              } else if (wallRoll < 0.11) {
                blocks[idx] = BLOCK_IDS.RUIN_BRICK;
              } else if (y <= 13 && veinRoll > 0.99965 && fineRoll > 0.70) {
                blocks[idx] = BLOCK_IDS.DIAMOND_ORE;
              }
            } else {
              // Standard & Ravine / Dripstone / Lush rare deep exposed ore seams
              if (y <= 13 && veinRoll > 0.99968 && fineRoll > 0.72) {
                blocks[idx] = BLOCK_IDS.DIAMOND_ORE;
              } else if (y <= 20 && veinRoll > 0.99935 && fineRoll > 0.68) {
                blocks[idx] = BLOCK_IDS.GOLD_ORE;
              } else if (y <= 44 && veinRoll > 0.99890 && fineRoll > 0.64) {
                blocks[idx] = BLOCK_IDS.IRON_ORE;
              } else if (touchCave === 3 && wallRoll < 0.14) {
                blocks[idx] = BLOCK_IDS.COBBLESTONE;
              }
            }
          }
        }
      }
    }
  }

  // Desert Cacti
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseWz + lz;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseWx + lx;
      if (Math.hypot(wx, wz) < 10) continue;

      const cellX = Math.floor(wx / 5);
      const cellZ = Math.floor(wz / 5);
      const targetX = cellX * 5 + 1 + Math.floor(hash2D(cellX, cellZ, seed + 4177) * 3);
      const targetZ = cellZ * 5 + 1 + Math.floor(hash2D(cellX, cellZ, seed + 4189) * 3);
      if (wx !== targetX || wz !== targetZ) continue;

      const biome = getBiomeBlend(wx, wz, seed);
      if (biome <= 0.56 || getOceanBlend(wx, wz, seed) >= 0.22) continue;
      if (hash2D(wx, wz, seed + 4211) > 0.42) continue;

      const groundY = getTerrainHeight(wx, wz, seed);
      if (groundY <= WATER_LEVEL + 1 || groundY + 4 >= CHUNK_HEIGHT) continue;
      if (blocks[chunkLocalIndex(lx, groundY, lz)] !== BLOCK_IDS.SAND) continue;
      if (blocks[chunkLocalIndex(lx, groundY + 1, lz)] !== BLOCK_IDS.AIR) continue;

      const hasAdjacentObstacle =
        (lx > 0 && blocks[chunkLocalIndex(lx - 1, groundY + 1, lz)] !== BLOCK_IDS.AIR) ||
        (lx < CHUNK_SIZE - 1 && blocks[chunkLocalIndex(lx + 1, groundY + 1, lz)] !== BLOCK_IDS.AIR) ||
        (lz > 0 && blocks[chunkLocalIndex(lx, groundY + 1, lz - 1)] !== BLOCK_IDS.AIR) ||
        (lz < CHUNK_SIZE - 1 && blocks[chunkLocalIndex(lx, groundY + 1, lz + 1)] !== BLOCK_IDS.AIR);
      if (hasAdjacentObstacle) continue;

      const heightRoll = hash2D(wx, wz, seed + 4231);
      const cactusH = heightRoll < 0.22 ? 1 : heightRoll < 0.66 ? 2 : 3;
      for (let dy = 1; dy <= cactusH; dy++) {
        blocks[chunkLocalIndex(lx, groundY + dy, lz)] = BLOCK_IDS.CACTUS;
      }
    }
  }

  // Biome-Specific Trees (Oak, Taiga Spruce, Birch, and Vine-Draped Swamp Oak)
  for (let tz = -3; tz < CHUNK_SIZE + 3; tz++) {
    const wz = baseWz + tz;
    for (let tx = -3; tx < CHUNK_SIZE + 3; tx++) {
      const wx = baseWx + tx;
      if (Math.hypot(wx, wz) < 7) continue;
      const cellX = Math.floor(wx / 7);
      const cellZ = Math.floor(wz / 7);
      const targetX = cellX * 7 + Math.floor(hash2D(cellX, cellZ, seed + 3101) * 5) + 1;
      const targetZ = cellZ * 7 + Math.floor(hash2D(cellX, cellZ, seed + 3109) * 5) + 1;
      if (wx !== targetX || wz !== targetZ) continue;

      const profile = sampleBiomeProfile(wx, wz, seed);
      if (profile.desertBlend > 0.52 || profile.oceanBlend > 0.22) continue;

      const groundY = getTerrainHeight(wx, wz, seed);
      if (profile.id === 'mountains' && groundY > WATER_LEVEL + 20) continue;
      if (profile.id !== 'swamp' && groundY <= WATER_LEVEL + 1) continue;
      if (profile.id === 'swamp' && groundY < WATER_LEVEL) continue;

      const densityChance =
        profile.id === 'taiga'
          ? 0.78
          : profile.id === 'birch_forest'
          ? 0.80
          : profile.id === 'swamp'
          ? 0.66
          : profile.id === 'mountains'
          ? 0.32
          : 0.62;
      if (hash2D(wx, wz, seed + 3121) > densityChance) continue;
      if (sampleCaveAt(wx, groundY, wz, groundY, profile.oceanBlend, seed).carved) continue;

      const setTreeBlock = (lx: number, ly: number, lz: number, bid: BlockId, onlyAir = true) => {
        if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE || ly < 1 || ly >= CHUNK_HEIGHT) return;
        const idx = chunkLocalIndex(lx, ly, lz);
        if (!onlyAir || blocks[idx] === BLOCK_IDS.AIR || blocks[idx] === BLOCK_IDS.SNOW_LAYER) {
          blocks[idx] = bid;
        }
      };

      if (profile.id === 'taiga' || (profile.id === 'mountains' && groundY >= WATER_LEVEL + 12)) {
        // Tall Conical Taiga Spruce Tree with permanent snow dusting on crown
        const trunkH = 6 + Math.floor(hash2D(wx, wz, seed + 3137) * 4);
        for (let y = 1; y <= trunkH; y++) {
          setTreeBlock(tx, groundY + y, tz, BLOCK_IDS.SPRUCE_WOOD, false);
        }
        const crownStart = groundY + 3;
        const crownTop = groundY + trunkH + 1;
        const span = Math.max(3, crownTop - crownStart);
        for (let ly = crownStart; ly <= crownTop; ly++) {
          const t = (ly - crownStart) / span;
          const rad = ly === crownTop ? 0 : t < 0.35 ? 2 : t < 0.76 ? 2 : 1;
          const tierShrink = (ly - crownStart) % 2 === 1 && rad === 2 ? 1 : rad;
          for (let dz = -tierShrink; dz <= tierShrink; dz++) {
            for (let dx = -tierShrink; dx <= tierShrink; dx++) {
              if (dx === 0 && dz === 0 && ly <= groundY + trunkH) continue;
              const manhattan = Math.abs(dx) + Math.abs(dz);
              if (tierShrink === 2 && manhattan > 3) continue;
              if (tierShrink === 1 && manhattan > 2) continue;
              setTreeBlock(tx + dx, ly, tz + dz, BLOCK_IDS.SPRUCE_LEAVES, true);
              // Permanent snow dusting atop exposed spruce tips in Taiga
              if (profile.id === 'taiga' && ly + 1 < CHUNK_HEIGHT && (ly === crownTop || manhattan >= tierShrink)) {
                const lx = tx + dx;
                const lz = tz + dz;
                if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
                  const aboveIdx = chunkLocalIndex(lx, ly + 1, lz);
                  if (blocks[aboveIdx] === BLOCK_IDS.AIR && hash2D(wx + dx, wz + dz, ly) > 0.35) {
                    blocks[aboveIdx] = BLOCK_IDS.SNOW_LAYER;
                  }
                }
              }
            }
          }
        }
        setTreeBlock(tx, crownTop, tz, BLOCK_IDS.SPRUCE_LEAVES, true);
        if (profile.id === 'taiga') {
          setTreeBlock(tx, crownTop + 1, tz, BLOCK_IDS.SNOW_LAYER, true);
        }
      } else if (profile.id === 'birch_forest') {
        // Tall Slender White-Barked Birch Tree
        const trunkH = 5 + Math.floor(hash2D(wx, wz, seed + 3137) * 3);
        for (let y = 1; y <= trunkH; y++) {
          setTreeBlock(tx, groundY + y, tz, BLOCK_IDS.BIRCH_WOOD, false);
        }
        const crownBase = groundY + trunkH - 2;
        for (let dy = 0; dy <= 3; dy++) {
          const rad = dy <= 1 ? 2 : 1;
          for (let dz = -rad; dz <= rad; dz++) {
            for (let dx = -rad; dx <= rad; dx++) {
              const dist = Math.abs(dx) + Math.abs(dz);
              if (dy <= 1 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && hash2D(wx + dx, wz + dz, dy + 17) > 0.38) {
                continue;
              }
              if (dy === 2 && dist > 2) continue;
              if (dy === 3 && dist > 1) continue;
              setTreeBlock(tx + dx, crownBase + dy, tz + dz, BLOCK_IDS.BIRCH_LEAVES, true);
            }
          }
        }
      } else if (profile.id === 'swamp') {
        // Broad Gnarled Swamp Oak with Hanging Vines
        const trunkH = 4 + Math.floor(hash2D(wx, wz, seed + 3137) * 2);
        for (let y = 1; y <= trunkH; y++) {
          setTreeBlock(tx, groundY + y, tz, BLOCK_IDS.WOOD, false);
        }
        const crownBase = groundY + trunkH - 1;
        for (let dy = 0; dy <= 2; dy++) {
          const rad = dy <= 1 ? 3 : 2;
          for (let dz = -rad; dz <= rad; dz++) {
            for (let dx = -rad; dx <= rad; dx++) {
              const dist = Math.abs(dx) + Math.abs(dz);
              if (dy === 0 && dist > 4) continue;
              if (dy === 1 && dist > 3) continue;
              if (dy === 2 && dist > 2) continue;
              if (Math.abs(dx) === rad && Math.abs(dz) === rad) continue;
              setTreeBlock(tx + dx, crownBase + dy, tz + dz, BLOCK_IDS.LEAVES, true);
              // Drape hanging vines along outer canopy skirt
              if (dy === 0 && dist >= 3 && hash2D(wx + dx, wz + dz, seed + 3181) < 0.36) {
                const vLen = 2 + Math.floor(hash2D(wx + dx, wz + dz, seed + 3191) * 3);
                for (let vy = 1; vy <= vLen; vy++) {
                  const ly = crownBase - vy;
                  const lx = tx + dx;
                  const lz = tz + dz;
                  if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE && ly > WATER_LEVEL) {
                    const vIdx = chunkLocalIndex(lx, ly, lz);
                    if (blocks[vIdx] === BLOCK_IDS.AIR) {
                      blocks[vIdx] = BLOCK_IDS.VINE;
                    } else {
                      break;
                    }
                  }
                }
              }
            }
          }
        }
      } else {
        // Classic Plains Oak Tree
        const trunkH = 4 + Math.floor(hash2D(wx, wz, seed + 3137) * 3);
        const leanX = hash2D(wx, wz, seed + 3163) > 0.75 ? 1 : 0;

        for (let y = 1; y <= trunkH; y++) {
          const ox = y >= trunkH - 1 ? leanX : 0;
          setTreeBlock(tx + ox, groundY + y, tz, BLOCK_IDS.WOOD, false);
        }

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
              setTreeBlock(tx + leanX + dx, crownBase + dy, tz + dz, BLOCK_IDS.LEAVES, true);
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
      blocks[chunkLocalIndex(lx, wy, lz)] = bid;
    }
  };

  for (let rz = minRz; rz <= maxRz; rz++) {
    for (let rx = minRx; rx <= maxRx; rx++) {
      const ruin = getRuinSiteForRegion(rx, rz, seed);
      if (!ruin) continue;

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
            for (let y = Math.max(1, fy - 2); y <= fy; y++) {
              const isAltarCenter = dx === 0 && dz === 0 && y === fy;
              placeChunkBlock(bx, y, bz, isAltarCenter ? BLOCK_IDS.RUIN_LANTERN : BLOCK_IDS.RUIN_BRICK);
            }
            for (let y = fy + 1; y <= Math.min(WATER_LEVEL, fy + 5); y++) {
              if (bx >= baseWx && bx < baseWx + CHUNK_SIZE && bz >= baseWz && bz < baseWz + CHUNK_SIZE) {
                const lx = bx - baseWx;
                const lz = bz - baseWz;
                const cur = blocks[chunkLocalIndex(lx, y, lz)];
                if (isWaterLoggedPlant(cur) || cur === BLOCK_IDS.AIR) {
                  blocks[chunkLocalIndex(lx, y, lz)] = BLOCK_IDS.WATER;
                }
              }
            }
          }
        }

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
        placeChunkBlock(ruin.x - 1, fy + 3, ruin.z - 2, BLOCK_IDS.RUIN_BRICK);
        placeChunkBlock(ruin.x, fy + 4, ruin.z - 2, BLOCK_IDS.RUIN_LANTERN);
        placeChunkBlock(ruin.x + 1, fy + 3, ruin.z - 2, BLOCK_IDS.RUIN_BRICK);

        if (
          ruin.chestX >= baseWx &&
          ruin.chestX < baseWx + CHUNK_SIZE &&
          ruin.chestZ >= baseWz &&
          ruin.chestZ < baseWz + CHUNK_SIZE
        ) {
          placeChunkBlock(ruin.chestX, ruin.chestY, ruin.chestZ, BLOCK_IDS.TREASURE_CHEST);
          const cKey = `${ruin.chestX},${ruin.chestY},${ruin.chestZ}`;
          if (!chestSeen.has(cKey)) {
            chestSeen.add(cKey);
            generatedChests.push({ key: cKey, kind: 'ruin', ruinX: ruin.x, ruinZ: ruin.z });
          }
        }
      }

      const treasure = getBuriedTreasureSiteForRuin(ruin.x, ruin.z, seed);
      if (
        treasure.x >= baseWx &&
        treasure.x < baseWx + CHUNK_SIZE &&
        treasure.z >= baseWz &&
        treasure.z < baseWz + CHUNK_SIZE
      ) {
        placeChunkBlock(treasure.x, treasure.y, treasure.z, BLOCK_IDS.TREASURE_CHEST);
        for (let y = treasure.y + 1; y < treasure.surfaceY; y++) {
          placeChunkBlock(treasure.x, y, treasure.z, BLOCK_IDS.SAND);
        }
        placeChunkBlock(treasure.x, treasure.surfaceY, treasure.z, BLOCK_IDS.GRAVEL);
        placeChunkBlock(treasure.x, treasure.surfaceY + 1, treasure.z, BLOCK_IDS.AIR);

        const tKey = `${treasure.x},${treasure.y},${treasure.z}`;
        if (!chestSeen.has(tKey)) {
          chestSeen.add(tKey);
          generatedChests.push({ key: tKey, kind: 'buried' });
        }
      }
    }
  }

  // Apply persisted block diffs
  if (diffs) {
    for (const [idx, bid] of diffs) {
      if (idx >= 0 && idx < blocks.length) {
        blocks[idx] = bid;
      }
    }
  }

  computeSkyTop(blocks, skyTop);
  return { blocks, skyTop, generatedChests };
}

function vertexAO(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return 0.45;
  const occ = (side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0);
  return 1.0 - occ * 0.17;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function buildChunkMeshBuffers(input: ChunkMeshInput): ChunkMeshResult {
  const { cx, cz, seed, paddedBlocks, paddedSkyTop, neighborLoadedMask, atlasLayout } = input;
  const baseWx = cx * CHUNK_SIZE;
  const baseWz = cz * CHUNK_SIZE;

  const snowMap = new Map<string, number>();
  for (const [wx, wy, wz, layers] of input.snowLayers) {
    snowMap.set(`${wx},${wy},${wz}`, layers);
  }
  const coveredPlantMap = new Map<string, BlockId>();
  if (input.coveredPlants) {
    for (const [wx, wy, wz, plantId] of input.coveredPlants) {
      coveredPlantMap.set(`${wx},${wy},${wz}`, plantId);
    }
  }
  const metaMap = new Map<string, BlockMeta>();
  for (const [wx, wy, wz, facing, lit, open, half, chestHalf, bedPart] of input.blockMeta) {
    metaMap.set(`${wx},${wy},${wz}`, { facing, lit, open, half, chestHalf, bedPart });
  }
  const grazedSet = new Set<string>();
  for (const [wx, wy, wz] of input.grazed) {
    grazedSet.add(`${wx},${wy},${wz}`);
  }
  const waterLevelMap = new Map<string, number>();
  if (input.waterLevels) {
    for (const [wx, wy, wz, lvl] of input.waterLevels) {
      waterLevelMap.set(`${wx},${wy},${wz}`, lvl);
    }
  }
  const paddedLight = input.paddedBlockLight;

  const getFast = (lx: number, ly: number, lz: number): BlockId => {
    if (ly < 0) return BLOCK_IDS.BEDROCK;
    if (ly >= CHUNK_HEIGHT) return BLOCK_IDS.AIR;
    if (lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) return BLOCK_IDS.AIR;
    return paddedBlocks[paddedBlockIndex(lx, ly, lz)] as BlockId;
  };

  const getLightFast = (lx: number, ly: number, lz: number): number => {
    if (!paddedLight || ly < 0 || ly >= CHUNK_HEIGHT) return 0;
    if (lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) return 0;
    return paddedLight[paddedBlockIndex(lx, ly, lz)];
  };

  const getWaterLevelFast = (lx: number, ly: number, lz: number): number => {
    const id = getFast(lx, ly, lz);
    if (id !== BLOCK_IDS.WATER && !isWaterLoggedPlant(id)) return -1;
    const saved = waterLevelMap.get(`${baseWx + lx},${ly},${baseWz + lz}`);
    return saved !== undefined ? saved : WATER_LEVEL_SOURCE;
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
    if (lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) return true;
    return ly > paddedSkyTop[paddedSkyIndex(lx, lz)];
  };

  /** Returns sky exposure [0.10..1.0]: 1.0 under open sky, 0.34 shallow shade, 0.10 deep underground caves. */
  const sampleSkyOccFast = (lx: number, ly: number, lz: number): number => {
    if (lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) return 1.0;
    const top = paddedSkyTop[paddedSkyIndex(lx, lz)];
    if (ly > top) return 1.0;
    return top - ly >= 4 ? 0.10 : 0.34;
  };

  const sampleSmoothFaceBlockLight = (
    lx: number,
    ly: number,
    lz: number,
    dir: [number, number, number],
    c: [number, number, number],
    selfEmission: number
  ): number => {
    const nlx = lx + dir[0];
    const nly = ly + dir[1];
    const nlz = lz + dir[2];
    const c0 = getLightFast(nlx, nly, nlz);
    const sdx = c[0] === 0 ? -1 : 1;
    const sdy = c[1] === 0 ? -1 : 1;
    const sdz = c[2] === 0 ? -1 : 1;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    let o1 = false;
    let o2 = false;
    let o3 = false;
    if (dir[1] !== 0) {
      o1 = isOpaqueFast(lx + sdx, nly, lz);
      o2 = isOpaqueFast(lx, nly, lz + sdz);
      o3 = isOpaqueFast(lx + sdx, nly, lz + sdz);
      a1 = getLightFast(lx + sdx, nly, lz);
      a2 = getLightFast(lx, nly, lz + sdz);
      a3 = o1 && o2 ? 0 : getLightFast(lx + sdx, nly, lz + sdz);
    } else if (dir[0] !== 0) {
      o1 = isOpaqueFast(nlx, ly + sdy, lz);
      o2 = isOpaqueFast(nlx, ly, lz + sdz);
      o3 = isOpaqueFast(nlx, ly + sdy, lz + sdz);
      a1 = getLightFast(nlx, ly + sdy, lz);
      a2 = getLightFast(nlx, ly, lz + sdz);
      a3 = o1 && o2 ? 0 : getLightFast(nlx, ly + sdy, lz + sdz);
    } else {
      o1 = isOpaqueFast(lx + sdx, ly, nlz);
      o2 = isOpaqueFast(lx, ly + sdy, nlz);
      o3 = isOpaqueFast(lx + sdx, ly + sdy, nlz);
      a1 = getLightFast(lx + sdx, ly, nlz);
      a2 = getLightFast(lx, ly + sdy, nlz);
      a3 = o1 && o2 ? 0 : getLightFast(lx + sdx, ly + sdy, nlz);
    }
    let sum = c0;
    let cnt = 1;
    if (!o1 || a1 > 0) {
      sum += a1;
      cnt++;
    }
    if (!o2 || a2 > 0) {
      sum += a2;
      cnt++;
    }
    if (!(o1 && o2) && (!o3 || a3 > 0)) {
      sum += a3;
      cnt++;
    }
    const avg = sum / cnt;
    return blockLightToGlow(Math.max(avg, selfEmission));
  };

  const getSnowLayersAt = (wx: number, wy: number, wz: number): number => {
    const saved = snowMap.get(`${wx},${wy},${wz}`);
    if (saved !== undefined) return saved;
    return 1;
  };

  const sampleGrassTint = (wx: number, wz: number, wy: number): [number, number, number] => {
    const prof = sampleBiomeProfile(wx, wz, seed);
    const grazed = grazedSet.has(`${wx},${wy},${wz}`);
    let r = lerp(0.68, 1.02, prof.desertBlend);
    let g = lerp(1.0, 0.88, prof.desertBlend);
    let b = lerp(0.54, 0.46, prof.desertBlend);
    if (prof.taigaWeight > 0.01) {
      const tw = clamp(prof.taigaWeight, 0, 1);
      r = lerp(r, 0.48, tw);
      g = lerp(g, 0.80, tw);
      b = lerp(b, 0.62, tw);
    }
    if (prof.mountainWeight > 0.01) {
      const mw = clamp(prof.mountainWeight, 0, 1);
      r = lerp(r, 0.58, mw);
      g = lerp(g, 0.86, mw);
      b = lerp(b, 0.54, mw);
    }
    if (prof.birchWeight > 0.01) {
      const bw = clamp(prof.birchWeight, 0, 1);
      r = lerp(r, 0.74, bw);
      g = lerp(g, 1.04, bw);
      b = lerp(b, 0.48, bw);
    }
    if (prof.swampWeight > 0.01) {
      const sw = clamp(prof.swampWeight, 0, 1);
      r = lerp(r, 0.45, sw);
      g = lerp(g, 0.64, sw);
      b = lerp(b, 0.34, sw);
    }
    if (grazed) {
      r *= 0.85;
      g *= 0.72;
      b *= 0.65;
    }
    return [r, g, b];
  };

  const oPos: number[] = [];
  const oNorm: number[] = [];
  const oUv: number[] = [];
  const oAO: number[] = [];
  const oSky: number[] = [];
  const oBlockLight: number[] = [];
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
  const cBlockLight: number[] = [];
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
  const wSky: number[] = [];
  const wBlockLight: number[] = [];
  const wIdx: number[] = [];

  const cornerAOs = [1, 1, 1, 1];
  const hasE = (neighborLoadedMask & NEIGHBOR_MASK_E) !== 0;
  const hasW = (neighborLoadedMask & NEIGHBOR_MASK_W) !== 0;
  const hasS = (neighborLoadedMask & NEIGHBOR_MASK_S) !== 0;
  const hasN = (neighborLoadedMask & NEIGHBOR_MASK_N) !== 0;

  const pushCrossPlant = (
    plantId: BlockId,
    lx: number,
    ly: number,
    lz: number,
    wx: number,
    wz: number,
    snowCoverH = 0
  ): void => {
    const plantDef = BLOCKS[plantId];
    if (!plantDef || !plantDef.crossBillboard) return;

    const isSubmerged = isWaterLoggedPlant(plantId);
    const flowerScale =
      plantId === BLOCK_IDS.LAVENDER
        ? 0.98
        : plantId === BLOCK_IDS.DANDELION || plantId === BLOCK_IDS.DAISY
        ? 0.86
        : 0.93;
    const topH = isSubmerged
      ? 0.78 + hash2D(wx, wz, 137) * 0.24
      : plantId === BLOCK_IDS.TALL_GRASS
      ? 0.95
      : flowerScale + (hash2D(wx, wz, 137) - 0.5) * 0.08;

    // Fully buried beneath deep player-stacked snow (e.g. 8 layers = 1.0m)
    if (snowCoverH >= topH - 0.03) return;

    const rect = getTileUVRectFromLayout(plantDef.tileTop, atlasLayout);
    const rw = rect.u1 - rect.u0;
    const rh = rect.v1 - rect.v0;
    const plantSkyY = snowCoverH > 0 ? ly + 1 : ly;
    const isSky = isSkyFast(lx, plantSkyY, lz);
    const skyExposed = isSky ? 1.0 : sampleSkyOccFast(lx, plantSkyY, lz);
    const baseTint: [number, number, number] = plantDef.tintTop ? sampleGrassTint(wx, wz, ly) : [1.0, 1.0, 1.0];
    const frostMix = snowCoverH > 0 ? clamp(0.06 + snowCoverH * 0.24, 0.06, 0.22) : 0;
    const tint: [number, number, number] =
      frostMix > 0
        ? [
            lerp(baseTint[0], 0.93, frostMix),
            lerp(baseTint[1], 0.96, frostMix),
            lerp(baseTint[2], 1.0, frostMix),
          ]
        : baseTint;

    const jx = (hash2D(wx, wz, 51) - 0.5) * 0.24;
    const jz = (hash2D(wx, wz, 79) - 0.5) * 0.24;
    const swayDamp = snowCoverH > 0 ? clamp(1.0 - snowCoverH * 0.85, 0.14, 0.9) : 1.0;
    // Wind only moves sky-exposed surface grasses & flowers; underground sheltered plants stay completely still
    const topSway = isSubmerged
      ? (plantId === BLOCK_IDS.SEAGRASS ? 1.45 : 0.65) * swayDamp
      : isSky
      ? 1.0 * swayDamp
      : 0.0;
    const planes: [[number, number], [number, number]][] = [
      [
        [0.15, 0.15],
        [0.85, 0.85],
      ],
      [
        [0.15, 0.85],
        [0.85, 0.15],
      ],
    ];
    const plantGlow = blockLightToGlow(
      snowCoverH > 0 ? Math.max(getLightFast(lx, ly, lz), getLightFast(lx, ly + 1, lz)) : getLightFast(lx, ly, lz)
    );
    for (const [p0, p1] of planes) {
      const vStart = cPos.length / 3;
      const pts: [number, number, number, number, number, number, boolean][] = [
        [lx + p0[0] + jx, ly, lz + p0[1] + jz, rect.u0, rect.v1, 0.0, false],
        [lx + p1[0] + jx, ly, lz + p1[1] + jz, rect.u1, rect.v1, 0.0, false],
        [lx + p1[0] + jx, ly + topH, lz + p1[1] + jz, rect.u1, rect.v0, topSway, true],
        [lx + p0[0] + jx, ly + topH, lz + p0[1] + jz, rect.u0, rect.v0, topSway, true],
      ];
      for (const [px, py, pz, u, v, sway, isTopVert] of pts) {
        cPos.push(px, py, pz);
        cNorm.push(0, 1, 0);
        cUv.push(u, v);
        cAO.push(isTopVert ? 1.0 : 0.72);
        cSky.push(skyExposed);
        cBlockLight.push(plantGlow);
        cTint.push(tint[0], tint[1], tint[2]);
        cSway.push(sway);
        cSnowWeight.push(0.0);
        cUvRect.push(rect.u0, rect.v0, rw, rh);
      }
      cIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
    }
  };

  for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseWz + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const bid = paddedBlocks[paddedBlockIndex(lx, ly, lz)] as BlockId;
        if (bid === BLOCK_IDS.AIR) continue;
        const wx = baseWx + lx;

        // 1. Water Mesh (supports full sources, smooth sloped flowing streams, and falling waterfalls)
        if (bid === BLOCK_IDS.WATER) {
          const aboveId = getFast(lx, ly + 1, lz);
          const hasWaterAbove = aboveId === BLOCK_IDS.WATER || isWaterLoggedPlant(aboveId);
          const cellWaterLvl = getWaterLevelFast(lx, ly, lz);
          const isFlowing = cellWaterLvl > WATER_LEVEL_SOURCE;

          const sampleWaterCornerTop = (cxOff: number, czOff: number): number => {
            if (hasWaterAbove || cellWaterLvl === WATER_LEVEL_FALLING) return 1.0;
            let sum = 0;
            let count = 0;
            for (let ix = cxOff - 1; ix <= cxOff; ix++) {
              for (let iz = czOff - 1; iz <= czOff; iz++) {
                const sx = lx + ix;
                const sz = lz + iz;
                const sAbove = getFast(sx, ly + 1, sz);
                if (sAbove === BLOCK_IDS.WATER || isWaterLoggedPlant(sAbove)) {
                  return 1.0;
                }
                const sLvl = getWaterLevelFast(sx, ly, sz);
                if (sLvl >= 0) {
                  if (sLvl === WATER_LEVEL_FALLING) return 1.0;
                  const hVal = getWaterSurfaceHeight(sLvl, false);
                  // Sources carry stronger weight so lakes/oceans stay flush at their shoreline
                  const w = sLvl === WATER_LEVEL_SOURCE ? 2 : 1;
                  sum += hVal * w;
                  count += w;
                }
              }
            }
            return count > 0 ? sum / count : getWaterSurfaceHeight(cellWaterLvl, false);
          };

          const topH00 = sampleWaterCornerTop(0, 0);
          const topH10 = sampleWaterCornerTop(1, 0);
          const topH11 = sampleWaterCornerTop(1, 1);
          const topH01 = sampleWaterCornerTop(0, 1);

          let depth = 1;
          for (let dy = 1; dy <= 7; dy++) {
            const belowId = getFast(lx, ly - dy, lz);
            if (belowId === BLOCK_IDS.WATER || isWaterLoggedPlant(belowId)) depth++;
            else break;
          }

          const touchN = isSolidFast(lx, ly, lz - 1);
          const touchS = isSolidFast(lx, ly, lz + 1);
          const touchE = isSolidFast(lx + 1, ly, lz);
          const touchW = isSolidFast(lx - 1, ly, lz);
          const hasSolidAbove = isSolidFast(lx, ly + 1, lz);
          const topFlushWithCeiling =
            topH00 >= 0.999 && topH10 >= 0.999 && topH11 >= 0.999 && topH01 >= 0.999;
          const waterGlow = blockLightToGlow(Math.max(getLightFast(lx, ly, lz), getLightFast(lx, ly + 1, lz)));
          const waterSky = Math.max(
            sampleSkyOccFast(lx, ly, lz),
            sampleSkyOccFast(lx, Math.min(CHUNK_HEIGHT - 1, ly + 1), lz)
          );

          for (const face of FACE_DIRS) {
            const nlx = lx + face.dir[0];
            const nly = ly + face.dir[1];
            const nlz = lz + face.dir[2];

            if (face.faceKind === 'side') {
              const neighborUnloaded =
                (nlx >= CHUNK_SIZE && !hasE) ||
                (nlx < 0 && !hasW) ||
                (nlz >= CHUNK_SIZE && !hasS) ||
                (nlz < 0 && !hasN);
              if (neighborUnloaded) continue;
            }

            const neighborId = getFast(nlx, nly, nlz);
            if (neighborId === BLOCK_IDS.WATER || isWaterLoggedPlant(neighborId)) continue;
            const neighborDef = BLOCKS[neighborId];
            if (neighborId !== BLOCK_IDS.AIR && neighborDef && !neighborDef.transparent) {
              // Water top sits at 0.16..0.88 below a solid block above -> keep top surface visible under bridges/tunnels!
              if (face.faceKind !== 'top' || topFlushWithCeiling) continue;
            }

            const vStart = wPos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const c = face.corners[ci];
              const fuv = face.uvs[ci];
              const cornerTop =
                c[0] === 0 ? (c[2] === 0 ? topH00 : topH01) : c[2] === 0 ? topH10 : topH11;
              const cy = c[1] > 0.5 ? cornerTop : 0.0;
              wPos.push(lx + c[0], ly + cy, lz + c[2]);
              wNorm.push(face.dir[0], face.dir[1], face.dir[2]);
              wUv.push(fuv[0], fuv[1]);
              wDepth.push(depth);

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
                foamVal = isFlowing
                  ? cornerTouchesSolid
                    ? 0.72
                    : 0.34
                  : cornerTouchesSolid
                  ? 1.0
                  : depth <= 1
                  ? 0.28
                  : 0.0;
                waveMask = cornerTouchesSolid || isFlowing || hasSolidAbove ? 0.0 : 1.0;
              } else if (face.faceKind === 'side') {
                if (cellWaterLvl === WATER_LEVEL_FALLING) {
                  foamVal = 0.48;
                } else if (c[1] > 0.5 && !hasWaterAbove) {
                  foamVal = isFlowing ? 0.38 : 0.25;
                }
              }
              wFoam.push(foamVal);
              wWaveMask.push(waveMask);
              wSky.push(waterSky);
              wBlockLight.push(waterGlow);
            }
            wIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          }
          continue;
        }

        const def = BLOCKS[bid];
        if (!def) continue;

        // 2. Cross-Billboard plants
        if (def.crossBillboard) {
          pushCrossPlant(bid, lx, ly, lz, wx, wz, 0);
          continue;
        }

        // 3. Inset 3D Cactus Column
        if (bid === BLOCK_IDS.CACTUS) {
          const cMin = CACTUS_INSET;
          const cMax = 1.0 - CACTUS_INSET;
          const sideRect = getTileUVRectFromLayout(TILE_INDEX.CACTUS_SIDE, atlasLayout);
          const sideRw = sideRect.u1 - sideRect.u0;
          const sideRh = sideRect.v1 - sideRect.v0;
          const topRect = getTileUVRectFromLayout(TILE_INDEX.CACTUS_TOP, atlasLayout);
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
            const cactusGlow = blockLightToGlow(Math.max(getLightFast(lx, ly, lz), getLightFast(nlx, nly, nlz)));
            const vStart = oPos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const c = cf.corners[ci];
              const uv = cf.uvs[ci];
              oPos.push(lx + c[0], ly + c[1], lz + c[2]);
              oNorm.push(cf.dir[0], cf.dir[1], cf.dir[2]);
              oUv.push(cf.rect.u0 + uv[0] * cf.rw, cf.rect.v0 + uv[1] * cf.rh);
              oAO.push(cf.shade);
              oSky.push(skyExposed);
              oBlockLight.push(cactusGlow);
              oTint.push(1.0, 1.0, 1.0);
              oSway.push(0.0);
              oSnowWeight.push(0.0);
              oUvRect.push(cf.rect.u0, cf.rect.v0, cf.rw, cf.rh);
            }
            oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          }
          continue;
        }

        // 4. 3D Standing / Wall-Mounted Torch
        if (bid === BLOCK_IDS.TORCH) {
          const facing = metaMap.get(`${wx},${ly},${wz}`)?.facing ?? 'UP';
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

          const rect = getTileUVRectFromLayout(TILE_INDEX.TORCH, atlasLayout);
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
                oBlockLight.push(1.0);
                oTint.push(tintRGB[0], tintRGB[1], tintRGB[2]);
                oSway.push(0.0);
                oSnowWeight.push(0.0);
                oUvRect.push(rect.u0, rect.v0, rw, rh);
              }
              oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            }
          };

          pushTorchPrism(bx0, by0, bz0, bx1, by1, bz1, 0.068, 0.04, 0.98, [1.22, 1.12, 0.96]);
          pushTorchPrism(bx1, by1 - 0.01, bz1, bx1, by1 + 0.11, bz1, 0.048, 0.02, 0.22, [1.65, 1.38, 0.92]);
          continue;
        }

        // 5. Variable-height Fractional Snow Layer
        if (bid === BLOCK_IDS.SNOW_LAYER) {
          const layers = getSnowLayersAt(wx, ly, wz);
          const topH = getSnowLayerHeight(layers);
          const rect = getTileUVRectFromLayout(TILE_INDEX.SNOW, atlasLayout);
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
                const nLayers = getSnowLayersAt(baseWx + nlx, nly, baseWz + nlz);
                if (nLayers >= layers) continue;
                botH = getSnowLayerHeight(nLayers);
              }
            }

            const skyExposed = face.faceKind === 'top' ? topSky : isSkyFast(nlx, nly, nlz) ? 1.0 : 0.36;
            const vStart = oPos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const c = face.corners[ci];
              const fuv = face.uvs[ci];
              const cy =
                face.faceKind === 'top' ? topH : face.faceKind === 'bottom' ? 0.0 : c[1] > 0.5 ? topH : botH;
              const uCoord = fuv[0];
              const vCoord = face.faceKind === 'side' ? (c[1] > 0.5 ? 1.0 - topH : 1.0 - botH) : fuv[1];

              oPos.push(lx + c[0], ly + cy, lz + c[2]);
              oNorm.push(face.dir[0], face.dir[1], face.dir[2]);
              oUv.push(rect.u0 + uCoord * rw, rect.v0 + vCoord * rh);

              let aoVal = 1.0;
              const sdx = c[0] === 0 ? -1 : 1;
              const sdz = c[2] === 0 ? -1 : 1;
              if (face.faceKind === 'top') {
                const aoY = layers >= SNOW_MAX_LAYERS ? ly + 1 : ly;
                const s1 = isOpaqueFast(lx + sdx, aoY, lz);
                const s2 = isOpaqueFast(lx, aoY, lz + sdz);
                const cr = isOpaqueFast(lx + sdx, aoY, lz + sdz);
                aoVal = vertexAO(s1, s2, cr);
              } else if (face.faceKind === 'side') {
                const sdy = c[1] === 0 ? -1 : 1;
                if (face.dir[0] !== 0) {
                  const s1 = isOpaqueFast(nlx, ly + sdy, lz);
                  const s2 = isOpaqueFast(nlx, ly, lz + sdz);
                  const cr = isOpaqueFast(nlx, ly + sdy, lz + sdz);
                  aoVal = vertexAO(s1, s2, cr);
                } else {
                  const s1 = isOpaqueFast(lx + sdx, ly, nlz);
                  const s2 = isOpaqueFast(lx, ly + sdy, nlz);
                  const cr = isOpaqueFast(lx + sdx, ly + sdy, nlz);
                  aoVal = vertexAO(s1, s2, cr);
                }
              }
              const combinedAO = clamp(aoVal * face.shade, 0.34, 1.0);
              cornerAOs[ci] = combinedAO;
              oAO.push(combinedAO);
              oSky.push(skyExposed);
              oBlockLight.push(
                face.faceKind === 'top'
                  ? blockLightToGlow(Math.max(getLightFast(lx, ly, lz), getLightFast(lx, ly + 1, lz)))
                  : sampleSmoothFaceBlockLight(lx, ly, lz, face.dir, c, 0)
              );
              oTint.push(1.0, 1.0, 1.0);
              oSway.push(0.0);
              oSnowWeight.push(0.0);
              oUvRect.push(rect.u0, rect.v0, rw, rh);
            }
            if (cornerAOs[0] + cornerAOs[2] > cornerAOs[1] + cornerAOs[3]) {
              oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            } else {
              oIdx.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
            }
          }
          // Render flowers / tall grass poking out through the snow layer so plants stay visible while partially covered
          const coveredPlantId = coveredPlantMap.get(`${wx},${ly},${wz}`);
          if (coveredPlantId !== undefined) {
            pushCrossPlant(coveredPlantId, lx, ly, lz, wx, wz, topH);
          }
          continue;
        }

        // 6. Custom 3D Building Blocks (Stalactites, Doors, Fences, Gates, Ladders, Slabs, Stairs)
        const pushSubBox = (
          useCutout: boolean,
          x0: number,
          y0: number,
          z0: number,
          x1: number,
          y1: number,
          z1: number,
          tileTop: number,
          tileSide: number,
          tileBottom: number,
          fullUv = false,
          skipDir?: [number, number, number],
          tintRgb?: [number, number, number]
        ) => {
          const pArr = useCutout ? cPos : oPos;
          const nArr = useCutout ? cNorm : oNorm;
          const uArr = useCutout ? cUv : oUv;
          const aArr = useCutout ? cAO : oAO;
          const sArr = useCutout ? cSky : oSky;
          const lArr = useCutout ? cBlockLight : oBlockLight;
          const tArr = useCutout ? cTint : oTint;
          const swArr = useCutout ? cSway : oSway;
          const snArr = useCutout ? cSnowWeight : oSnowWeight;
          const rArr = useCutout ? cUvRect : oUvRect;
          const iArr = useCutout ? cIdx : oIdx;

          const subFaces: Array<{
            dir: [number, number, number];
            corners: [number, number, number][];
            uvs: [number, number][];
            tile: number;
            shade: number;
          }> = [
            {
              dir: [0, 1, 0],
              corners: [
                [x0, y1, z1],
                [x1, y1, z1],
                [x1, y1, z0],
                [x0, y1, z0],
              ],
              uvs: fullUv
                ? [[0, 0], [1, 0], [1, 1], [0, 1]]
                : [[x0, 1 - z1], [x1, 1 - z1], [x1, 1 - z0], [x0, 1 - z0]],
              tile: tileTop,
              shade: 1.0,
            },
            {
              dir: [0, -1, 0],
              corners: [
                [x0, y0, z0],
                [x1, y0, z0],
                [x1, y0, z1],
                [x0, y0, z1],
              ],
              uvs: fullUv
                ? [[0, 0], [1, 0], [1, 1], [0, 1]]
                : [[x0, z0], [x1, z0], [x1, z1], [x0, z1]],
              tile: tileBottom,
              shade: 0.56,
            },
            {
              dir: [1, 0, 0],
              corners: [
                [x1, y0, z1],
                [x1, y0, z0],
                [x1, y1, z0],
                [x1, y1, z1],
              ],
              uvs: fullUv
                ? [[0, 1], [1, 1], [1, 0], [0, 0]]
                : [[1 - z1, 1 - y0], [1 - z0, 1 - y0], [1 - z0, 1 - y1], [1 - z1, 1 - y1]],
              tile: tileSide,
              shade: 0.84,
            },
            {
              dir: [-1, 0, 0],
              corners: [
                [x0, y0, z0],
                [x0, y0, z1],
                [x0, y1, z1],
                [x0, y1, z0],
              ],
              uvs: fullUv
                ? [[0, 1], [1, 1], [1, 0], [0, 0]]
                : [[z0, 1 - y0], [z1, 1 - y0], [z1, 1 - y1], [z0, 1 - y1]],
              tile: tileSide,
              shade: 0.84,
            },
            {
              dir: [0, 0, 1],
              corners: [
                [x0, y0, z1],
                [x1, y0, z1],
                [x1, y1, z1],
                [x0, y1, z1],
              ],
              uvs: fullUv
                ? [[0, 1], [1, 1], [1, 0], [0, 0]]
                : [[x0, 1 - y0], [x1, 1 - y0], [x1, 1 - y1], [x0, 1 - y1]],
              tile: tileSide,
              shade: 0.74,
            },
            {
              dir: [0, 0, -1],
              corners: [
                [x1, y0, z0],
                [x0, y0, z0],
                [x0, y1, z0],
                [x1, y1, z0],
              ],
              uvs: fullUv
                ? [[0, 1], [1, 1], [1, 0], [0, 0]]
                : [[1 - x1, 1 - y0], [1 - x0, 1 - y0], [1 - x0, 1 - y1], [1 - x1, 1 - y1]],
              tile: tileSide,
              shade: 0.74,
            },
          ];

          const cellLight = blockLightToGlow(
            Math.max(
              getLightFast(lx, ly, lz),
              getLightFast(lx, ly + 1, lz),
              getLightFast(lx + 1, ly, lz),
              getLightFast(lx - 1, ly, lz),
              getLightFast(lx, ly, lz + 1),
              getLightFast(lx, ly, lz - 1)
            )
          );
          const cellSky = Math.max(sampleSkyOccFast(lx, ly, lz), sampleSkyOccFast(lx, ly + 1, lz));

          for (const f of subFaces) {
            if (skipDir && f.dir[0] === skipDir[0] && f.dir[1] === skipDir[1] && f.dir[2] === skipDir[2]) {
              continue;
            }
            const rect = getTileUVRectFromLayout(f.tile, atlasLayout);
            const rw = rect.u1 - rect.u0;
            const rh = rect.v1 - rect.v0;
            const vStart = pArr.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const c = f.corners[ci];
              const uv = f.uvs[ci];
              pArr.push(lx + c[0], ly + c[1], lz + c[2]);
              nArr.push(f.dir[0], f.dir[1], f.dir[2]);
              uArr.push(rect.u0 + clamp(uv[0], 0, 1) * rw, rect.v0 + clamp(uv[1], 0, 1) * rh);
              aArr.push(f.shade);
              sArr.push(cellSky);
              lArr.push(cellLight);
              if (tintRgb) {
                tArr.push(tintRgb[0], tintRgb[1], tintRgb[2]);
              } else {
                tArr.push(1.0, 1.0, 1.0);
              }
              swArr.push(0.0);
              snArr.push(0.0);
              rArr.push(rect.u0, rect.v0, rw, rh);
            }
            iArr.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          }
        };

        // 6a. Cave Dripstone Stalactite / Stalagmite (auto ceiling-hung or floor-standing taper)
        if (bid === BLOCK_IDS.STALACTITE) {
          const aboveId = getFast(lx, ly + 1, lz);
          const belowId = getFast(lx, ly - 1, lz);
          let anchoredCeiling = false;
          for (let dy = 1; dy <= 4; dy++) {
            const upId = getFast(lx, ly + dy, lz);
            if (upId === BLOCK_IDS.STALACTITE) continue;
            anchoredCeiling = isOpaqueFast(lx, ly + dy, lz);
            break;
          }
          let anchoredFloor = false;
          for (let dy = 1; dy <= 4; dy++) {
            const dnId = getFast(lx, ly - dy, lz);
            if (dnId === BLOCK_IDS.STALACTITE) continue;
            anchoredFloor = isOpaqueFast(lx, ly - dy, lz);
            break;
          }
          const hanging = anchoredCeiling || !anchoredFloor;
          const isTip = hanging ? belowId !== BLOCK_IDS.STALACTITE : aboveId !== BLOCK_IDS.STALACTITE;
          const isBase = hanging ? isOpaqueFast(lx, ly + 1, lz) : isOpaqueFast(lx, ly - 1, lz);

          if (hanging) {
            const topHalf = isBase ? 0.34 : 0.24;
            const midHalf = isTip ? 0.16 : 0.20;
            const botHalf = isTip ? 0.07 : 0.16;
            pushSubBox(false, 0.5 - topHalf, 0.62, 0.5 - topHalf, 0.5 + topHalf, 1.0, 0.5 + topHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
            pushSubBox(false, 0.5 - midHalf, 0.28, 0.5 - midHalf, 0.5 + midHalf, 0.62, 0.5 + midHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
            pushSubBox(false, 0.5 - botHalf, isTip ? 0.04 : 0.0, 0.5 - botHalf, 0.5 + botHalf, 0.28, 0.5 + botHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
          } else {
            const botHalf = isBase ? 0.34 : 0.24;
            const midHalf = isTip ? 0.16 : 0.20;
            const topHalf = isTip ? 0.07 : 0.16;
            pushSubBox(false, 0.5 - botHalf, 0.0, 0.5 - botHalf, 0.5 + botHalf, 0.38, 0.5 + botHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
            pushSubBox(false, 0.5 - midHalf, 0.38, 0.5 - midHalf, 0.5 + midHalf, 0.72, 0.5 + midHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
            pushSubBox(false, 0.5 - topHalf, 0.72, 0.5 - topHalf, 0.5 + topHalf, isTip ? 0.96 : 1.0, 0.5 + topHalf, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE, TILE_INDEX.STALACTITE);
          }
          continue;
        }

        // 6b. 2-Block Wooden Door (opaque lower half, windowed cutout upper half, swings 90 deg on open)
        if (bid === BLOCK_IDS.WOODEN_DOOR) {
          const meta = metaMap.get(`${wx},${ly},${wz}`);
          const facing = meta?.facing ?? 'S';
          const open = Boolean(meta?.open);
          const isTop = meta?.half === 'top' || getFast(lx, ly - 1, lz) === BLOCK_IDS.WOODEN_DOOR;
          const tile = isTop ? TILE_INDEX.DOOR_TOP : TILE_INDEX.DOOR_BOTTOM;
          const edge: 'N' | 'S' | 'E' | 'W' = !open
            ? facing === 'N' || facing === 'S' || facing === 'E' || facing === 'W'
              ? facing
              : 'S'
            : facing === 'S'
            ? 'W'
            : facing === 'N'
            ? 'E'
            : facing === 'E'
            ? 'S'
            : 'N';
          const [x0, z0, x1, z1] =
            edge === 'S'
              ? [0, 0.84, 1, 1]
              : edge === 'N'
              ? [0, 0, 1, 0.16]
              : edge === 'E'
              ? [0.84, 0, 1, 1]
              : [0, 0, 0.16, 1];
          pushSubBox(isTop, x0, 0, z0, x1, 1, z1, TILE_INDEX.PLANKS, tile, TILE_INDEX.PLANKS, true);
          continue;
        }

        // 6c. Auto-connecting Wooden Fence
        if (bid === BLOCK_IDS.WOODEN_FENCE) {
          const connectsTo = (id: BlockId): boolean =>
            id === BLOCK_IDS.WOODEN_FENCE ||
            id === BLOCK_IDS.FENCE_GATE ||
            (id !== BLOCK_IDS.AIR && id !== BLOCK_IDS.WATER && !(BLOCKS[id]?.transparent ?? true));
          // Central post
          pushSubBox(false, 0.375, 0, 0.375, 0.625, 1.0, 0.625, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
          if (connectsTo(getFast(lx + 1, ly, lz))) {
            pushSubBox(false, 0.625, 0.72, 0.4375, 1.0, 0.90, 0.5625, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.625, 0.32, 0.4375, 1.0, 0.50, 0.5625, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
          }
          if (connectsTo(getFast(lx - 1, ly, lz))) {
            pushSubBox(false, 0.0, 0.72, 0.4375, 0.375, 0.90, 0.5625, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.0, 0.32, 0.4375, 0.375, 0.50, 0.5625, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
          }
          if (connectsTo(getFast(lx, ly, lz + 1))) {
            pushSubBox(false, 0.4375, 0.72, 0.625, 0.5625, 0.90, 1.0, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.4375, 0.32, 0.625, 0.5625, 0.50, 1.0, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
          }
          if (connectsTo(getFast(lx, ly, lz - 1))) {
            pushSubBox(false, 0.4375, 0.72, 0.0, 0.5625, 0.90, 0.375, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.4375, 0.32, 0.0, 0.5625, 0.50, 0.375, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
          }
          continue;
        }

        // 6d. Hinged Fence Gate (double swinging gate leaves)
        if (bid === BLOCK_IDS.FENCE_GATE) {
          const meta = metaMap.get(`${wx},${ly},${wz}`);
          const facing = meta?.facing ?? 'S';
          const open = Boolean(meta?.open);
          const alongZ = facing === 'E' || facing === 'W';
          if (alongZ) {
            // Side posts at z=0 and z=1
            pushSubBox(false, 0.42, 0.0, 0.0, 0.58, 1.0, 0.14, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.42, 0.0, 0.86, 0.58, 1.0, 1.0, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            if (!open) {
              pushSubBox(false, 0.44, 0.70, 0.14, 0.56, 0.92, 0.86, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, 0.44, 0.28, 0.14, 0.56, 0.50, 0.86, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, 0.43, 0.28, 0.44, 0.57, 0.92, 0.56, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            } else {
              // Swung open leaves
              const dir = facing === 'E' ? 1 : -1;
              const gx0 = dir > 0 ? 0.52 : 0.06;
              const gx1 = dir > 0 ? 0.94 : 0.48;
              pushSubBox(false, gx0, 0.28, 0.02, gx1, 0.90, 0.14, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, gx0, 0.28, 0.86, gx1, 0.90, 0.98, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          } else {
            // Side posts at x=0 and x=1
            pushSubBox(false, 0.0, 0.0, 0.42, 0.14, 1.0, 0.58, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.86, 0.0, 0.42, 1.0, 1.0, 0.58, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            if (!open) {
              pushSubBox(false, 0.14, 0.70, 0.44, 0.86, 0.92, 0.56, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, 0.14, 0.28, 0.44, 0.86, 0.50, 0.56, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, 0.44, 0.28, 0.43, 0.56, 0.92, 0.57, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            } else {
              const dir = facing === 'S' ? 1 : -1;
              const gz0 = dir > 0 ? 0.52 : 0.06;
              const gz1 = dir > 0 ? 0.94 : 0.48;
              pushSubBox(false, 0.02, 0.28, gz0, 0.14, 0.90, gz1, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
              pushSubBox(false, 0.86, 0.28, gz0, 0.98, 0.90, gz1, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          }
          continue;
        }

        // 6e. 3D Wall-Mounted Wooden Ladder (two rails + 4 rungs)
        if (bid === BLOCK_IDS.LADDER) {
          const facing = metaMap.get(`${wx},${ly},${wz}`)?.facing ?? 'S';
          // Facing points AWAY from the supporting wall (matching torch wall facing convention!)
          if (facing === 'E') {
            // Attached to west wall (x = 0..0.10)
            pushSubBox(false, 0.01, 0, 0.10, 0.10, 1, 0.22, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.01, 0, 0.78, 0.10, 1, 0.90, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            for (const ry of [0.10, 0.35, 0.60, 0.85]) {
              pushSubBox(false, 0.02, ry, 0.22, 0.11, ry + 0.08, 0.78, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          } else if (facing === 'W') {
            // Attached to east wall (x = 0.90..0.99)
            pushSubBox(false, 0.90, 0, 0.10, 0.99, 1, 0.22, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.90, 0, 0.78, 0.99, 1, 0.90, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            for (const ry of [0.10, 0.35, 0.60, 0.85]) {
              pushSubBox(false, 0.89, ry, 0.22, 0.98, ry + 0.08, 0.78, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          } else if (facing === 'S') {
            // Attached to north wall (z = 0..0.10)
            pushSubBox(false, 0.10, 0, 0.01, 0.22, 1, 0.10, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.78, 0, 0.01, 0.90, 1, 0.10, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            for (const ry of [0.10, 0.35, 0.60, 0.85]) {
              pushSubBox(false, 0.22, ry, 0.02, 0.78, ry + 0.08, 0.11, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          } else {
            // Facing 'N' -> attached to south wall (z = 0.90..0.99)
            pushSubBox(false, 0.10, 0, 0.90, 0.22, 1, 0.99, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            pushSubBox(false, 0.78, 0, 0.90, 0.90, 1, 0.99, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            for (const ry of [0.10, 0.35, 0.60, 0.85]) {
              pushSubBox(false, 0.22, ry, 0.89, 0.78, ry + 0.08, 0.98, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS, TILE_INDEX.PLANKS);
            }
          }
          continue;
        }

        // 6f. Half-Slabs (Bottom, Top, or Stacked Double Slab)
        if (isSlabBlock(bid)) {
          const half = metaMap.get(`${wx},${ly},${wz}`)?.half ?? 'bottom';
          const y0 = half === 'top' ? 0.5 : 0.0;
          const y1 = half === 'bottom' ? 0.5 : 1.0;
          pushSubBox(false, 0, y0, 0, 1, y1, 1, def.tileTop, def.tileSide, def.tileBottom);
          continue;
        }

        // 6g. Directional 2-Step Stairs (with automatic inner & outer 90° corner connections)
        if (isStairBlock(bid)) {
          const facing = normalizeCardinalFacing(metaMap.get(`${wx},${ly},${wz}`)?.facing, 'N');
          // Bottom full slab
          pushSubBox(false, 0, 0, 0, 1, 0.5, 1, def.tileTop, def.tileSide, def.tileBottom);
          // Resolve connected upper step sub-box(es) (straight, outer corner, or inner L-corner)
          const getNeighborStairFacing = (dx: number, dz: number): CardinalFacing | null => {
            const nbId = getFast(lx + dx, ly, lz + dz);
            if (!isStairBlock(nbId)) return null;
            return normalizeCardinalFacing(metaMap.get(`${wx + dx},${ly},${wz + dz}`)?.facing, 'N');
          };
          const { boxes: upperBoxes } = resolveConnectedStairUpperBoxes(facing, getNeighborStairFacing);
          for (const [bx0, by0, bz0, bx1, by1, bz1] of upperBoxes) {
            pushSubBox(false, bx0, by0, bz0, bx1, by1, bz1, def.tileTop, def.tileSide, def.tileBottom);
          }
          continue;
        }

        // 6h. Seamless Merged Double Storage Chest (2-block wide, single centered latch, no inner seam)
        if (bid === BLOCK_IDS.STORAGE_CHEST) {
          const cMeta = metaMap.get(`${wx},${ly},${wz}`);
          if (cMeta?.chestHalf === 'left' || cMeta?.chestHalf === 'right') {
            const chestFacing = normalizeCardinalFacing(cMeta.facing, 'S');
            const [pdx, pdz] = getDoubleChestPartnerOffset(chestFacing, cMeta.chestHalf);
            if (getFast(lx + pdx, ly, lz + pdz) === BLOCK_IDS.STORAGE_CHEST) {
              const cellLight = blockLightToGlow(
                Math.max(
                  getLightFast(lx, ly, lz),
                  getLightFast(lx, ly + 1, lz),
                  getLightFast(lx + 1, ly, lz),
                  getLightFast(lx - 1, ly, lz),
                  getLightFast(lx, ly, lz + 1),
                  getLightFast(lx, ly, lz - 1)
                )
              );
              const cellSky = Math.max(sampleSkyOccFast(lx, ly, lz), sampleSkyOccFast(lx, ly + 1, lz));
              const inset = 0.025;
              const topY = 0.96;
              const x0 = pdx === -1 ? 0.0 : inset;
              const x1 = pdx === 1 ? 1.0 : 1.0 - inset;
              const z0 = pdz === -1 ? 0.0 : inset;
              const z1 = pdz === 1 ? 1.0 : 1.0 - inset;

              // Each face carries its local U and V world-axis vectors so UV half-splitting works for all 4 facings
              const chestFaces: Array<{
                dir: [number, number, number];
                uAxis: [number, number];
                vAxis: [number, number];
                corners: [number, number, number][];
                uvs: [number, number][];
                tile: number;
                shade: number;
              }> = [
                {
                  dir: [0, 1, 0],
                  uAxis: [1, 0],
                  vAxis: [0, -1],
                  corners: [[x0, topY, z1], [x1, topY, z1], [x1, topY, z0], [x0, topY, z0]],
                  uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
                  tile: TILE_INDEX.STORAGE_CHEST_TOP,
                  shade: 1.0,
                },
                {
                  dir: [0, -1, 0],
                  uAxis: [1, 0],
                  vAxis: [0, 1],
                  corners: [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]],
                  uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
                  tile: TILE_INDEX.STORAGE_CHEST_TOP,
                  shade: 0.56,
                },
                {
                  dir: [1, 0, 0],
                  uAxis: [0, -1],
                  vAxis: [0, 0],
                  corners: [[x1, 0, z1], [x1, 0, z0], [x1, topY, z0], [x1, topY, z1]],
                  uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
                  tile: chestFacing === 'E' ? TILE_INDEX.STORAGE_CHEST_FRONT : TILE_INDEX.STORAGE_CHEST_SIDE,
                  shade: 0.84,
                },
                {
                  dir: [-1, 0, 0],
                  uAxis: [0, 1],
                  vAxis: [0, 0],
                  corners: [[x0, 0, z0], [x0, 0, z1], [x0, topY, z1], [x0, topY, z0]],
                  uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
                  tile: chestFacing === 'W' ? TILE_INDEX.STORAGE_CHEST_FRONT : TILE_INDEX.STORAGE_CHEST_SIDE,
                  shade: 0.84,
                },
                {
                  dir: [0, 0, 1],
                  uAxis: [1, 0],
                  vAxis: [0, 0],
                  corners: [[x0, 0, z1], [x1, 0, z1], [x1, topY, z1], [x0, topY, z1]],
                  uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
                  tile: chestFacing === 'S' ? TILE_INDEX.STORAGE_CHEST_FRONT : TILE_INDEX.STORAGE_CHEST_SIDE,
                  shade: 0.74,
                },
                {
                  dir: [0, 0, -1],
                  uAxis: [-1, 0],
                  vAxis: [0, 0],
                  corners: [[x1, 0, z0], [x0, 0, z0], [x0, topY, z0], [x1, topY, z0]],
                  uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
                  tile: chestFacing === 'N' ? TILE_INDEX.STORAGE_CHEST_FRONT : TILE_INDEX.STORAGE_CHEST_SIDE,
                  shade: 0.74,
                },
              ];

              for (const f of chestFaces) {
                // Skip the shared internal wall between left & right halves
                if (f.dir[0] === pdx && f.dir[1] === 0 && f.dir[2] === pdz) continue;
                const rect = getTileUVRectFromLayout(f.tile, atlasLayout);
                const rw = rect.u1 - rect.u0;
                const rh = rect.v1 - rect.v0;
                const uDot = f.uAxis[0] * pdx + f.uAxis[1] * pdz;
                const vDot = f.vAxis[0] * pdx + f.vAxis[1] * pdz;
                const vStart = oPos.length / 3;
                for (let ci = 0; ci < 4; ci++) {
                  const c = f.corners[ci];
                  let lu = f.uvs[ci][0];
                  let lv = f.uvs[ci][1];
                  if (uDot > 0) lu = lu * 0.5;
                  else if (uDot < 0) lu = 0.5 + lu * 0.5;
                  if (vDot > 0) lv = lv * 0.5;
                  else if (vDot < 0) lv = 0.5 + lv * 0.5;
                  oPos.push(lx + c[0], ly + c[1], lz + c[2]);
                  oNorm.push(f.dir[0], f.dir[1], f.dir[2]);
                  oUv.push(rect.u0 + lu * rw, rect.v0 + lv * rh);
                  oAO.push(f.shade);
                  oSky.push(cellSky);
                  oBlockLight.push(cellLight);
                  oTint.push(1.0, 1.0, 1.0);
                  oSway.push(0.0);
                  oSnowWeight.push(0.0);
                  oUvRect.push(rect.u0, rect.v0, rw, rh);
                }
                oIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
              }
              continue;
            }
          }
        }

        // 6i. 2-Block Bed (oak legs, frame & crimson wool / pillow mattress)
        if (bid === BLOCK_IDS.BED) {
          const bMeta = metaMap.get(`${wx},${ly},${wz}`);
          const bedFacing = normalizeCardinalFacing(bMeta?.facing, 'N');
          const bedPart: 'head' | 'foot' = bMeta?.bedPart ?? 'foot';
          const [pdx, pdz] = getBedPartnerOffset(bedFacing, bedPart);

          // Local bed-frame coordinate mapper:
          // a in [0, 1] points along bedFacing (foot -> head), w in [0, 1] spans bed width
          const hasPartner = getFast(lx + pdx, ly, lz + pdz) === BLOCK_IDS.BED;
          const seamSkip: [number, number, number] | undefined = hasPartner ? [pdx, 0, pdz] : undefined;

          const pushBedPart = (
            a0: number,
            y0: number,
            w0: number,
            a1: number,
            y1: number,
            w1: number,
            tileTop: number,
            tileSide: number,
            tileBottom: number,
            skipSeam = false
          ) => {
            let bx0: number, bx1: number, bz0: number, bz1: number;
            if (bedFacing === 'E') {
              bx0 = a0; bx1 = a1; bz0 = w0; bz1 = w1;
            } else if (bedFacing === 'W') {
              bx0 = 1 - a1; bx1 = 1 - a0; bz0 = 1 - w1; bz1 = 1 - w0;
            } else if (bedFacing === 'S') {
              bx0 = 1 - w1; bx1 = 1 - w0; bz0 = a0; bz1 = a1;
            } else {
              // 'N'
              bx0 = w0; bx1 = w1; bz0 = 1 - a1; bz1 = 1 - a0;
            }
            pushSubBox(
              false,
              bx0,
              y0,
              bz0,
              bx1,
              y1,
              bz1,
              tileTop,
              tileSide,
              tileBottom,
              false,
              skipSeam ? seamSkip : undefined
            );
          };

          const wood = TILE_INDEX.BED_END;
          const linen = TILE_INDEX.BED_TOP_HEAD;
          const quilt = TILE_INDEX.BED_TOP_FOOT;

          if (bedPart === 'foot') {
            // 2 sturdy oak corner legs at the outer foot end (a = 0.04..0.18)
            pushBedPart(0.04, 0.0, 0.05, 0.18, 0.18, 0.19, wood, wood, wood);
            pushBedPart(0.04, 0.0, 0.81, 0.18, 0.18, 0.95, wood, wood, wood);

            // Unified oak bed frame rail (seamlessly meets head half at a = 1.0)
            pushBedPart(0.04, 0.18, 0.05, 1.0, 0.32, 0.95, wood, wood, wood, true);

            // Sculpted low oak footboard + subtle corner posts
            pushBedPart(0.03, 0.18, 0.05, 0.11, 0.50, 0.95, wood, wood, wood);
            pushBedPart(0.02, 0.18, 0.04, 0.13, 0.57, 0.16, wood, wood, wood);
            pushBedPart(0.02, 0.18, 0.84, 0.13, 0.57, 0.96, wood, wood, wood);

            // White cotton mattress edge peeking cleanly beneath the crimson duvet
            pushBedPart(0.11, 0.32, 0.065, 1.0, 0.40, 0.935, linen, linen, linen, true);

            // Plush quilted crimson duvet draped over the entire foot half
            pushBedPart(0.11, 0.39, 0.045, 1.0, 0.555, 0.955, quilt, quilt, quilt, true);
          } else {
            // 2 sturdy oak corner legs at the outer head end (a = 0.82..0.96)
            pushBedPart(0.82, 0.0, 0.05, 0.96, 0.18, 0.19, wood, wood, wood);
            pushBedPart(0.82, 0.0, 0.81, 0.96, 0.18, 0.95, wood, wood, wood);

            // Unified oak bed frame rail (seamlessly meets foot half at a = 0.0)
            pushBedPart(0.0, 0.18, 0.05, 0.96, 0.32, 0.95, wood, wood, wood, true);

            // Tall sculpted oak headboard + taller corner posts
            pushBedPart(0.88, 0.18, 0.05, 0.97, 0.74, 0.95, wood, wood, wood);
            pushBedPart(0.86, 0.18, 0.04, 0.98, 0.82, 0.16, wood, wood, wood);
            pushBedPart(0.86, 0.18, 0.84, 0.98, 0.82, 0.96, wood, wood, wood);

            // Full plush white cotton mattress on head half
            pushBedPart(0.0, 0.32, 0.065, 0.88, 0.515, 0.935, linen, linen, linen, true);

            // Seamless continuation of quilted crimson duvet across center joint
            pushBedPart(0.0, 0.39, 0.045, 0.28, 0.555, 0.955, quilt, quilt, quilt, true);

            // Crisp folded-back white sheet cuff bordering the crimson duvet
            pushBedPart(0.28, 0.45, 0.05, 0.40, 0.565, 0.95, linen, linen, linen);

            // Plump raised 2-tier 3D white pillow resting snugly against the headboard
            pushBedPart(0.49, 0.515, 0.13, 0.85, 0.625, 0.87, linen, linen, linen);
            pushBedPart(0.54, 0.625, 0.19, 0.80, 0.665, 0.81, linen, linen, linen);
          }
          continue;
        }

        // 6j. Floating Swamp Lily Pad (flat cutout pad hugging water surface)
        if (bid === BLOCK_IDS.LILY_PAD) {
          const rect = getTileUVRectFromLayout(TILE_INDEX.LILY_PAD, atlasLayout);
          const rw = rect.u1 - rect.u0;
          const rh = rect.v1 - rect.v0;
          const skyExposed = isSkyFast(lx, ly, lz) ? 1.0 : sampleSkyOccFast(lx, ly, lz);
          const glow = blockLightToGlow(getLightFast(lx, ly, lz));
          const rot = Math.floor(hash2D(wx, wz, seed + 4441) * 4) & 3;
          const baseUvs: [number, number][] = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ];
          const py = ly + 0.028;
          const pts: [number, number, number][] = [
            [lx + 0.03, py, lz + 0.97],
            [lx + 0.97, py, lz + 0.97],
            [lx + 0.97, py, lz + 0.03],
            [lx + 0.03, py, lz + 0.03],
          ];
          const vStart = cPos.length / 3;
          for (let ci = 0; ci < 4; ci++) {
            const p = pts[ci];
            const uv = baseUvs[(ci + rot) & 3];
            cPos.push(p[0], p[1], p[2]);
            cNorm.push(0, 1, 0);
            cUv.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);
            cAO.push(0.98);
            cSky.push(skyExposed);
            cBlockLight.push(glow);
            cTint.push(1.0, 1.0, 1.0);
            cSway.push(0.0);
            cSnowWeight.push(0.0);
            cUvRect.push(rect.u0, rect.v0, rw, rh);
          }
          cIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          continue;
        }

        // 6k. Hanging Swamp Vines (cutout curtain clinging to adjacent wall or hanging from canopy)
        if (bid === BLOCK_IDS.VINE) {
          const rect = getTileUVRectFromLayout(TILE_INDEX.VINE, atlasLayout);
          const rw = rect.u1 - rect.u0;
          const rh = rect.v1 - rect.v0;
          const skyExposed = sampleSkyOccFast(lx, ly, lz);
          const glow = blockLightToGlow(getLightFast(lx, ly, lz));
          const vineSway = isSkyFast(lx, ly, lz) ? 0.32 : 0.08;
          const pushVineQuad = (corners: [number, number, number][], nx: number, nz: number) => {
            const vStart = cPos.length / 3;
            const uvs: [number, number][] = [[0, 1], [1, 1], [1, 0], [0, 0]];
            for (let ci = 0; ci < 4; ci++) {
              const p = corners[ci];
              const uv = uvs[ci];
              cPos.push(lx + p[0], ly + p[1], lz + p[2]);
              cNorm.push(nx, 0.25, nz);
              cUv.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);
              cAO.push(0.88);
              cSky.push(skyExposed);
              cBlockLight.push(glow);
              cTint.push(0.95, 1.0, 0.92);
              cSway.push(p[1] < 0.5 ? vineSway : vineSway * 0.35);
              cSnowWeight.push(0.0);
              cUvRect.push(rect.u0, rect.v0, rw, rh);
            }
            cIdx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          };
          let placed = false;
          if (isSolidFast(lx, ly, lz - 1)) {
            pushVineQuad([[0, 0, 0.06], [1, 0, 0.06], [1, 1, 0.06], [0, 1, 0.06]], 0, 1);
            placed = true;
          }
          if (isSolidFast(lx, ly, lz + 1)) {
            pushVineQuad([[1, 0, 0.94], [0, 0, 0.94], [0, 1, 0.94], [1, 1, 0.94]], 0, -1);
            placed = true;
          }
          if (isSolidFast(lx - 1, ly, lz)) {
            pushVineQuad([[0.06, 0, 1], [0.06, 0, 0], [0.06, 1, 0], [0.06, 1, 1]], 1, 0);
            placed = true;
          }
          if (isSolidFast(lx + 1, ly, lz)) {
            pushVineQuad([[0.94, 0, 0], [0.94, 0, 1], [0.94, 1, 1], [0.94, 1, 0]], -1, 0);
            placed = true;
          }
          if (!placed) {
            // Free-hanging canopy vine curtain
            pushVineQuad([[0.15, 0, 0.5], [0.85, 0, 0.5], [0.85, 1, 0.5], [0.15, 1, 0.5]], 0, 1);
            pushVineQuad([[0.5, 0, 0.15], [0.5, 0, 0.85], [0.5, 1, 0.85], [0.5, 1, 0.15]], 1, 0);
          }
          continue;
        }

        // 7. Standard Solid, Cutout Leaf & Clear Glass Cubes
        const isAnyLeaves = isLeavesBlock(bid);
        const isCutout = isAnyLeaves || bid === BLOCK_IDS.GLASS;
        const posArr = isCutout ? cPos : oPos;
        const normArr = isCutout ? cNorm : oNorm;
        const uvArr = isCutout ? cUv : oUv;
        const aoArr = isCutout ? cAO : oAO;
        const skyArr = isCutout ? cSky : oSky;
        const lightArr = isCutout ? cBlockLight : oBlockLight;
        const tintArr = isCutout ? cTint : oTint;
        const swayArr = isCutout ? cSway : oSway;
        const snowWeightArr = isCutout ? cSnowWeight : oSnowWeight;
        const rectArr = isCutout ? cUvRect : oUvRect;
        const idxArr = isCutout ? cIdx : oIdx;
        const blockMetaEntry = bid === BLOCK_IDS.FURNACE ? metaMap.get(`${wx},${ly},${wz}`) : undefined;
        const selfEmit = getBlockLightEmission(bid, Boolean(blockMetaEntry?.lit));

        for (const face of FACE_DIRS) {
          const nlx = lx + face.dir[0];
          const nly = ly + face.dir[1];
          const nlz = lz + face.dir[2];

          const neighborId = getFast(nlx, nly, nlz);
          const neighborTransparent = neighborId === BLOCK_IDS.AIR || (BLOCKS[neighborId]?.transparent ?? false);
          if (!neighborTransparent) continue;
          if (bid === BLOCK_IDS.GLASS && neighborId === BLOCK_IDS.GLASS) {
            continue;
          }
          if (isAnyLeaves && isLeavesBlock(neighborId) && (face.dir[1] < 0 || hash3D(wx, ly, wz, 7) > 0.35)) {
            continue;
          }

          let tileIdx =
            face.faceKind === 'top'
              ? def.tileTop
              : face.faceKind === 'bottom'
              ? def.tileBottom
              : def.tileSide;
          if (face.faceKind === 'side' && def.tileFront !== undefined) {
            const meta = metaMap.get(`${wx},${ly},${wz}`);
            const frontDir = meta?.facing ?? 'S';
            if (face.cardinal === frontDir) {
              tileIdx = meta?.lit && def.tileFrontLit !== undefined ? def.tileFrontLit : def.tileFront;
            }
          }
          const rect = getTileUVRectFromLayout(tileIdx, atlasLayout);
          const rw = rect.u1 - rect.u0;
          const rh = rect.v1 - rect.v0;

          const skyExposed = bid === BLOCK_IDS.RUIN_LANTERN ? 1.0 : sampleSkyOccFast(nlx, nly, nlz);
          const useTint = (def.tintTop && face.faceKind === 'top') || bid === BLOCK_IDS.LEAVES;
          const tint: [number, number, number] = useTint ? sampleGrassTint(wx, wz, ly) : [1.0, 1.0, 1.0];

          const vStart = posArr.length / 3;

          for (let ci = 0; ci < 4; ci++) {
            const c = face.corners[ci];
            const uv = face.uvs[ci];
            posArr.push(lx + c[0], ly + c[1], lz + c[2]);
            normArr.push(face.dir[0], face.dir[1], face.dir[2]);
            uvArr.push(rect.u0 + uv[0] * rw, rect.v0 + uv[1] * rh);

            let aoVal = 1.0;
            if (!isCutout && bid !== BLOCK_IDS.RUIN_LANTERN) {
              const sdx = c[0] === 0 ? -1 : 1;
              const sdy = c[1] === 0 ? -1 : 1;
              const sdz = c[2] === 0 ? -1 : 1;
              if (face.dir[1] !== 0) {
                const s1 = isOpaqueFast(lx + sdx, nly, lz);
                const s2 = isOpaqueFast(lx, nly, lz + sdz);
                const cr = isOpaqueFast(lx + sdx, nly, lz + sdz);
                aoVal = vertexAO(s1, s2, cr);
              } else if (face.dir[0] !== 0) {
                const s1 = isOpaqueFast(nlx, ly + sdy, lz);
                const s2 = isOpaqueFast(nlx, ly, lz + sdz);
                const cr = isOpaqueFast(nlx, ly + sdy, lz + sdz);
                aoVal = vertexAO(s1, s2, cr);
              } else {
                const s1 = isOpaqueFast(lx + sdx, ly, nlz);
                const s2 = isOpaqueFast(lx, ly + sdy, nlz);
                const cr = isOpaqueFast(lx + sdx, ly + sdy, nlz);
                aoVal = vertexAO(s1, s2, cr);
              }
            }
            const combinedAO = bid === BLOCK_IDS.RUIN_LANTERN ? 1.0 : clamp(aoVal * face.shade, 0.28, 1.0);
            cornerAOs[ci] = combinedAO;
            aoArr.push(combinedAO);
            skyArr.push(skyExposed);
            lightArr.push(sampleSmoothFaceBlockLight(lx, ly, lz, face.dir, c, selfEmit));
            tintArr.push(tint[0], tint[1], tint[2]);
            // Only sky-exposed surface leaves sway in the wind; underground leaves stay completely still
            swayArr.push(isAnyLeaves && isSkyFast(lx, ly, lz) ? 0.16 : 0.0);
            snowWeightArr.push(isAnyLeaves ? 1.0 : 0.0);
            rectArr.push(rect.u0, rect.v0, rw, rh);
          }

          if (cornerAOs[0] + cornerAOs[2] > cornerAOs[1] + cornerAOs[3]) {
            idxArr.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          } else {
            idxArr.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
          }
        }
      }
    }
  }

  return {
    opaque:
      oPos.length > 0
        ? {
            pos: new Float32Array(oPos),
            norm: new Float32Array(oNorm),
            uv: new Float32Array(oUv),
            ao: new Float32Array(oAO),
            sky: new Float32Array(oSky),
            blockLight: new Float32Array(oBlockLight),
            tint: new Float32Array(oTint),
            sway: new Float32Array(oSway),
            snowWeight: new Float32Array(oSnowWeight),
            uvRect: new Float32Array(oUvRect),
            idx: new Uint32Array(oIdx),
          }
        : null,
    cutout:
      cPos.length > 0
        ? {
            pos: new Float32Array(cPos),
            norm: new Float32Array(cNorm),
            uv: new Float32Array(cUv),
            ao: new Float32Array(cAO),
            sky: new Float32Array(cSky),
            blockLight: new Float32Array(cBlockLight),
            tint: new Float32Array(cTint),
            sway: new Float32Array(cSway),
            snowWeight: new Float32Array(cSnowWeight),
            uvRect: new Float32Array(cUvRect),
            idx: new Uint32Array(cIdx),
          }
        : null,
    water:
      wPos.length > 0
        ? {
            pos: new Float32Array(wPos),
            norm: new Float32Array(wNorm),
            uv: new Float32Array(wUv),
            depth: new Float32Array(wDepth),
            foam: new Float32Array(wFoam),
            waveMask: new Float32Array(wWaveMask),
            sky: new Float32Array(wSky),
            blockLight: new Float32Array(wBlockLight),
            idx: new Uint32Array(wIdx),
          }
        : null,
  };
}
