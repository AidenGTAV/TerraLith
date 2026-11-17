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
  assert.ok(getMeleeDamage('sword', 'fish') >= 7);
  assert.ok(getMeleeDamage('sword', 'dolphin') >= 7);
});



