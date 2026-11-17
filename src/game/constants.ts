// ============================================================================
// CONSTANTS & CONFIGURATION
// ============================================================================

export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 128;
export const WATER_LEVEL = 22;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_RADIUS = 0.32;
export const GRAVITY = 28.0;
export const JUMP_VELOCITY = 9.2;
export const WALK_SPEED = 4.6;
export const SPRINT_SPEED = 7.1;
export const FLY_SPEED = 11.5;
export const MAX_STACK = 64;
export const SAVE_STORAGE_KEY = 'terralith_save_v1';

export type GameMode = 'survival' | 'creative';
export type QualityPresetName = 'Niedrig' | 'Mittel' | 'Hoch' | 'Ultra';
export type MaterialClass = 'grass' | 'dirt' | 'sand' | 'stone' | 'wood' | 'leaf' | 'plant';

export const BLOCK_IDS = {
  AIR: 0,
  GRASS_BLOCK: 1,
  DIRT: 2,
  SAND: 3,
  STONE: 4,
  WOOD: 5,
  LEAVES: 6,
  TALL_GRASS: 7,
  ROSE: 8,
  GRAVEL: 9,
  BEDROCK: 10, // Internal indestructible floor at y=0
  CRAFTING_TABLE: 11,
  FURNACE: 12,
} as const;

export type BlockId = (typeof BLOCK_IDS)[keyof typeof BLOCK_IDS];

export interface BlockDef {
  id: BlockId;
  key: string;
  name: string;
  description: string;
  hardness: number; // seconds to break with bare hand
  requiredTool: 'none' | 'pickaxe';
  drop: string | null; // itemId or null
  transparent: boolean;
  crossBillboard: boolean;
  solid: boolean;
  gravity: boolean;
  materialClass: MaterialClass;
  placeable: boolean;
  tileTop: number;
  tileSide: number;
  tileBottom: number;
  tileFront?: number;
  tileFrontLit?: number;
  tintTop?: boolean;
  sss?: boolean;
}

// Tile indices in the 5x5 PBR atlas (4px edge-clamp padding each)
export const TILE_INDEX = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  SAND: 3,
  STONE: 4,
  WOOD_SIDE: 5,
  WOOD_TOP: 6,
  LEAVES: 7,
  TALL_GRASS: 8,
  ROSE: 9,
  GRAVEL: 10,
  BEDROCK: 11,
  PLANKS: 12,
  CRAFTING_TOP: 13,
  CRAFTING_SIDE: 14,
  FURNACE_TOP: 15,
  FURNACE_SIDE: 16,
  FURNACE_FRONT: 17,
  FURNACE_FRONT_LIT: 18,
} as const;

export const BLOCKS: Record<number, BlockDef> = {
  [BLOCK_IDS.GRASS_BLOCK]: {
    id: BLOCK_IDS.GRASS_BLOCK,
    key: 'grass_block',
    name: 'Grasblock',
    description: 'Fruchtbare Grasnarbe über feuchtem Erdboden.',
    hardness: 0.75,
    requiredTool: 'none',
    drop: 'dirt',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'grass',
    placeable: true,
    tileTop: TILE_INDEX.GRASS_TOP,
    tileSide: TILE_INDEX.GRASS_SIDE,
    tileBottom: TILE_INDEX.DIRT,
    tintTop: true,
  },
  [BLOCK_IDS.DIRT]: {
    id: BLOCK_IDS.DIRT,
    key: 'dirt',
    name: 'Erde',
    description: 'Krümeliger Boden mit Wurzeln und kleinen Steinchen.',
    hardness: 0.65,
    requiredTool: 'none',
    drop: 'dirt',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'dirt',
    placeable: true,
    tileTop: TILE_INDEX.DIRT,
    tileSide: TILE_INDEX.DIRT,
    tileBottom: TILE_INDEX.DIRT,
  },
  [BLOCK_IDS.SAND]: {
    id: BLOCK_IDS.SAND,
    key: 'sand',
    name: 'Sand',
    description: 'Feiner Dünensand mit Quarzglanz; fällt ohne Halt.',
    hardness: 0.55,
    requiredTool: 'none',
    drop: 'sand',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: true,
    materialClass: 'sand',
    placeable: true,
    tileTop: TILE_INDEX.SAND,
    tileSide: TILE_INDEX.SAND,
    tileBottom: TILE_INDEX.SAND,
  },
  [BLOCK_IDS.STONE]: {
    id: BLOCK_IDS.STONE,
    key: 'stone',
    name: 'Stein',
    description: 'Dichter Granit mit Quarzadern. Benötigt eine Spitzhacke.',
    hardness: 3.2,
    requiredTool: 'pickaxe',
    drop: 'stone',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'stone',
    placeable: true,
    tileTop: TILE_INDEX.STONE,
    tileSide: TILE_INDEX.STONE,
    tileBottom: TILE_INDEX.STONE,
  },
  [BLOCK_IDS.WOOD]: {
    id: BLOCK_IDS.WOOD,
    key: 'wood',
    name: 'Holz',
    description: 'Stammholz mit rissiger Rinde und feinen Jahresringen.',
    hardness: 1.8,
    requiredTool: 'none',
    drop: 'wood',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'wood',
    placeable: true,
    tileTop: TILE_INDEX.WOOD_TOP,
    tileSide: TILE_INDEX.WOOD_SIDE,
    tileBottom: TILE_INDEX.WOOD_TOP,
  },
  [BLOCK_IDS.LEAVES]: {
    id: BLOCK_IDS.LEAVES,
    key: 'leaves',
    name: 'Blätter',
    description: 'Lichtdurchlässiges Laubwerk. Zerfällt ohne Stammnähe.',
    hardness: 0.3,
    requiredTool: 'none',
    drop: null,
    transparent: true,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'leaf',
    placeable: true,
    tileTop: TILE_INDEX.LEAVES,
    tileSide: TILE_INDEX.LEAVES,
    tileBottom: TILE_INDEX.LEAVES,
    tintTop: true,
    sss: true,
  },
  [BLOCK_IDS.TALL_GRASS]: {
    id: BLOCK_IDS.TALL_GRASS,
    key: 'tall_grass',
    name: 'Hohes Gras',
    description: 'Windbewegte Grashalme. Bricht sofort.',
    hardness: 0.05,
    requiredTool: 'none',
    drop: null,
    transparent: true,
    crossBillboard: true,
    solid: false,
    gravity: false,
    materialClass: 'plant',
    placeable: true,
    tileTop: TILE_INDEX.TALL_GRASS,
    tileSide: TILE_INDEX.TALL_GRASS,
    tileBottom: TILE_INDEX.TALL_GRASS,
    tintTop: true,
    sss: true,
  },
  [BLOCK_IDS.ROSE]: {
    id: BLOCK_IDS.ROSE,
    key: 'rose',
    name: 'Rose',
    description: 'Samtige Wildrose mit Tautropfen und Dornenstiel.',
    hardness: 0.05,
    requiredTool: 'none',
    drop: 'rose',
    transparent: true,
    crossBillboard: true,
    solid: false,
    gravity: false,
    materialClass: 'plant',
    placeable: true,
    tileTop: TILE_INDEX.ROSE,
    tileSide: TILE_INDEX.ROSE,
    tileBottom: TILE_INDEX.ROSE,
  },
  [BLOCK_IDS.GRAVEL]: {
    id: BLOCK_IDS.GRAVEL,
    key: 'gravel',
    name: 'Gravel',
    description: 'Gerundete Flusskiesel in sandiger Matrix; fällt ohne Halt.',
    hardness: 0.85,
    requiredTool: 'none',
    drop: 'gravel',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: true,
    materialClass: 'sand',
    placeable: true,
    tileTop: TILE_INDEX.GRAVEL,
    tileSide: TILE_INDEX.GRAVEL,
    tileBottom: TILE_INDEX.GRAVEL,
  },
  [BLOCK_IDS.BEDROCK]: {
    id: BLOCK_IDS.BEDROCK,
    key: 'bedrock',
    name: 'Grundgestein',
    description: 'Undurchdringliche Basisschicht der Welt.',
    hardness: Infinity,
    requiredTool: 'pickaxe',
    drop: null,
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'stone',
    placeable: false,
    tileTop: TILE_INDEX.BEDROCK,
    tileSide: TILE_INDEX.BEDROCK,
    tileBottom: TILE_INDEX.BEDROCK,
  },
  [BLOCK_IDS.CRAFTING_TABLE]: {
    id: BLOCK_IDS.CRAFTING_TABLE,
    key: 'crafting_table',
    name: 'Werkbank',
    description: '3×3-Arbeitstisch zum Herstellen von Werkzeugen und Öfen.',
    hardness: 1.8,
    requiredTool: 'none',
    drop: 'crafting_table',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'wood',
    placeable: true,
    tileTop: TILE_INDEX.CRAFTING_TOP,
    tileSide: TILE_INDEX.CRAFTING_SIDE,
    tileBottom: TILE_INDEX.PLANKS,
  },
  [BLOCK_IDS.FURNACE]: {
    id: BLOCK_IDS.FURNACE,
    key: 'furnace',
    name: 'Ofen',
    description: 'Gemauerter Schmelz- und Bratofen für Fleisch, Holzkohle und Erze.',
    hardness: 2.8,
    requiredTool: 'pickaxe',
    drop: 'furnace',
    transparent: false,
    crossBillboard: false,
    solid: true,
    gravity: false,
    materialClass: 'stone',
    placeable: true,
    tileTop: TILE_INDEX.FURNACE_TOP,
    tileSide: TILE_INDEX.FURNACE_SIDE,
    tileFront: TILE_INDEX.FURNACE_FRONT,
    tileFrontLit: TILE_INDEX.FURNACE_FRONT_LIT,
    tileBottom: TILE_INDEX.FURNACE_TOP,
  },
};

// Exact 9 user-facing blocks
export const PLACEABLE_BLOCK_IDS: BlockId[] = [
  BLOCK_IDS.GRASS_BLOCK,
  BLOCK_IDS.DIRT,
  BLOCK_IDS.SAND,
  BLOCK_IDS.STONE,
  BLOCK_IDS.WOOD,
  BLOCK_IDS.LEAVES,
  BLOCK_IDS.TALL_GRASS,
  BLOCK_IDS.ROSE,
  BLOCK_IDS.GRAVEL,
];

export type ItemCategory = 'block' | 'material' | 'tool' | 'food';
export type ToolKind = 'pickaxe' | 'axe' | 'sword' | 'shovel';

export interface ItemDef {
  id: string;
  name: string;
  description: string;
  category: ItemCategory;
  blockId?: BlockId;
  toolKind?: ToolKind;
  maxStack: number;
  hungerRestore?: number;
  attackDamage?: number;
  miningMultiplier?: number;
  maxDurability?: number;
  rareGlow?: boolean;
}

export const ITEMS: Record<string, ItemDef> = {
  grass_block: {
    id: 'grass_block',
    name: 'Grasblock',
    description: 'Fruchtbare Grasnarbe mit Wurzelprofil.',
    category: 'block',
    blockId: BLOCK_IDS.GRASS_BLOCK,
    maxStack: 64,
  },
  dirt: {
    id: 'dirt',
    name: 'Erde',
    description: 'Krümeliger Waldboden.',
    category: 'block',
    blockId: BLOCK_IDS.DIRT,
    maxStack: 64,
  },
  sand: {
    id: 'sand',
    name: 'Sand',
    description: 'Dünensand, fällt ohne Auflage.',
    category: 'block',
    blockId: BLOCK_IDS.SAND,
    maxStack: 64,
  },
  stone: {
    id: 'stone',
    name: 'Stein',
    description: 'Granitgestein. Rohstoff für Werkzeuge.',
    category: 'block',
    blockId: BLOCK_IDS.STONE,
    maxStack: 64,
  },
  wood: {
    id: 'wood',
    name: 'Holz',
    description: 'Unbearbeitetes Stammholz.',
    category: 'block',
    blockId: BLOCK_IDS.WOOD,
    maxStack: 64,
  },
  leaves: {
    id: 'leaves',
    name: 'Blätter',
    description: 'Dichtes Laubwerk.',
    category: 'block',
    blockId: BLOCK_IDS.LEAVES,
    maxStack: 64,
  },
  tall_grass: {
    id: 'tall_grass',
    name: 'Hohes Gras',
    description: 'Wiesengras-Büschel.',
    category: 'block',
    blockId: BLOCK_IDS.TALL_GRASS,
    maxStack: 64,
  },
  rose: {
    id: 'rose',
    name: 'Rose',
    description: 'Duftende Wildrose.',
    category: 'block',
    blockId: BLOCK_IDS.ROSE,
    maxStack: 64,
  },
  gravel: {
    id: 'gravel',
    name: 'Gravel',
    description: 'Grobe Kiesel, fällt ohne Auflage.',
    category: 'block',
    blockId: BLOCK_IDS.GRAVEL,
    maxStack: 64,
  },
  planks: {
    id: 'planks',
    name: 'Bretter',
    description: 'Gesägte Holzbretter zum Weiterverarbeiten.',
    category: 'material',
    maxStack: 64,
  },
  sticks: {
    id: 'sticks',
    name: 'Stöcke',
    description: 'Robuste Holzgriffe für Werkzeuge.',
    category: 'material',
    maxStack: 64,
  },
  crafting_table: {
    id: 'crafting_table',
    name: 'Werkbank',
    description: 'Platzierbarer 3×3-Werktisch für Werkzeuge und Öfen (Rechtsklick).',
    category: 'block',
    blockId: BLOCK_IDS.CRAFTING_TABLE,
    maxStack: 64,
  },
  furnace: {
    id: 'furnace',
    name: 'Ofen',
    description: 'Platzierbarer Ofen zum Braten von Fleisch & Schmelzen von Erzen (Rechtsklick).',
    category: 'block',
    blockId: BLOCK_IDS.FURNACE,
    maxStack: 64,
  },
  charcoal: {
    id: 'charcoal',
    name: 'Holzkohle',
    description: 'Effizienter Brennstoff aus verkohltem Stammholz (brennt 40s im Ofen).',
    category: 'material',
    maxStack: 64,
  },
  wooden_pickaxe: {
    id: 'wooden_pickaxe',
    name: 'Holzspitzhacke',
    description: 'Erste Spitzhacke aus Eichenholz; ermöglicht den Steinabbau.',
    category: 'tool',
    toolKind: 'pickaxe',
    maxStack: 1,
    attackDamage: 2,
    miningMultiplier: 2.35,
    maxDurability: 60,
  },
  wooden_axe: {
    id: 'wooden_axe',
    name: 'Holzaxt',
    description: 'Leichte Holzaxt zum schnelleren Fällen von Bäumen.',
    category: 'tool',
    toolKind: 'axe',
    maxStack: 1,
    attackDamage: 3,
    miningMultiplier: 2.1,
    maxDurability: 60,
  },
  wooden_shovel: {
    id: 'wooden_shovel',
    name: 'Holzschaufel',
    description: 'Schaufel aus Eichenholz; beschleunigt Erde, Gras, Sand und Gravel.',
    category: 'tool',
    toolKind: 'shovel',
    maxStack: 1,
    attackDamage: 1.5,
    miningMultiplier: 2.4,
    maxDurability: 60,
  },
  wooden_sword: {
    id: 'wooden_sword',
    name: 'Holzschwert',
    description: 'Geschnitzte Übungsklinge zur ersten Verteidigung.',
    category: 'tool',
    toolKind: 'sword',
    maxStack: 1,
    attackDamage: 5,
    miningMultiplier: 1.15,
    maxDurability: 60,
  },
  pickaxe: {
    id: 'pickaxe',
    name: 'Steinspitzhacke',
    description: 'Erlaubt Steinabbau und beschleunigt Gestein stark.',
    category: 'tool',
    toolKind: 'pickaxe',
    maxStack: 1,
    attackDamage: 3,
    miningMultiplier: 4.5,
    maxDurability: 132,
    rareGlow: true,
  },
  axe: {
    id: 'axe',
    name: 'Steinaxt',
    description: 'Fällt Holz deutlich schneller; solider Hiebschaden.',
    category: 'tool',
    toolKind: 'axe',
    maxStack: 1,
    attackDamage: 4,
    miningMultiplier: 3.4,
    maxDurability: 132,
    rareGlow: true,
  },
  shovel: {
    id: 'shovel',
    name: 'Steinschaufel',
    description: 'Geschliffene Schaufel für rasanten Aushub von Erde, Sand und Gravel.',
    category: 'tool',
    toolKind: 'shovel',
    maxStack: 1,
    attackDamage: 2.5,
    miningMultiplier: 4.6,
    maxDurability: 132,
    rareGlow: true,
  },
  sword: {
    id: 'sword',
    name: 'Steinschwert',
    description: 'Geschliffene Klinge mit erhöhtem Schaden gegen Zombies.',
    category: 'tool',
    toolKind: 'sword',
    maxStack: 1,
    attackDamage: 7,
    miningMultiplier: 1.3,
    maxDurability: 132,
    rareGlow: true,
  },
  raw_pork: {
    id: 'raw_pork',
    name: 'Rohes Schweinefleisch',
    description: 'Nahrhaftes Fleisch (+3 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 3,
  },
  raw_beef: {
    id: 'raw_beef',
    name: 'Rohes Rindfleisch',
    description: 'Kräftiges Rindfleisch (+3 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 3,
  },
  raw_mutton: {
    id: 'raw_mutton',
    name: 'Rohes Lammfleisch',
    description: 'Zartes Lammfleisch (+3 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 3,
  },
  raw_chicken: {
    id: 'raw_chicken',
    name: 'Rohes Hähnchen',
    description: 'Leichtes Geflügelfleisch (+3 Hunger per Rechtsklick, im Ofen bratbar).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 3,
  },
  cooked_pork: {
    id: 'cooked_pork',
    name: 'Gebratenes Schweinefleisch',
    description: 'Knusprig gebratenes Kotelett (+8 Hunger & Heilung per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 8,
    rareGlow: true,
  },
  cooked_beef: {
    id: 'cooked_beef',
    name: 'Gebratenes Steak',
    description: 'Saftiges Rindersteak aus dem Ofen (+8 Hunger & Heilung per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 8,
    rareGlow: true,
  },
  cooked_mutton: {
    id: 'cooked_mutton',
    name: 'Gebratenes Lammfleisch',
    description: 'Aromatischer Lammbraten (+7 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 7,
    rareGlow: true,
  },
  cooked_chicken: {
    id: 'cooked_chicken',
    name: 'Gebratenes Hähnchen',
    description: 'Goldbraun gegrilltes Hähnchen (+7 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 64,
    hungerRestore: 7,
    rareGlow: true,
  },
  leather: {
    id: 'leather',
    name: 'Leder',
    description: 'Gegerbte Tierhaut mit feiner Narbung.',
    category: 'material',
    maxStack: 64,
    rareGlow: true,
  },
  wool: {
    id: 'wool',
    name: 'Wolle',
    description: 'Dicht verfilzte Schafwolle.',
    category: 'material',
    maxStack: 64,
  },
  feather: {
    id: 'feather',
    name: 'Feder',
    description: 'Leichte Schwungfeder eines Huhns.',
    category: 'material',
    maxStack: 64,
  },
  egg: {
    id: 'egg',
    name: 'Ei',
    description: 'Frisches Ei (+2 Hunger per Rechtsklick).',
    category: 'food',
    maxStack: 16,
    hungerRestore: 2,
  },
};

export interface RecipeDef {
  id: string;
  name: string;
  patternCols: number;
  patternRows: number;
  pattern: (string | null)[];
  shapeless?: boolean;
  requiresTable?: boolean;
  ingredients?: Record<string, number>;
  output: { itemId: string; count: number };
}

export const RECIPES: RecipeDef[] = [
  {
    id: 'planks_from_wood',
    name: '4× Bretter',
    patternCols: 1,
    patternRows: 1,
    pattern: ['wood'],
    shapeless: true,
    ingredients: { wood: 1 },
    output: { itemId: 'planks', count: 4 },
  },
  {
    id: 'sticks_from_planks',
    name: '4× Stöcke',
    patternCols: 1,
    patternRows: 2,
    pattern: ['planks', 'planks'],
    shapeless: true,
    ingredients: { planks: 2 },
    output: { itemId: 'sticks', count: 4 },
  },
  {
    id: 'craft_crafting_table',
    name: 'Werkbank',
    patternCols: 2,
    patternRows: 2,
    pattern: ['planks', 'planks', 'planks', 'planks'],
    shapeless: false,
    ingredients: { planks: 4 },
    output: { itemId: 'crafting_table', count: 1 },
  },
  {
    id: 'craft_furnace',
    name: 'Ofen',
    patternCols: 3,
    patternRows: 3,
    pattern: [
      'stone', 'stone', 'stone',
      'stone', null, 'stone',
      'stone', 'stone', 'stone',
    ],
    shapeless: false,
    requiresTable: true,
    ingredients: { stone: 8 },
    output: { itemId: 'furnace', count: 1 },
  },
  {
    id: 'craft_wooden_pickaxe',
    name: 'Holzspitzhacke',
    patternCols: 3,
    patternRows: 3,
    pattern: [
      'planks', 'planks', 'planks',
      null, 'sticks', null,
      null, 'sticks', null,
    ],
    shapeless: false,
    requiresTable: true,
    ingredients: { planks: 3, sticks: 2 },
    output: { itemId: 'wooden_pickaxe', count: 1 },
  },
  {
    id: 'craft_wooden_axe',
    name: 'Holzaxt',
    patternCols: 2,
    patternRows: 3,
    pattern: [
      'planks', 'planks',
      'planks', 'sticks',
      null, 'sticks',
    ],
    shapeless: false,
    requiresTable: true,
    ingredients: { planks: 3, sticks: 2 },
    output: { itemId: 'wooden_axe', count: 1 },
  },
  {
    id: 'craft_wooden_shovel',
    name: 'Holzschaufel',
    patternCols: 1,
    patternRows: 3,
    pattern: ['planks', 'sticks', 'sticks'],
    shapeless: false,
    requiresTable: true,
    ingredients: { planks: 1, sticks: 2 },
    output: { itemId: 'wooden_shovel', count: 1 },
  },
  {
    id: 'craft_wooden_sword',
    name: 'Holzschwert',
    patternCols: 1,
    patternRows: 3,
    pattern: ['planks', 'planks', 'sticks'],
    shapeless: false,
    requiresTable: true,
    ingredients: { planks: 2, sticks: 1 },
    output: { itemId: 'wooden_sword', count: 1 },
  },
  {
    id: 'craft_pickaxe',
    name: 'Steinspitzhacke',
    patternCols: 3,
    patternRows: 3,
    pattern: [
      'stone', 'stone', 'stone',
      null, 'sticks', null,
      null, 'sticks', null,
    ],
    shapeless: false,
    requiresTable: true,
    ingredients: { stone: 3, sticks: 2 },
    output: { itemId: 'pickaxe', count: 1 },
  },
  {
    id: 'craft_axe',
    name: 'Steinaxt',
    patternCols: 2,
    patternRows: 3,
    pattern: [
      'stone', 'stone',
      'stone', 'sticks',
      null, 'sticks',
    ],
    shapeless: false,
    requiresTable: true,
    ingredients: { stone: 3, sticks: 2 },
    output: { itemId: 'axe', count: 1 },
  },
  {
    id: 'craft_shovel',
    name: 'Steinschaufel',
    patternCols: 1,
    patternRows: 3,
    pattern: ['stone', 'sticks', 'sticks'],
    shapeless: false,
    requiresTable: true,
    ingredients: { stone: 1, sticks: 2 },
    output: { itemId: 'shovel', count: 1 },
  },
  {
    id: 'craft_sword',
    name: 'Steinschwert',
    patternCols: 1,
    patternRows: 3,
    pattern: ['stone', 'stone', 'sticks'],
    shapeless: false,
    requiresTable: true,
    ingredients: { stone: 2, sticks: 1 },
    output: { itemId: 'sword', count: 1 },
  },
];

export interface SmeltingRecipe {
  inputItemId: string;
  outputItemId: string;
  cookTimeSec: number;
  category: 'food' | 'charcoal' | 'ore';
}

export const SMELTING_RECIPES: Record<string, SmeltingRecipe> = {
  raw_pork: { inputItemId: 'raw_pork', outputItemId: 'cooked_pork', cookTimeSec: 4.0, category: 'food' },
  raw_beef: { inputItemId: 'raw_beef', outputItemId: 'cooked_beef', cookTimeSec: 4.0, category: 'food' },
  raw_mutton: { inputItemId: 'raw_mutton', outputItemId: 'cooked_mutton', cookTimeSec: 4.0, category: 'food' },
  raw_chicken: { inputItemId: 'raw_chicken', outputItemId: 'cooked_chicken', cookTimeSec: 4.0, category: 'food' },
  wood: { inputItemId: 'wood', outputItemId: 'charcoal', cookTimeSec: 4.0, category: 'charcoal' },
};

// Burn durations (in seconds) per 1 fuel item in the Furnace
export const FUEL_BURN_TIMES: Record<string, number> = {
  charcoal: 40,
  wood: 15,
  planks: 12,
  crafting_table: 15,
  sticks: 5,
  wooden_pickaxe: 10,
  wooden_axe: 10,
  wooden_shovel: 10,
  wooden_sword: 10,
};

export interface QualityPreset {
  name: QualityPresetName;
  tileSize: number;
  normalORM: boolean;
  pom: boolean;
  pomSteps: number;
  gtao: boolean;
  bloom: boolean;
  godRays: boolean;
  cloudLayers: number;
  raymarchClouds: boolean;
  shadowRes: number;
  lensRaindrops: boolean;
}

export const QUALITY_PRESETS: Record<QualityPresetName, QualityPreset> = {
  Niedrig: {
    name: 'Niedrig',
    tileSize: 16,
    normalORM: false,
    pom: false,
    pomSteps: 0,
    gtao: false,
    bloom: false,
    godRays: false,
    cloudLayers: 1,
    raymarchClouds: false,
    shadowRes: 1024,
    lensRaindrops: false,
  },
  Mittel: {
    name: 'Mittel',
    tileSize: 64,
    normalORM: true,
    pom: false,
    pomSteps: 0,
    gtao: false,
    bloom: true,
    godRays: false,
    cloudLayers: 2,
    raymarchClouds: false,
    shadowRes: 2048,
    lensRaindrops: false,
  },
  Hoch: {
    name: 'Hoch',
    tileSize: 64,
    normalORM: true,
    pom: true,
    pomSteps: 8,
    gtao: true,
    bloom: true,
    godRays: true,
    cloudLayers: 3,
    raymarchClouds: false,
    shadowRes: 2048,
    lensRaindrops: false,
  },
  Ultra: {
    name: 'Ultra',
    tileSize: 128,
    normalORM: true,
    pom: true,
    pomSteps: 14,
    gtao: true,
    bloom: true,
    godRays: true,
    cloudLayers: 3,
    raymarchClouds: true,
    shadowRes: 4096,
    lensRaindrops: true,
  },
};

export const QUALITY_ORDER: QualityPresetName[] = ['Niedrig', 'Mittel', 'Hoch', 'Ultra'];

export type WeatherId =
  | 'sunny'
  | 'partly_cloudy'
  | 'cloudy'
  | 'rain'
  | 'thunderstorm'
  | 'snow'
  | 'hail'
  | 'windy';

export interface WeatherParams {
  id: WeatherId;
  label: string;
  cloudDensity: number;
  cloudSpeed: number;
  cloudDarkness: number;
  precipType: 'none' | 'rain' | 'snow' | 'hail';
  precipIntensity: number;
  lightMultiplier: number;
  fogMultiplier: number;
  windSpeed: number;
  wetnessTarget: number;
  snowTarget: number;
}

export const WEATHER_DEFS: Record<WeatherId, WeatherParams> = {
  sunny: {
    id: 'sunny',
    label: 'Sonne',
    cloudDensity: 0.22,
    cloudSpeed: 0.6,
    cloudDarkness: 0.0,
    precipType: 'none',
    precipIntensity: 0,
    lightMultiplier: 1.0,
    fogMultiplier: 1.0,
    windSpeed: 0.8,
    wetnessTarget: 0.0,
    snowTarget: 0.0,
  },
  partly_cloudy: {
    id: 'partly_cloudy',
    label: 'Teilweise bewölkt',
    cloudDensity: 0.48,
    cloudSpeed: 0.9,
    cloudDarkness: 0.15,
    precipType: 'none',
    precipIntensity: 0,
    lightMultiplier: 0.9,
    fogMultiplier: 1.15,
    windSpeed: 1.2,
    wetnessTarget: 0.0,
    snowTarget: 0.0,
  },
  cloudy: {
    id: 'cloudy',
    label: 'Bewölkt',
    cloudDensity: 0.78,
    cloudSpeed: 1.1,
    cloudDarkness: 0.35,
    precipType: 'none',
    precipIntensity: 0,
    lightMultiplier: 0.72,
    fogMultiplier: 1.35,
    windSpeed: 1.5,
    wetnessTarget: 0.0,
    snowTarget: 0.0,
  },
  rain: {
    id: 'rain',
    label: 'Regen',
    cloudDensity: 0.88,
    cloudSpeed: 1.5,
    cloudDarkness: 0.55,
    precipType: 'rain',
    precipIntensity: 0.75,
    lightMultiplier: 0.58,
    fogMultiplier: 1.8,
    windSpeed: 2.2,
    wetnessTarget: 0.92,
    snowTarget: 0.0,
  },
  thunderstorm: {
    id: 'thunderstorm',
    label: 'Gewitter',
    cloudDensity: 0.98,
    cloudSpeed: 2.4,
    cloudDarkness: 0.82,
    precipType: 'rain',
    precipIntensity: 1.0,
    lightMultiplier: 0.42,
    fogMultiplier: 2.35,
    windSpeed: 3.6,
    wetnessTarget: 1.0,
    snowTarget: 0.0,
  },
  snow: {
    id: 'snow',
    label: 'Schnee',
    cloudDensity: 0.82,
    cloudSpeed: 0.8,
    cloudDarkness: 0.25,
    precipType: 'snow',
    precipIntensity: 0.85,
    lightMultiplier: 0.78,
    fogMultiplier: 2.0,
    windSpeed: 1.3,
    wetnessTarget: 0.1,
    snowTarget: 0.95,
  },
  hail: {
    id: 'hail',
    label: 'Hagel',
    cloudDensity: 0.9,
    cloudSpeed: 2.0,
    cloudDarkness: 0.65,
    precipType: 'hail',
    precipIntensity: 0.9,
    lightMultiplier: 0.55,
    fogMultiplier: 1.7,
    windSpeed: 2.8,
    wetnessTarget: 0.65,
    snowTarget: 0.15,
  },
  windy: {
    id: 'windy',
    label: 'Windig',
    cloudDensity: 0.55,
    cloudSpeed: 3.2,
    cloudDarkness: 0.2,
    precipType: 'none',
    precipIntensity: 0,
    lightMultiplier: 0.88,
    fogMultiplier: 1.25,
    windSpeed: 4.5,
    wetnessTarget: 0.0,
    snowTarget: 0.0,
  },
};

export interface GameSettings {
  renderDistance: number; // 2..8
  fov: number; // 60..100
  dayLengthSeconds: number; // default 600 (10 min)
  postProcessing: boolean;
  quality: QualityPresetName;
  exposure: number; // 0.6..1.8
  shadowQuality: 'low' | 'medium' | 'high';
  cloudQuality: 'low' | 'medium' | 'high';
  cameraShake: boolean;
  masterVolume: number; // 0..1
}

export const DEFAULT_SETTINGS: GameSettings = {
  renderDistance: 5,
  fov: 75,
  dayLengthSeconds: 600,
  postProcessing: true,
  quality: 'Mittel',
  exposure: 1.05,
  shadowQuality: 'medium',
  cloudQuality: 'medium',
  cameraShake: true,
  masterVolume: 0.65,
};

// ============================================================================
// SINGLE CENTRALIZED AI_CONFIG (§10.9)
// ============================================================================
export const AI_CONFIG = {
  // Hard Performance Caps (§10.10)
  maxZombies: 24,
  maxAnimals: 28,
  maxPathCalcsPerFrame: 4,
  maxPerceptionRaycastsPerFrame: 64,
  pathServerBudgetMs: 1.5,

  // LOD Tick Rates (Hz)
  lodFullDist: 32,
  lodHalfDist: 64,
  perceptionHz: 5,
  utilityHz: 3,
  farTickHz: 0.5,

  // Perception Radii & Angles
  zombieFovDeg: 110,
  zombieSightRange: 32,
  animalFovDeg: 180,
  animalSightRange: 20,
  memoryDurationSec: 30,
  playerTrailIntervalSec: 0.2,
  playerTrailMaxNodes: 100,

  // Hearing Radii per Event Tag (§9)
  soundRadii: {
    step: 6,
    sprint: 10,
    jump: 8,
    block_break: 14,
    block_place: 12,
    damage: 20,
    explosion: 40,
    animal_alarm: 18,
    zombie_call: 22,
  } as Record<string, number>,

  // Zombie Tactical Parameters
  zombieDetectionCloseSec: 0.4,
  zombieDetectionFarSec: 2.0,
  zombieSearchDurationSec: 22,
  zombieSiegeDelaySec: 5.0,
  zombieAttackRange: 1.85,
  zombieAttackCooldownSec: 1.0,
  zombieStrafeCooldownSec: 1.2,
  zombieDespawnDist: 64,
  zombieDespawnIdleSec: 30,
  zombieSpawnMinDist: 20,
  zombieSpawnMaxDist: 40,

  // Learning & Adaptation
  dangerNodeDurationSec: 60,
  dangerNodeInheritanceDecay: 0.55,
  antiRepetitionWindowSec: 60,

  // Utility Commitment & Hysteresis
  goalSwitchHysteresisSec: 0.5,
  actionMinCommitSec: 1.1,
  replanMoveThreshold: 2.0,
  replanStuckSec: 1.5,

  // Animal Herd & Social
  herdCohesionRadius: 14,
  herdSeparationRadius: 2.6,
  panicWaveDelaySec: 0.28,
  grassRegrowSec: 120,
  habituationRate: 0.04,
} as const;
