import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BLOCK_IDS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  ITEMS,
  RECIPES,
  SMELTING_RECIPES,
  TILE_INDEX,
  WATER_LEVEL,
} from './constants';
import {
  MAX_BLOCK_LIGHT,
  blockLightToGlow,
  getBlockLightAttenuation,
  getBlockLightEmission,
  isBlockLightOpaque,
} from './lighting';
import {
  WATER_LEVEL_FALLING,
  WATER_LEVEL_MAX_FLOW,
  WATER_LEVEL_SOURCE,
  getWaterSurfaceHeight,
  isWaterReplaceable,
} from './water';
import {
  createInitialMusicSchedulerState,
  generateMusicPhrase,
  midiToHz,
  selectMusicMood,
  stepMusicScheduler,
} from './music';
import {
  applyArmorDamageReduction,
  computeArmorDamageReductionPercent,
  computeArmorDefense,
  createFurnaceState,
  createInitialArmorSlots,
  doesPlayerAabbOverlapBlock,
  evaluateShieldBlock,
  getBlockDrop,
  matchCraftingRecipe,
  stepFurnace,
  stepLadderClimbVelocity,
  type InventorySlot,
} from './rules';
import { CAVE_WATER_LEVEL, getTerrainHeight } from './noise';
import {
  PADDED_SIZE,
  buildChunkMeshBuffers,
  generateChunkBlocks,
  paddedBlockIndex,
  paddedSkyIndex,
} from './chunkCore';
import { getItemDescription, getItemName, getUI } from './i18n';
import { VoxelWorld, chunkKey, localIndex } from './world';
import type { PBRAtlasSet } from './textures';

/** Creates a deterministic flat stone/air VoxelWorld with loaded chunks for pure Node tests. */
function createFlatTestWorld(chunkCoords: Array<[number, number]>, floorY = 20): VoxelWorld {
  const dummyAtlas = {
    cols: 7,
    rows: 6,
    tileSize: 64,
    atlasW: 448,
    atlasH: 384,
    uvInset: 0.001,
  } as unknown as PBRAtlasSet;
  const dummyMat = new THREE.MeshBasicMaterial();
  const world = new VoxelWorld(4242, dummyAtlas, dummyMat, dummyMat, dummyMat, null);

  for (const [cx, cz] of chunkCoords) {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
    const skyTop = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
    const blockLight = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        blocks[localIndex(lx, 0, lz)] = BLOCK_IDS.BEDROCK;
        for (let y = 1; y <= floorY; y++) {
          blocks[localIndex(lx, y, lz)] = BLOCK_IDS.STONE;
        }
        skyTop[lz * CHUNK_SIZE + lx] = floorY;
      }
    }
    const key = chunkKey(cx, cz);
    world.chunks.set(key, {
      cx,
      cz,
      key,
      blocks,
      skyTop,
      blockLight,
      opaqueMesh: null,
      cutoutMesh: null,
      waterMesh: null,
      dirty: false,
      priorityMesh: false,
      generated: true,
      version: 1,
    });
  }
  return world;
}

// ============================================================================
// 1. TORCH DROP ON SUPPORT BLOCK REMOVAL & WATER WASH-AWAY
// ============================================================================

test('Torch drop: removing floor or wall support block queues torch pop event', () => {
  const world = createFlatTestWorld([[0, 0]], 20);

  // Place a pillar stone at (5, 21, 5)
  world.setBlock(5, 21, 5, BLOCK_IDS.STONE, true, true);
  // Floor torch on top of (5, 21, 5) at (5, 22, 5)
  world.setBlock(5, 22, 5, BLOCK_IDS.TORCH, true, true);
  world.setBlockMeta(5, 22, 5, { facing: 'UP' });
  // Wall torch mounted on +X side of (5, 21, 5) at (6, 21, 5), facing E
  world.setBlock(6, 21, 5, BLOCK_IDS.TORCH, true, true);
  world.setBlockMeta(6, 21, 5, { facing: 'E' });

  // Clear any prior popped queue
  assert.deepEqual(world.consumePoppedBlocks(), []);

  // Break the supporting stone block at (5, 21, 5)
  world.setBlock(5, 21, 5, BLOCK_IDS.AIR, true, true);

  assert.equal(world.getBlock(5, 22, 5), BLOCK_IDS.AIR, 'Floor torch should break when support is removed');
  assert.equal(world.getBlock(6, 21, 5), BLOCK_IDS.AIR, 'Wall torch should break when support is removed');

  const popped = world.consumePoppedBlocks();
  assert.equal(popped.length, 2, 'Both floor and wall torches should be queued as popped drops');
  assert.ok(
    popped.some((p) => p.wx === 5 && p.wy === 22 && p.wz === 5 && p.blockId === BLOCK_IDS.TORCH),
    'Floor torch drop event should match its world coordinates'
  );
  assert.ok(
    popped.some((p) => p.wx === 6 && p.wy === 21 && p.wz === 5 && p.blockId === BLOCK_IDS.TORCH),
    'Wall torch drop event should match its world coordinates'
  );
  // Queue must drain once consumed
  assert.deepEqual(world.consumePoppedBlocks(), []);
});

test('Torch drop: flowing water washing over a torch queues torch pop event', () => {
  const world = createFlatTestWorld([[0, 0]], 20);
  world.setBlock(8, 21, 8, BLOCK_IDS.TORCH, true, true);
  world.setBlockMeta(8, 21, 8, { facing: 'UP' });
  world.consumePoppedBlocks();

  // Place water source right next to torch at (7, 21, 8) and tick water flow
  world.placeWaterSource(7, 21, 8, true);
  for (let i = 0; i < 4; i++) {
    world.stepWaterTickNow(64);
  }

  assert.equal(world.getBlock(8, 21, 8), BLOCK_IDS.WATER, 'Water should flow into torch voxel');
  const popped = world.consumePoppedBlocks();
  assert.ok(
    popped.some((p) => p.wx === 8 && p.wy === 21 && p.wz === 8 && p.blockId === BLOCK_IDS.TORCH),
    'Washed-away torch should be dropped as a collectible item'
  );
});

// ============================================================================
// 2. VOXEL BLOCK-LIGHT FLOOD-FILL ENGINE
// ============================================================================

test('Voxel block-light: emission levels, attenuation, and perceptual glow curve', () => {
  assert.equal(getBlockLightEmission(BLOCK_IDS.RUIN_LANTERN), 15);
  assert.equal(getBlockLightEmission(BLOCK_IDS.TORCH), 14);
  assert.equal(getBlockLightEmission(BLOCK_IDS.FURNACE, true), 13);
  assert.equal(getBlockLightEmission(BLOCK_IDS.FURNACE, false), 0);
  assert.equal(getBlockLightAttenuation(BLOCK_IDS.AIR), 1);
  assert.equal(getBlockLightAttenuation(BLOCK_IDS.WATER), 2);
  assert.equal(isBlockLightOpaque(BLOCK_IDS.STONE), true);
  assert.equal(blockLightToGlow(0), 0);
  assert.equal(blockLightToGlow(MAX_BLOCK_LIGHT), 1);
  assert.ok(blockLightToGlow(7) > 0.3 && blockLightToGlow(7) < 0.7);
});

test('Voxel block-light: Manhattan decay, opaque wall occlusion, and unlimited light sources', () => {
  const world = createFlatTestWorld([[0, 0], [1, 0]], 20);

  // Place a single torch at (4, 21, 8)
  world.setBlock(4, 21, 8, BLOCK_IDS.TORCH, true, true);
  assert.equal(world.getBlockLight(4, 21, 8), 14);
  assert.equal(world.getBlockLight(5, 21, 8), 13);
  assert.equal(world.getBlockLight(8, 21, 8), 10);
  assert.equal(world.getBlockLight(17, 21, 8), 1, 'Light should flood across chunk border into cx=1');
  assert.equal(world.getBlockLight(18, 21, 8), 0, 'Light should decay to 0 at distance 14');

  // Build an enclosed opaque stone box around (10, 21, 8) so zero light enters
  const boxWorld = createFlatTestWorld([[0, 0]], 20);
  for (let x = 8; x <= 10; x++) {
    for (let y = 21; y <= 23; y++) {
      for (let z = 7; z <= 9; z++) {
        const isInterior = x === 9 && y === 22 && z === 8;
        if (!isInterior) {
          boxWorld.setBlock(x, y, z, BLOCK_IDS.STONE, true, true);
        }
      }
    }
  }
  boxWorld.setBlock(7, 22, 8, BLOCK_IDS.TORCH, true, true);
  assert.equal(boxWorld.getBlockLight(7, 22, 8), 14);
  assert.equal(boxWorld.getBlockLight(9, 22, 8), 0, 'Solid stone walls must block voxel light completely');

  // Break one wall block to let torchlight stream into the room
  boxWorld.setBlock(8, 22, 8, BLOCK_IDS.AIR, true, true);
  assert.equal(boxWorld.getBlockLight(8, 22, 8), 13);
  assert.equal(boxWorld.getBlockLight(9, 22, 8), 12, 'Opening wall lets block light flood inside');

  // Place 12 simultaneous torches (far beyond the old 6-PointLight cap)
  const manyWorld = createFlatTestWorld([[0, 0], [1, 0]], 20);
  for (let i = 0; i < 12; i++) {
    const tx = 1 + i * 2;
    manyWorld.setBlock(tx, 21, 8, BLOCK_IDS.TORCH, true, true);
  }
  for (let i = 0; i < 12; i++) {
    const tx = 1 + i * 2;
    assert.equal(
      manyWorld.getBlockLight(tx, 21, 8),
      14,
      `Torch #${i + 1} at x=${tx} must emit full level 14 with no 6-light cap`
    );
  }
});

test('Voxel block-light: two-phase removal preserves adjacent torch & lit furnace toggles light', () => {
  const world = createFlatTestWorld([[0, 0]], 20);

  // Two torches 4 blocks apart
  world.setBlock(4, 21, 8, BLOCK_IDS.TORCH, true, true);
  world.setBlock(8, 21, 8, BLOCK_IDS.TORCH, true, true);
  assert.equal(world.getBlockLight(6, 21, 8), 12);

  // Remove the left torch; right torch must re-flood cleanly
  world.setBlock(4, 21, 8, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlockLight(8, 21, 8), 14);
  assert.equal(world.getBlockLight(6, 21, 8), 12);
  assert.equal(world.getBlockLight(4, 21, 8), 10);

  // Remove the right torch too -> entire area returns to 0
  world.setBlock(8, 21, 8, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlockLight(8, 21, 8), 0);
  assert.equal(world.getBlockLight(4, 21, 8), 0);

  // Lit furnace emits 13 and clears back to 0 when extinguished
  world.setBlock(10, 21, 10, BLOCK_IDS.FURNACE, true, true);
  assert.equal(world.getBlockLight(10, 21, 10), 0);
  world.setBlockMeta(10, 21, 10, { facing: 'S', lit: true });
  assert.equal(world.getBlockLight(10, 21, 10), 13);
  assert.equal(world.getBlockLight(11, 21, 10), 12);
  world.setBlockMeta(10, 21, 10, { facing: 'S', lit: false });
  assert.equal(world.getBlockLight(10, 21, 10), 0);
  assert.equal(world.getBlockLight(11, 21, 10), 0);
});

// ============================================================================
// 3. FLOWING WATER & BUCKET SIMULATION
// ============================================================================

test('Flowing water: horizontal spread stops at level 7, falls off ledges, forms infinite source, and drains when scooped', () => {
  assert.equal(isWaterReplaceable(BLOCK_IDS.AIR), true);
  assert.equal(isWaterReplaceable(BLOCK_IDS.TORCH), true);
  assert.equal(isWaterReplaceable(BLOCK_IDS.STONE), false);
  assert.ok(getWaterSurfaceHeight(0, false) > getWaterSurfaceHeight(3, false));
  assert.ok(getWaterSurfaceHeight(3, false) > getWaterSurfaceHeight(7, false));
  assert.equal(getWaterSurfaceHeight(WATER_LEVEL_FALLING, false), 1.0);

  // 1. Horizontal spread up to 7 blocks from a source
  const world = createFlatTestWorld([[0, 0], [1, 0]], 20);
  world.placeWaterSource(8, 21, 8, true);
  for (let i = 0; i < 20; i++) {
    world.stepWaterTickNow(128);
  }
  assert.equal(world.getWaterLevel(8, 21, 8), WATER_LEVEL_SOURCE);
  assert.equal(world.getWaterLevel(9, 21, 8), 1);
  assert.equal(world.getWaterLevel(15, 21, 8), WATER_LEVEL_MAX_FLOW);
  assert.equal(world.getBlock(16, 21, 8), BLOCK_IDS.AIR, 'Flowing water must stop after 7 blocks');

  // 2. Raycast with includeWater hits water while default raycast skips water
  const origin = new THREE.Vector3(8.5, 24.0, 8.5);
  const down = new THREE.Vector3(0, -1, 0);
  const hitSolid = world.raycast(origin, down, 6, false);
  const hitWater = world.raycast(origin, down, 6, true);
  assert.ok(hitSolid && hitSolid.blockId === BLOCK_IDS.STONE && hitSolid.wy === 20);
  assert.ok(hitWater && hitWater.blockId === BLOCK_IDS.WATER && hitWater.wy === 21);

  // 3. Bucket cannot scoop flowing water (level 1..7), only level 0 sources
  assert.equal(world.scoopWaterSource(9, 21, 8, true), false);
  assert.equal(world.scoopWaterSource(8, 21, 8, true), true);

  // After scooping the source, all downstream flowing water drains completely
  for (let i = 0; i < 40; i++) {
    world.stepWaterTickNow(256);
  }
  assert.equal(world.getBlock(8, 21, 8), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(9, 21, 8), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(15, 21, 8), BLOCK_IDS.AIR);

  // 4. Falling water off a raised pillar spreads on landing
  const fallWorld = createFlatTestWorld([[0, 0]], 20);
  fallWorld.setBlock(8, 21, 8, BLOCK_IDS.STONE, true, true);
  fallWorld.setBlock(8, 22, 8, BLOCK_IDS.STONE, true, true);
  fallWorld.placeWaterSource(8, 23, 8, true);
  for (let i = 0; i < 16; i++) {
    fallWorld.stepWaterTickNow(128);
  }
  assert.equal(fallWorld.getWaterLevel(9, 22, 8), WATER_LEVEL_FALLING);
  assert.equal(fallWorld.getWaterLevel(9, 21, 8), WATER_LEVEL_FALLING);
  assert.equal(fallWorld.getWaterLevel(10, 21, 8), 1, 'Landed waterfall should spread horizontally at level 1');

  // 5. Infinite water source (2 adjacent sources over solid floor create a 3rd source)
  const infWorld = createFlatTestWorld([[0, 0]], 20);
  // 2x2 basin walled by stone
  for (let x = 4; x <= 7; x++) {
    for (let z = 4; z <= 7; z++) {
      if (x === 4 || x === 7 || z === 4 || z === 7) {
        infWorld.setBlock(x, 21, z, BLOCK_IDS.STONE, true, true);
      }
    }
  }
  infWorld.placeWaterSource(5, 21, 5, true);
  infWorld.placeWaterSource(6, 21, 6, true);
  for (let i = 0; i < 8; i++) {
    infWorld.stepWaterTickNow(64);
  }
  assert.equal(infWorld.getWaterLevel(5, 21, 6), WATER_LEVEL_SOURCE);
  assert.equal(infWorld.getWaterLevel(6, 21, 5), WATER_LEVEL_SOURCE);

  // 6. Water level save/load persistence round-trip
  const exported = fallWorld.exportWaterLevels();
  assert.ok(exported.length > 0, 'Flowing water levels should serialize for save files');
  const restoredWorld = createFlatTestWorld([[0, 0]], 20);
  restoredWorld.loadWaterLevels(exported);
  assert.deepEqual(restoredWorld.exportWaterLevels(), exported);
});

test('Flowing water: flows visibly underneath solid blocks, across dips, and out of waterlogged lake tiles', () => {
  // 1. 1x1 stone culvert/bridge block above water + 1-block pit directly below it
  const world = createFlatTestWorld([[0, 0]], 20);
  // Build stone walls on z=7 and z=9 and a solid ceiling block at (6, 22, 8)
  for (let x = 4; x <= 9; x++) {
    world.setBlock(x, 21, 7, BLOCK_IDS.STONE, true, true);
    world.setBlock(x, 21, 9, BLOCK_IDS.STONE, true, true);
  }
  world.setBlock(6, 22, 8, BLOCK_IDS.STONE, true, true);
  // Dig a 1-block-deep dip directly underneath the ceiling block at (6, 20, 8)
  world.setBlock(6, 20, 8, BLOCK_IDS.AIR, true, true);

  // Place water source at (5, 21, 8) and tick simulation
  world.placeWaterSource(5, 21, 8, true);
  for (let i = 0; i < 24; i++) {
    world.stepWaterTickNow(128);
  }

  assert.equal(world.getBlock(6, 21, 8), BLOCK_IDS.WATER, 'Water must flow under the ceiling block');
  assert.equal(world.getWaterLevel(6, 20, 8), WATER_LEVEL_FALLING, 'Water must also flow down into the dip below');
  assert.equal(
    world.getBlock(7, 21, 8),
    BLOCK_IDS.WATER,
    'Water must continue flowing horizontally past the filled dip under the block'
  );
  assert.equal(world.getWaterLevel(7, 21, 8), 2);

  // Verify chunk meshing emits visible top-surface triangles for water directly underneath a solid block!
  const chunk = world.getChunk(0, 0)!;
  const paddedBlocks = new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE);
  const paddedSkyTop = new Uint8Array(PADDED_SIZE * PADDED_SIZE);
  for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        paddedBlocks[paddedBlockIndex(lx, ly, lz)] = chunk.blocks[localIndex(lx, ly, lz)];
      }
    }
  }
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      paddedSkyTop[paddedSkyIndex(lx, lz)] = chunk.skyTop[lz * CHUNK_SIZE + lx];
    }
  }
  const meshRes = buildChunkMeshBuffers({
    cx: 0,
    cz: 0,
    seed: 4242,
    paddedBlocks,
    paddedSkyTop,
    neighborLoadedMask: 0,
    atlasLayout: { tileSize: 64, pad: 4, gridCols: 7, atlasPx: 512 },
    snowLayers: [],
    blockMeta: [],
    grazed: [],
    waterLevels: world
      .exportWaterLevels()
      .map(([k, lvl]) => {
        const [wx, wy, wz] = k.split(',').map(Number);
        return [wx, wy, wz, lvl] as [number, number, number, number];
      }),
  });
  assert.ok(meshRes.water, 'Water mesh buffers must be generated');
  // Check that at least one upward-facing water quad exists inside x in [6, 7], y in (21, 22), z in [8, 9] (directly under the solid stone at (6, 22, 8))
  let hasVisibleTopUnderBlock = false;
  const wPos = meshRes.water!.pos;
  const wNorm = meshRes.water!.norm;
  for (let i = 0; i < wPos.length; i += 3) {
    const px = wPos[i];
    const py = wPos[i + 1];
    const pz = wPos[i + 2];
    const ny = wNorm[i + 1];
    if (ny > 0.5 && px >= 6 && px <= 7 && py > 21 && py < 22 && pz >= 8 && pz <= 9) {
      hasVisibleTopUnderBlock = true;
      break;
    }
  }
  assert.equal(
    hasVisibleTopUnderBlock,
    true,
    'Water under a solid ceiling block must still emit a visible top surface'
  );

  // Scooping the source must drain both the channel under the block AND the dip cleanly back to AIR
  assert.equal(world.scoopWaterSource(5, 21, 8, true), true);
  for (let i = 0; i < 40; i++) {
    world.stepWaterTickNow(256);
  }
  assert.equal(world.getBlock(6, 21, 8), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(6, 20, 8), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(7, 21, 8), BLOCK_IDS.AIR);

  // 2. Waterlogged lake plant (SEAGRASS) flows out when digging a tunnel under a shoreline block
  const lakeWorld = createFlatTestWorld([[0, 0]], 20);
  lakeWorld.setBlock(4, 21, 8, BLOCK_IDS.SEAGRASS, true, false);
  lakeWorld.setBlock(5, 22, 8, BLOCK_IDS.STONE, true, true);
  lakeWorld.setBlock(5, 21, 8, BLOCK_IDS.STONE, true, true);
  // Break the block underneath (5, 22, 8) next to SEAGRASS
  lakeWorld.setBlock(5, 21, 8, BLOCK_IDS.AIR, true, true);
  for (let i = 0; i < 12; i++) {
    lakeWorld.stepWaterTickNow(64);
  }
  assert.equal(lakeWorld.getBlock(4, 21, 8), BLOCK_IDS.SEAGRASS, 'Waterlogged seagrass itself stays intact');
  assert.equal(lakeWorld.getBlock(5, 21, 8), BLOCK_IDS.WATER, 'Water should flow from seagrass into dug tunnel');
  assert.equal(lakeWorld.getWaterLevel(5, 21, 8), 1);
  assert.equal(lakeWorld.getBlock(6, 21, 8), BLOCK_IDS.WATER);
});

// ============================================================================
// 4. IRON ORE, SMELTING, TOOLS, ARMOR & BUCKET PROGRESSION
// ============================================================================

test('Iron ore generation is present underground and strictly rarer than coal ore', () => {
  let ironCount = 0;
  let coalCount = 0;
  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -2; cz <= 2; cz++) {
      const gen = generateChunkBlocks(cx, cz, 13371337);
      const blocks = gen.blocks;
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i] === BLOCK_IDS.IRON_ORE) ironCount++;
        else if (blocks[i] === BLOCK_IDS.COAL_ORE) coalCount++;
      }
    }
  }
  assert.ok(ironCount > 0, `Expected underground IRON_ORE veins to generate, found ${ironCount}`);
  assert.ok(
    ironCount < coalCount,
    `IRON_ORE (${ironCount}) must be rarer than COAL_ORE (${coalCount})`
  );
  assert.equal(TILE_INDEX.IRON_ORE, 39);
});

test('Iron progression: mining tier gate, furnace smelting, recipes, armor defense, and i18n', () => {
  // Mining tier gate: hand & wooden_pickaxe cannot drop iron_ore; stone & iron pickaxes can
  assert.equal(getBlockDrop(BLOCK_IDS.IRON_ORE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.IRON_ORE, 'wooden_pickaxe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.IRON_ORE, 'pickaxe'), 'iron_ore');
  assert.equal(getBlockDrop(BLOCK_IDS.IRON_ORE, 'iron_pickaxe'), 'iron_ore');

  // Furnace smelting: iron_ore -> iron_ingot
  assert.equal(SMELTING_RECIPES.iron_ore?.outputItemId, 'iron_ingot');
  let furnace = createFurnaceState();
  furnace.input = { itemId: 'iron_ore', count: 2 };
  furnace.fuel = { itemId: 'coal', count: 1 };
  const stepped = stepFurnace(furnace, 10.0);
  furnace = stepped.state;
  assert.equal(stepped.isLit, true);
  assert.equal(stepped.smeltedCount, 2);
  assert.equal(furnace.output?.itemId, 'iron_ingot');
  assert.equal(furnace.output?.count, 2);

  // Crafting grid matches iron tools, bucket, and full iron armor set
  const s = (itemId: string): InventorySlot => ({ itemId, count: 1 });
  const ironPickGrid: (InventorySlot | null)[] = [
    s('iron_ingot'), s('iron_ingot'), s('iron_ingot'),
    null, s('sticks'), null,
    null, s('sticks'), null,
  ];
  assert.equal(matchCraftingRecipe(ironPickGrid, 3)?.id, 'craft_iron_pickaxe');

  const bucketGrid: (InventorySlot | null)[] = [
    s('iron_ingot'), null, s('iron_ingot'),
    null, s('iron_ingot'), null,
    null, null, null,
  ];
  assert.equal(matchCraftingRecipe(bucketGrid, 3)?.id, 'craft_bucket');

  const ironChestGrid: (InventorySlot | null)[] = [
    s('iron_ingot'), null, s('iron_ingot'),
    s('iron_ingot'), s('iron_ingot'), s('iron_ingot'),
    s('iron_ingot'), s('iron_ingot'), s('iron_ingot'),
  ];
  assert.equal(matchCraftingRecipe(ironChestGrid, 3)?.id, 'craft_iron_chestplate');

  const expectedRecipeIds = [
    'craft_iron_pickaxe',
    'craft_iron_axe',
    'craft_iron_shovel',
    'craft_iron_sword',
    'craft_bucket',
    'craft_iron_helmet',
    'craft_iron_chestplate',
    'craft_iron_leggings',
    'craft_iron_boots',
  ];
  for (const rid of expectedRecipeIds) {
    assert.ok(
      RECIPES.some((r) => r.id === rid),
      `Recipe ${rid} must be registered in RECIPES`
    );
  }

  // Iron armor defense = 3 + 6 + 5 + 4 = 18 -> 72% damage reduction
  const armor = createInitialArmorSlots();
  armor.helmet = { itemId: 'iron_helmet', count: 1 };
  armor.chestplate = { itemId: 'iron_chestplate', count: 1 };
  armor.leggings = { itemId: 'iron_leggings', count: 1 };
  armor.boots = { itemId: 'iron_boots', count: 1 };
  const def = computeArmorDefense(armor);
  assert.equal(def, 18);
  assert.equal(computeArmorDamageReductionPercent(def), 72);
  assert.ok(Math.abs(applyArmorDamageReduction(10, def) - 2.8) < 1e-6);

  // DE & EN localization completeness for all new items + bucket HUD hints
  const newItemIds = [
    'iron_ore',
    'iron_ingot',
    'iron_pickaxe',
    'iron_axe',
    'iron_shovel',
    'iron_sword',
    'iron_helmet',
    'iron_chestplate',
    'iron_leggings',
    'iron_boots',
    'bucket',
    'water_bucket',
  ];
  for (const id of newItemIds) {
    assert.ok(ITEMS[id], `ITEMS.${id} must exist`);
    assert.ok(getItemName(id, 'de').length > 0);
    assert.ok(getItemName(id, 'en').length > 0);
    assert.ok(getItemDescription(id, 'de').length > 0);
    assert.ok(getItemDescription(id, 'en').length > 0);
  }
  assert.ok(getUI('de').hintBucketScoop.length > 0);
  assert.ok(getUI('en').hintBucketScoop.length > 0);
  assert.ok(getUI('de').hintBucketPlace.length > 0);
  assert.ok(getUI('en').hintBucketPlace.length > 0);
});

// ============================================================================
// 5. PROCEDURAL BACKGROUND MUSIC COMPOSER & SCHEDULER
// ============================================================================

test('Procedural background music: mood selection, MIDI tuning, phrase generation, and interlude scheduler', () => {
  assert.ok(Math.abs(midiToHz(69) - 440) < 1e-6);
  assert.ok(Math.abs(midiToHz(57) - 220) < 1e-6);

  assert.equal(
    selectMusicMood({ active: true, sunElev: 0.6, biomeBlend: 0.1, oceanBlend: 0.1, eyesUnderwater: false }),
    'meadow_day'
  );
  assert.equal(
    selectMusicMood({ active: true, sunElev: 0.05, biomeBlend: 0.1, oceanBlend: 0.1, eyesUnderwater: false }),
    'golden_dusk'
  );
  assert.equal(
    selectMusicMood({ active: true, sunElev: -0.4, biomeBlend: 0.1, oceanBlend: 0.1, eyesUnderwater: false }),
    'starlight_night'
  );
  assert.equal(
    selectMusicMood({ active: true, sunElev: 0.5, biomeBlend: 0.1, oceanBlend: 0.75, eyesUnderwater: false }),
    'coastal_breeze'
  );
  assert.equal(
    selectMusicMood({ active: true, sunElev: 0.5, biomeBlend: 0.85, oceanBlend: 0.0, eyesUnderwater: false }),
    'desert_stillness'
  );

  // Deterministic PRNG for reproducible phrase verification
  let seed = 123456;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const phrase = generateMusicPhrase('meadow_day', rng);
  assert.ok(phrase.durationSec >= 60, `Expected extended music piece >= 60s, got ${phrase.durationSec.toFixed(1)}s`);
  assert.ok(phrase.events.some((e) => e.voice === 'piano'));
  assert.ok(phrase.events.some((e) => e.voice === 'pad'));
  assert.ok(phrase.events.some((e) => e.voice === 'harp'));
  assert.ok(phrase.events.some((e) => e.voice === 'cello'));
  assert.ok(phrase.events.some((e) => e.voice === 'bell'));
  for (let i = 1; i < phrase.events.length; i++) {
    assert.ok(phrase.events[i].delaySec >= phrase.events[i - 1].delaySec, 'Events must be sorted by delaySec');
  }

  // Verify every mood generates an extended rich piece >= 60s
  for (const mood of ['meadow_day', 'golden_dusk', 'starlight_night', 'coastal_breeze', 'desert_stillness'] as const) {
    const p = generateMusicPhrase(mood, rng);
    assert.ok(p.durationSec >= 60, `Expected ${mood} piece >= 60s, got ${p.durationSec.toFixed(1)}s`);
    assert.ok(p.events.length >= 60, `Expected rich multi-section events for ${mood}, got ${p.events.length}`);
  }

  // Scheduler triggers phrase after intro silence, then enters 22-46s silent interlude
  let sched = createInitialMusicSchedulerState();
  const env = { active: true, sunElev: 0.5, biomeBlend: 0.1, oceanBlend: 0.1, eyesUnderwater: false };
  // Inactive env should not advance timer
  const paused = stepMusicScheduler(sched, 0.2, { ...env, active: false }, rng);
  assert.equal(paused.state.timerSec, sched.timerSec);
  assert.equal(paused.triggeredPhrase, null);

  let triggered = null;
  for (let i = 0; i < 60; i++) {
    const res = stepMusicScheduler(sched, 0.2, env, rng);
    sched = res.state;
    if (res.triggeredPhrase) {
      triggered = res.triggeredPhrase;
      break;
    }
  }
  assert.ok(triggered, 'Scheduler should trigger first phrase after intro wait');
  assert.equal(sched.phase, 'playing');
  assert.equal(sched.phraseCount, 1);

  // Advance until extended piece completes and transitions back to silence
  for (let i = 0; i < 700 && sched.phase === 'playing'; i++) {
    sched = stepMusicScheduler(sched, 0.2, env, rng).state;
  }
  assert.equal(sched.phase, 'silence');
  assert.ok(sched.timerSec >= 22 && sched.timerSec <= 46, `Expected 22-46s silence, got ${sched.timerSec}`);
});

// ============================================================================
// 6. RANDOMIZED SNOW PATTERN, VISIBLE SNOW-COVERED PLANTS, Q DROP & DESPAWN
// ============================================================================

test('Snow pattern is randomized per chunk/epoch, covered plants stay visible in chunk mesh, and Q drop + 3-min despawn configured', async () => {
  const {
    DEFAULT_KEY_BINDINGS,
    DROPPED_ITEM_DESPAWN_SEC,
  } = await import('./constants');
  const { getChunkSnowSweepColumn, resolveCreatureHorizontalStep } = await import('./rules');
  const { buildChunkMeshBuffers } = await import('./chunkCore');
  const { getUI } = await import('./i18n');

  // 1. Q drop keybinding & 3-minute despawn constant
  assert.equal(DEFAULT_KEY_BINDINGS.dropItem, 'KeyQ');
  assert.equal(DROPPED_ITEM_DESPAWN_SEC, 180);
  assert.ok(getUI('de').keyActionLabels.dropItem.length > 0);
  assert.ok(getUI('en').keyActionLabels.dropItem.length > 0);

  // 2. Per-chunk snow sweep is an exact 0..255 bijection AND distinct across neighboring chunks & epochs
  const seqA: number[] = [];
  const seqB: number[] = [];
  const seqAEpoch1: number[] = [];
  for (let i = 0; i < 256; i++) {
    seqA.push(getChunkSnowSweepColumn(0, 0, i, 0, 12345));
    seqB.push(getChunkSnowSweepColumn(1, 0, i, 0, 12345));
    seqAEpoch1.push(getChunkSnowSweepColumn(0, 0, i, 1, 12345));
  }
  assert.equal(new Set(seqA).size, 256, 'Chunk (0,0) sweep must cover every column 0..255 exactly once');
  assert.equal(new Set(seqB).size, 256, 'Chunk (1,0) sweep must cover every column 0..255 exactly once');
  assert.equal(new Set(seqAEpoch1).size, 256, 'Epoch 1 sweep must cover every column 0..255 exactly once');
  let diffsAB = 0;
  let diffsEpoch = 0;
  for (let i = 0; i < 256; i++) {
    if (seqA[i] !== seqB[i]) diffsAB++;
    if (seqA[i] !== seqAEpoch1[i]) diffsEpoch++;
  }
  assert.ok(diffsAB > 200, `Expected distinct random order across neighboring chunks, got ${diffsAB}/256 diffs`);
  assert.ok(diffsEpoch > 200, `Expected distinct random order across epochs, got ${diffsEpoch}/256 diffs`);

  // 3. Snow-covered plants (tall grass & flowers) still emit visible cutout geometry while snow is 1..6 layers,
  // and only disappear when completely buried under full 8-layer snow
  const world = new VoxelWorld(777111, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  const testY = WATER_LEVEL + 24;
  for (let y = testY + 1; y < CHUNK_HEIGHT - 1; y++) {
    world.setBlock(4, y, 4, BLOCK_IDS.AIR, true, false);
    world.setBlock(5, y, 4, BLOCK_IDS.AIR, true, false);
  }
  world.setBlock(4, testY, 4, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(4, testY + 1, 4, BLOCK_IDS.TALL_GRASS, true, false);
  world.setBlock(5, testY, 4, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(5, testY + 1, 4, BLOCK_IDS.ROSE, true, false);

  // Deposit snow onto the plants (layers 1..4)
  for (let step = 0; step < 4; step++) {
    world.depositSnowAt(4, 4, 6);
    world.depositSnowAt(5, 4, 6);
  }
  assert.equal(world.getBlock(4, testY + 1, 4), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getCoveredPlant(4, testY + 1, 4), BLOCK_IDS.TALL_GRASS);
  assert.equal(world.getCoveredPlant(5, testY + 1, 4), BLOCK_IDS.ROSE);

  // Build isolated chunk mesh containing ONLY snow-covered rose at (4, 10, 4)
  const paddedBlocks = new Uint8Array(18 * CHUNK_HEIGHT * 18);
  const paddedSkyTop = new Uint8Array(18 * 18);
  const pIdx = (lx: number, ly: number, lz: number) => ((ly * 18 + (lz + 1)) * 18) + (lx + 1);
  paddedBlocks[pIdx(4, 9, 4)] = BLOCK_IDS.GRASS_BLOCK;
  paddedBlocks[pIdx(4, 10, 4)] = BLOCK_IDS.SNOW_LAYER;
  const atlasLayout = { tileSize: 32, pad: 2, gridCols: 8, atlasPx: 288 };

  const meshPartialSnow = buildChunkMeshBuffers({
    cx: 0,
    cz: 0,
    seed: 1,
    paddedBlocks,
    paddedSkyTop,
    neighborLoadedMask: 15,
    atlasLayout,
    snowLayers: [[4, 10, 4, 4]], // 0.5m snow -> plant still pokes out!
    coveredPlants: [[4, 10, 4, BLOCK_IDS.ROSE]],
    blockMeta: [],
    grazed: [],
  });
  assert.ok(meshPartialSnow.cutout !== null && meshPartialSnow.cutout.pos.length > 0, 'Snow-covered flower must render visible cutout mesh at 4 layers');

  const meshDeepBuried = buildChunkMeshBuffers({
    cx: 0,
    cz: 0,
    seed: 1,
    paddedBlocks,
    paddedSkyTop,
    neighborLoadedMask: 15,
    atlasLayout,
    snowLayers: [[4, 10, 4, 8]], // 1.0m full block snow -> flower completely buried
    coveredPlants: [[4, 10, 4, BLOCK_IDS.ROSE]],
    blockMeta: [],
    grazed: [],
  });
  assert.equal(meshDeepBuried.cutout, null, 'Plant completely buried under 8-layer full snow should not poke out');

  // 4. Animal snow-aware climbing: climbing a 1-block ledge with 6 layers of snow succeeds cleanly,
  // while a solid 2-block stone wall remains blocked
  const ledgeWithDeepSnow = (cellY: number) => {
    if (cellY <= 25) return { topY: cellY + 1, isSnow: false };
    if (cellY === 26) return { topY: 26.75, isSnow: true }; // 6 layers of snow on top of ledge
    return null;
  };
  // Standing on 6-layer snow (25.75) facing 1-block ledge + 6-layer snow (26.75) -> must initiate jump!
  const climbFromSnow = resolveCreatureHorizontalStep({
    posY: 25.75,
    onGround: true,
    inWater: false,
    sampleCell: ledgeWithDeepSnow,
  });
  assert.ok(climbFromSnow.jumpVelY !== null && climbFromSnow.jumpVelY >= 7.3, 'Animal must jump onto snow-covered 1-block ledge');

  // Mid-air near jump apex (26.3) -> smoothly steps onto 26.75 snow top!
  const topOut = resolveCreatureHorizontalStep({
    posY: 26.3,
    onGround: false,
    inWater: false,
    sampleCell: ledgeWithDeepSnow,
  });
  assert.equal(topOut.moved, true);
  assert.equal(topOut.nextY, 26.75);

  // Standing on bare ground (25.0) facing 1-block ledge + 6-layer snow (26.75) -> still jumps cleanly!
  const climbFromBare = resolveCreatureHorizontalStep({
    posY: 25.0,
    onGround: true,
    inWater: false,
    sampleCell: ledgeWithDeepSnow,
  });
  assert.ok(climbFromBare.jumpVelY !== null && climbFromBare.jumpVelY >= 8.0, 'Animal must jump from bare ground onto deep-snow ledge');

  // Full 2-block solid stone wall (25.0 -> 27.0) must remain strictly blocked
  const solidTwoWall = (cellY: number) => (cellY <= 26 ? { topY: cellY + 1, isSnow: false } : null);
  const wallBlocked = resolveCreatureHorizontalStep({
    posY: 25.0,
    onGround: true,
    inWater: false,
    sampleCell: solidTwoWall,
  });
  assert.equal(wallBlocked.moved, false);
  assert.equal(wallBlocked.jumpVelY, null);
});

// ============================================================================
// 7. 3D CAVES, STALACTITES, UNDERGROUND LAKES & STRATIFIED GOLD/DIAMOND ORES
// ============================================================================

test('3D Caves generate walkable underground voids, stalactites, aquifer lakes, and stratified ore veins while keeping spawn safe', () => {
  const seed = 13371337;
  let undergroundAir = 0;
  let stalactites = 0;
  let caveWater = 0;
  let coalCount = 0;
  let ironCount = 0;
  let goldCount = 0;
  let diamondCount = 0;
  let maxGoldY = 0;
  let maxDiamondY = 0;

  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      const gen = generateChunkBlocks(cx, cz, seed);
      const blocks = gen.blocks;
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = cz * CHUNK_SIZE + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const wx = cx * CHUNK_SIZE + lx;
          const h = getTerrainHeight(wx, wz, seed);
          for (let y = 2; y < h - 3; y++) {
            const bid = blocks[localIndex(lx, y, lz)];
            if (bid === BLOCK_IDS.AIR) undergroundAir++;
            else if (bid === BLOCK_IDS.STALACTITE) stalactites++;
            else if (bid === BLOCK_IDS.WATER && y <= CAVE_WATER_LEVEL) caveWater++;
            else if (bid === BLOCK_IDS.COAL_ORE) coalCount++;
            else if (bid === BLOCK_IDS.IRON_ORE) ironCount++;
            else if (bid === BLOCK_IDS.GOLD_ORE) {
              goldCount++;
              if (y > maxGoldY) maxGoldY = y;
            } else if (bid === BLOCK_IDS.DIAMOND_ORE) {
              diamondCount++;
              if (y > maxDiamondY) maxDiamondY = y;
            }
          }
        }
      }
    }
  }

  assert.ok(undergroundAir > 400, `Expected substantial walkable 3D cave voids, found ${undergroundAir}`);
  assert.ok(stalactites > 10, `Expected cave stalactites/stalagmites to generate, found ${stalactites}`);
  assert.ok(caveWater > 20, `Expected underground aquifer lakes at y <= ${CAVE_WATER_LEVEL}, found ${caveWater}`);
  assert.ok(goldCount > 0, `Expected GOLD_ORE veins underground, found ${goldCount}`);
  assert.ok(diamondCount > 0, `Expected DIAMOND_ORE veins deep underground, found ${diamondCount}`);
  assert.ok(maxGoldY <= 20, `GOLD_ORE should only generate at y <= 20, saw y=${maxGoldY}`);
  assert.ok(maxDiamondY <= 13, `DIAMOND_ORE should only generate at y <= 13, saw y=${maxDiamondY}`);
  assert.ok(diamondCount < goldCount && goldCount < ironCount && ironCount < coalCount,
    `Expected rarity order diamond (${diamondCount}) < gold (${goldCount}) < iron (${ironCount}) < coal (${coalCount})`);

  // Verify spawn plateau right at (0, h, 0) remains solid and uncarved
  const spawnChunk = generateChunkBlocks(0, 0, seed);
  const spawnH = getTerrainHeight(0, 0, seed);
  assert.notEqual(spawnChunk.blocks[localIndex(0, spawnH, 0)], BLOCK_IDS.AIR, 'Spawn surface block must stay solid');
  assert.notEqual(spawnChunk.blocks[localIndex(0, spawnH - 1, 0)], BLOCK_IDS.AIR, 'Spawn subsurface must stay solid');
});

// ============================================================================
// 8. GOLD & DIAMOND PROGRESSION, SMELTING, RECIPES, ARMOR & I18N
// ============================================================================

test('Gold & Diamond progression: mining tier gate, furnace smelting, recipes, 80% Diamond armor cap, and DE/EN i18n', () => {
  // Mining tier gates: stone pickaxe cannot harvest gold/diamond; iron, gold & diamond pickaxes can
  assert.equal(getBlockDrop(BLOCK_IDS.GOLD_ORE, 'wooden_pickaxe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.GOLD_ORE, 'pickaxe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.GOLD_ORE, 'iron_pickaxe'), 'gold_ore');
  assert.equal(getBlockDrop(BLOCK_IDS.GOLD_ORE, 'diamond_pickaxe'), 'gold_ore');

  assert.equal(getBlockDrop(BLOCK_IDS.DIAMOND_ORE, 'pickaxe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.DIAMOND_ORE, 'iron_pickaxe'), 'diamond');
  assert.equal(getBlockDrop(BLOCK_IDS.DIAMOND_ORE, 'gold_pickaxe'), 'diamond');
  assert.equal(getBlockDrop(BLOCK_IDS.DIAMOND_ORE, 'diamond_pickaxe'), 'diamond');

  // Furnace smelting: gold_ore -> gold_ingot, sand -> glass, cobblestone -> stone
  assert.equal(SMELTING_RECIPES.gold_ore?.outputItemId, 'gold_ingot');
  assert.equal(SMELTING_RECIPES.diamond_ore?.outputItemId, 'diamond');
  assert.equal(SMELTING_RECIPES.sand?.outputItemId, 'glass');
  assert.equal(SMELTING_RECIPES.cobblestone?.outputItemId, 'stone');

  let f = createFurnaceState();
  f.input = { itemId: 'gold_ore', count: 2 };
  f.fuel = { itemId: 'coal', count: 1 };
  const goldStep = stepFurnace(f, 11.0);
  assert.equal(goldStep.smeltedCount, 2);
  assert.equal(goldStep.state.output?.itemId, 'gold_ingot');

  let fGlass = createFurnaceState();
  fGlass.input = { itemId: 'sand', count: 3 };
  fGlass.fuel = { itemId: 'coal', count: 1 };
  const glassStep = stepFurnace(fGlass, 12.0);
  assert.equal(glassStep.smeltedCount, 3);
  assert.equal(glassStep.state.output?.itemId, 'glass');

  // Gold & Diamond armor sets
  const goldArmor = createInitialArmorSlots();
  goldArmor.helmet = { itemId: 'gold_helmet', count: 1 };
  goldArmor.chestplate = { itemId: 'gold_chestplate', count: 1 };
  goldArmor.leggings = { itemId: 'gold_leggings', count: 1 };
  goldArmor.boots = { itemId: 'gold_boots', count: 1 };
  assert.equal(computeArmorDefense(goldArmor), 16);
  assert.equal(computeArmorDamageReductionPercent(16), 64);

  const diaArmor = createInitialArmorSlots();
  diaArmor.helmet = { itemId: 'diamond_helmet', count: 1 };
  diaArmor.chestplate = { itemId: 'diamond_chestplate', count: 1 };
  diaArmor.leggings = { itemId: 'diamond_leggings', count: 1 };
  diaArmor.boots = { itemId: 'diamond_boots', count: 1 };
  assert.equal(computeArmorDefense(diaArmor), 20);
  assert.equal(computeArmorDamageReductionPercent(20), 80);
  assert.ok(Math.abs(applyArmorDamageReduction(10, 20) - 2.0) < 1e-6);

  // Recipe registration & DE/EN completeness
  const expectedRecipes = [
    'craft_gold_pickaxe', 'craft_gold_sword', 'craft_gold_chestplate',
    'craft_diamond_pickaxe', 'craft_diamond_sword', 'craft_diamond_chestplate',
    'craft_storage_chest', 'craft_shield', 'craft_cobblestone', 'craft_stone_bricks',
    'craft_wooden_door', 'craft_wooden_fence', 'craft_fence_gate', 'craft_ladder',
    'craft_wooden_stairs', 'craft_stone_stairs', 'craft_wooden_slab', 'craft_stone_slab',
  ];
  for (const rid of expectedRecipes) {
    assert.ok(RECIPES.some((r) => r.id === rid), `Missing recipe ${rid}`);
  }

  const allNewItems = [
    'gold_ore', 'gold_ingot', 'diamond_ore', 'diamond', 'stalactite',
    'gold_pickaxe', 'gold_axe', 'gold_shovel', 'gold_sword',
    'diamond_pickaxe', 'diamond_axe', 'diamond_shovel', 'diamond_sword',
    'gold_helmet', 'gold_chestplate', 'gold_leggings', 'gold_boots',
    'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots',
    'cobblestone', 'stone_bricks', 'glass', 'wooden_door', 'wooden_fence',
    'fence_gate', 'ladder', 'wooden_stairs', 'stone_stairs', 'wooden_slab',
    'stone_slab', 'storage_chest', 'shield',
  ];
  for (const id of allNewItems) {
    assert.ok(ITEMS[id], `Missing ITEMS.${id}`);
    assert.ok(getItemName(id, 'de').length > 0);
    assert.ok(getItemName(id, 'en').length > 0);
    assert.ok(getItemDescription(id, 'de').length > 0);
    assert.ok(getItemDescription(id, 'en').length > 0);
  }
  assert.ok(getUI('de').hintDoor.length > 0 && getUI('en').hintDoor.length > 0);
  assert.ok(getUI('de').hintStorageChest.length > 0 && getUI('en').hintStorageChest.length > 0);
  assert.ok(getUI('de').shieldBlockingLabel.length > 0 && getUI('en').shieldBlockingLabel.length > 0);
});

// ============================================================================
// 9. BUILDING BLOCKS, PLACEABLE PLANKS, STORAGE CHEST, MESHING & COLLISION
// ============================================================================

test('Placeable planks, building blocks, storage chest recipes, custom 3D meshing, collision & blockMeta round-trip', () => {
  // Planks are now a placeable block reusing TILE_INDEX.PLANKS
  assert.equal(ITEMS.planks.category, 'block');
  assert.equal(ITEMS.planks.blockId, BLOCK_IDS.PLANKS);
  assert.equal(TILE_INDEX.PLANKS, 12);

  const s = (itemId: string): InventorySlot => ({ itemId, count: 1 });
  // Craft Storage Chest from 8x planks
  const chestGrid: (InventorySlot | null)[] = [
    s('planks'), s('planks'), s('planks'),
    s('planks'), null, s('planks'),
    s('planks'), s('planks'), s('planks'),
  ];
  assert.equal(matchCraftingRecipe(chestGrid, 3)?.id, 'craft_storage_chest');

  // Craft Shield from 6x planks + 1x iron_ingot
  const shieldGrid: (InventorySlot | null)[] = [
    s('planks'), s('iron_ingot'), s('planks'),
    s('planks'), s('planks'), s('planks'),
    null, s('planks'), null,
  ];
  assert.equal(matchCraftingRecipe(shieldGrid, 3)?.id, 'craft_shield');

  // Craft Ladder, Door, Fence, Gate, Stairs, Slabs
  const ladderGrid: (InventorySlot | null)[] = [
    s('sticks'), null, s('sticks'),
    s('sticks'), s('sticks'), s('sticks'),
    s('sticks'), null, s('sticks'),
  ];
  assert.equal(matchCraftingRecipe(ladderGrid, 3)?.id, 'craft_ladder');

  const stairsGrid: (InventorySlot | null)[] = [
    s('planks'), null, null,
    s('planks'), s('planks'), null,
    s('planks'), s('planks'), s('planks'),
  ];
  assert.equal(matchCraftingRecipe(stairsGrid, 3)?.id, 'craft_wooden_stairs');

  // Collision physics for Slabs (0.5m), Stairs (2-step), Fences (1.55m), Closed vs Open Gates & Doors
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 21.52, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_SLAB, 0, 1, { half: 'bottom' }), false);
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 21.2, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_SLAB, 0, 1, { half: 'bottom' }), true);
  // Fence blocks at y = 22.4 (1.4m above fence base -> cannot jump over 1.55m fence)
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 22.4, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_FENCE), true);
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 22.6, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_FENCE), false);
  // Open Fence Gate allows walkthrough; closed Fence Gate blocks
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 21.0, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.FENCE_GATE, 0, 1, { facing: 'S', open: false }), true);
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 21.0, 5.5, 0.32, 1.8, 5, 21, 5, BLOCK_IDS.FENCE_GATE, 0, 1, { facing: 'S', open: true }), false);
  // Open Wooden Door swings to side jamb leaving center doorway clear
  assert.equal(doesPlayerAabbOverlapBlock(5.5, 21.0, 5.85, 0.30, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_DOOR, 0, 1, { facing: 'S', open: false }), true);
  assert.equal(doesPlayerAabbOverlapBlock(5.58, 21.0, 5.85, 0.30, 1.8, 5, 21, 5, BLOCK_IDS.WOODEN_DOOR, 0, 1, { facing: 'S', open: true }), false);

  // World blockMeta persistence + wall ladder support pop + custom chunk meshing
  const world = createFlatTestWorld([[0, 0]], 20);
  world.setBlock(4, 21, 4, BLOCK_IDS.PLANKS, true, true);
  world.setBlock(5, 21, 4, BLOCK_IDS.GLASS, true, true);
  world.setBlock(6, 21, 4, BLOCK_IDS.GLASS, true, true);
  world.setBlockMeta(7, 21, 4, { facing: 'N', open: true, half: 'bottom' });
  world.setBlock(7, 21, 4, BLOCK_IDS.WOODEN_DOOR, true, true);
  world.setBlockMeta(7, 22, 4, { facing: 'N', open: true, half: 'top' });
  world.setBlock(7, 22, 4, BLOCK_IDS.WOODEN_DOOR, true, true);
  world.setBlock(8, 21, 4, BLOCK_IDS.WOODEN_FENCE, true, true);
  world.setBlockMeta(9, 21, 4, { facing: 'S', open: false });
  world.setBlock(9, 21, 4, BLOCK_IDS.FENCE_GATE, true, true);
  world.setBlockMeta(10, 21, 4, { facing: 'E' });
  world.setBlock(10, 21, 4, BLOCK_IDS.WOODEN_STAIRS, true, true);
  world.setBlockMeta(11, 21, 4, { half: 'bottom' });
  world.setBlock(11, 21, 4, BLOCK_IDS.STONE_SLAB, true, true);
  world.setBlockMeta(12, 21, 4, { facing: 'S' });
  world.setBlock(12, 21, 4, BLOCK_IDS.STORAGE_CHEST, true, true);

  // Open door is non-solid in world.isSolid; closed gate is solid
  assert.equal(world.isSolid(7, 21, 4), false);
  assert.equal(world.isSolid(9, 21, 4), true);

  // Wall ladder attached to east face of planks at (4,21,4) pops when planks break
  world.setBlockMeta(4, 21, 5, { facing: 'S' });
  world.setBlock(4, 21, 5, BLOCK_IDS.LADDER, true, true);
  world.setBlock(4, 21, 4, BLOCK_IDS.AIR, true, true);
  const popped = world.consumePoppedBlocks();
  assert.ok(popped.some((p) => p.blockId === BLOCK_IDS.LADDER && p.wx === 4 && p.wy === 21 && p.wz === 5), 'Wall ladder must pop when supporting wall is broken');

  // blockMeta round-trip
  const exportedMeta = world.exportBlockMeta();
  const restored = createFlatTestWorld([[0, 0]], 20);
  restored.loadBlockMeta(exportedMeta);
  assert.equal(restored.blockMeta.get('7,21,4')?.open, true);
  assert.equal(restored.blockMeta.get('10,21,4')?.facing, 'E');
  assert.equal(restored.blockMeta.get('11,21,4')?.half, 'bottom');

  // Verify chunkCore meshes all custom blocks cleanly (both opaque & cutout glass/door top)
  const chunk = world.getChunk(0, 0)!;
  const paddedBlocks = new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE);
  const paddedSkyTop = new Uint8Array(PADDED_SIZE * PADDED_SIZE);
  for (let ly = 0; ly < CHUNK_HEIGHT; ly++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        paddedBlocks[paddedBlockIndex(lx, ly, lz)] = chunk.blocks[localIndex(lx, ly, lz)];
      }
    }
  }
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      paddedSkyTop[paddedSkyIndex(lx, lz)] = chunk.skyTop[lz * CHUNK_SIZE + lx];
    }
  }
  const mesh = buildChunkMeshBuffers({
    cx: 0,
    cz: 0,
    seed: 1,
    paddedBlocks,
    paddedSkyTop,
    neighborLoadedMask: 0,
    atlasLayout: { tileSize: 64, pad: 4, gridCols: 8, atlasPx: 576 },
    snowLayers: [],
    blockMeta: [
      [7, 21, 4, 'N', false, true, 'bottom'],
      [7, 22, 4, 'N', false, true, 'top'],
      [9, 21, 4, 'S', false, false],
      [10, 21, 4, 'E', false],
      [11, 21, 4, 'S', false, undefined, 'bottom'],
      [12, 21, 4, 'S', false],
    ],
    grazed: [],
  });
  assert.ok(mesh.opaque && mesh.opaque.pos.length > 0, 'Opaque mesh buffers must emit custom building blocks');
  assert.ok(mesh.cutout && mesh.cutout.pos.length > 0, 'Cutout mesh buffers must emit glass & windowed door top');
});

// ============================================================================
// 10. LADDER CLIMBING PHYSICS & ACTIVE SHIELD BLOCKING
// ============================================================================

test('Ladder climbing velocity and frontal Shield blocking against skeleton arrows & zombie melee work reliably', () => {
  // Ladder climbing: climbs up, holds on sneak, descends gently otherwise
  const vyUp = stepLadderClimbVelocity({ climbingUp: true, holdingSneak: false, currentVy: 0, dt: 0.1 });
  assert.ok(vyUp > 2.5, `Expected positive climb speed, got ${vyUp}`);
  const vyHold = stepLadderClimbVelocity({ climbingUp: false, holdingSneak: true, currentVy: 2.0, dt: 0.1 });
  assert.ok(Math.abs(vyHold) < 0.05, `Sneaking on ladder should arrest vertical motion, got ${vyHold}`);
  const vyDown = stepLadderClimbVelocity({ climbingUp: false, holdingSneak: false, currentVy: 0, dt: 0.1 });
  assert.ok(vyDown < -1.5, `Releasing controls on ladder should descend gently, got ${vyDown}`);

  // Shield blocks frontal skeleton arrow completely (0 damage, 1 durability)
  const arrowBlocked = evaluateShieldBlock({
    isBlocking: true,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 0,
    playerForwardZ: -1, // facing North (-Z)
    sourceX: 0.3,
    sourceZ: -6, // skeleton in front
    rawDamage: 4,
    attackKind: 'arrow',
  });
  assert.equal(arrowBlocked.blocked, true);
  assert.equal(arrowBlocked.remainingDamage, 0);
  assert.equal(arrowBlocked.durabilityCost, 1);

  // Shield blocks frontal zombie melee and staggers attacker
  const meleeBlocked = evaluateShieldBlock({
    isBlocking: true,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 1,
    playerForwardZ: 0, // facing East (+X)
    sourceX: 1.5,
    sourceZ: 0.2,
    rawDamage: 3.5,
    attackKind: 'melee',
  });
  assert.equal(meleeBlocked.blocked, true);
  assert.equal(meleeBlocked.remainingDamage, 0);
  assert.equal(meleeBlocked.staggerAttacker, true);
  assert.ok(meleeBlocked.durabilityCost >= 1);

  // Attack from behind bypasses shield
  const backstab = evaluateShieldBlock({
    isBlocking: true,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 0,
    playerForwardZ: -1,
    sourceX: 0,
    sourceZ: 3, // behind player (+Z)
    rawDamage: 4,
    attackKind: 'melee',
  });
  assert.equal(backstab.blocked, false);
  assert.equal(backstab.remainingDamage, 4);

  // Cactus damage & unraised shield cannot block
  const cactusHit = evaluateShieldBlock({
    isBlocking: true,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 0,
    playerForwardZ: -1,
    sourceX: 0,
    sourceZ: -1,
    rawDamage: 2,
    attackKind: 'cactus',
  });
  assert.equal(cactusHit.blocked, false);

  const notBlocking = evaluateShieldBlock({
    isBlocking: false,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 0,
    playerForwardZ: -1,
    sourceX: 0,
    sourceZ: -4,
    rawDamage: 4,
    attackKind: 'arrow',
  });
  assert.equal(notBlocking.blocked, false);
});

// ============================================================================
// 11. 6 NEW CAVE TYPES (8 TOTAL) USING STRICTLY EXISTING BLOCKS
// ============================================================================

test('All 8 cave types (2 classic + 6 new) generate distinct existing-block biomes, mine chests, and DE/EN labels', async () => {
  const {
    CAVE_TYPES,
    getBiomeBlend,
    getOceanBlend,
    getTerrainHeight,
    sampleCaveAt,
    sampleCaveColumnInfo,
  } = await import('./noise');
  const { generateMineChestLoot } = await import('./rules');
  const { getCaveTypeLabel } = await import('./i18n');

  // Verify all block IDs are registered (48 base + 10 biome/bed blocks = 58)
  assert.equal(Object.keys(BLOCK_IDS).length, 58, 'Expected 58 registered BLOCK_IDS');
  assert.equal(CAVE_TYPES.length, 8, 'Expected 8 distinct cave types (2 original + 6 new)');

  // All 8 cave types have localized DE & EN labels
  for (const ct of CAVE_TYPES) {
    const de = getCaveTypeLabel(ct, 'de');
    const en = getCaveTypeLabel(ct, 'en');
    assert.ok(de && de.length > 0, `Missing DE label for cave type ${ct}`);
    assert.ok(en && en.length > 0, `Missing EN label for cave type ${ct}`);
  }
  assert.equal(getCaveTypeLabel('none', 'de'), null);

  const seed = 13371337;
  const counts: Record<string, number> = {};
  for (const ct of CAVE_TYPES) counts[ct] = 0;

  let lushGrass = 0;
  let lushLeaves = 0;
  let coralSubmerged = 0;
  let coralLanterns = 0;
  let minePlanks = 0;
  let mineFences = 0;
  let mineTorches = 0;
  let mineChests = 0;
  let dripStalactites = 0;
  let sandCaveSand = 0;

  // Scan an 11x11 chunk area (-5..5) around spawn
  for (let cx = -5; cx <= 5; cx++) {
    for (let cz = -5; cz <= 5; cz++) {
      const res = generateChunkBlocks(cx, cz, seed);
      for (const ch of res.generatedChests) {
        if (ch.kind === 'mine') mineChests++;
      }

      const baseWx = cx * CHUNK_SIZE;
      const baseWz = cz * CHUNK_SIZE;
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = baseWz + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const wx = baseWx + lx;
          const h = getTerrainHeight(wx, wz, seed);
          const biome = getBiomeBlend(wx, wz, seed);
          const ocean = getOceanBlend(wx, wz, seed);
          const col = sampleCaveColumnInfo(wx, wz, h, ocean, seed, biome);

          for (let y = 2; y <= Math.min(h - 2, 58); y++) {
            const sample = sampleCaveAt(wx, y, wz, h, ocean, seed, biome, col);
            if (!sample.carved) continue;
            counts[sample.caveType] = (counts[sample.caveType] ?? 0) + 1;

            const bid = res.blocks[localIndex(lx, y, lz)];
            const belowBid = res.blocks[localIndex(lx, y - 1, lz)];
            if (sample.caveType === 'lush_oasis') {
              if (belowBid === BLOCK_IDS.GRASS_BLOCK) lushGrass++;
              if (bid === BLOCK_IDS.LEAVES) lushLeaves++;
            } else if (sample.caveType === 'coral_grotto') {
              if (
                bid === BLOCK_IDS.CORAL_RED ||
                bid === BLOCK_IDS.CORAL_BLUE ||
                bid === BLOCK_IDS.CORAL_GOLD ||
                bid === BLOCK_IDS.SEAGRASS
              ) {
                coralSubmerged++;
              }
              if (belowBid === BLOCK_IDS.RUIN_LANTERN) coralLanterns++;
            } else if (sample.caveType === 'abandoned_mine') {
              if (bid === BLOCK_IDS.PLANKS) minePlanks++;
              if (bid === BLOCK_IDS.WOODEN_FENCE) mineFences++;
              if (bid === BLOCK_IDS.TORCH) mineTorches++;
            } else if (sample.caveType === 'dripstone_hall') {
              if (bid === BLOCK_IDS.STALACTITE) dripStalactites++;
            } else if (sample.caveType === 'sandstone_catacomb') {
              if (belowBid === BLOCK_IDS.SAND) sandCaveSand++;
            }
          }
        }
      }
    }
  }

  for (const ct of CAVE_TYPES) {
    assert.ok(counts[ct] > 100, `Expected cave type '${ct}' to generate > 100 voxels, got ${counts[ct]}`);
  }

  // Verify characteristic existing-block dressing for the new cave types
  assert.ok(lushGrass > 20, `Expected underground grass in lush_oasis, got ${lushGrass}`);
  assert.ok(lushLeaves > 10, `Expected hanging leaves in lush_oasis, got ${lushLeaves}`);
  assert.ok(coralSubmerged > 20, `Expected underwater corals/seagrass in coral_grotto, got ${coralSubmerged}`);
  assert.ok(coralLanterns > 2, `Expected glowing ruin lanterns in coral_grotto, got ${coralLanterns}`);
  assert.ok(minePlanks > 30 && mineFences > 20, `Expected mine beams (${minePlanks}) & posts (${mineFences})`);
  assert.ok(mineTorches > 5, `Expected torches in abandoned_mine, got ${mineTorches}`);
  assert.ok(mineChests >= 1, `Expected at least 1 abandoned mine chest, got ${mineChests}`);
  assert.ok(dripStalactites > 40, `Expected dense stalactites in dripstone_hall, got ${dripStalactites}`);
  assert.ok(sandCaveSand > 30, `Expected sand floors in sandstone_catacomb, got ${sandCaveSand}`);

  // Verify mine chest loot table populates valid survival/mining items
  const loot = generateMineChestLoot(32, -48, seed);
  const nonNullLoot = loot.filter((s) => s !== null);
  assert.ok(nonNullLoot.length >= 5, 'Expected rich mining loot in abandoned mine chests');
  assert.ok(nonNullLoot.some((s) => s!.itemId === 'torch'), 'Mine chest should include torches');
  assert.ok(nonNullLoot.some((s) => s!.itemId === 'iron_ingot'), 'Mine chest should include iron ingots');
});

// ============================================================================
// 12. FALLING DRIPSTONE SUPPORT COLLAPSE & BALANCED SCARCE ORE DENSITIES
// ============================================================================

test('Dripstone chains fall and shatter when upper/support block is mined, and ore densities stay realistically scarce', () => {
  const world = new VoxelWorld(13371337, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);

  // Build an isolated cavern test chamber in chunk (0,0) at y = 60..70
  const tx = 6;
  const tz = 6;
  for (let y = 60; y <= 71; y++) {
    world.setBlock(tx, y, tz, BLOCK_IDS.AIR, false, false);
  }
  world.setBlock(tx, 60, tz, BLOCK_IDS.STONE, false, false); // Cave floor
  world.setBlock(tx, 70, tz, BLOCK_IDS.STONE, false, false); // Cave ceiling
  world.setBlock(tx, 69, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 68, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 67, tz, BLOCK_IDS.STALACTITE, false, false);
  world.consumePoppedBlocks();

  // Case A: Mine ceiling stone above hanging 3-block stalactite -> all 3 detach & fall
  world.setBlock(tx, 70, tz, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlock(tx, 69, tz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(tx, 68, tz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(tx, 67, tz), BLOCK_IDS.AIR);
  assert.equal(world.getActiveFallingBlockCount(), 3, 'All 3 hanging stalactite segments should enter freefall');

  // Tick falling physics until they hit the floor at y=60 and shatter into popped drops
  for (let i = 0; i < 60; i++) {
    world.stepFallingBlocks(0.05);
  }
  assert.equal(world.getActiveFallingBlockCount(), 0, 'All falling stalactites should finish falling');
  const poppedA = world.consumePoppedBlocks().filter((p) => p.blockId === BLOCK_IDS.STALACTITE);
  assert.equal(poppedA.length, 3, 'All 3 fallen stalactite segments should shatter into collectible drops');
  assert.equal(world.getBlock(tx, 61, tz), BLOCK_IDS.AIR, 'Shattered dripstone should not stack as solid blocks on floor');

  // Case B: Mine top dripstone segment of a 3-block hanging chain -> remaining 2 lower segments fall
  world.setBlock(tx, 70, tz, BLOCK_IDS.STONE, false, false);
  world.setBlock(tx, 69, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 68, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 67, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 69, tz, BLOCK_IDS.AIR, true, true); // break upper stalactite block
  assert.equal(world.getBlock(tx, 68, tz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(tx, 67, tz), BLOCK_IDS.AIR);
  assert.equal(world.getActiveFallingBlockCount(), 2, 'Lower 2 stalactite segments should detach and fall');
  for (let i = 0; i < 60; i++) {
    world.stepFallingBlocks(0.05);
  }
  const poppedB = world.consumePoppedBlocks().filter((p) => p.blockId === BLOCK_IDS.STALACTITE);
  assert.equal(poppedB.length, 2, 'Both lower stalactite segments should shatter on landing');

  // Case C: Mine floor under a 2-block rising stalagmite -> collapses cleanly
  world.setBlock(tx, 60, tz, BLOCK_IDS.STONE, false, false);
  world.setBlock(tx, 61, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 62, tz, BLOCK_IDS.STALACTITE, false, false);
  world.setBlock(tx, 60, tz, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlock(tx, 61, tz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(tx, 62, tz), BLOCK_IDS.AIR);
  for (let i = 0; i < 60; i++) {
    world.stepFallingBlocks(0.05);
  }
  const poppedC = world.consumePoppedBlocks().filter((p) => p.blockId === BLOCK_IDS.STALACTITE);
  assert.equal(poppedC.length, 2, 'Unsupported stalagmite segments should fall and shatter');

  // Ore scarcity sanity bounds across 49 chunks (-3..3)
  let coal = 0;
  let iron = 0;
  let gold = 0;
  let diamond = 0;
  const chunks = 49;
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      const { blocks } = generateChunkBlocks(cx, cz, 13371337);
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i] === BLOCK_IDS.COAL_ORE) coal++;
        else if (blocks[i] === BLOCK_IDS.IRON_ORE) iron++;
        else if (blocks[i] === BLOCK_IDS.GOLD_ORE) gold++;
        else if (blocks[i] === BLOCK_IDS.DIAMOND_ORE) diamond++;
      }
    }
  }
  assert.ok(coal / chunks >= 5 && coal / chunks <= 15, `Coal per chunk should be ~10, got ${(coal / chunks).toFixed(1)}`);
  assert.ok(iron / chunks >= 2.0 && iron / chunks <= 7.5, `Iron per chunk should be ~4.5, got ${(iron / chunks).toFixed(1)}`);
  assert.ok(gold / chunks >= 0.5 && gold / chunks <= 3.2, `Gold per chunk should be ~1.8, got ${(gold / chunks).toFixed(1)}`);
  assert.ok(diamond / chunks >= 0.15 && diamond / chunks <= 1.2, `Diamond per chunk should be ~0.55, got ${(diamond / chunks).toFixed(2)}`);
  assert.ok(diamond > 0 && diamond < gold && gold < iron && iron < coal, 'Strict rarity ordering must hold');
});

// ============================================================================
// 13. CONNECTING STAIRS, DOUBLE STORAGE CHESTS & FLAT UNDERGROUND WATER TABLE
// ============================================================================

test('Corner stairs auto-connect (inner/outer), Double Chests merge visually & across 54 slots, and cave water has sky occlusion with no floating walls', async () => {
  const {
    createInitialInventory,
    createSlotItem,
    getDoubleChestPartnerOffset,
    quickTransferChestSlot,
    resolveConnectedStairUpperBoxes,
  } = await import('./rules');
  const { buildChunkMeshBuffers, PADDED_SIZE, paddedBlockIndex } = await import('./chunkCore');
  const { CAVE_WATER_LEVEL, getBiomeBlend, getOceanBlend, getTerrainHeight, sampleCaveAt, sampleCaveColumnInfo } =
    await import('./noise');
  const { getUI } = await import('./i18n');

  // 1. Connecting Corner Stairs: straight, outer corner (1 quadrant), inner corner (3-quadrant L)
  const straight = resolveConnectedStairUpperBoxes('S', () => null);
  assert.equal(straight.kind, 'straight');
  assert.equal(straight.boxes.length, 1);
  assert.deepEqual(straight.boxes[0], [0, 0.5, 0.5, 1, 1, 1]);

  // Outer corner: S stair with an E stair behind it at (0, +1) -> SE quadrant only [0.5,0.5,0.5 .. 1,1,1]
  const outer = resolveConnectedStairUpperBoxes('S', (dx, dz) => (dx === 0 && dz === 1 ? 'E' : null));
  assert.equal(outer.kind, 'outer');
  assert.equal(outer.boxes.length, 1);
  assert.deepEqual(outer.boxes[0], [0.5, 0.5, 0.5, 1, 1, 1]);

  // Inner corner: S stair with an E stair in front of it at (0, -1) -> back half + NE quadrant
  const inner = resolveConnectedStairUpperBoxes('S', (dx, dz) => (dx === 0 && dz === -1 ? 'E' : null));
  assert.equal(inner.kind, 'inner');
  assert.equal(inner.boxes.length, 2);
  assert.deepEqual(inner.boxes[1], [0.5, 0.5, 0, 1, 1, 0.5]);

  // 2. Double Chest partner offsets are exact opposites for all 4 facings
  for (const f of ['N', 'S', 'E', 'W'] as const) {
    const [lx, lz] = getDoubleChestPartnerOffset(f, 'left');
    const [rx, rz] = getDoubleChestPartnerOffset(f, 'right');
    assert.equal(lx, -rx, `Left/right X offsets must cancel for facing ${f}`);
    assert.equal(lz, -rz, `Left/right Z offsets must cancel for facing ${f}`);
    assert.equal(Math.abs(lx) + Math.abs(lz), 1, `Partner must be orthogonally adjacent for facing ${f}`);
  }

  // 3. Double Chest 54-slot Shift+Click quick transfer
  const doubleSlots = new Array(54).fill(null);
  doubleSlots[40] = createSlotItem('diamond', 6);
  const playerInv = createInitialInventory();
  const movedOut = quickTransferChestSlot(doubleSlots, playerInv, 'chest', 40);
  assert.equal(movedOut.moved, true);
  assert.equal(movedOut.chestSlots.length, 54);
  assert.equal(movedOut.chestSlots[40], null);
  assert.equal(movedOut.playerSlots[0]?.itemId, 'diamond');
  assert.equal(movedOut.playerSlots[0]?.count, 6);

  const movedBack = quickTransferChestSlot(movedOut.chestSlots, movedOut.playerSlots, 'player', 0);
  assert.equal(movedBack.moved, true);
  assert.equal(movedBack.chestSlots.length, 54);
  assert.equal(movedBack.chestSlots[0]?.itemId, 'diamond');
  assert.equal(movedBack.playerSlots[0], null);

  // 4. Breaking one half of a paired Double Chest cleanly unpairs the surviving half
  const world = new VoxelWorld(13371337, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  world.setBlock(4, 55, 4, BLOCK_IDS.STORAGE_CHEST, true, true);
  world.setBlock(5, 55, 4, BLOCK_IDS.STORAGE_CHEST, true, true);
  world.setBlockMeta(4, 55, 4, { facing: 'S', chestHalf: 'left' });
  world.setBlockMeta(5, 55, 4, { facing: 'S', chestHalf: 'right' });
  world.setBlock(4, 55, 4, BLOCK_IDS.AIR, true, true); // break left half
  assert.equal(world.blockMeta.get('4,55,4'), undefined);
  assert.equal(world.blockMeta.get('5,55,4')?.chestHalf, undefined, 'Surviving chest half must unpair to single chest');
  assert.equal(world.blockMeta.get('5,55,4')?.facing, 'S', 'Surviving chest keeps its facing');

  // 5. Seamless Double Chest mesh skips shared internal wall & Water mesh includes sky occlusion
  const paddedBlocks = new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE);
  const paddedSkyTop = new Uint8Array(PADDED_SIZE * PADDED_SIZE);
  // Roof at y=20 over underground water at y=6 -> low water.sky; open sky water at (10, 6, 10) -> sky=1.0
  paddedBlocks[paddedBlockIndex(4, 20, 4)] = BLOCK_IDS.STONE;
  paddedBlocks[paddedBlockIndex(4, 6, 4)] = BLOCK_IDS.WATER;
  paddedBlocks[paddedBlockIndex(10, 6, 10)] = BLOCK_IDS.WATER;
  paddedBlocks[paddedBlockIndex(6, 12, 6)] = BLOCK_IDS.STORAGE_CHEST;
  paddedBlocks[paddedBlockIndex(7, 12, 6)] = BLOCK_IDS.STORAGE_CHEST;
  paddedSkyTop[(4 + 1) * PADDED_SIZE + (4 + 1)] = 20;
  paddedSkyTop[(10 + 1) * PADDED_SIZE + (10 + 1)] = 0;

  const meshRes = buildChunkMeshBuffers({
    cx: 0,
    cz: 0,
    seed: 1,
    paddedBlocks,
    paddedSkyTop,
    neighborLoadedMask: 15,
    atlasLayout: { tileSize: 64, pad: 4, gridCols: 8, atlasPx: 576 },
    snowLayers: [],
    blockMeta: [
      [6, 12, 6, 'S', false, undefined, undefined, 'left'],
      [7, 12, 6, 'S', false, undefined, undefined, 'right'],
    ],
    grazed: [],
  });
  assert.ok(meshRes.opaque && meshRes.opaque.pos.length > 0, 'Double chest should emit opaque mesh');
  assert.ok(meshRes.water && meshRes.water.sky.length === meshRes.water.pos.length / 3, 'Water mesh must emit matching sky attribute');
  const minSky = Math.min(...Array.from(meshRes.water!.sky));
  const maxSky = Math.max(...Array.from(meshRes.water!.sky));
  assert.ok(minSky < 0.25 && maxSky > 0.9, `Expected dark underground water sky (${minSky}) & bright open-sky water (${maxSky})`);

  // 6. Unified flat cave water table: no natural cave has water at wy > CAVE_WATER_LEVEL or dry air at wy <= CAVE_WATER_LEVEL
  for (let wx = -48; wx <= 48; wx += 3) {
    for (let wz = -48; wz <= 48; wz += 3) {
      const h = getTerrainHeight(wx, wz, 13371337);
      const bi = getBiomeBlend(wx, wz, 13371337);
      const oc = getOceanBlend(wx, wz, 13371337);
      const col = sampleCaveColumnInfo(wx, wz, h, oc, 13371337, bi);
      for (let wy = 2; wy <= Math.min(54, h - 3); wy++) {
        const s = sampleCaveAt(wx, wy, wz, h, oc, 13371337, bi, col);
        if (!s.carved || s.caveType === 'abandoned_mine') continue;
        assert.equal(
          s.hasAquiferWater,
          wy <= CAVE_WATER_LEVEL,
          `Cave water table must be uniformly flat at y <= ${CAVE_WATER_LEVEL} (saw y=${wy}, type=${s.caveType}, water=${s.hasAquiferWater})`
        );
      }
    }
  }

  // 7. Double Chest DE/EN UI labels exist
  assert.ok(getUI('de').doubleChestTitle.length > 0 && getUI('de').hintDoubleChest.length > 0);
  assert.ok(getUI('en').doubleChestTitle.length > 0 && getUI('en').hintDoubleChest.length > 0);
});

// ============================================================================
// 14. CHEST CONTENT DROPS, DEEPER WORLD, DARK CAVE MONSTERS, BALANCED CAVES & ZERO UNDERGROUND WIND SWAY
// ============================================================================

test('Chest destruction extracts all stored contents, dark caves spawn monsters when unlit, caves are longer & cohesive (1-3 types), and underground foliage has zero wind sway', async () => {
  const {
    CAVE_SPAWN_MAX_BLOCK_LIGHT,
    computeHostileNightCap,
    createEmptyChestSlots,
    createSlotItem,
    extractContainerDropStacks,
    findDarkCaveSpawnY,
    isValidDarkCaveSpawn,
  } = await import('./rules');
  const { buildChunkMeshBuffers, PADDED_SIZE, paddedBlockIndex } = await import('./chunkCore');
  const {
    CAVE_WATER_LEVEL,
    getBiomeBlend,
    getOceanBlend,
    getTerrainHeight,
    sampleCaveAt,
    sampleCaveColumnInfo,
  } = await import('./noise');

  // 1. Chest destruction drops: preserves itemId, count, durability, and treasureTarget without losing any stack
  const chestSlots = createEmptyChestSlots();
  chestSlots[0] = createSlotItem('diamond', 4);
  chestSlots[5] = { itemId: 'iron_pickaxe', count: 1, durability: 87 };
  chestSlots[12] = { itemId: 'treasure_map', count: 1, treasureTarget: { x: -120, z: 48 } };
  chestSlots[26] = createSlotItem('torch', 16);
  const droppedStacks = extractContainerDropStacks(chestSlots);
  assert.equal(droppedStacks.length, 4, 'All 4 non-empty chest stacks must drop on destruction');
  assert.equal(droppedStacks[0].itemId, 'diamond');
  assert.equal(droppedStacks[0].count, 4);
  assert.equal(droppedStacks[1].itemId, 'iron_pickaxe');
  assert.equal(droppedStacks[1].durability, 87, 'Damaged tool durability must be preserved when chest breaks');
  assert.deepEqual(droppedStacks[2].treasureTarget, { x: -120, z: 48 }, 'Treasure map target must be preserved');
  assert.equal(droppedStacks[3].itemId, 'torch');
  assert.equal(droppedStacks[3].count, 16);
  assert.deepEqual(extractContainerDropStacks(null), []);

  // 2. Deeper world dimensions & sea level
  assert.equal(CHUNK_HEIGHT, 192, 'World height should be expanded to 192 for deep underground exploration');
  assert.equal(WATER_LEVEL, 64, 'Sea level should sit at y=64 leaving ~64 blocks of underground strata');
  assert.equal(CAVE_WATER_LEVEL, 18, 'Underground aquifer water table should sit deep at y=18');
  assert.ok(getTerrainHeight(0, 0, 13371337) >= WATER_LEVEL + 4, 'Spawn plateau must sit well above raised sea level');

  // 3. Dark cave monster spawning: valid in unlit underground cave, suppressed by torches, suppressed under open sky
  const world = new VoxelWorld(13371337, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  const cx = 8;
  const cz = 8;
  const surfY = world.getSurfaceY(cx, cz);
  const caveFloorY = 28;
  // Carve a dark enclosed 3x3x3 cave pocket underground at y = 29..31 with solid stone ceiling & floor
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      world.setBlock(cx + dx, caveFloorY, cz + dz, BLOCK_IDS.STONE, false, false);
      world.setBlock(cx + dx, caveFloorY + 1, cz + dz, BLOCK_IDS.AIR, false, false);
      world.setBlock(cx + dx, caveFloorY + 2, cz + dz, BLOCK_IDS.AIR, false, false);
      world.setBlock(cx + dx, caveFloorY + 3, cz + dz, BLOCK_IDS.AIR, false, false);
      world.setBlock(cx + dx, caveFloorY + 4, cz + dz, BLOCK_IDS.STONE, false, false);
    }
  }
  // Ensure solid opaque ceiling above pocket so it is not sky-exposed
  world.setBlock(cx, surfY - 1, cz, BLOCK_IDS.STONE, false, false);
  assert.equal(world.isSkyExposed(cx, caveFloorY + 1, cz), false);
  assert.equal(world.getBlockLight(cx, caveFloorY + 1, cz), 0);
  assert.equal(
    isValidDarkCaveSpawn(world, cx, caveFloorY + 1, cz, surfY, CAVE_SPAWN_MAX_BLOCK_LIGHT),
    true,
    'Dark unlit underground cave floor must allow monster spawning'
  );
  const foundCaveY = findDarkCaveSpawnY(world, cx, cz, surfY, caveFloorY + 1, 10, CAVE_SPAWN_MAX_BLOCK_LIGHT);
  assert.equal(foundCaveY, caveFloorY + 1, 'findDarkCaveSpawnY must locate the dark cave floor');

  // Place a torch inside the cave -> block light rises above threshold and suppresses monster spawning
  world.setBlock(cx + 1, caveFloorY + 1, cz, BLOCK_IDS.TORCH, true, false);
  assert.ok(world.getBlockLight(cx, caveFloorY + 1, cz) > CAVE_SPAWN_MAX_BLOCK_LIGHT, 'Nearby torch must light cave');
  assert.equal(
    isValidDarkCaveSpawn(world, cx, caveFloorY + 1, cz, surfY, CAVE_SPAWN_MAX_BLOCK_LIGHT),
    false,
    'Lit cave near a torch must block monster spawning'
  );

  // Daytime cap stays 1 on sunlit surface, but rises to 2..6 when player is underground in caves
  assert.equal(computeHostileNightCap(1.0, false, 1.0, false), 1);
  assert.ok(computeHostileNightCap(0.8, false, 1.0, true) >= 4, 'Underground daytime cap must allow dark cave monsters');

  // 4. Caves are rarer overall, stretch long distances, and stay cohesive (1-3 types per cave, never 5-8 jumbled)
  const grid = new Map<string, string>();
  let totalSub = 0;
  for (let wx = -112; wx <= 112; wx += 2) {
    for (let wz = -112; wz <= 112; wz += 2) {
      const h = getTerrainHeight(wx, wz, 13371337);
      const bi = getBiomeBlend(wx, wz, 13371337);
      const oc = getOceanBlend(wx, wz, 13371337);
      const col = sampleCaveColumnInfo(wx, wz, h, oc, 13371337, bi);
      for (let wy = 2; wy <= Math.min(h - 3, 56); wy += 2) {
        totalSub++;
        const s = sampleCaveAt(wx, wy, wz, h, oc, 13371337, bi, col);
        if (s.carved) grid.set(`${wx},${wy},${wz}`, s.caveType);
      }
    }
  }
  const carvedRatio = grid.size / Math.max(1, totalSub);
  assert.ok(
    carvedRatio > 0.01 && carvedRatio < 0.08,
    `Caves should be balanced & rarer overall (1%..8% of deep stone), got ${(carvedRatio * 100).toFixed(2)}%`
  );

  const seen = new Set<string>();
  let longestSpan = 0;
  let majorCaves = 0;
  let cohesiveCaves = 0;
  let maxTypesInSingleCave = 0;
  for (const k of grid.keys()) {
    if (seen.has(k)) continue;
    const q = [k];
    seen.add(k);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const types = new Set<string>();
    let sz = 0;
    while (q.length > 0) {
      const cur = q.pop()!;
      sz++;
      types.add(grid.get(cur)!);
      const [x, y, z] = cur.split(',').map(Number);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      for (const [dx, dy, dz] of [
        [2, 0, 0],
        [-2, 0, 0],
        [0, 2, 0],
        [0, -2, 0],
        [0, 0, 2],
        [0, 0, -2],
      ]) {
        const nk = `${x + dx},${y + dy},${z + dz}`;
        if (!seen.has(nk) && grid.has(nk)) {
          seen.add(nk);
          q.push(nk);
        }
      }
    }
    if (sz >= 15) {
      majorCaves++;
      const span = Math.hypot(maxX - minX, maxZ - minZ);
      if (span > longestSpan) longestSpan = span;
      if (types.size <= 3) cohesiveCaves++;
      if (types.size > maxTypesInSingleCave) maxTypesInSingleCave = types.size;
    }
  }
  assert.ok(majorCaves >= 5, `Expected multiple distinct cave systems, got ${majorCaves}`);
  assert.ok(longestSpan >= 60, `Expected long-extending caves (>= 60 blocks), longest was ${longestSpan.toFixed(1)}`);
  assert.ok(
    cohesiveCaves / majorCaves >= 0.85 && maxTypesInSingleCave <= 4,
    `Caves must stay cohesive (1-3 types each); cohesive=${cohesiveCaves}/${majorCaves}, maxTypes=${maxTypesInSingleCave}`
  );

  // 5. Underground wind sway is strictly 0 for leaves, tall grass & flowers, while open-sky surface foliage sways > 0
  const atlasLayout = { tileSize: 64, pad: 4, gridCols: 8, atlasPx: 576 };

  const buildSingleFoliageSway = (blockId: number, underground: boolean): number => {
    const pBlocks = new Uint8Array(PADDED_SIZE * CHUNK_HEIGHT * PADDED_SIZE);
    const pSkyTop = new Uint8Array(PADDED_SIZE * PADDED_SIZE);
    pBlocks[paddedBlockIndex(6, 20, 6)] = BLOCK_IDS.GRASS_BLOCK;
    pBlocks[paddedBlockIndex(6, 21, 6)] = blockId;
    if (underground) {
      pBlocks[paddedBlockIndex(6, 30, 6)] = BLOCK_IDS.STONE;
      pSkyTop[(6 + 1) * PADDED_SIZE + (6 + 1)] = 30;
    } else {
      pSkyTop[(6 + 1) * PADDED_SIZE + (6 + 1)] = 20;
    }
    const mesh = buildChunkMeshBuffers({
      cx: 0,
      cz: 0,
      seed: 1,
      paddedBlocks: pBlocks,
      paddedSkyTop: pSkyTop,
      neighborLoadedMask: 15,
      atlasLayout,
      snowLayers: [],
      blockMeta: [],
      grazed: [],
    });
    assert.ok(mesh.cutout && mesh.cutout.sway.length > 0, `Expected cutout mesh for block ${blockId}`);
    return Math.max(...Array.from(mesh.cutout!.sway));
  };

  for (const foliageId of [BLOCK_IDS.LEAVES, BLOCK_IDS.TALL_GRASS, BLOCK_IDS.ROSE, BLOCK_IDS.DANDELION]) {
    const ugSway = buildSingleFoliageSway(foliageId, true);
    const skySway = buildSingleFoliageSway(foliageId, false);
    assert.equal(ugSway, 0, `Underground block ${foliageId} must have zero wind sway, got ${ugSway}`);
    assert.ok(skySway > 0.1, `Open-sky surface block ${foliageId} must sway in wind, got ${skySway}`);
  }
});

