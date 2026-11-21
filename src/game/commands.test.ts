import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK_IDS, DEFAULT_KEY_BINDINGS, type GameMode, type PlayerRole, type WeatherId } from './constants';
import {
  executeCommand,
  getAutocompleteSuggestions,
  parseCoordToken,
  parseTimeToken,
  resolveItemId,
  resolveMobId,
  type CommandActions,
  type CommandContext,
  type MobKillFilter,
  type SummonableMobId,
} from './commands';
import { normalizeKeyBindings, rebindAction } from './keybindings';
import {
  createWorldRecord,
  loadWorldsFromStorage,
  parseImportedWorldJson,
  serializeWorldToJson,
  updateWorldMetadata,
  upsertWorldInStorage,
} from './storage';
import { VoxelWorld } from './world';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function createHarness(overrides?: Partial<CommandContext>) {
  const calls: Record<string, unknown[]> = {
    giveItem: [],
    setGameMode: [],
    setTimeOfDay: [],
    setWeather: [],
    teleport: [],
    teleportToSpawn: [],
    setCustomSpawn: [],
    heal: [],
    feed: [],
    clearInventory: [],
    killPlayer: [],
    summonMob: [],
    killMobs: [],
    setPlayerRole: [],
  };

  const ctx: CommandContext = {
    role: 'admin',
    mode: 'survival',
    language: 'de',
    seed: 123456,
    seedInput: 'Dracheninsel',
    playerPos: [10.5, 32.0, -4.5],
    timeOfDay: 0.3,
    customSpawn: null,
    ...overrides,
  };

  const actions: CommandActions = {
    giveItem: (itemId: string, count: number) => {
      calls.giveItem.push([itemId, count]);
      return { added: count, overflow: 0 };
    },
    setGameMode: (mode: GameMode) => {
      calls.setGameMode.push(mode);
      ctx.mode = mode;
    },
    setTimeOfDay: (time: number) => {
      calls.setTimeOfDay.push(time);
      ctx.timeOfDay = time;
    },
    setWeather: (weatherId: WeatherId, intensity?: number) => {
      calls.setWeather.push([weatherId, intensity]);
    },
    teleport: (x: number, y: number, z: number) => {
      calls.teleport.push([x, y, z]);
      return { x, y, z };
    },
    teleportToSpawn: () => {
      calls.teleportToSpawn.push(true);
      return ctx.customSpawn ?? { x: 0.5, y: 30, z: 0.5 };
    },
    setCustomSpawn: (x: number, y: number, z: number) => {
      calls.setCustomSpawn.push([x, y, z]);
      ctx.customSpawn = { x, y, z };
      return { x, y, z };
    },
    heal: () => calls.heal.push(true),
    feed: () => calls.feed.push(true),
    clearInventory: (itemId?: string) => {
      calls.clearInventory.push(itemId ?? null);
      return itemId ? 12 : 48;
    },
    killPlayer: () => calls.killPlayer.push(true),
    summonMob: (species: SummonableMobId, count: number) => {
      calls.summonMob.push([species, count]);
      return count;
    },
    killMobs: (filter: MobKillFilter) => {
      calls.killMobs.push(filter);
      return 7;
    },
    setPlayerRole: (role: PlayerRole) => {
      calls.setPlayerRole.push(role);
      ctx.role = role;
    },
  };

  return { ctx, actions, calls };
}

test('Cactus chain breaking pops and queues drops for every unsupported segment above', () => {
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);

  const bx = 4;
  const bz = 4;
  const baseY = 40;

  // Build a 3-block tall cactus on sand
  world.setBlock(bx, baseY - 1, bz, BLOCK_IDS.SAND, false, false);
  world.setBlock(bx, baseY, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 1, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 2, bz, BLOCK_IDS.CACTUS, false, false);
  world.consumePoppedBlocks(); // clear any setup events

  // 1) Breaking the bottom cactus block pops the 2 cactus blocks above it (plus the broken bottom block = 3 total drops in survival)
  world.setBlock(bx, baseY, bz, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlock(bx, baseY, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 1, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 2, bz), BLOCK_IDS.AIR);
  const poppedFromBottom = world.consumePoppedBlocks();
  assert.equal(poppedFromBottom.length, 2);
  assert.deepEqual(
    poppedFromBottom.map((p) => [p.wx, p.wy, p.wz, p.blockId]),
    [
      [bx, baseY + 1, bz, BLOCK_IDS.CACTUS],
      [bx, baseY + 2, bz, BLOCK_IDS.CACTUS],
    ]
  );

  // 2) Breaking the supporting sand below a 3-block cactus pops all 3 cactus blocks
  world.setBlock(bx, baseY - 1, bz, BLOCK_IDS.SAND, false, false);
  world.setBlock(bx, baseY, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 1, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 2, bz, BLOCK_IDS.CACTUS, false, false);
  world.consumePoppedBlocks();

  world.setBlock(bx, baseY - 1, bz, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlock(bx, baseY, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 1, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 2, bz), BLOCK_IDS.AIR);
  const poppedFromSandBreak = world.consumePoppedBlocks();
  assert.equal(poppedFromSandBreak.length, 3);
  assert.ok(poppedFromSandBreak.every((p) => p.blockId === BLOCK_IDS.CACTUS));

  // 3) Replacing the supporting sand with dirt also pops all 3 cactus blocks above
  world.setBlock(bx, baseY - 1, bz, BLOCK_IDS.SAND, false, false);
  world.setBlock(bx, baseY, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 1, bz, BLOCK_IDS.CACTUS, false, false);
  world.setBlock(bx, baseY + 2, bz, BLOCK_IDS.CACTUS, false, false);
  world.consumePoppedBlocks();

  world.setBlock(bx, baseY - 1, bz, BLOCK_IDS.DIRT, true, true);
  assert.equal(world.getBlock(bx, baseY, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 1, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx, baseY + 2, bz), BLOCK_IDS.AIR);
  const poppedFromSandReplace = world.consumePoppedBlocks();
  assert.equal(poppedFromSandReplace.length, 3);
  assert.ok(poppedFromSandReplace.every((p) => p.blockId === BLOCK_IDS.CACTUS));
});

test('Permission gate blocks admin commands for Player role while allowing /help and /seed', () => {
  const { ctx, actions, calls } = createHarness({ role: 'player' });

  const helpRes = executeCommand('/help', ctx, actions);
  assert.equal(helpRes.ok, true);
  assert.ok(helpRes.messages.length >= 2);

  const seedRes = executeCommand('/seed', ctx, actions);
  assert.equal(seedRes.ok, true);
  assert.ok(seedRes.messages[0].text.includes('Dracheninsel'));

  const blockedCmds = [
    '/give diamond 5',
    '/gamemode creative',
    '/gm c',
    '/time set night',
    '/weather storm',
    '/tp 0 40 0',
    '/spawn',
    '/setspawn',
    '/heal',
    '/feed',
    '/clear',
    '/kill',
    '/summon cow',
    '/killmobs all',
    '/op',
    '/deop',
  ];

  for (const cmd of blockedCmds) {
    const res = executeCommand(cmd, ctx, actions);
    assert.equal(res.ok, false, `Expected ${cmd} to be denied for player`);
    assert.equal(res.messages[0].kind, 'error');
    assert.match(res.messages[0].text, /Admin/i);
  }
  assert.equal(calls.giveItem.length, 0);
  assert.equal(calls.setGameMode.length, 0);
});

test('Admin commands execute accurately with aliases, localized items, relative coords, and validation', () => {
  const { ctx, actions, calls } = createHarness({ role: 'admin', language: 'de' });

  // /give with item ID and German localized item name
  const g1 = executeCommand('/give diamond 12', ctx, actions);
  assert.equal(g1.ok, true);
  assert.deepEqual(calls.giveItem[0], ['diamond', 12]);

  const g2 = executeCommand('/give Kaktus 3', ctx, actions);
  assert.equal(g2.ok, true);
  assert.deepEqual(calls.giveItem[1], ['cactus', 3]);

  const gBad = executeCommand('/give not_a_real_item 5', ctx, actions);
  assert.equal(gBad.ok, false);

  // /gamemode & /gm
  assert.equal(executeCommand('/gm c', ctx, actions).ok, true);
  assert.equal(ctx.mode, 'creative');
  assert.equal(executeCommand('/gamemode survival', ctx, actions).ok, true);
  assert.equal(ctx.mode, 'survival');

  // /time set & add
  assert.equal(executeCommand('/time set night', ctx, actions).ok, true);
  assert.equal(calls.setTimeOfDay[0], 0.88);
  assert.equal(executeCommand('/time add 6000', ctx, actions).ok, true);

  // /weather
  assert.equal(executeCommand('/weather storm 9', ctx, actions).ok, true);
  assert.deepEqual(calls.setWeather[0], ['thunderstorm', 9]);
  assert.equal(executeCommand('/weather clear', ctx, actions).ok, true);
  assert.deepEqual(calls.setWeather[1], ['sunny', undefined]);

  // /tp with relative coordinates (~)
  const tpRes = executeCommand('/tp ~ ~10 ~-5', ctx, actions);
  assert.equal(tpRes.ok, true);
  assert.deepEqual(calls.teleport[0], [10.5, 42.0, -9.5]);

  // /setspawn & /spawn
  assert.equal(executeCommand('/setspawn', ctx, actions).ok, true);
  assert.deepEqual(calls.setCustomSpawn[0], [10.5, 32.0, -4.5]);
  assert.equal(executeCommand('/spawn', ctx, actions).ok, true);
  assert.equal(calls.teleportToSpawn.length, 1);

  // /heal, /feed, /clear, /summon, /killmobs, /kill
  assert.equal(executeCommand('/heal', ctx, actions).ok, true);
  assert.equal(calls.heal.length, 1);
  assert.equal(executeCommand('/feed', ctx, actions).ok, true);
  assert.equal(calls.feed.length, 1);
  assert.equal(executeCommand('/clear cactus', ctx, actions).ok, true);
  assert.equal(calls.clearInventory[0], 'cactus');
  assert.equal(executeCommand('/summon zombie 3', ctx, actions).ok, true);
  assert.deepEqual(calls.summonMob[0], ['zombie', 3]);
  assert.equal(executeCommand('/killmobs hostile', ctx, actions).ok, true);
  assert.equal(calls.killMobs[0], 'hostile');
  assert.equal(executeCommand('/kill', ctx, actions).ok, true);
  assert.equal(calls.killPlayer.length, 1);

  // /deop transitions admin -> player
  assert.equal(executeCommand('/deop', ctx, actions).ok, true);
  assert.equal(ctx.role, 'player');
  assert.equal(executeCommand('/heal', ctx, actions).ok, false);
});

test('Parsers and Autocomplete resolve items, mobs, coordinates, times, and suggestions', () => {
  assert.equal(parseCoordToken('~5', 10), 15);
  assert.equal(parseCoordToken('~', 10), 10);
  assert.equal(parseCoordToken('-4.5', 10), -4.5);
  assert.equal(parseCoordToken('abc', 10), null);

  assert.equal(parseTimeToken('noon'), 0.5);
  assert.equal(parseTimeToken('midnight'), 0);
  assert.ok(parseTimeToken('18:00') !== null);

  assert.equal(resolveItemId('diamond_pickaxe'), 'diamond_pickaxe');
  assert.equal(resolveItemId('Kaktus'), 'cactus');
  assert.equal(resolveMobId('Kuh'), 'cow');
  assert.equal(resolveMobId('zombie'), 'zombie');

  const rootSugs = getAutocompleteSuggestions('/', { role: 'admin', language: 'de' });
  assert.ok(rootSugs.length >= 5);

  const gmSugs = getAutocompleteSuggestions('/gamemode ', { role: 'admin', language: 'de' });
  assert.deepEqual(
    gmSugs.map((s) => s.value),
    ['survival', 'creative']
  );

  const itemSugs = getAutocompleteSuggestions('/give kak', { role: 'admin', language: 'de' });
  assert.ok(itemSugs.some((s) => s.value === 'cactus'));

  const mobSugs = getAutocompleteSuggestions('/summon z', { role: 'admin', language: 'de' });
  assert.ok(mobSugs.some((s) => s.value === 'zombie'));

  const tpSugs = getAutocompleteSuggestions('/tp ', { role: 'admin', language: 'de' });
  assert.ok(tpSugs.some((s) => s.value === '~ ~ ~'));
});

test('World storage persists player role & openChat defaults to KeyT and rebinds safely', () => {
  const storage = createMemoryStorage();
  const survivalDefault = createWorldRecord({ name: 'Survival', seedInput: '111', mode: 'survival' });
  assert.equal(survivalDefault.role, 'player');

  const survivalAdmin = createWorldRecord({
    name: 'Admin Survival',
    seedInput: '222',
    mode: 'survival',
    role: 'admin',
  });
  assert.equal(survivalAdmin.role, 'admin');

  const creativeDefault = createWorldRecord({ name: 'Creative', seedInput: '333', mode: 'creative' });
  assert.equal(creativeDefault.role, 'admin');

  upsertWorldInStorage(survivalDefault, storage);
  upsertWorldInStorage(survivalAdmin, storage);
  const loaded = loadWorldsFromStorage(storage);
  assert.equal(loaded.find((w) => w.id === survivalAdmin.id)?.role, 'admin');
  assert.equal(loaded.find((w) => w.id === survivalDefault.id)?.role, 'player');

  // Toggle role via updateWorldMetadata
  const afterToggle = updateWorldMetadata(survivalDefault.id, { role: 'admin' }, storage);
  assert.equal(afterToggle.find((w) => w.id === survivalDefault.id)?.role, 'admin');

  // JSON Export / Import preserves role
  const exported = serializeWorldToJson(survivalAdmin);
  const imported = parseImportedWorldJson(exported, 'de');
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.world.role, 'admin');
  }

  // Keybindings: openChat defaults to KeyT and rebinds with conflict swap
  assert.equal(DEFAULT_KEY_BINDINGS.openChat, 'KeyT');
  const norm = normalizeKeyBindings({});
  assert.equal(norm.openChat, 'KeyT');
  const rebound = rebindAction(norm, 'openChat', 'KeyY');
  assert.equal(rebound.rejected, false);
  assert.equal(rebound.bindings.openChat, 'KeyY');
});
