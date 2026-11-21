// ============================================================================
// PURE COMMAND PARSER, PERMISSION ENGINE & AUTOCOMPLETE SYSTEM
// ============================================================================

import {
  ITEMS,
  WATER_LEVEL,
  WEATHER_DEFS,
  type GameMode,
  type Language,
  type PlayerRole,
  type WeatherId,
} from './constants';
import { getItemName, getWeatherLabel } from './i18n';
import { findNearestBiomeCoord, getBiomeName, getTerrainHeight, type BiomeId } from './noise';

export type ChatMessageKind = 'chat' | 'system' | 'success' | 'error' | 'info';

export interface ChatMessage {
  id: number;
  kind: ChatMessageKind;
  sender?: string;
  text: string;
  timestamp: number;
}

export type SummonableMobId =
  | 'pig'
  | 'cow'
  | 'sheep'
  | 'chicken'
  | 'zombie'
  | 'skeleton'
  | 'spider'
  | 'creeper'
  | 'wolf'
  | 'cod'
  | 'salmon'
  | 'clownfish'
  | 'pufferfish'
  | 'fish'
  | 'dolphin'
  | 'turtle'
  | 'seagull'
  | 'songbird';

export type MobKillFilter = 'all' | 'hostile' | 'passive';

export interface CommandContext {
  role: PlayerRole;
  mode: GameMode;
  language: Language;
  seed: number;
  seedInput: string;
  playerPos: [number, number, number];
  timeOfDay: number;
  customSpawn: { x: number; y: number; z: number } | null;
}

export interface CommandActions {
  giveItem: (itemId: string, count: number) => { added: number; overflow: number };
  setGameMode: (mode: GameMode) => void;
  setTimeOfDay: (timeOfDay: number) => void;
  setWeather: (weatherId: WeatherId, intensity?: number) => void;
  teleport: (x: number, y: number, z: number) => { x: number; y: number; z: number };
  teleportToSpawn: () => { x: number; y: number; z: number };
  setCustomSpawn: (x: number, y: number, z: number) => { x: number; y: number; z: number };
  heal: () => void;
  feed: () => void;
  clearInventory: (itemId?: string) => number;
  killPlayer: () => void;
  summonMob: (species: SummonableMobId, count: number) => number;
  killMobs: (filter: MobKillFilter) => number;
  setPlayerRole: (role: PlayerRole) => void;
}

export interface CommandSpec {
  name: string;
  aliases: string[];
  adminOnly: boolean;
  usageDe: string;
  usageEn: string;
  descDe: string;
  descEn: string;
}

export interface AutocompleteSuggestion {
  value: string;
  insertText: string;
  label: string;
  detail?: string;
  adminOnly?: boolean;
}

export interface CommandOutput {
  ok: boolean;
  messages: Array<{ kind: ChatMessageKind; text: string }>;
}

export const COMMAND_SPECS: readonly CommandSpec[] = [
  {
    name: 'help',
    aliases: ['?'],
    adminOnly: false,
    usageDe: '/help [befehl]',
    usageEn: '/help [command]',
    descDe: 'Zeigt alle Befehle oder Details zu einem Befehl',
    descEn: 'Lists all commands or details for one command',
  },
  {
    name: 'seed',
    aliases: [],
    adminOnly: false,
    usageDe: '/seed',
    usageEn: '/seed',
    descDe: 'Zeigt den aktuellen Welt-Seed an',
    descEn: 'Displays the current world seed',
  },
  {
    name: 'locatebiome',
    aliases: ['biome'],
    adminOnly: false,
    usageDe: '/locatebiome <taiga|gebirge|birkenwald|sumpf|wueste|ozean|wiese>',
    usageEn: '/locatebiome <taiga|mountains|birch_forest|swamp|desert|ocean|plains>',
    descDe: 'Findet die nächsten Koordinaten eines Bioms in der Welt',
    descEn: 'Finds the nearest coordinates of a biome in the world',
  },
  {
    name: 'give',
    aliases: [],
    adminOnly: true,
    usageDe: '/give <item> [anzahl]',
    usageEn: '/give <item> [count]',
    descDe: 'Fügt deinem Inventar Gegenstände oder Blöcke hinzu',
    descEn: 'Adds items or blocks to your inventory',
  },
  {
    name: 'gamemode',
    aliases: ['gm'],
    adminOnly: true,
    usageDe: '/gamemode <survival|creative|s|c|0|1>',
    usageEn: '/gamemode <survival|creative|s|c|0|1>',
    descDe: 'Wechselt zwischen Überleben und Kreativmodus',
    descEn: 'Switches between Survival and Creative mode',
  },
  {
    name: 'time',
    aliases: [],
    adminOnly: true,
    usageDe: '/time <set|add> <day|noon|sunset|night|midnight|ticks|HH:MM>',
    usageEn: '/time <set|add> <day|noon|sunset|night|midnight|ticks|HH:MM>',
    descDe: 'Ändert oder verschiebt die Tageszeit',
    descEn: 'Sets or advances the time of day',
  },
  {
    name: 'weather',
    aliases: [],
    adminOnly: true,
    usageDe: '/weather <clear|cloudy|rain|storm|snow|hail|windy> [1-10]',
    usageEn: '/weather <clear|cloudy|rain|storm|snow|hail|windy> [1-10]',
    descDe: 'Wechselt das Wetter und optional die Stärke (1–10)',
    descEn: 'Changes weather and optional intensity (1–10)',
  },
  {
    name: 'tp',
    aliases: ['teleport'],
    adminOnly: true,
    usageDe: '/tp <x> <y> <z> (unterstützt ~ für relativ)',
    usageEn: '/tp <x> <y> <z> (supports ~ for relative)',
    descDe: 'Teleportiert dich zu den angegebenen Koordinaten',
    descEn: 'Teleports you to the specified coordinates',
  },
  {
    name: 'spawn',
    aliases: [],
    adminOnly: true,
    usageDe: '/spawn',
    usageEn: '/spawn',
    descDe: 'Teleportiert dich zum Welt-Spawnpunkt',
    descEn: 'Teleports you to the world spawn point',
  },
  {
    name: 'setspawn',
    aliases: [],
    adminOnly: true,
    usageDe: '/setspawn [x y z]',
    usageEn: '/setspawn [x y z]',
    descDe: 'Legt den Welt-Spawnpunkt an deiner Position fest',
    descEn: 'Sets the world spawn point at your position',
  },
  {
    name: 'heal',
    aliases: [],
    adminOnly: true,
    usageDe: '/heal',
    usageEn: '/heal',
    descDe: 'Stellt Leben und Sauerstoff vollständig wieder her',
    descEn: 'Fully restores health and oxygen',
  },
  {
    name: 'feed',
    aliases: [],
    adminOnly: true,
    usageDe: '/feed',
    usageEn: '/feed',
    descDe: 'Füllt Hunger und Sättigung vollständig auf',
    descEn: 'Fully restores hunger and saturation',
  },
  {
    name: 'clear',
    aliases: [],
    adminOnly: true,
    usageDe: '/clear [item]',
    usageEn: '/clear [item]',
    descDe: 'Leert das gesamte Inventar oder entfernt ein Item',
    descEn: 'Clears the entire inventory or removes one item',
  },
  {
    name: 'kill',
    aliases: [],
    adminOnly: true,
    usageDe: '/kill',
    usageEn: '/kill',
    descDe: 'Tötet den Spieler sofort (Respawn-Bildschirm)',
    descEn: 'Instantly kills the player (respawn screen)',
  },
  {
    name: 'summon',
    aliases: [],
    adminOnly: true,
    usageDe: '/summon <mob> [1-10]',
    usageEn: '/summon <mob> [1-10]',
    descDe: 'Spawnt Tiere, Meereswesen, Vögel oder Monster vor dir',
    descEn: 'Spawns animals, sea life, birds, or hostiles nearby',
  },
  {
    name: 'killmobs',
    aliases: [],
    adminOnly: true,
    usageDe: '/killmobs [all|hostile|passive]',
    usageEn: '/killmobs [all|hostile|passive]',
    descDe: 'Entfernt aktive Kreaturen in der Welt',
    descEn: 'Removes active mobs from the world',
  },
  {
    name: 'op',
    aliases: [],
    adminOnly: true,
    usageDe: '/op',
    usageEn: '/op',
    descDe: 'Prüft oder bestätigt deinen Admin-Status',
    descEn: 'Checks or confirms your Admin role',
  },
  {
    name: 'deop',
    aliases: [],
    adminOnly: true,
    usageDe: '/deop',
    usageEn: '/deop',
    descDe: 'Wechselt von Admin zurück zur Rolle Spieler',
    descEn: 'Switches from Admin back to Player role',
  },
];

export interface MobMeta {
  id: SummonableMobId;
  nameDe: string;
  nameEn: string;
  aliases: string[];
}

export const SUMMONABLE_MOBS: readonly MobMeta[] = [
  { id: 'cow', nameDe: 'Kuh', nameEn: 'Cow', aliases: ['kuh'] },
  { id: 'sheep', nameDe: 'Schaf', nameEn: 'Sheep', aliases: ['schaf'] },
  { id: 'pig', nameDe: 'Schwein', nameEn: 'Pig', aliases: ['schwein'] },
  { id: 'chicken', nameDe: 'Huhn', nameEn: 'Chicken', aliases: ['huhn'] },
  { id: 'zombie', nameDe: 'Zombie', nameEn: 'Zombie', aliases: [] },
  { id: 'skeleton', nameDe: 'Skelett', nameEn: 'Skeleton', aliases: ['skelett'] },
  { id: 'spider', nameDe: 'Spinne', nameEn: 'Spider', aliases: ['spinne'] },
  { id: 'creeper', nameDe: 'Creeper', nameEn: 'Creeper', aliases: ['kriecher'] },
  { id: 'wolf', nameDe: 'Wolf', nameEn: 'Wolf', aliases: ['hund', 'dog'] },
  { id: 'fish', nameDe: 'Fisch', nameEn: 'Fish', aliases: ['fisch'] },
  { id: 'cod', nameDe: 'Kabeljau', nameEn: 'Cod', aliases: ['kabeljau'] },
  { id: 'salmon', nameDe: 'Lachs', nameEn: 'Salmon', aliases: ['lachs'] },
  { id: 'clownfish', nameDe: 'Clownfisch', nameEn: 'Clownfish', aliases: ['clownfisch'] },
  { id: 'pufferfish', nameDe: 'Kugelfisch', nameEn: 'Pufferfish', aliases: ['kugelfisch'] },
  { id: 'dolphin', nameDe: 'Delfin', nameEn: 'Dolphin', aliases: ['delfin'] },
  { id: 'turtle', nameDe: 'Schildkröte', nameEn: 'Turtle', aliases: ['schildkröte', 'schildkroete'] },
  { id: 'seagull', nameDe: 'Möwe', nameEn: 'Seagull', aliases: ['möwe', 'moewe'] },
  { id: 'songbird', nameDe: 'Singvogel', nameEn: 'Songbird', aliases: ['singvogel', 'vogel', 'bird'] },
];

const BIOME_ALIASES: Record<string, BiomeId> = {
  taiga: 'taiga',
  kiefernwald: 'taiga',
  fichtenwald: 'taiga',
  pine: 'taiga',
  spruce: 'taiga',
  mountains: 'mountains',
  mountain: 'mountains',
  gebirge: 'mountains',
  klippen: 'mountains',
  berge: 'mountains',
  cliffs: 'mountains',
  birch_forest: 'birch_forest',
  birch: 'birch_forest',
  birkenwald: 'birch_forest',
  birke: 'birch_forest',
  swamp: 'swamp',
  sumpf: 'swamp',
  moor: 'swamp',
  marsh: 'swamp',
  desert: 'desert',
  wueste: 'desert',
  wüste: 'desert',
  ocean: 'ocean',
  ozean: 'ocean',
  meer: 'ocean',
  coast: 'coast',
  kueste: 'coast',
  küste: 'coast',
  plains: 'plains',
  wiese: 'plains',
  ebene: 'plains',
};

const BIOME_SUGGESTIONS: Array<{ token: string; id: BiomeId; descDe: string; descEn: string }> = [
  { token: 'taiga', id: 'taiga', descDe: 'Taiga & Kiefernwald (Schnee & Wölfe)', descEn: 'Taiga & Pine Forest (Snow & Wolves)' },
  { token: 'mountains', id: 'mountains', descDe: 'Gebirge & Klippen (Erzadern)', descEn: 'Mountains & Cliffs (Exposed Ores)' },
  { token: 'birch_forest', id: 'birch_forest', descDe: 'Birkenwald (helle Bäume)', descEn: 'Birch Forest' },
  { token: 'swamp', id: 'swamp', descDe: 'Sumpf (Seerosen & Ranken)', descEn: 'Swamp (Lily Pads & Vines)' },
  { token: 'desert', id: 'desert', descDe: 'Wüste (Sand & Kakteen)', descEn: 'Desert (Sand & Cacti)' },
  { token: 'ocean', id: 'ocean', descDe: 'Ozean (Korallen & Ruinen)', descEn: 'Ocean (Corals & Ruins)' },
  { token: 'plains', id: 'plains', descDe: 'Wiese & Grasland', descEn: 'Plains & Meadow' },
];

export function resolveBiomeId(query: string): BiomeId | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, '_');
  if (!q) return null;
  return BIOME_ALIASES[q] ?? null;
}

const WEATHER_ALIASES: Record<string, WeatherId> = {
  clear: 'sunny',
  sun: 'sunny',
  sunny: 'sunny',
  sonne: 'sunny',
  klar: 'sunny',
  partly_cloudy: 'partly_cloudy',
  partly: 'partly_cloudy',
  leicht_bewölkt: 'partly_cloudy',
  cloudy: 'cloudy',
  clouds: 'cloudy',
  bewölkt: 'cloudy',
  bewoelkt: 'cloudy',
  rain: 'rain',
  regen: 'rain',
  storm: 'thunderstorm',
  thunder: 'thunderstorm',
  thunderstorm: 'thunderstorm',
  gewitter: 'thunderstorm',
  sturm: 'thunderstorm',
  snow: 'snow',
  schnee: 'snow',
  hail: 'hail',
  hagel: 'hail',
  windy: 'windy',
  wind: 'windy',
  windig: 'windy',
};

const WEATHER_SUGGESTIONS: Array<{ token: string; id: WeatherId }> = [
  { token: 'clear', id: 'sunny' },
  { token: 'partly_cloudy', id: 'partly_cloudy' },
  { token: 'cloudy', id: 'cloudy' },
  { token: 'rain', id: 'rain' },
  { token: 'storm', id: 'thunderstorm' },
  { token: 'snow', id: 'snow' },
  { token: 'hail', id: 'hail' },
  { token: 'windy', id: 'windy' },
];

const TIME_PRESETS: Record<string, number> = {
  sunrise: 0.25,
  morgen: 0.25,
  day: 0.32,
  tag: 0.32,
  noon: 0.5,
  mittag: 0.5,
  sunset: 0.75,
  abend: 0.75,
  dusk: 0.75,
  night: 0.88,
  nacht: 0.88,
  midnight: 0.0,
  mitternacht: 0.0,
};

export function findCommandSpec(nameOrAlias: string): CommandSpec | null {
  const clean = nameOrAlias.replace(/^\/+/, '').toLowerCase();
  if (!clean) return null;
  for (const spec of COMMAND_SPECS) {
    if (spec.name === clean || spec.aliases.includes(clean)) return spec;
  }
  return null;
}

export function resolveItemId(query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  if (ITEMS[q]) return q;
  const normalized = q.replace(/\s+/g, '_');
  if (ITEMS[normalized]) return normalized;

  // Match exact German or English localized name
  for (const id of Object.keys(ITEMS)) {
    const deName = getItemName(id, 'de').toLowerCase();
    const enName = getItemName(id, 'en').toLowerCase();
    if (deName === q || enName === q || deName.replace(/\s+/g, '_') === normalized || enName.replace(/\s+/g, '_') === normalized) {
      return id;
    }
  }
  return null;
}

export function resolveMobId(query: string): SummonableMobId | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  for (const m of SUMMONABLE_MOBS) {
    if (
      m.id === q ||
      m.nameDe.toLowerCase() === q ||
      m.nameEn.toLowerCase() === q ||
      m.aliases.includes(q)
    ) {
      return m.id;
    }
  }
  return null;
}

export function parseCoordToken(token: string, current: number): number | null {
  const t = token.trim();
  if (!t) return null;
  if (t.startsWith('~')) {
    const rest = t.slice(1).trim();
    if (!rest) return current;
    const offset = Number(rest);
    if (!Number.isFinite(offset)) return null;
    return current + offset;
  }
  const value = Number(t);
  return Number.isFinite(value) ? value : null;
}

export function parseTimeToken(token: string): number | null {
  const lower = token.trim().toLowerCase();
  if (!lower) return null;
  if (lower in TIME_PRESETS) return TIME_PRESETS[lower];

  // HH:MM format synchronized with HUD clock: hours = ((timeOfDay + 0.25) % 1) * 24
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(lower);
  if (hhmm) {
    const h = Number(hhmm[1]);
    const m = Number(hhmm[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return (((h + m / 60) / 24) - 0.25 + 1) % 1;
    }
    return null;
  }

  // Raw voxel ticks (0..24000 where 0 = sunrise, 6000 = noon, 18000 = midnight) or decimal 0..1
  const num = Number(lower);
  if (!Number.isFinite(num)) return null;
  if (num >= 0 && num < 1 && lower.includes('.')) {
    return ((num % 1) + 1) % 1;
  }
  return (((num / 24000) + 0.25) % 1 + 1) % 1;
}

export function parseTimeDelta(token: string): number | null {
  const num = Number(token.trim());
  if (!Number.isFinite(num)) return null;
  if (Math.abs(num) > 0 && Math.abs(num) < 1 && token.includes('.')) {
    return num;
  }
  return num / 24000;
}

function formatClockDisplay(timeOfDay: number): string {
  const wrapped = ((timeOfDay % 1) + 1) % 1;
  const totalHours = ((wrapped + 0.25) % 1) * 24;
  const h = Math.floor(totalHours);
  const m = Math.floor((totalHours - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function executeCommand(
  rawInput: string,
  ctx: CommandContext,
  actions: CommandActions
): CommandOutput {
  const trimmed = rawInput.trim();
  const en = ctx.language === 'en';
  if (!trimmed.startsWith('/')) {
    return { ok: false, messages: [] };
  }

  const parts = trimmed.slice(1).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return {
      ok: false,
      messages: [
        {
          kind: 'error',
          text: en ? 'Enter a command or type /help.' : 'Gib einen Befehl ein oder nutze /help.',
        },
      ],
    };
  }

  const cmdToken = parts[0].toLowerCase();
  const args = parts.slice(1);
  const spec = findCommandSpec(cmdToken);

  if (!spec) {
    return {
      ok: false,
      messages: [
        {
          kind: 'error',
          text: en
            ? `Unknown command "/${cmdToken}". Type /help for a list of commands.`
            : `Unbekannter Befehl „/${cmdToken}“. Nutze /help für alle verfügbaren Befehle.`,
        },
      ],
    };
  }

  // Permission enforcement
  if (spec.adminOnly && ctx.role !== 'admin') {
    return {
      ok: false,
      messages: [
        {
          kind: 'error',
          text: en
            ? `Admin permission required for /${spec.name}. Switch to Admin in the Pause Menu (Esc) or World Settings.`
            : `Admin-Rechte für /${spec.name} erforderlich. Aktiviere Admin im Pausenmenü (Esc) oder in den Welteinstellungen.`,
        },
      ],
    };
  }

  switch (spec.name) {
    case 'help': {
      if (args.length > 0) {
        const target = findCommandSpec(args[0]);
        if (!target) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en
                  ? `No help found for "/${args[0]}".`
                  : `Keine Hilfe für „/${args[0]}“ gefunden.`,
              },
            ],
          };
        }
        const roleTag = target.adminOnly ? (en ? '[Admin]' : '[Admin]') : en ? '[All]' : '[Alle]';
        return {
          ok: true,
          messages: [
            {
              kind: 'info',
              text: `${roleTag} ${en ? target.usageEn : target.usageDe} — ${en ? target.descEn : target.descDe}`,
            },
          ],
        };
      }

      const roleLine =
        ctx.role === 'admin'
          ? en
            ? 'Current role: Admin (all commands unlocked)'
            : 'Aktuelle Rolle: Admin (alle Befehle freigeschaltet)'
          : en
          ? 'Current role: Player (enable Admin in Pause Menu [Esc] for admin commands)'
          : 'Aktuelle Rolle: Spieler (aktiviere Admin im Pausenmenü [Esc] für Admin-Befehle)';

      const publicCmds = COMMAND_SPECS.filter((c) => !c.adminOnly)
        .map((c) => `/${c.name}`)
        .join(', ');
      const adminCmds = COMMAND_SPECS.filter((c) => c.adminOnly)
        .map((c) => `/${c.name}`)
        .join(', ');

      return {
        ok: true,
        messages: [
          { kind: 'info', text: roleLine },
          {
            kind: 'info',
            text: en ? `General: ${publicCmds}` : `Allgemein: ${publicCmds}`,
          },
          {
            kind: 'info',
            text: en
              ? `Admin: ${adminCmds} (use /help <command> for details)`
              : `Admin: ${adminCmds} (/help <befehl> für Details)`,
          },
        ],
      };
    }

    case 'seed': {
      const extra = ctx.seedInput !== String(ctx.seed) ? ` (${ctx.seed})` : '';
      return {
        ok: true,
        messages: [
          {
            kind: 'info',
            text: en ? `World Seed: ${ctx.seedInput}${extra}` : `Welt-Seed: ${ctx.seedInput}${extra}`,
          },
        ],
      };
    }

    case 'locatebiome': {
      if (args.length < 1) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const biomeId = resolveBiomeId(args.join(' '));
      if (!biomeId) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Unknown biome "${args.join(' ')}". Try taiga, mountains, birch_forest, swamp, desert, ocean, or plains.`
                : `Unbekanntes Biom „${args.join(' ')}“. Nutze taiga, gebirge, birkenwald, sumpf, wueste, ozean oder wiese.`,
            },
          ],
        };
      }
      const found = findNearestBiomeCoord(ctx.playerPos[0], ctx.playerPos[2], biomeId, ctx.seed, 900);
      const labelDe = getBiomeName(0, 0, biomeId);
      const enMap: Record<BiomeId, string> = {
        plains: 'Plains',
        desert: 'Desert',
        taiga: 'Taiga',
        mountains: 'Mountains',
        birch_forest: 'Birch Forest',
        swamp: 'Swamp',
        coast: 'Coast',
        ocean: 'Ocean',
      };
      const label = en ? enMap[biomeId] : labelDe;
      if (!found) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Could not locate ${label} within 900 blocks.`
                : `Kein Biom „${label}“ im Umkreis von 900 Blöcken gefunden.`,
            },
          ],
        };
      }
      const dist = Math.round(found.dist);
      const surfaceY = Math.max(WATER_LEVEL + 2, getTerrainHeight(found.x, found.z, ctx.seed) + 2);
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Nearest ${label}: X=${found.x}, Z=${found.z} (${dist} blocks away). Tip: /tp ${found.x} ${surfaceY} ${found.z}`
              : `Nächstes Biom ${label}: X=${found.x}, Z=${found.z} (${dist} Blöcke entfernt). Tipp: /tp ${found.x} ${surfaceY} ${found.z}`,
          },
        ],
      };
    }

    case 'give': {
      if (args.length < 1) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      // Support optional count as last numeric token, allowing multi-word localized item names if needed
      let count = 1;
      let itemQuery = args[0];
      if (args.length >= 2) {
        const lastToken = args[args.length - 1];
        if (/^-?\d+$/.test(lastToken)) {
          count = Number(lastToken);
          itemQuery = args.slice(0, -1).join(' ');
        } else {
          itemQuery = args.join(' ');
        }
      }
      const itemId = resolveItemId(itemQuery);
      if (!itemId) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Unknown item "${itemQuery}". Press Tab after /give to see all items.`
                : `Unbekanntes Item „${itemQuery}“. Nutze Tab nach /give für Vorschläge.`,
            },
          ],
        };
      }
      if (!Number.isInteger(count) || count < 1 || count > 640) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? 'Count must be a whole number between 1 and 640.'
                : 'Die Anzahl muss eine ganze Zahl zwischen 1 und 640 sein.',
            },
          ],
        };
      }
      const res = actions.giveItem(itemId, count);
      const itemLabel = getItemName(itemId, ctx.language);
      if (res.added <= 0) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Inventory is full — could not add ${itemLabel}.`
                : `Inventar ist voll — ${itemLabel} konnte nicht hinzugefügt werden.`,
            },
          ],
        };
      }
      const partial =
        res.overflow > 0
          ? en
            ? ` (${res.overflow} did not fit)`
            : ` (${res.overflow} passten nicht mehr)`
          : '';
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Gave ${res.added}× ${itemLabel} (${itemId})${partial}.`
              : `${res.added}× ${itemLabel} (${itemId}) hinzugefügt${partial}.`,
          },
        ],
      };
    }

    case 'gamemode': {
      if (args.length < 1) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const modeArg = args[0].toLowerCase();
      let targetMode: GameMode | null = null;
      if (['survival', 's', '0', 'überleben', 'ueberleben'].includes(modeArg)) {
        targetMode = 'survival';
      } else if (['creative', 'c', '1', 'kreativ'].includes(modeArg)) {
        targetMode = 'creative';
      }
      if (!targetMode) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Invalid game mode "${args[0]}". Use survival (s/0) or creative (c/1).`
                : `Ungültiger Spielmodus „${args[0]}“. Nutze survival (s/0) oder creative (c/1).`,
            },
          ],
        };
      }
      actions.setGameMode(targetMode);
      const label =
        targetMode === 'creative'
          ? en
            ? 'Creative'
            : 'Kreativ'
          : en
          ? 'Survival'
          : 'Überleben';
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en ? `Game mode changed to ${label}.` : `Spielmodus geändert zu ${label}.`,
          },
        ],
      };
    }

    case 'time': {
      if (args.length < 2) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const sub = args[0].toLowerCase();
      if (sub === 'set') {
        const nextTime = parseTimeToken(args[1]);
        if (nextTime === null) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en
                  ? `Invalid time "${args[1]}". Use day, noon, sunset, night, midnight, ticks, or HH:MM.`
                  : `Ungültige Zeit „${args[1]}“. Nutze day, noon, sunset, night, midnight, Ticks oder HH:MM.`,
              },
            ],
          };
        }
        actions.setTimeOfDay(nextTime);
        return {
          ok: true,
          messages: [
            {
              kind: 'success',
              text: en
                ? `Time set to ${formatClockDisplay(nextTime)}.`
                : `Tageszeit auf ${formatClockDisplay(nextTime)} gesetzt.`,
            },
          ],
        };
      }
      if (sub === 'add') {
        const delta = parseTimeDelta(args[1]);
        if (delta === null) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en ? 'Provide a numeric tick offset for /time add.' : 'Gib einen numerischen Wert für /time add an.',
              },
            ],
          };
        }
        const nextTime = (((ctx.timeOfDay + delta) % 1) + 1) % 1;
        actions.setTimeOfDay(nextTime);
        return {
          ok: true,
          messages: [
            {
              kind: 'success',
              text: en
                ? `Advanced time to ${formatClockDisplay(nextTime)}.`
                : `Tageszeit vorgespult auf ${formatClockDisplay(nextTime)}.`,
            },
          ],
        };
      }
      return {
        ok: false,
        messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
      };
    }

    case 'weather': {
      if (args.length < 1) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const weatherId = WEATHER_ALIASES[args[0].toLowerCase()];
      if (!weatherId || !WEATHER_DEFS[weatherId]) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Unknown weather "${args[0]}". Try clear, cloudy, rain, storm, snow, hail, or windy.`
                : `Unbekanntes Wetter „${args[0]}“. Nutze clear, cloudy, rain, storm, snow, hail oder windy.`,
            },
          ],
        };
      }
      let intensity: number | undefined;
      if (args[1] !== undefined) {
        const parsed = Number(args[1]);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en ? 'Weather intensity must be between 1 and 10.' : 'Wetterstärke muss zwischen 1 und 10 liegen.',
              },
            ],
          };
        }
        intensity = parsed;
      }
      actions.setWeather(weatherId, intensity);
      const wLabel = getWeatherLabel(weatherId, ctx.language);
      const stage = intensity !== undefined ? ` (${en ? 'Stage' : 'Stufe'} ${intensity}/10)` : '';
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en ? `Weather changed to ${wLabel}${stage}.` : `Wetter geändert zu ${wLabel}${stage}.`,
          },
        ],
      };
    }

    case 'tp': {
      if (args.length < 3) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const tx = parseCoordToken(args[0], ctx.playerPos[0]);
      const ty = parseCoordToken(args[1], ctx.playerPos[1]);
      const tz = parseCoordToken(args[2], ctx.playerPos[2]);
      if (tx === null || ty === null || tz === null) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? 'Invalid coordinates. Example: /tp 0 40 0 or /tp ~ ~10 ~'
                : 'Ungültige Koordinaten. Beispiel: /tp 0 40 0 oder /tp ~ ~10 ~',
            },
          ],
        };
      }
      const dest = actions.teleport(tx, ty, tz);
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Teleported to ${dest.x.toFixed(1)}, ${dest.y.toFixed(1)}, ${dest.z.toFixed(1)}.`
              : `Teleportiert zu ${dest.x.toFixed(1)}, ${dest.y.toFixed(1)}, ${dest.z.toFixed(1)}.`,
          },
        ],
      };
    }

    case 'spawn': {
      const dest = actions.teleportToSpawn();
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Teleported to spawn (${dest.x.toFixed(1)}, ${dest.y.toFixed(1)}, ${dest.z.toFixed(1)}).`
              : `Zum Spawnpunkt teleportiert (${dest.x.toFixed(1)}, ${dest.y.toFixed(1)}, ${dest.z.toFixed(1)}).`,
          },
        ],
      };
    }

    case 'setspawn': {
      let sx = ctx.playerPos[0];
      let sy = ctx.playerPos[1];
      let sz = ctx.playerPos[2];
      if (args.length >= 3) {
        const px = parseCoordToken(args[0], ctx.playerPos[0]);
        const py = parseCoordToken(args[1], ctx.playerPos[1]);
        const pz = parseCoordToken(args[2], ctx.playerPos[2]);
        if (px === null || py === null || pz === null) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}`,
              },
            ],
          };
        }
        sx = px;
        sy = py;
        sz = pz;
      }
      const saved = actions.setCustomSpawn(sx, sy, sz);
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `World spawn set to ${saved.x.toFixed(1)}, ${saved.y.toFixed(1)}, ${saved.z.toFixed(1)}.`
              : `Welt-Spawnpunkt gesetzt auf ${saved.x.toFixed(1)}, ${saved.y.toFixed(1)}, ${saved.z.toFixed(1)}.`,
          },
        ],
      };
    }

    case 'heal': {
      actions.heal();
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en ? 'Health and oxygen fully restored.' : 'Leben und Sauerstoff vollständig wiederhergestellt.',
          },
        ],
      };
    }

    case 'feed': {
      actions.feed();
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en ? 'Hunger and saturation fully restored.' : 'Hunger und Sättigung vollständig aufgefüllt.',
          },
        ],
      };
    }

    case 'clear': {
      let targetItem: string | undefined;
      if (args.length > 0) {
        const resolved = resolveItemId(args.join(' '));
        if (!resolved) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en ? `Unknown item "${args.join(' ')}".` : `Unbekanntes Item „${args.join(' ')}“.`,
              },
            ],
          };
        }
        targetItem = resolved;
      }
      const removed = actions.clearInventory(targetItem);
      if (targetItem) {
        const label = getItemName(targetItem, ctx.language);
        return {
          ok: true,
          messages: [
            {
              kind: 'success',
              text: en
                ? `Removed ${removed}× ${label} from inventory.`
                : `${removed}× ${label} aus dem Inventar entfernt.`,
            },
          ],
        };
      }
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Cleared inventory (${removed} items removed).`
              : `Inventar geleert (${removed} Gegenstände entfernt).`,
          },
        ],
      };
    }

    case 'kill': {
      actions.killPlayer();
      return {
        ok: true,
        messages: [
          {
            kind: 'system',
            text: en ? 'Player eliminated via /kill.' : 'Spieler per /kill ausgeschaltet.',
          },
        ],
      };
    }

    case 'summon': {
      if (args.length < 1) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const mobId = resolveMobId(args[0]);
      if (!mobId) {
        return {
          ok: false,
          messages: [
            {
              kind: 'error',
              text: en
                ? `Unknown creature "${args[0]}". Press Tab after /summon for all options.`
                : `Unbekannte Kreatur „${args[0]}“. Nutze Tab nach /summon für alle Optionen.`,
            },
          ],
        };
      }
      let count = 1;
      if (args[1] !== undefined) {
        const parsed = Number(args[1]);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
          return {
            ok: false,
            messages: [
              {
                kind: 'error',
                text: en ? 'Count must be between 1 and 10.' : 'Die Anzahl muss zwischen 1 und 10 liegen.',
              },
            ],
          };
        }
        count = parsed;
      }
      const spawned = actions.summonMob(mobId, count);
      const mobMeta = SUMMONABLE_MOBS.find((m) => m.id === mobId);
      const mobLabel = mobMeta ? (en ? mobMeta.nameEn : mobMeta.nameDe) : mobId;
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Summoned ${spawned}× ${mobLabel}.`
              : `${spawned}× ${mobLabel} gespawnt.`,
          },
        ],
      };
    }

    case 'killmobs': {
      const rawFilter = (args[0] ?? 'all').toLowerCase();
      let filter: MobKillFilter | null = null;
      if (['all', 'alle'].includes(rawFilter)) filter = 'all';
      else if (['hostile', 'hostiles', 'monster', 'gegner', 'feindlich'].includes(rawFilter)) filter = 'hostile';
      else if (['passive', 'animals', 'tiere', 'friedlich'].includes(rawFilter)) filter = 'passive';

      if (!filter) {
        return {
          ok: false,
          messages: [{ kind: 'error', text: en ? `Usage: ${spec.usageEn}` : `Verwendung: ${spec.usageDe}` }],
        };
      }
      const removed = actions.killMobs(filter);
      return {
        ok: true,
        messages: [
          {
            kind: 'success',
            text: en
              ? `Removed ${removed} creature(s) (${filter}).`
              : `${removed} Kreatur(en) entfernt (${filter}).`,
          },
        ],
      };
    }

    case 'op': {
      return {
        ok: true,
        messages: [
          {
            kind: 'info',
            text: en
              ? 'You already have Admin permissions in this world.'
              : 'Du besitzt in dieser Welt bereits Admin-Rechte.',
          },
        ],
      };
    }

    case 'deop': {
      actions.setPlayerRole('player');
      return {
        ok: true,
        messages: [
          {
            kind: 'system',
            text: en
              ? 'Switched role to Player. Re-enable Admin anytime in the Pause Menu (Esc).'
              : 'Rolle auf Spieler umgestellt. Admin lässt sich jederzeit im Pausenmenü (Esc) wieder aktivieren.',
          },
        ],
      };
    }

    default:
      return { ok: false, messages: [] };
  }
}

export function getAutocompleteSuggestions(
  rawInput: string,
  ctx: Pick<CommandContext, 'role' | 'language'>
): AutocompleteSuggestion[] {
  if (!rawInput.startsWith('/')) return [];
  const en = ctx.language === 'en';
  const body = rawInput.slice(1);
  const trailingSpace = /\s$/.test(body);
  const tokens = body.trim() ? body.trim().split(/\s+/) : [];

  // 1. Completing command name
  if (tokens.length === 0 || (tokens.length === 1 && !trailingSpace)) {
    const partial = (tokens[0] ?? '').toLowerCase();
    return COMMAND_SPECS.filter(
      (s) => s.name.startsWith(partial) || s.aliases.some((a) => a.startsWith(partial))
    )
      .sort((a, b) => {
        // Put allowed commands first for players, then alphabetical
        const aLocked = a.adminOnly && ctx.role !== 'admin' ? 1 : 0;
        const bLocked = b.adminOnly && ctx.role !== 'admin' ? 1 : 0;
        if (aLocked !== bLocked) return aLocked - bLocked;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 8)
      .map((s) => ({
        value: `/${s.name}`,
        insertText: `/${s.name}${['seed', 'spawn', 'heal', 'feed', 'kill', 'op', 'deop'].includes(s.name) ? '' : ' '}`,
        label: `/${s.name}`,
        detail: en ? s.descEn : s.descDe,
        adminOnly: s.adminOnly,
      }));
  }

  const cmd = findCommandSpec(tokens[0]);
  if (!cmd) return [];

  const argIndex = trailingSpace ? tokens.length - 1 : tokens.length - 2;
  const currentArg = trailingSpace ? '' : (tokens[tokens.length - 1] ?? '').toLowerCase();
  const prefixBase = trailingSpace
    ? rawInput
    : rawInput.slice(0, rawInput.length - (tokens[tokens.length - 1]?.length ?? 0));

  const makeItem = (value: string, detail?: string, addSpace = false): AutocompleteSuggestion => ({
    value,
    insertText: `${prefixBase}${value}${addSpace ? ' ' : ''}`,
    label: value,
    detail,
  });

  if (cmd.name === 'help' && argIndex === 0) {
    return COMMAND_SPECS.filter((s) => s.name.startsWith(currentArg))
      .slice(0, 8)
      .map((s) => makeItem(s.name, en ? s.descEn : s.descDe));
  }

  if (cmd.name === 'gamemode' && argIndex === 0) {
    const options = [
      { v: 'survival', d: en ? 'Survival Mode' : 'Überlebensmodus' },
      { v: 'creative', d: en ? 'Creative Mode' : 'Kreativmodus' },
    ];
    return options.filter((o) => o.v.startsWith(currentArg)).map((o) => makeItem(o.v, o.d));
  }

  if ((cmd.name === 'give' || cmd.name === 'clear') && argIndex === 0) {
    const itemIds = Object.keys(ITEMS);
    const matches: Array<{ id: string; name: string; score: number }> = [];
    for (const id of itemIds) {
      const locName = getItemName(id, ctx.language);
      const altName = getItemName(id, ctx.language === 'en' ? 'de' : 'en');
      const idLow = id.toLowerCase();
      const locLow = locName.toLowerCase();
      const altLow = altName.toLowerCase();
      if (!currentArg) {
        matches.push({ id, name: locName, score: 2 });
      } else if (idLow.startsWith(currentArg) || locLow.startsWith(currentArg)) {
        matches.push({ id, name: locName, score: 0 });
      } else if (idLow.includes(currentArg) || locLow.includes(currentArg) || altLow.includes(currentArg)) {
        matches.push({ id, name: locName, score: 1 });
      }
    }
    return matches
      .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
      .slice(0, 8)
      .map((m) => makeItem(m.id, m.name, cmd.name === 'give'));
  }

  if (cmd.name === 'give' && argIndex === 1) {
    return ['1', '16', '32', '64']
      .filter((n) => n.startsWith(currentArg))
      .map((n) => makeItem(n, en ? 'Stack size' : 'Anzahl'));
  }

  if (cmd.name === 'time' && argIndex === 0) {
    return [
      { v: 'set', d: en ? 'Set exact time' : 'Uhrzeit festlegen' },
      { v: 'add', d: en ? 'Advance ticks' : 'Zeit vorspulen' },
    ]
      .filter((o) => o.v.startsWith(currentArg))
      .map((o) => makeItem(o.v, o.d, true));
  }

  if (cmd.name === 'time' && argIndex === 1 && tokens[1]?.toLowerCase() === 'set') {
    const presets = [
      { v: 'day', d: en ? 'Morning sun' : 'Morgensonne' },
      { v: 'noon', d: en ? 'Midday zenith' : 'Mittagssonne' },
      { v: 'sunset', d: en ? 'Golden hour' : 'Sonnenuntergang' },
      { v: 'night', d: en ? 'Moon & stars' : 'Nacht' },
      { v: 'midnight', d: en ? 'Deep night' : 'Mitternacht' },
      { v: 'sunrise', d: en ? 'Dawn' : 'Sonnenaufgang' },
    ];
    return presets.filter((p) => p.v.startsWith(currentArg)).map((p) => makeItem(p.v, p.d));
  }

  if (cmd.name === 'weather' && argIndex === 0) {
    return WEATHER_SUGGESTIONS.filter((w) => w.token.startsWith(currentArg)).map((w) =>
      makeItem(w.token, getWeatherLabel(w.id, ctx.language))
    );
  }

  if (cmd.name === 'weather' && argIndex === 1) {
    return ['3', '5', '8', '10']
      .filter((n) => n.startsWith(currentArg))
      .map((n) => makeItem(n, en ? 'Intensity (1–10)' : 'Stärke (1–10)'));
  }

  if (cmd.name === 'summon' && argIndex === 0) {
    return SUMMONABLE_MOBS.filter(
      (m) =>
        m.id.startsWith(currentArg) ||
        m.nameDe.toLowerCase().includes(currentArg) ||
        m.nameEn.toLowerCase().includes(currentArg)
    )
      .slice(0, 8)
      .map((m) => makeItem(m.id, en ? m.nameEn : m.nameDe));
  }

  if (cmd.name === 'summon' && argIndex === 1) {
    return ['1', '3', '5']
      .filter((n) => n.startsWith(currentArg))
      .map((n) => makeItem(n, en ? 'Count (1–10)' : 'Anzahl (1–10)'));
  }

  if (cmd.name === 'locatebiome' && argIndex === 0) {
    return BIOME_SUGGESTIONS.filter(
      (b) =>
        b.token.startsWith(currentArg) ||
        b.descDe.toLowerCase().includes(currentArg) ||
        b.descEn.toLowerCase().includes(currentArg)
    ).map((b) => makeItem(b.token, en ? b.descEn : b.descDe));
  }

  if (cmd.name === 'killmobs' && argIndex === 0) {
    return [
      { v: 'all', d: en ? 'All active creatures' : 'Alle Kreaturen' },
      { v: 'hostile', d: en ? 'Zombies, skeletons, spiders & creepers' : 'Zombies, Skelette, Spinnen & Creeper' },
      { v: 'passive', d: en ? 'Animals, wolves, birds & sea life' : 'Tiere, Wölfe, Vögel & Meereswesen' },
    ]
      .filter((o) => o.v.startsWith(currentArg))
      .map((o) => makeItem(o.v, o.d));
  }

  if ((cmd.name === 'tp' || cmd.name === 'setspawn') && argIndex === 0 && !currentArg) {
    return [
      makeItem('~ ~ ~', en ? 'Current position' : 'Aktuelle Position'),
      makeItem('~ ~10 ~', en ? '10 blocks up' : '10 Blöcke nach oben'),
    ];
  }

  return [];
}
