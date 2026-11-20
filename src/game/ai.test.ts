import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PathServer, selectWildlifeChunkSpawnCoords } from './ai';
import { BLOCK_IDS, CHUNK_SIZE, WEATHER_DEFS, type WeatherId } from './constants';
import { createDefaultDirectorStats, createDefaultProfile, computePreferredStyle } from './storage';

// Minimal mock VoxelWorld for deterministic HPA* pathfinding unit test
function makeFlatMockWorld(obstacleCols: Set<string> = new Set()) {
  const groundY = 30;
  return {
    worldVersion: 1,
    isSolid(wx: number, wy: number, wz: number): boolean {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      const bz = Math.floor(wz);
      if (by < groundY) return true;
      if (obstacleCols.has(`${bx},${bz}`) && by >= groundY && by <= groundY + 2) {
        return true;
      }
      return false;
    },
    getBlock(wx: number, wy: number, wz: number): number {
      return this.isSolid(wx, wy, wz) ? 4 : 0; // STONE or AIR
    },
  };
}

test('PathServer finds smoothed path around solid wall obstacle', () => {
  const ps = new PathServer();
  const wall = new Set<string>();
  for (let z = -2; z <= 2; z++) {
    wall.add(`4,${z}`);
  }
  const world = makeFlatMockWorld(wall);
  const path = ps.findPathHPA(
    world as never,
    {
      agentId: 1,
      start: new THREE.Vector3(1.5, 30, 0.5),
      goal: new THREE.Vector3(7.5, 30, 0.5),
      allowDig: false,
      allowTwoBlockDrop: false,
      dangerMap: [],
      priority: 1,
      callback: () => {},
    },
    10
  );

  assert.ok(path !== null && path.length >= 2, 'Expected valid smoothed path around wall');
  const last = path[path.length - 1];
  assert.ok(Math.hypot(last.x - 7.5, last.z - 0.5) < 1.5, 'Final waypoint should reach goal');
  // Ensure no intermediate waypoint goes inside wall x=4, z in [-2..2]
  for (const pt of path) {
    const bx = Math.floor(pt.x);
    const bz = Math.floor(pt.z);
    assert.equal(wall.has(`${bx},${bz}`), false, `Path stepped into wall cell (${bx},${bz})`);
  }
});

test('Weather definitions include all 8 distinct states with valid parameters', () => {
  const expected: WeatherId[] = [
    'sunny',
    'partly_cloudy',
    'cloudy',
    'rain',
    'thunderstorm',
    'snow',
    'hail',
    'windy',
  ];
  assert.deepEqual(Object.keys(WEATHER_DEFS).sort(), [...expected].sort());
  for (const id of expected) {
    const w = WEATHER_DEFS[id];
    assert.ok(w.label.length > 0);
    assert.ok(w.lightMultiplier > 0 && w.lightMultiplier <= 1.0);
    assert.ok(w.cloudDensity >= 0 && w.cloudDensity <= 1.0);
  }
});

test('Player profile computes preferred play style accurately', () => {
  const p = createDefaultProfile();
  assert.equal(computePreferredStyle(p), 'balanced');

  p.blocksBuilt = 40;
  p.highBuildingEvents = 10;
  assert.equal(computePreferredStyle(p), 'builder');

  const p2 = createDefaultProfile();
  p2.zombiesKilled = 12;
  assert.equal(computePreferredStyle(p2), 'fighter');

  const d = createDefaultDirectorStats();
  assert.equal(d.sectorHeat.length, 8);
});

test('selectWildlifeChunkSpawnCoords populates multiple distant chunks outside spawn', () => {
  let spawnedChunks = 0;
  for (let cx = 3; cx <= 8; cx++) {
    for (let cz = -5; cz <= 0; cz++) {
      const pick = selectWildlifeChunkSpawnCoords(cx, cz, 424242);
      if (pick.spawn) {
        spawnedChunks++;
        assert.ok(pick.wx >= cx * CHUNK_SIZE && pick.wx < (cx + 1) * CHUNK_SIZE);
        assert.ok(pick.wz >= cz * CHUNK_SIZE && pick.wz < (cz + 1) * CHUNK_SIZE);
        assert.ok(pick.count >= 2 && pick.count <= 3);
      }
    }
  }
  assert.ok(spawnedChunks >= 6, `Expected herds across distant exploration chunks, got ${spawnedChunks}`);
});

test('PathServer routes around water pools instead of wading through deep water', () => {
  const ps = new PathServer();
  const waterCols = new Set<string>();
  for (let z = -2; z <= 2; z++) {
    waterCols.add(`4,${z}`);
  }
  const world = {
    worldVersion: 1,
    isSolid(wx: number, wy: number, _wz: number): boolean {
      return Math.floor(wy) < 30 && !(waterCols.has(`${Math.floor(wx)},${Math.floor(_wz)}`) && Math.floor(wy) >= 28);
    },
    getBlock(wx: number, wy: number, wz: number): number {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      const bz = Math.floor(wz);
      if (waterCols.has(`${bx},${bz}`) && by >= 28 && by <= 30) {
        return BLOCK_IDS.WATER;
      }
      return by < 30 ? BLOCK_IDS.STONE : BLOCK_IDS.AIR;
    },
  };

  const path = ps.findPathHPA(
    world as never,
    {
      agentId: 2,
      start: new THREE.Vector3(1.5, 30, 0.5),
      goal: new THREE.Vector3(7.5, 30, 0.5),
      allowDig: false,
      allowTwoBlockDrop: false,
      dangerMap: [],
      priority: 1,
      callback: () => {},
    },
    10
  );

  assert.ok(path !== null && path.length >= 2);
  for (const pt of path) {
    const bx = Math.floor(pt.x);
    const bz = Math.floor(pt.z);
    assert.equal(waterCols.has(`${bx},${bz}`), false, `Path stepped into water column (${bx},${bz})`);
  }
});

test('Underwater seagrass and corals are water-logged plants with valid drops, fish & dolphin combat support', async () => {
  const { isWaterLoggedPlant } = await import('./world');
  const { getMeleeDamage } = await import('./rules');
  const { AI_CONFIG, BLOCKS, WATER_LEVEL } = await import('./constants');

  assert.equal(isWaterLoggedPlant(BLOCK_IDS.SEAGRASS), true);
  assert.equal(isWaterLoggedPlant(BLOCK_IDS.CORAL_RED), true);
  assert.equal(isWaterLoggedPlant(BLOCK_IDS.CORAL_BLUE), true);
  assert.equal(isWaterLoggedPlant(BLOCK_IDS.CORAL_GOLD), true);
  assert.equal(isWaterLoggedPlant(BLOCK_IDS.WATER), false);
  assert.equal(isWaterLoggedPlant(BLOCK_IDS.TALL_GRASS), false);

  for (const id of [BLOCK_IDS.SEAGRASS, BLOCK_IDS.CORAL_RED, BLOCK_IDS.CORAL_BLUE, BLOCK_IDS.CORAL_GOLD]) {
    assert.equal(BLOCKS[id].crossBillboard, true);
    assert.equal(BLOCKS[id].solid, false);
    assert.ok(BLOCKS[id].drop);
  }
  assert.ok(WATER_LEVEL > 10);
  assert.ok(AI_CONFIG.maxDolphins >= 4);
  assert.ok(AI_CONFIG.maxTurtles >= 8);
  assert.ok(getMeleeDamage('sword', 'fish') >= 7);
  assert.ok(getMeleeDamage('sword', 'dolphin') >= 7);
  assert.ok(getMeleeDamage('sword', 'turtle') >= 7);
});

test('selectBeachTurtleSpawn chooses coastal sand near water and rejects inland or deep water', async () => {
  const { WATER_LEVEL } = await import('./constants');
  const { selectBeachTurtleSpawn, findNearestWaterCell } = await import('./turtle');

  // x < 0: ocean water up to WATER_LEVEL; x >= 0 && x < 10: sandy beach at WATER_LEVEL+1; x >= 10: grassy hill
  const coastalWorld = {
    getBlock(wx: number, wy: number, _wz: number): number {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      if (bx < 0) {
        if (by <= WATER_LEVEL - 3) return BLOCK_IDS.SAND;
        if (by <= WATER_LEVEL) return BLOCK_IDS.WATER;
        return BLOCK_IDS.AIR;
      }
      if (bx < 15) {
        if (by <= WATER_LEVEL) return BLOCK_IDS.SAND;
        return BLOCK_IDS.AIR;
      }
      if (by <= WATER_LEVEL + 2) return BLOCK_IDS.GRASS_BLOCK;
      return BLOCK_IDS.AIR;
    },
    isSolid(wx: number, wy: number, wz: number): boolean {
      const b = this.getBlock(wx, wy, wz);
      return b !== BLOCK_IDS.AIR && b !== BLOCK_IDS.WATER;
    },
    isWater(wx: number, wy: number, wz: number): boolean {
      return this.getBlock(wx, wy, wz) === BLOCK_IDS.WATER;
    },
    getSurfaceY(wx: number, _wz: number): number {
      const bx = Math.floor(wx);
      if (bx < 0) return WATER_LEVEL - 2;
      if (bx < 15) return WATER_LEVEL + 1;
      return WATER_LEVEL + 3;
    },
  };

  // Coastal sand near x=3 should be valid
  const validBeach = selectBeachTurtleSpawn(coastalWorld, 3.5, 0.5, WATER_LEVEL);
  assert.ok(validBeach !== null, 'Expected coastal sand tile near water to be valid for sea turtle spawn');
  assert.equal(validBeach.y, WATER_LEVEL + 1);

  // Inland sand far from water (x=12) should be rejected
  assert.equal(selectBeachTurtleSpawn(coastalWorld, 12.5, 0.5, WATER_LEVEL), null);
  // Grass hill (x=18) should be rejected
  assert.equal(selectBeachTurtleSpawn(coastalWorld, 18.5, 0.5, WATER_LEVEL), null);
  // Underwater ocean floor (x=-4) should be rejected
  assert.equal(selectBeachTurtleSpawn(coastalWorld, -4.5, 0.5, WATER_LEVEL), null);

  // Hatchling sea-finding helper locates closest ocean cell x=-1
  const nearestWater = findNearestWaterCell(coastalWorld, 3.5, 0.5, WATER_LEVEL, 12);
  assert.ok(nearestWater !== null);
  assert.ok(nearestWater.x < 0, `Expected water target in ocean (x < 0), got x=${nearestWater.x}`);
});

test('Sea turtle lifecycle: adult lays eggs on beach, hatchling swims to sea, matures, and returns to natal beach', async () => {
  const {
    createAdultTurtleState,
    createHatchlingTurtleState,
    stepTurtleLifecycle,
  } = await import('./turtle');

  const homeBeach = { x: 4.5, y: 30, z: 0.5 };

  // 1. Adult on beach sand digs nest & lays eggs, then heads to water
  let adult = createAdultTurtleState(homeBeach, true, 55);
  let laidEggs = false;
  for (let i = 0; i < 30; i++) {
    const res = stepTurtleLifecycle(adult, {
      dt: 0.5,
      pos: homeBeach,
      inWater: false,
      onSand: true,
      swimDurationSec: 12,
      eggCooldownSec: 55,
      hatchlingGrowthSec: 10,
    });
    adult = res.state;
    if (res.layNestHere) {
      laidEggs = true;
      break;
    }
  }
  assert.equal(laidEggs, true, 'Adult turtle on beach sand should dig nest and lay eggs');
  assert.equal(adult.phase, 'sea_find', 'After laying eggs, adult heads back to the ocean');

  // 2. Newly hatched baby turtle starts in sea_find on natal beach
  let baby = createHatchlingTurtleState(homeBeach);
  assert.equal(baby.isBaby, true);
  assert.equal(baby.phase, 'sea_find');
  assert.equal(baby.growthProgress, 0);

  // Crawl across beach -> reaches water -> enters ocean_swim
  const waterStep = stepTurtleLifecycle(baby, {
    dt: 0.5,
    pos: { x: -1.5, y: 29, z: 0.5 },
    inWater: true,
    onSand: false,
    swimDurationSec: 10,
    eggCooldownSec: 55,
    hatchlingGrowthSec: 8,
  });
  baby = waterStep.state;
  assert.equal(baby.phase, 'ocean_swim', 'Baby turtle entering water should start swimming in the ocean');

  // 3. Swim in ocean until grown and ready to return home
  for (let i = 0; i < 30; i++) {
    const res = stepTurtleLifecycle(baby, {
      dt: 0.5,
      pos: { x: -12.5, y: 28.5, z: 4.5 },
      inWater: true,
      onSand: false,
      swimDurationSec: 10,
      eggCooldownSec: 55,
      hatchlingGrowthSec: 8,
    });
    baby = res.state;
    if (baby.phase === 'return_home') break;
  }
  assert.equal(baby.phase, 'return_home', 'Grown turtle in ocean must initiate natal homing back to its birth beach');
  assert.equal(baby.isBaby, false, 'Turtle should have matured during ocean swim');

  // 4. Arrives back at homeBeachPos on dry sand -> settles into beach_bask
  const arriveRes = stepTurtleLifecycle(baby, {
    dt: 0.5,
    pos: { x: 4.2, y: 30, z: 0.8 },
    inWater: false,
    onSand: true,
    swimDurationSec: 10,
    eggCooldownSec: 55,
    hatchlingGrowthSec: 8,
  });
  baby = arriveRes.state;
  assert.equal(baby.phase, 'beach_bask', 'Returned turtle reaching natal sand beach should bask ashore');
});

test('selectBirdSpawnPosition matches coastal seagull and land songbird habitats', async () => {
  const { WATER_LEVEL, AI_CONFIG } = await import('./constants');
  const { getMeleeDamage } = await import('./rules');
  const { selectBirdSpawnPosition } = await import('./birds');

  // x < 0: ocean water; 0 <= x < 6: sandy coast; x >= 6: inland dry meadow/hill
  const world = {
    isWater(wx: number, wy: number, _wz: number): boolean {
      return Math.floor(wx) < 0 && Math.floor(wy) <= WATER_LEVEL;
    },
    isSolid(wx: number, wy: number, _wz: number): boolean {
      const sy = this.getSurfaceY(wx, _wz);
      return Math.floor(wy) < sy && !this.isWater(wx, wy, _wz);
    },
    getSurfaceY(wx: number, _wz: number): number {
      const bx = Math.floor(wx);
      if (bx < 0) return WATER_LEVEL - 3;
      if (bx < 6) return WATER_LEVEL + 1;
      return WATER_LEVEL + 6;
    },
  };

  // Seagull spawns over water & near coast, rejects deep inland meadow (x=15)
  const gullOverSea = selectBirdSpawnPosition(world, -8.5, 0.5, WATER_LEVEL, 'seagull', 0.5);
  assert.ok(gullOverSea !== null && gullOverSea.y > WATER_LEVEL + 5);
  const gullOnCoast = selectBirdSpawnPosition(world, 2.5, 0.5, WATER_LEVEL, 'seagull', 0.5);
  assert.ok(gullOnCoast !== null);
  assert.equal(selectBirdSpawnPosition(world, 15.5, 0.5, WATER_LEVEL, 'seagull', 0.5), null);

  // Songbird spawns over dry land, rejects open ocean water (x=-8)
  assert.equal(selectBirdSpawnPosition(world, -8.5, 0.5, WATER_LEVEL, 'songbird', 0.5), null);
  const songbirdOnLand = selectBirdSpawnPosition(world, 15.5, 0.5, WATER_LEVEL, 'songbird', 0.5);
  assert.ok(songbirdOnLand !== null && songbirdOnLand.y > WATER_LEVEL + 10);

  assert.ok(AI_CONFIG.maxBirds >= 8);
  assert.ok(getMeleeDamage('sword', 'bird') >= 7);
});

test('stepBirdFlight simulates seagull soaring/gliding and songbird bounding flight with water avoidance', async () => {
  const { createBirdFlightState, stepBirdFlight } = await import('./birds');

  // Seagull alternates soar -> flap -> glide smoothly and banks away from steep inland cliffs
  let gull = createBirdFlightState('seagull', 0.4);
  const seenPhases = new Set<string>([gull.phase]);
  for (let i = 0; i < 30; i++) {
    const out = stepBirdFlight(gull, {
      dt: 0.45,
      posY: 31,
      groundY: 19,
      waterLevel: 22,
      inWaterCol: true,
      aheadGroundY: 19,
      aheadIsWater: true,
    });
    gull = out.state;
    seenPhases.add(gull.phase);
    assert.ok(out.desiredSpeed > 4.0);
  }
  assert.ok(seenPhases.has('soar') && seenPhases.has('flap') && seenPhases.has('glide'));

  // Songbird flying over land approaching open ocean turns sharply back toward land
  const songbird = createBirdFlightState('songbird', 1.2);
  const waterAvoid = stepBirdFlight(songbird, {
    dt: 0.1,
    posY: 30,
    groundY: 25,
    waterLevel: 22,
    inWaterCol: false,
    aheadGroundY: 18,
    aheadIsWater: true,
  });
  assert.ok(Math.abs(waterAvoid.yawTurnRate) >= 2.0, 'Songbird should turn sharply away from open ocean');
});

test('Zombies never path/dig through soft dirt walls, night spawns are moderated, and skeletons are configured', async () => {
  const { AI_CONFIG } = await import('./constants');
  const { computeHostileNightCap, getMeleeDamage } = await import('./rules');

  // 1. Moderated night spawning parameters
  assert.ok(AI_CONFIG.hostileSpawnIntervalNightSec >= 10.0, 'Night hostile spawn interval should be moderated (>= 10s)');
  assert.ok(AI_CONFIG.maxHostiles <= 12, 'Max simultaneous hostiles should be bounded');
  assert.ok(AI_CONFIG.skeletonSpawnChance > 0 && AI_CONFIG.skeletonSpawnChance < 1);
  assert.ok(AI_CONFIG.skeletonBowChance > 0 && AI_CONFIG.skeletonBowChance < 1);
  const lowAggCap = computeHostileNightCap(0.2, true, 1.0);
  const highAggCap = computeHostileNightCap(1.0, true, 1.0);
  assert.ok(lowAggCap >= 2 && lowAggCap <= 4, `Expected calm night cap 2..4, got ${lowAggCap}`);
  assert.ok(highAggCap >= 5 && highAggCap <= 7, `Expected peak night cap 5..7, got ${highAggCap}`);
  assert.equal(computeHostileNightCap(1.0, false, 1.0), 1, 'Daytime shade cap should be at most 1');

  // 2. PathServer routes AROUND soft dirt wall even when allowDig=true is passed (no block destruction)
  const ps = new PathServer();
  const dirtWall = new Set<string>();
  for (let z = -2; z <= 2; z++) {
    dirtWall.add(`4,${z}`);
  }
  const dirtWorld = {
    worldVersion: 1,
    playerPlacedBlocks: new Set<string>(),
    isSolid(wx: number, wy: number, wz: number): boolean {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      const bz = Math.floor(wz);
      if (by < 30) return true;
      return dirtWall.has(`${bx},${bz}`) && by >= 30 && by <= 32;
    },
    getBlock(wx: number, wy: number, wz: number): number {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      const bz = Math.floor(wz);
      if (by < 30) return BLOCK_IDS.GRASS_BLOCK;
      if (dirtWall.has(`${bx},${bz}`) && by >= 30 && by <= 32) return BLOCK_IDS.DIRT;
      return BLOCK_IDS.AIR;
    },
  };

  const path = ps.findPathHPA(
    dirtWorld as never,
    {
      agentId: 99,
      start: new THREE.Vector3(1.5, 30, 0.5),
      goal: new THREE.Vector3(7.5, 30, 0.5),
      allowDig: true,
      allowTwoBlockDrop: true,
      dangerMap: [],
      priority: 10,
      callback: () => {},
    },
    10
  );

  assert.ok(path !== null && path.length >= 2);
  for (const pt of path) {
    const bx = Math.floor(pt.x);
    const bz = Math.floor(pt.z);
    assert.equal(dirtWall.has(`${bx},${bz}`), false, `Hostile path should never cut through dirt wall cell (${bx},${bz})`);
  }

  // 3. Skeleton melee combat & profile tracking
  assert.ok(getMeleeDamage('sword', 'skeleton') >= 9);
  const prof = createDefaultProfile();
  prof.skeletonsKilled = 6;
  assert.equal(computePreferredStyle(prof), 'fighter');
});

test('PathServer routes smoothly over deep snow ledges and AIManager despawns dropped items after 3 minutes', async () => {
  const { AIManager } = await import('./ai');
  const { DROPPED_ITEM_DESPAWN_SEC } = await import('./constants');
  const { createDefaultDirectorStats } = await import('./storage');

  // 1. Mock world with a 1-block elevation step at x >= 4 AND 6 layers of snow everywhere
  const ps = new PathServer();
  const snowyStepWorld = {
    worldVersion: 7,
    seed: 42,
    chunks: new Map(),
    getSurfaceY(wx: number): number {
      return Math.floor(wx) >= 4 ? 26.75 : 25.75;
    },
    getSnowLayers(): number {
      return 6;
    },
    getBlock(wx: number, wy: number): number {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      const groundTop = bx >= 4 ? 25 : 24;
      if (by <= groundTop) return BLOCK_IDS.GRASS_BLOCK;
      if (by === groundTop + 1) return BLOCK_IDS.SNOW_LAYER;
      return BLOCK_IDS.AIR;
    },
    isSolid(wx: number, wy: number): boolean {
      const b = this.getBlock(wx, wy);
      return b === BLOCK_IDS.GRASS_BLOCK || b === BLOCK_IDS.SNOW_LAYER;
    },
    sampleSolidTopY(wx: number, wy: number): number | null {
      const by = Math.floor(wy);
      const b = this.getBlock(wx, by);
      if (b === BLOCK_IDS.GRASS_BLOCK) return by + 1;
      if (b === BLOCK_IDS.SNOW_LAYER) return by + 0.75;
      return null;
    },
    isSkyExposed(): boolean {
      return true;
    },
    isWater(): boolean {
      return false;
    },
  };

  const snowPath = ps.findPathHPA(
    snowyStepWorld as never,
    {
      agentId: 77,
      start: new THREE.Vector3(1.5, 25.75, 0.5),
      goal: new THREE.Vector3(7.5, 26.75, 0.5),
      allowDig: false,
      allowTwoBlockDrop: false,
      dangerMap: [],
      priority: 10,
      callback: () => {},
    },
    10
  );
  assert.ok(snowPath !== null && snowPath.length >= 2, 'PathServer must find path climbing deep-snow 1-block step');
  const endPt = snowPath[snowPath.length - 1];
  assert.ok(endPt.x >= 6, `Expected path to reach upper snowy ledge, ended at x=${endPt.x}`);
  assert.ok(Math.abs(endPt.y - 26.75) < 0.05, `Expected final path elevation 26.75, got ${endPt.y}`);

  // 2. Dropped item despawns cleanly after DROPPED_ITEM_DESPAWN_SEC (180 seconds)
  const scene = new THREE.Scene();
  const mockAudio = { playUIClick: () => {}, playDamage: () => {} };
  const mockParticles = { spawn: () => {}, spawnBurst: () => {} };
  const ai = new AIManager(
    scene,
    snowyStepWorld as never,
    mockParticles as never,
    mockAudio as never,
    createDefaultProfile(),
    createDefaultDirectorStats()
  );

  const dropGroup = new THREE.Group();
  const dropMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial());
  dropGroup.add(dropMesh);
  ai.spawnDroppedItem('stone', 3, new THREE.Vector3(2.5, 26.5, 2.5), dropGroup, false, {
    vel: new THREE.Vector3(2, 1, 0),
    pickupDelay: 1.35,
  });
  assert.equal(ai.droppedItems.length, 1);
  assert.equal(ai.droppedItems[0].pickupDelay, 1.35);

  const playerPos = new THREE.Vector3(10, 26, 10);
  const lookDir = new THREE.Vector3(0, 0, -1);
  // Step to just under 180s -> item must still exist
  ai.droppedItems[0].age = DROPPED_ITEM_DESPAWN_SEC - 0.4;
  ai.update(0.1, playerPos, lookDir, 20, 20, 0.5, false, 1, () => new THREE.Group(), () => {});
  assert.equal(ai.droppedItems.length, 1, 'Dropped item should still exist just before 3 minutes');

  // Step past 180s -> item must despawn and be removed from scene
  ai.update(0.5, playerPos, lookDir, 20, 20, 0.5, false, 1, () => new THREE.Group(), () => {});
  assert.equal(ai.droppedItems.length, 0, 'Dropped item must despawn after 3 minutes (180s)');
  assert.equal(scene.children.includes(dropGroup), false, 'Despawned item mesh must be removed from scene');
});

test('Thrown dropped items land on flat full-block ground and snow, decelerate cleanly, and come to a complete stop', async () => {
  const { AIManager } = await import('./ai');
  const flatWorld = {
    worldVersion: 1,
    seed: 99,
    chunks: new Map(),
    getSurfaceY(): number {
      return 26;
    },
    getSnowLayers(): number {
      return 0;
    },
    getBlock(wx: number, wy: number): number {
      const bx = Math.floor(wx);
      const by = Math.floor(wy);
      // Solid stone wall at x >= 12
      if (bx >= 12 && by <= 30) return BLOCK_IDS.STONE;
      if (by <= 25) return BLOCK_IDS.GRASS_BLOCK;
      return BLOCK_IDS.AIR;
    },
    isSolid(wx: number, wy: number): boolean {
      return this.getBlock(wx, wy) !== BLOCK_IDS.AIR;
    },
    sampleSolidTopY(wx: number, wy: number): number | null {
      const by = Math.floor(wy);
      const b = this.getBlock(wx, by);
      if (b === BLOCK_IDS.GRASS_BLOCK || b === BLOCK_IDS.STONE) return by + 1;
      return null;
    },
    isSkyExposed(): boolean {
      return true;
    },
    isWater(): boolean {
      return false;
    },
  };

  const scene = new THREE.Scene();
  const mockAudio = { playUIClick: () => {}, playDamage: () => {} };
  const mockParticles = { spawn: () => {}, spawnBurst: () => {} };
  const ai = new AIManager(
    scene,
    flatWorld as never,
    mockParticles as never,
    mockAudio as never,
    createDefaultProfile(),
    createDefaultDirectorStats()
  );

  const dropGroup = new THREE.Group();
  ai.spawnDroppedItem('wood', 1, new THREE.Vector3(2.5, 27.32, 2.5), dropGroup, false, {
    vel: new THREE.Vector3(6.2, 2.1, 0),
    pickupDelay: 1.35,
  });

  // Also test a throw directly into the stone wall at x = 12
  const wallDropGroup = new THREE.Group();
  ai.spawnDroppedItem('stone', 1, new THREE.Vector3(11.3, 27.0, 2.5), wallDropGroup, false, {
    vel: new THREE.Vector3(6.0, 1.0, 0),
    pickupDelay: 1.35,
  });

  // Simulate 1.2 seconds at 60 FPS -> both items must land and come to a dead stop
  for (let i = 0; i < 72; i++) {
    ai.stepDroppedItems(1 / 60);
  }

  const settled = ai.droppedItems[0];
  assert.ok(settled, 'Dropped item should still exist');
  assert.equal(settled.vel.x, 0, `Expected dropped item vel.x to reach 0, got ${settled.vel.x}`);
  assert.equal(settled.vel.z, 0, `Expected dropped item vel.z to reach 0, got ${settled.vel.z}`);
  assert.equal(settled.vel.y, 0, `Expected dropped item vel.y to be 0 on ground, got ${settled.vel.y}`);
  assert.ok(Math.abs(settled.pos.y - 26.18) < 1e-4, `Expected item resting at y=26.18, got ${settled.pos.y}`);
  assert.ok(
    settled.pos.x > 4.0 && settled.pos.x < 7.0,
    `Expected reasonable throw landing distance (4..7), got x=${settled.pos.x}`
  );

  const wallSettled = ai.droppedItems[1];
  assert.ok(wallSettled.pos.x < 12.0, `Wall-bounced item must stay in front of x=12 wall, got x=${wallSettled.pos.x}`);
  assert.equal(wallSettled.vel.x, 0, 'Wall-bounced item must stop cleanly');

  // Simulate 2 more full seconds -> position must remain completely stationary!
  const stoppedX = settled.pos.x;
  const stoppedZ = settled.pos.z;
  for (let i = 0; i < 120; i++) {
    ai.stepDroppedItems(1 / 60);
  }
  assert.equal(settled.pos.x, stoppedX, 'Settled dropped item must not drift along X');
  assert.equal(settled.pos.z, stoppedZ, 'Settled dropped item must not drift along Z');
});

