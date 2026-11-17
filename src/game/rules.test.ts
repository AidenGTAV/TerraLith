import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_IDS,
  ITEMS,
  PLACEABLE_BLOCK_IDS,
  RECIPES,
  QUALITY_PRESETS,
  WEATHER_DEFS,
} from './constants';
import { getBiomeBlend, getTerrainHeight, fbm2D, worley2D } from './noise';
import {
  addItemToInventory,
  canSprintWithHunger,
  craftFromGrid,
  createFurnaceState,
  createInitialInventory,
  damageToolInSlot,
  executeQuickCraft,
  getBlockDrop,
  getDurabilityInfo,
  getMeleeDamage,
  getMiningDuration,
  handleSlotInteraction,
  isValidFuel,
  matchCraftingRecipe,
  stepFurnace,
  stepSurvivalVitals,
} from './rules';
import {
  computePreferredStyle,
  createDefaultDirectorStats,
  createDefaultProfile,
  deleteSaveFromStorage,
  loadGameFromStorage,
  saveGameToStorage,
  type SaveGameData,
} from './storage';

test('exact 9 placeable blocks and all quality/weather presets exist', () => {
  assert.equal(PLACEABLE_BLOCK_IDS.length, 9);
  assert.equal(Object.keys(QUALITY_PRESETS).length, 4);
  assert.equal(Object.keys(WEATHER_DEFS).length, 8);
});

test('noise and worldgen are deterministic and bounded', () => {
  const h1 = getTerrainHeight(12, -34, 9999);
  const h2 = getTerrainHeight(12, -34, 9999);
  assert.equal(h1, h2);
  assert.ok(h1 >= 4 && h1 <= 96);

  const b = getBiomeBlend(120, -240, 9999);
  assert.ok(b >= 0 && b <= 1);

  const n = fbm2D(1.5, 2.5, 4, 2.0, 0.5, 1337, 8);
  assert.ok(n >= 0 && n <= 1);

  const w = worley2D(2.3, 4.1, 8, 777);
  assert.ok(w.f1 >= 0 && w.f2 >= w.f1);
});

test('inventory stack add, split, and shift-click transfer work cleanly', () => {
  let slots = createInitialInventory();
  const res = addItemToInventory(slots, 'wood', 70);
  assert.equal(res.remaining, 0);
  assert.equal(res.slots[0]?.itemId, 'wood');
  assert.equal(res.slots[0]?.count, 64);
  assert.equal(res.slots[1]?.count, 6);

  // Right-click split half
  const split = handleSlotInteraction(res.slots, null, 0, 'right', false);
  assert.equal(split.slots[0]?.count, 32);
  assert.equal(split.cursor?.count, 32);

  // Shift-click hotbar -> main inventory
  const shifted = handleSlotInteraction(res.slots, null, 1, 'left', true);
  assert.equal(shifted.slots[1], null);
  assert.equal(shifted.slots[9]?.itemId, 'wood');
  assert.equal(shifted.slots[9]?.count, 6);
});

test('crafting recipes enforce 2x2 vs 3x3 Crafting Table patterns accurately', () => {
  const grid = [
    { itemId: 'wood', count: 2 },
    null,
    null,
    null,
  ];
  const recipe = matchCraftingRecipe(grid, 2);
  assert.equal(recipe?.id, 'planks_from_wood');

  const crafted = craftFromGrid(grid, 2);
  assert.equal(crafted.output?.itemId, 'planks');
  assert.equal(crafted.output?.count, 4);
  assert.equal(crafted.grid[0]?.count, 1);

  // Crafting table fits in 2x2 inventory
  const tableGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(tableGrid, 2)?.id, 'craft_crafting_table');

  // 2x2 inventory rejects requiresTable tools (sword / pickaxe)
  const smallSword = [
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(smallSword, 2), null);

  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'stone', 3).slots;
  slots = addItemToInventory(slots, 'sticks', 2).slots;
  const pickRecipe = RECIPES.find((r) => r.id === 'craft_pickaxe')!;
  const quick = executeQuickCraft(slots, pickRecipe);
  assert.equal(quick.crafted, true);
  assert.equal(quick.slots.some((s) => s?.itemId === 'pickaxe'), true);

  // 3x3 Crafting Table recipes: pickaxe, axe (and mirror), shovel, sword, furnace
  const woodPickGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodPickGrid, 3)?.id, 'craft_wooden_pickaxe');

  const woodAxeGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'planks', count: 1 },
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodAxeGrid, 3)?.id, 'craft_wooden_axe');

  const woodAxeMirror = [
    null,
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodAxeMirror, 3)?.id, 'craft_wooden_axe');

  const woodShovelGrid = [
    null,
    { itemId: 'planks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodShovelGrid, 3)?.id, 'craft_wooden_shovel');

  const stoneShovelGrid = [
    { itemId: 'stone', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
  ];
  assert.equal(matchCraftingRecipe(stoneShovelGrid, 3)?.id, 'craft_shovel');

  const furnaceGrid = [
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    null,
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(furnaceGrid, 3)?.id, 'craft_furnace');
});

test('wooden tools and shovels accelerate mining, drops, and combat appropriately', () => {
  assert.ok(ITEMS.wooden_pickaxe && ITEMS.wooden_axe && ITEMS.wooden_shovel && ITEMS.wooden_sword);
  assert.ok(ITEMS.shovel && ITEMS.crafting_table && ITEMS.furnace && ITEMS.charcoal);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'axe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'wooden_axe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'wooden_pickaxe'), 'stone');
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'pickaxe'), 'stone');
  assert.equal(getBlockDrop(BLOCK_IDS.FURNACE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.FURNACE, 'wooden_pickaxe'), 'furnace');

  const bareTime = getMiningDuration(BLOCK_IDS.STONE, null, false);
  const woodPickTime = getMiningDuration(BLOCK_IDS.STONE, 'wooden_pickaxe', false);
  const pickTime = getMiningDuration(BLOCK_IDS.STONE, 'pickaxe', false);
  assert.ok(woodPickTime < bareTime / 2);
  assert.ok(pickTime <= woodPickTime);

  const bareWoodTime = getMiningDuration(BLOCK_IDS.WOOD, null, false);
  const woodAxeTime = getMiningDuration(BLOCK_IDS.WOOD, 'wooden_axe', false);
  assert.ok(woodAxeTime < bareWoodTime * 0.6);

  const bareDirtTime = getMiningDuration(BLOCK_IDS.DIRT, null, false);
  const woodShovelTime = getMiningDuration(BLOCK_IDS.DIRT, 'wooden_shovel', false);
  const stoneShovelTime = getMiningDuration(BLOCK_IDS.DIRT, 'shovel', false);
  assert.ok(woodShovelTime < bareDirtTime * 0.5);
  assert.ok(stoneShovelTime < woodShovelTime * 0.65);

  const bareGravelTime = getMiningDuration(BLOCK_IDS.GRAVEL, null, false);
  assert.ok(getMiningDuration(BLOCK_IDS.GRAVEL, 'shovel', false) < bareGravelTime * 0.3);

  assert.ok(getMeleeDamage('sword', 'zombie') > getMeleeDamage('wooden_sword', 'zombie'));
  assert.ok(getMeleeDamage('wooden_sword', 'zombie') > getMeleeDamage('wooden_pickaxe', 'zombie'));
  assert.ok(getMeleeDamage('sword', 'zombie') > getMeleeDamage('pickaxe', 'zombie'));

  assert.equal(canSprintWithHunger(5, false), false);
  assert.equal(canSprintWithHunger(6, false), true);
  assert.equal(canSprintWithHunger(0, true), true);

  // Starvation stops at 1 HP (half heart)
  const starved = stepSurvivalVitals({
    health: 1.2,
    hunger: 0,
    dt: 5,
    sprinting: false,
    jumping: false,
  });
  assert.equal(starved.health, 1);
  assert.equal(starved.starvedTick, true);

  // Regeneration at high hunger
  const healed = stepSurvivalVitals({
    health: 16,
    hunger: 19,
    dt: 2,
    sprinting: false,
    jumping: false,
  });
  assert.ok(healed.health > 16);
});

test('storage round-trips save data cleanly using in-memory Storage mock', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: () => null,
    length: 0,
  } as unknown as Storage;

  const profile = createDefaultProfile();
  profile.blocksBuilt = 30;
  profile.highBuildingEvents = 8;
  assert.equal(computePreferredStyle(profile), 'builder');

  const data: SaveGameData = {
    version: 1,
    savedAt: '2026-11-17T12:00:00.000Z',
    seed: 424242,
    mode: 'survival',
    player: { x: 10, y: 30, z: -5, yaw: 1.2, pitch: -0.1, health: 18, hunger: 16, flying: false },
    hotbarIndex: 2,
    inventory: createInitialInventory(),
    timeOfDay: 0.35,
    weather: { current: 'rain', next: 'rain', transition: 0, wetness: 0.8, snowAmount: 0 },
    settings: {
      renderDistance: 5,
      fov: 80,
      dayLengthSeconds: 600,
      postProcessing: true,
      quality: 'Mittel',
      exposure: 1.1,
      shadowQuality: 'medium',
      cloudQuality: 'medium',
      cameraShake: true,
      masterVolume: 0.7,
    },
    chunkDiffs: [['0,0', [[1234, BLOCK_IDS.WOOD]]]],
    playerProfile: profile,
    directorStats: createDefaultDirectorStats(),
  };

  assert.equal(saveGameToStorage(data, mockStorage), true);
  const loaded = loadGameFromStorage(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.seed, 424242);
  assert.equal(loaded.chunkDiffs[0][1][0][1], BLOCK_IDS.WOOD);
  assert.equal(loaded.weather.current, 'rain');

  deleteSaveFromStorage(mockStorage);
  assert.equal(loadGameFromStorage(mockStorage), null);
});

test('tool durability initializes on craft/add, preserves on transfer, and breaks at zero', () => {
  assert.equal(ITEMS.wooden_pickaxe.maxDurability, 60);
  assert.equal(ITEMS.pickaxe.maxDurability, 132);

  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'wooden_pickaxe', 1).slots;
  assert.equal(slots[0]?.durability, 60);
  assert.deepEqual(getDurabilityInfo(slots[0]), { current: 60, max: 60, ratio: 1 });

  // Damage tool by 15 uses
  const d1 = damageToolInSlot(slots, 0, 15);
  assert.equal(d1.broken, false);
  assert.equal(d1.slots[0]?.durability, 45);
  assert.equal(getDurabilityInfo(d1.slots[0])?.current, 45);

  // Shift-click hotbar -> main inventory preserves exact durability
  const moved = handleSlotInteraction(d1.slots, null, 0, 'left', true);
  assert.equal(moved.slots[0], null);
  assert.equal(moved.slots[9]?.itemId, 'wooden_pickaxe');
  assert.equal(moved.slots[9]?.durability, 45);

  // Damage remaining 45 uses -> breaks cleanly and clears slot
  const d2 = damageToolInSlot(moved.slots, 9, 45);
  assert.equal(d2.broken, true);
  assert.equal(d2.brokenItemId, 'wooden_pickaxe');
  assert.equal(d2.slots[9], null);

  // Crafted tool in 3x3 Crafting Table starts at full maxDurability
  const crafted = craftFromGrid(
    [
      { itemId: 'stone', count: 1 },
      null,
      null,
      { itemId: 'stone', count: 1 },
      null,
      null,
      { itemId: 'sticks', count: 1 },
      null,
      null,
    ],
    3
  );
  assert.equal(crafted.output?.itemId, 'sword');
  assert.equal(crafted.output?.durability, 132);
});

test('furnace cooks raw meat, burns wood to charcoal, and tracks fuel', () => {
  assert.equal(isValidFuel('charcoal'), true);
  assert.equal(isValidFuel('planks'), true);
  assert.equal(isValidFuel('stone'), false);

  let state = createFurnaceState('N');
  state.input = { itemId: 'raw_pork', count: 2 };
  state.fuel = { itemId: 'charcoal', count: 1 };

  // Step 4.1s -> 1 fuel consumed, 1 cooked pork produced, still lit
  const s1 = stepFurnace(state, 4.1);
  assert.equal(s1.litChanged, true);
  assert.equal(s1.isLit, true);
  assert.equal(s1.smeltedCount, 1);
  assert.equal(s1.state.fuel, null);
  assert.equal(s1.state.input?.count, 1);
  assert.equal(s1.state.output?.itemId, 'cooked_pork');
  assert.equal(s1.state.output?.count, 1);
  assert.ok(s1.state.burnRemaining > 30);

  // Step another 4.1s -> second raw pork finishes using remaining burn time
  const s2 = stepFurnace(s1.state, 4.1);
  assert.equal(s2.smeltedCount, 1);
  assert.equal(s2.state.input, null);
  assert.equal(s2.state.output?.count, 2);

  // Burn wood into charcoal using planks
  let charState = createFurnaceState('E');
  charState.input = { itemId: 'wood', count: 1 };
  charState.fuel = { itemId: 'planks', count: 1 };
  const sChar = stepFurnace(charState, 4.2);
  assert.equal(sChar.smeltedCount, 1);
  assert.equal(sChar.state.output?.itemId, 'charcoal');
  assert.equal(sChar.state.output?.count, 1);
});

