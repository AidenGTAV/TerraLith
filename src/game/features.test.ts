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
  getBlockDrop,
  matchCraftingRecipe,
  stepFurnace,
  type InventorySlot,
} from './rules';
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
  assert.ok(phrase.durationSec >= 12);
  assert.ok(phrase.events.some((e) => e.voice === 'piano'));
  assert.ok(phrase.events.some((e) => e.voice === 'pad'));
  for (let i = 1; i < phrase.events.length; i++) {
    assert.ok(phrase.events[i].delaySec >= phrase.events[i - 1].delaySec, 'Events must be sorted by delaySec');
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

  // Advance until phrase completes and transitions back to silence
  for (let i = 0; i < 300 && sched.phase === 'playing'; i++) {
    sched = stepMusicScheduler(sched, 0.2, env, rng).state;
  }
  assert.equal(sched.phase, 'silence');
  assert.ok(sched.timerSec >= 22 && sched.timerSec <= 46, `Expected 22-46s silence, got ${sched.timerSec}`);
});
