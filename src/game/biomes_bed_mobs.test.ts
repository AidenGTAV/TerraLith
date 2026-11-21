import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCK_IDS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  RECIPES,
  WATER_LEVEL,
} from './constants';
import {
  findNearestBiomeCoord,
  getBiomeName,
  getTerrainHeight,
  isColdSnowyZoneAt,
  isPermanentSnowColumn,
  resolveLocalPrecipitationType,
  sampleBiomeProfile,
} from './noise';
import { buildChunkMeshBuffers, paddedBlockIndex } from './chunkCore';
import {
  addItemToInventory,
  canCraftQuickRecipe,
  canFeedAnimalItem,
  canSleepNow,
  canTameWolfItem,
  computeExplosionDamage,
  craftFromGrid,
  createInitialInventory,
  evaluateShieldBlock,
  executeQuickCraft,
  getBedPartnerOffset,
  getWolfMeatHealAmount,
  isSpiderHostileAt,
  matchCraftingRecipe,
} from './rules';
import {
  executeCommand,
  getAutocompleteSuggestions,
  resolveBiomeId,
  resolveMobId,
  type CommandActions,
  type CommandContext,
  type SummonableMobId,
} from './commands';
import { VoxelWorld } from './world';

function createHeadlessWorld(seed = 4242): VoxelWorld {
  const fakeAtlas = { tileSize: 64, pad: 4, gridCols: 9, atlasPx: 648 } as never;
  return new VoxelWorld(seed, fakeAtlas, null as never, null as never, null as never);
}

test('New Biomes: Taiga, Mountains, Birch Forest & Swamp exist and preserve spawn plateau', () => {
  const seed = 4242;

  // Spawn plateau near (0, 0) remains temperate Plains
  const spawnProfile = sampleBiomeProfile(0, 0, seed);
  assert.equal(spawnProfile.id, 'plains');
  assert.equal(getBiomeName(spawnProfile.desertBlend, spawnProfile.oceanBlend, spawnProfile.id), 'Plains');

  // All 4 new biomes can be located within exploring distance
  const taiga = findNearestBiomeCoord(0, 0, 'taiga', seed, 480, 12);
  const mountains = findNearestBiomeCoord(0, 0, 'mountains', seed, 480, 12);
  const birch = findNearestBiomeCoord(0, 0, 'birch_forest', seed, 480, 12);
  const swamp = findNearestBiomeCoord(0, 0, 'swamp', seed, 480, 12);

  assert.ok(taiga, 'Expected Taiga biome within 480 blocks of spawn');
  assert.ok(mountains, 'Expected Mountains biome within 480 blocks of spawn');
  assert.ok(birch, 'Expected Birch Forest biome within 480 blocks of spawn');
  assert.ok(swamp, 'Expected Swamp biome within 480 blocks of spawn');

  assert.equal(sampleBiomeProfile(taiga.x, taiga.z, seed).id, 'taiga');
  assert.equal(sampleBiomeProfile(mountains.x, mountains.z, seed).id, 'mountains');
  assert.equal(sampleBiomeProfile(birch.x, birch.z, seed).id, 'birch_forest');
  assert.equal(sampleBiomeProfile(swamp.x, swamp.z, seed).id, 'swamp');

  assert.equal(getBiomeName(0, 0, 'taiga'), 'Taiga');
  assert.equal(getBiomeName(0, 0, 'mountains'), 'Gebirge');
  assert.equal(getBiomeName(0, 0, 'birch_forest'), 'Birkenwald');
  assert.equal(getBiomeName(0, 0, 'swamp'), 'Sumpf');

  // Verify worldgen emits authentic biome signature blocks for each of the 4 biomes
  const world = createHeadlessWorld(seed);

  // 1) Taiga: spruce wood/leaves + snow layer
  world.ensureAreaSync(taiga.x, taiga.z, 2);
  let taigaSpruce = 0;
  let taigaSnow = 0;
  for (let dz = -24; dz <= 24; dz++) {
    for (let dx = -24; dx <= 24; dx++) {
      const wx = taiga.x + dx;
      const wz = taiga.z + dz;
      for (let y = WATER_LEVEL; y < CHUNK_HEIGHT - 1; y++) {
        const b = world.getBlock(wx, y, wz);
        if (b === BLOCK_IDS.SPRUCE_WOOD || b === BLOCK_IDS.SPRUCE_LEAVES) taigaSpruce++;
        if (b === BLOCK_IDS.SNOW_LAYER) taigaSnow++;
      }
    }
  }
  assert.ok(taigaSpruce > 0, 'Taiga should generate spruce trees');
  assert.ok(taigaSnow > 0, 'Taiga should generate permanent snow cover');

  // 2) Mountains: elevated cliff terrain with exposed stone/ores
  world.ensureAreaSync(mountains.x, mountains.z, 2);
  let maxMountainY = 0;
  let exposedOreOrStone = 0;
  for (let dz = -24; dz <= 24; dz++) {
    for (let dx = -24; dx <= 24; dx++) {
      const wx = mountains.x + dx;
      const wz = mountains.z + dz;
      const h = getTerrainHeight(wx, wz, seed);
      if (h > maxMountainY) maxMountainY = h;
      for (let y = WATER_LEVEL + 10; y < CHUNK_HEIGHT - 1; y++) {
        const b = world.getBlock(wx, y, wz);
        if (
          b === BLOCK_IDS.STONE ||
          b === BLOCK_IDS.COAL_ORE ||
          b === BLOCK_IDS.IRON_ORE ||
          b === BLOCK_IDS.GOLD_ORE
        ) {
          exposedOreOrStone++;
        }
      }
    }
  }
  assert.ok(maxMountainY >= WATER_LEVEL + 18, `Mountains should rise steeply (got maxY=${maxMountainY})`);
  assert.ok(exposedOreOrStone > 40, 'Mountains should contain prominent rocky cliff/ore strata');

  // 3) Birch Forest: birch wood & birch leaves
  world.ensureAreaSync(birch.x, birch.z, 2);
  let birchCount = 0;
  for (let dz = -24; dz <= 24; dz++) {
    for (let dx = -24; dx <= 24; dx++) {
      const wx = birch.x + dx;
      const wz = birch.z + dz;
      for (let y = WATER_LEVEL; y < CHUNK_HEIGHT - 1; y++) {
        const b = world.getBlock(wx, y, wz);
        if (b === BLOCK_IDS.BIRCH_WOOD || b === BLOCK_IDS.BIRCH_LEAVES) birchCount++;
      }
    }
  }
  assert.ok(birchCount > 0, 'Birch Forest should generate birch trees');

  // 4) Swamp: swamp mud, shallow marsh water, lily pads or vines
  world.ensureAreaSync(swamp.x, swamp.z, 2);
  let swampMud = 0;
  let swampFlora = 0;
  for (let dz = -24; dz <= 24; dz++) {
    for (let dx = -24; dx <= 24; dx++) {
      const wx = swamp.x + dx;
      const wz = swamp.z + dz;
      for (let y = WATER_LEVEL - 4; y < WATER_LEVEL + 16; y++) {
        const b = world.getBlock(wx, y, wz);
        if (b === BLOCK_IDS.SWAMP_MUD) swampMud++;
        if (b === BLOCK_IDS.LILY_PAD || b === BLOCK_IDS.VINE) swampFlora++;
      }
    }
  }
  assert.ok(swampMud > 0, 'Swamp should generate swamp mud');
  assert.ok(swampFlora > 0, 'Swamp should generate lily pads or hanging vines');
});

test('Permanent Snow: Taiga snow survives sunny melting while temperate snow melts', () => {
  const seed = 4242;
  const taiga = findNearestBiomeCoord(0, 0, 'taiga', seed, 480, 12);
  assert.ok(taiga);

  const world = createHeadlessWorld(seed);
  world.ensureAreaSync(taiga.x, taiga.z, 1);

  // Pick a Taiga column with permanent snow
  const taigaGroundY = getTerrainHeight(taiga.x, taiga.z, seed);
  assert.equal(isPermanentSnowColumn(taiga.x, taiga.z, taigaGroundY + 1, seed), true);
  assert.equal(isPermanentSnowColumn(0, 0, WATER_LEVEL + 4, seed), false);

  world.setBlock(taiga.x, taigaGroundY + 1, taiga.z, BLOCK_IDS.SNOW_LAYER, true, false);
  // Step sunny melting aggressively around Taiga center
  for (let i = 0; i < 40; i++) {
    world.stepSnowMelting(taiga.x, taiga.z, 12);
  }
  assert.equal(
    world.getBlock(taiga.x, taigaGroundY + 1, taiga.z),
    BLOCK_IDS.SNOW_LAYER,
    'Permanent Taiga snow must not melt in sunny weather'
  );
});

test('Bed & Plank Interchangeability: craft_bed, spruce/birch planks, partner offsets, and sleep rules', () => {
  // Spruce & Birch logs craft into their matching planks
  const spruceGrid = [{ itemId: 'spruce_wood', count: 1 }, null, null, null];
  assert.equal(matchCraftingRecipe(spruceGrid, 2)?.id, 'spruce_planks_from_wood');
  assert.equal(craftFromGrid(spruceGrid, 2).output?.itemId, 'spruce_planks');

  const birchGrid = [{ itemId: 'birch_wood', count: 1 }, null, null, null];
  assert.equal(matchCraftingRecipe(birchGrid, 2)?.id, 'birch_planks_from_wood');
  assert.equal(craftFromGrid(birchGrid, 2).output?.itemId, 'birch_planks');

  // Bed crafts on 3x3 with Oak, Spruce, Birch, or mixed planks + 3x Wool
  for (const plankIds of [
    ['planks', 'planks', 'planks'],
    ['spruce_planks', 'spruce_planks', 'spruce_planks'],
    ['birch_planks', 'birch_planks', 'birch_planks'],
    ['planks', 'spruce_planks', 'birch_planks'],
  ]) {
    const bedGrid = [
      null, null, null,
      { itemId: 'wool', count: 1 }, { itemId: 'wool', count: 1 }, { itemId: 'wool', count: 1 },
      { itemId: plankIds[0], count: 1 }, { itemId: plankIds[1], count: 1 }, { itemId: plankIds[2], count: 1 },
    ];
    assert.equal(matchCraftingRecipe(bedGrid, 3)?.id, 'craft_bed');
    const crafted = craftFromGrid(bedGrid, 3);
    assert.equal(crafted.output?.itemId, 'bed');
    assert.equal(crafted.output?.count, 1);
  }

  // Quick-craft bed using spruce_planks + birch_planks interchangeably
  const bedRecipe = RECIPES.find((r) => r.id === 'craft_bed')!;
  let inv = createInitialInventory();
  inv = addItemToInventory(inv, 'wool', 3).slots;
  inv = addItemToInventory(inv, 'spruce_planks', 2).slots;
  inv = addItemToInventory(inv, 'birch_planks', 1).slots;
  assert.equal(canCraftQuickRecipe(inv, bedRecipe), true);
  const quickRes = executeQuickCraft(inv, bedRecipe);
  assert.equal(quickRes.crafted, true);

  // Bed partner offsets for foot <-> head across all 4 cardinal facings
  for (const f of ['N', 'S', 'E', 'W'] as const) {
    const [fdx, fdz] = getBedPartnerOffset(f, 'foot');
    const [hdx, hdz] = getBedPartnerOffset(f, 'head');
    assert.equal(fdx + hdx, 0);
    assert.equal(fdz + hdz, 0);
    assert.equal(Math.abs(fdx) + Math.abs(fdz), 1);
  }

  // Sleep eligibility: blocked during sunny noon, allowed at night, allowed in thunderstorm, blocked by nearby monsters
  assert.deepEqual(canSleepNow(0.5, 'sunny', false), { allowed: false, reason: 'daytime' });
  assert.deepEqual(canSleepNow(0.88, 'sunny', false), { allowed: true });
  assert.deepEqual(canSleepNow(0.5, 'thunderstorm', false), { allowed: true });
  assert.deepEqual(canSleepNow(0.88, 'sunny', true), { allowed: false, reason: 'monsters' });
});

test('Spiders, Creepers, Wolves & Breeding: combat, explosion crater, taming, and feeding rules', () => {
  // Spider hostility: passive in bright daylight unless provoked; hostile at night or in dark shelter
  assert.equal(isSpiderHostileAt(0.6, 0, 10, false), false);
  assert.equal(isSpiderHostileAt(0.6, 25, 10, false), true);
  assert.equal(isSpiderHostileAt(-0.2, 0, 10, false), true);
  assert.equal(isSpiderHostileAt(0.6, 0, 10, true), true);

  // Creeper blast damage attenuation & frontal shield mitigation
  const closeDmg = computeExplosionDamage(0.5, 5.0, 14);
  const midDmg = computeExplosionDamage(2.5, 5.0, 14);
  const farDmg = computeExplosionDamage(5.2, 5.0, 14);
  assert.ok(closeDmg > midDmg && midDmg > 0);
  assert.equal(farDmg, 0);

  const shieldBlast = evaluateShieldBlock({
    isBlocking: true,
    playerX: 0,
    playerZ: 0,
    playerForwardX: 0,
    playerForwardZ: 1,
    sourceX: 0,
    sourceZ: 2.5,
    rawDamage: 12,
    attackKind: 'explosion',
  });
  assert.equal(shieldBlast.blocked, true);
  assert.ok(shieldBlast.remainingDamage < 12 && shieldBlast.remainingDamage > 0);

  // Explosion crater destroys dirt/grass/stone but preserves Bedrock and Water
  const world = createHeadlessWorld(1234);
  world.ensureAreaSync(0, 0, 1);
  const cy = Math.max(6, Math.floor(world.getSurfaceY(4, 4)));
  // Construct deterministic test column around (4, cy, 4)
  world.setBlock(4, cy, 4, BLOCK_IDS.DIRT, true, false);
  world.setBlock(5, cy, 4, BLOCK_IDS.PLANKS, true, false);
  world.setBlock(4, cy, 5, BLOCK_IDS.WATER, true, false);
  world.setBlock(3, cy, 4, BLOCK_IDS.BEDROCK, true, false);

  const destroyed = world.applyExplosionCrater(4.5, cy + 0.5, 4.5, 2.8);
  assert.ok(destroyed.length >= 2, 'Explosion should destroy nearby destructible blocks');
  assert.equal(world.getBlock(4, cy, 4), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(5, cy, 4), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(4, cy, 5), BLOCK_IDS.WATER, 'Water must be preserved by explosions');
  assert.equal(world.getBlock(3, cy, 4), BLOCK_IDS.BEDROCK, 'Bedrock must be indestructible');

  // Wolf taming (bones) & meat healing
  assert.equal(canTameWolfItem('bone'), true);
  assert.equal(canTameWolfItem('apple'), false);
  assert.ok(getWolfMeatHealAmount('cooked_beef') > getWolfMeatHealAmount('raw_beef'));
  assert.equal(getWolfMeatHealAmount('tall_grass'), 0);

  // Animal feeding / breeding items
  assert.equal(canFeedAnimalItem('cow', 'tall_grass'), true);
  assert.equal(canFeedAnimalItem('sheep', 'dandelion'), true);
  assert.equal(canFeedAnimalItem('chicken', 'rose'), true);
  assert.equal(canFeedAnimalItem('pig', 'apple'), true);
  assert.equal(canFeedAnimalItem('pig', 'dandelion'), true);
  assert.equal(canFeedAnimalItem('pig', 'tall_grass'), false);
  assert.equal(canFeedAnimalItem('cow', 'stone'), false);
});

test('Commands: /locatebiome and /summon support new biomes and mobs with DE/EN aliases', () => {
  assert.equal(resolveBiomeId('taiga'), 'taiga');
  assert.equal(resolveBiomeId('gebirge'), 'mountains');
  assert.equal(resolveBiomeId('birkenwald'), 'birch_forest');
  assert.equal(resolveBiomeId('sumpf'), 'swamp');

  assert.equal(resolveMobId('spider'), 'spider');
  assert.equal(resolveMobId('spinne'), 'spider');
  assert.equal(resolveMobId('creeper'), 'creeper');
  assert.equal(resolveMobId('wolf'), 'wolf');
  assert.equal(resolveMobId('hund'), 'wolf');

  const summoned: Array<{ species: SummonableMobId; count: number }> = [];
  const ctx: CommandContext = {
    role: 'admin',
    mode: 'creative',
    language: 'de',
    seed: 4242,
    seedInput: '4242',
    playerPos: [0, 34, 0],
    timeOfDay: 0.35,
    customSpawn: null,
  };
  const actions: CommandActions = {
    giveItem: () => ({ added: 1, overflow: 0 }),
    setGameMode: () => {},
    setTimeOfDay: () => {},
    setWeather: () => {},
    teleport: (x, y, z) => ({ x, y, z }),
    teleportToSpawn: () => ({ x: 0, y: 34, z: 0 }),
    setCustomSpawn: (x, y, z) => ({ x, y, z }),
    heal: () => {},
    feed: () => {},
    clearInventory: () => 0,
    killPlayer: () => {},
    summonMob: (species, count) => {
      summoned.push({ species, count });
      return count;
    },
    killMobs: () => 0,
    setPlayerRole: () => {},
  };

  const locRes = executeCommand('/locatebiome taiga', ctx, actions);
  assert.equal(locRes.ok, true);
  const tpMatch = locRes.messages.map((m) => m.text).join(' ').match(/\/tp\s+(-?\d+)\s+(\d+)\s+(-?\d+)/);
  assert.ok(tpMatch, 'Expected /locatebiome to include /tp coordinates');
  assert.ok(Number(tpMatch[2]) >= WATER_LEVEL + 2, `Expected safe surface Y >= ${WATER_LEVEL + 2}, got ${tpMatch[2]}`);

  const locAliasRes = executeCommand('/biome sumpf', ctx, actions);
  assert.equal(locAliasRes.ok, true);

  for (const cmd of ['/summon spider 2', '/summon creeper 1', '/summon wolf 3']) {
    const res = executeCommand(cmd, ctx, actions);
    assert.equal(res.ok, true);
  }
  assert.deepEqual(summoned, [
    { species: 'spider', count: 2 },
    { species: 'creeper', count: 1 },
    { species: 'wolf', count: 3 },
  ]);

  const biomeSugg = getAutocompleteSuggestions('/locatebiome ', ctx);
  assert.ok(biomeSugg.some((s) => s.value === 'taiga'));
  assert.ok(biomeSugg.some((s) => s.value === 'swamp'));

  // Make sure chunk size constant is respected
  assert.equal(CHUNK_SIZE, 16);
});

test('Snowy Zone Precipitation: rain becomes snow in Taiga & snowy Mountain peaks but stays rain in Plains/Birch/Swamp', () => {
  const seed = 4242;
  const taiga = findNearestBiomeCoord(0, 0, 'taiga', seed, 480, 12);
  const mountains = findNearestBiomeCoord(0, 0, 'mountains', seed, 480, 12);
  const birch = findNearestBiomeCoord(0, 0, 'birch_forest', seed, 480, 12);
  const swamp = findNearestBiomeCoord(0, 0, 'swamp', seed, 480, 12);
  assert.ok(taiga && mountains && birch && swamp);

  const taigaY = getTerrainHeight(taiga.x, taiga.z, seed);
  assert.equal(isColdSnowyZoneAt(taiga.x, taigaY + 1, taiga.z, seed), true);
  assert.equal(isColdSnowyZoneAt(mountains.x, WATER_LEVEL + 28, mountains.z, seed), true);
  assert.equal(isColdSnowyZoneAt(0, WATER_LEVEL + 4, 0, seed), false);
  assert.equal(isColdSnowyZoneAt(birch.x, WATER_LEVEL + 6, birch.z, seed), false);
  assert.equal(isColdSnowyZoneAt(swamp.x, WATER_LEVEL + 3, swamp.z, seed), false);

  assert.equal(resolveLocalPrecipitationType('rain', true), 'snow');
  assert.equal(resolveLocalPrecipitationType('rain', false), 'rain');
  assert.equal(resolveLocalPrecipitationType('snow', false), 'snow');
  assert.equal(resolveLocalPrecipitationType('none', true), 'none');
  assert.equal(resolveLocalPrecipitationType('hail', true), 'hail');

  // Rain-to-snow accumulation with onlyColdColumns=true:
  // 1) Covers bare/cleared Taiga columns immediately with layer 1
  // 2) Immediately thickens already-snowy Taiga columns from layer 1 -> 2 -> 3+ (does NOT stall on layer 1!)
  // 3) Leaves temperate Plains (0, 0) completely snow-free and activeSnowBlanketLayers === 0
  const world = createHeadlessWorld(seed);
  world.ensureAreaSync(0, 0, 0);
  world.ensureAreaSync(taiga.x, taiga.z, 0);
  const plainsGroundY = getTerrainHeight(0, 0, seed);
  const taigaAdjX = taiga.x + 1;
  const taigaAdjY = getTerrainHeight(taigaAdjX, taiga.z, seed);
  world.setBlock(0, plainsGroundY + 1, 0, BLOCK_IDS.AIR, true, false);
  // Bare cleared column in Taiga
  world.setBlock(taiga.x, taigaY + 1, taiga.z, BLOCK_IDS.AIR, true, false);
  // Already permanent layer-1 snow column in Taiga
  world.setSnowLayer(taigaAdjX, taigaAdjY + 1, taiga.z, 1, true, false);

  // First full sweep (256 steps) immediately grows layer-1 Taiga snow -> layer 2 and covers bare Taiga column -> layer 1
  for (let i = 0; i < 32; i++) {
    world.stepSnowAccumulation(taiga.x, taiga.z, 8, 6, true);
  }
  assert.equal(
    world.getBlock(0, plainsGroundY + 1, 0),
    BLOCK_IDS.AIR,
    'Temperate Plains must not accumulate snow during rain-to-snow in cold zones'
  );
  assert.equal(
    world.activeSnowBlanketLayers,
    0,
    'Cold-zone rain accumulation must never set global activeSnowBlanketLayers'
  );
  assert.equal(
    world.getBlock(taiga.x, taigaY + 1, taiga.z),
    BLOCK_IDS.SNOW_LAYER,
    'Bare Taiga columns should accumulate snow during rain-to-snow'
  );
  assert.ok(
    world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z) >= 2,
    `Existing layer-1 Taiga snow should thicken to >= 2 on first rain-to-snow sweep (got ${world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z)})`
  );

  // Second full sweep continues thickening Taiga snow deeper (to >= 3)
  for (let i = 0; i < 32; i++) {
    world.stepSnowAccumulation(taiga.x, taiga.z, 8, 6, true);
  }
  assert.ok(
    world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z) >= 3,
    `Continued rain-to-snow should deepen Taiga snow to >= 3 layers (got ${world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z)})`
  );

  // Melting with preserveColdColumns=true (rain in Plains next to Taiga) melts leftover Plains snow without melting Taiga
  world.setSnowLayer(0, plainsGroundY + 1, 0, 1, true, false);
  const taigaLayersBefore = world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z);
  for (let i = 0; i < 32; i++) {
    world.stepSnowMelting(0, 0, 8, true);
  }
  assert.equal(world.getBlock(0, plainsGroundY + 1, 0), BLOCK_IDS.AIR, 'Leftover Plains snow should melt during rain');
  assert.equal(
    world.getSnowLayers(taigaAdjX, taigaAdjY + 1, taiga.z),
    taigaLayersBefore,
    'Accumulated Taiga snow must not melt while raining globally'
  );
});

test('3D Sculpted Bed Meshing: generates multi-part geometry for foot & head halves across all 4 facings without NaN', () => {
  const atlasLayout = { tileSize: 64, pad: 4, gridCols: 9, atlasPx: 648 };

  for (const facing of ['N', 'S', 'E', 'W'] as const) {
    const paddedBlocks = new Uint8Array(18 * 18 * CHUNK_HEIGHT);
    const paddedSkyTop = new Uint8Array(18 * 18);
    const fy = WATER_LEVEL + 12;
    const fx = 6;
    const fz = 6;
    const [dx, dz] = getBedPartnerOffset(facing, 'foot');
    const hx = fx + dx;
    const hz = fz + dz;

    paddedBlocks[paddedBlockIndex(fx, fy, fz)] = BLOCK_IDS.BED;
    paddedBlocks[paddedBlockIndex(hx, fy, hz)] = BLOCK_IDS.BED;

    const mesh = buildChunkMeshBuffers({
      cx: 0,
      cz: 0,
      seed: 4242,
      paddedBlocks,
      paddedSkyTop,
      neighborLoadedMask: 0b1111,
      atlasLayout,
      snowLayers: [],
      blockMeta: [
        [fx, fy, fz, facing, false, false, undefined, undefined, 'foot'],
        [hx, fy, hz, facing, false, false, undefined, undefined, 'head'],
      ],
      grazed: [],
    });

    // Multi-part sculpted 3D bed (legs, frame, headboard, footboard, mattress, duvet, cuff, 2-tier pillow)
    // produces far more vertices than a simple single-box slab (~72 floats)
    assert.ok(mesh.opaque, `Expected opaque mesh buffer for bed (${facing})`);
    assert.ok(
      mesh.opaque.pos.length > 900,
      `Expected rich 3D sculpted bed vertices for facing ${facing}, got ${mesh.opaque.pos.length}`
    );
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < mesh.opaque.pos.length; i++) {
      assert.ok(Number.isFinite(mesh.opaque.pos[i]), `Found non-finite vertex in bed mesh (${facing})`);
      if (i % 3 === 1) {
        if (mesh.opaque.pos[i] < minY) minY = mesh.opaque.pos[i];
        if (mesh.opaque.pos[i] > maxY) maxY = mesh.opaque.pos[i];
      }
    }
    assert.ok(minY >= fy - 0.001 && minY <= fy + 0.001, `Expected legs resting at y=${fy}, got minY=${minY}`);
    assert.ok(maxY >= fy + 0.80, `Expected sculpted tall headboard >= ${fy + 0.80}, got maxY=${maxY}`);
  }
});
