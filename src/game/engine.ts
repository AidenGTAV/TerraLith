// ============================================================================
// TERRALITH 3D VOXEL ENGINE: RENDERER, COMPOSER, SKY/PMREM, PHYSICS, GAMEPLAY
// ============================================================================

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { PostComposerHandle } from './postProcessing';
import {
  BLOCK_IDS,
  BLOCKS,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  DEFAULT_SETTINGS,
  FLY_SPEED,
  GRAVITY,
  ITEMS,
  JUMP_VELOCITY,
  PLAYER_EYE_HEIGHT,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  QUALITY_ORDER,
  QUALITY_PRESETS,
  SPRINT_SPEED,
  WALK_SPEED,
  WATER_LEVEL,
  isChestBlock,
  isDoorOrGateBlock,
  isSlabBlock,
  isStairBlock,
  getDefaultRoleForMode,
  type BlockId,
  type GameMode,
  type GameSettings,
  type KeyAction,
  type PlayerRole,
  type QualityPresetName,
  type WeatherId,
} from './constants';
import { type MobKillFilter, type SummonableMobId } from './commands';
import { formatBoatHint, isActionHeldInSet, matchesAction, normalizeKeyBindings } from './keybindings';
import { getBiomeBlend, getBiomeName, getOceanBlend, getTerrainHeight, sampleBiomeProfile, sampleCaveAt, clamp } from './noise';
import {
  BOW_MIN_CHARGE,
  CACTUS_CONTACT_DAMAGE,
  CACTUS_DAMAGE_COOLDOWN_SEC,
  MAX_AIR,
  SNOW_MAX_LAYERS,
  addItemToInventory,
  applyArmorDamageReduction,
  canFeedAnimalItem,
  canPlaceBlockAt,
  canSleepNow,
  canSprintWithHunger,
  canTameWolfItem,
  clampWeatherIntensity,
  cloneArmorSlots,
  cloneSlots,
  collectItemIdsFromArmor,
  collectItemIdsFromSlots,
  computeArmorDefense,
  computeBowShotParams,
  computeDayNightAtmosphere,
  computeExplosionDamage,
  computeNewlyUnlockedRecipes,
  computeSunDirection,
  consumeItemById,
  consumeItemFromSlot,
  countItemById,
  createBoatPhysicsState,
  createEmptyChestSlots,
  createFurnaceState,
  createInitialArmorSlots,
  createInitialInventory,
  damageEquippedArmor,
  damageToolInSlot,
  doesPlayerAabbOverlapBlock,
  evaluateShieldBlock,
  extractContainerDropStacks,
  extractDropFromSlot,
  findTouchingCactus,
  generateBuriedTreasureChestLoot,
  generateMineChestLoot,
  generateSunkenRuinChestLoot,
  getBedPartnerOffset,
  getBlockDrop,
  getBuriedTreasureSiteForRuin,
  getDoubleChestPartnerOffset,
  getMeleeDamage,
  getMiningDuration,
  getSnowLayerHeight,
  getWolfMeatHealAmount,
  hasSneakGroundSupport,
  isDoorSupportedOn,
  isEdibleNow,
  isLadderSupportedOn,
  isTorchSupportedOn,
  normalizeCardinalFacing,
  pickWeatherIntensity,
  resolveSneakAxisMove,
  sanitizeUnlockedRecipes,
  stepBoatPhysics,
  stepBowDraw,
  stepDrowningVitals,
  stepEatingProgress,
  stepFurnace,
  stepLadderClimbVelocity,
  stepSurvivalVitals,
  type ArmorSlots,
  type BlockMeta,
  type BoatPhysicsState,
  type FurnaceFacing,
  type FurnaceState,
  type InventorySlot,
  type SlotArray,
  type TreasureTarget,
} from './rules';
import {
  getBiomeLabel,
  getCaveTypeLabel,
  getItemName,
  getUI,
  getWeatherLabel,
} from './i18n';
import {
  buildTreasureMapBaseCanvas,
  renderTreasureMapFrame,
  TREASURE_MAP_RES,
  type TreasureMapBounds,
} from './treasureMap';
import {
  createDefaultDirectorStats,
  createDefaultProfile,
  type DirectorSavedStats,
  type PlayerProfileStats,
  type SavedBedSpawn,
  type SavedBoat,
  type SaveGameData,
} from './storage';
import { WATER_LEVEL_SOURCE, isWaterReplaceable } from './water';
import {
  generateCloudTexture,
  generateColorLUT3D,
  generateCrackStagesTexture,
  generateMacroNoiseTexture,
  generateParticleSprite,
  generatePBRAtlases,
  type PBRAtlasSet,
} from './textures';
import {
  createAtmosphericSkyMaterial,
  createCloudLayerMaterial,
  createTerrainMaterials,
  createWaterMaterial,
  type SkyUniforms,
  type TerrainShaderUniforms,
  type WaterShaderUniforms,
} from './shaders';
import { ChunkWorkerPool } from './chunkWorkerClient';
import { isWaterLoggedPlant, VoxelWorld, type RaycastHit } from './world';
import {
  getSharedMaterialLib,
  createBoatRig,
  createFirstPersonArmRig,
  createItemModel,
  createPlayerCharacterRig,
  PlayerPreviewRenderer,
  renderAllItemIcons,
  updateBowDrawVisuals,
  updatePlayerArmorVisuals,
  type BoatRig,
  type PlayerCharacterRig,
  type PlayerPreviewRenderOpts,
} from './models';
import { ProceduralAudioEngine } from './audio';
import { clampVolume, DEFAULT_MASTER_VOLUME, normalizeAudioVolumes } from './audioMix';
import {
  computeAmbienceMix,
  computeEffectiveOceanBlend,
  computeLocalEnvironmentMetrics,
} from './ambience';
import { ParticleSystem } from './particles';
import { WeatherSystem } from './weather';
import { AIManager, type AIDebugSnapshot } from './ai';
import { ProjectileManager } from './projectiles';

// Pre-allocated scratch objects for zero-GC hot loops
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _sunDir = new THREE.Vector3();
const _shadowSunDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const _lookDir = new THREE.Vector3();
const _titleAnchor = new THREE.Vector3(0, 32, 0);
const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

const _colDayFog = new THREE.Color(0x9bc4e6);
const _colSunsetFog = new THREE.Color(0xe69562);
const _colTwilightFog = new THREE.Color(0x4b4270);
const _colNightFog = new THREE.Color(0x0b1324);
const _colStormFog = new THREE.Color(0x4a5564);
const _colFog = new THREE.Color();
const _colUnderFog = new THREE.Color(0x0c4a6e);
const _colFlash = new THREE.Color(0xdbeafe);
const _colSunDay = new THREE.Color(0xfff5e2);
const _colSunSet = new THREE.Color(0xff8c42);
const _colSun = new THREE.Color();
const _colGroundDay = new THREE.Color(0x5c5342);
const _colGroundDusk = new THREE.Color(0x48384a);
const _colGroundNight = new THREE.Color(0x161b26);
const _colGround = new THREE.Color();
const _colSkyZenith = new THREE.Color();
const _colSkyZenithDay = new THREE.Color(0x1f5ec7);
const _colSkyZenithTwilight = new THREE.Color(0x1f254f);
const _colSkyZenithNight = new THREE.Color(0x030816);
const _colHemiTint = new THREE.Color(0xdbeafe);
const _colSplash = new THREE.Color(0xdbf0ff);
const _colBubble = new THREE.Color(0xe0f2fe);
const _colSandDefault = new THREE.Color(0xc2b280);
const _colTileDefault = new THREE.Color(0x888888);
const _colEmber = new THREE.Color(0xff9234);
const _colSmoke = new THREE.Color(0x525760);
const _colWoodSnap = new THREE.Color(0xb8864e);
const _colFoodCrumb = new THREE.Color(0xd97706);
const _colShieldSpark = new THREE.Color(0xfef08a);

export type PlayState = 'title' | 'playing' | 'paused' | 'gameover';

interface BoatEntity {
  id: number;
  pos: THREE.Vector3;
  physics: BoatPhysicsState;
  wakeDist: number;
  rig: BoatRig;
}

export interface TreasureMapTelemetry {
  x: number;
  z: number;
  distance: number;
  relativeAngleDeg: number;
  nearTarget: boolean;
  playerYaw: number;
  inspectOpen: boolean;
}

export interface EngineTelemetry {
  fps: number;
  low1Fps: number;
  pos: [number, number, number];
  chunk: [number, number];
  biome: string;
  caveLabel?: string | null;
  weatherId: WeatherId;
  weatherLabel: string;
  weatherIntensity: number;
  timeOfDay: number;
  seed: number;
  quality: QualityPresetName;
  drawCalls: number;
  triangles: number;
  renderScale: number;
  vramEstMb: number;
  health: number;
  hunger: number;
  air: number;
  armorDefense: number;
  inWater: boolean;
  eyesUnderwater: boolean;
  flying: boolean;
  sprinting: boolean;
  muted: boolean;
  pointerLocked: boolean;
  hotbarIndex: number;
  slots: SlotArray;
  armor: ArmorSlots;
  unlockedRecipes: string[];
  mode: GameMode;
  role: PlayerRole;
  cameraMode: 0 | 1 | 2;
  isSoftwareGl: boolean;
  aiDebug: AIDebugSnapshot;
  miningProgress: number;
  eatProgress: number;
  bowDrawProgress: number;
  isBlockingShield: boolean;
  arrowCount: number;
  targetInteractionHint: string | null;
  activeTreasureMap: TreasureMapTelemetry | null;
  isSleeping: boolean;
  sleepFadeOpacity: number;
}

export type EngineSignal =
  | { type: 'death'; cause?: 'generic' | 'drowning' | 'cactus' }
  | { type: 'pointerLockChanged'; locked: boolean }
  | { type: 'inventoryChanged'; slots: SlotArray; hotbarIndex: number }
  | { type: 'armorChanged'; armor: ArmorSlots; defense: number }
  | { type: 'recipesUnlocked'; recipeIds: string[]; unlockedRecipes: string[] }
  | { type: 'toolBroken'; itemName: string }
  | { type: 'armorBroken'; itemName: string }
  | { type: 'noArrows' }
  | { type: 'toast'; message: string }
  | { type: 'openCraftingTable' }
  | { type: 'openFurnace'; posKey: string }
  | { type: 'furnaceUpdated'; posKey: string; state: FurnaceState }
  | { type: 'openChest'; posKey: string; slots: SlotArray; chestKind?: 'treasure' | 'storage' }
  | { type: 'chestUpdated'; posKey: string; slots: SlotArray };

function detectSoftwareGl(): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const gl =
      (c.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (c.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const isSoft = /SwiftShader|llvmpipe|Software|Mesa OffScreen/i.test(rendererStr);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSoft;
  } catch {
    return false;
  }
}

export class TerraLithEngine {
  private container: HTMLElement;
  private onTelemetry: (t: EngineTelemetry) => void;
  private onStateSignal: (sig: EngineSignal) => void;
  private onIconsReady: (icons: Record<string, string>) => void;

  public isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private roomEnvFallback: THREE.WebGLRenderTarget | null = null;

  // Sky & Environment Baking
  private skyMesh: THREE.Mesh;
  private skyUniforms: SkyUniforms;
  private skyBakeScene: THREE.Scene;
  private skyBakeUniforms: SkyUniforms;
  private lastEnvBakeSunY = -99;
  private envBakeTimer = 0;

  // Post Processing (lazy-loaded on demand)
  private composer: PostComposerHandle | null = null;
  private composerBuildGen = 0;
  private cinemaUniforms: Record<string, THREE.IUniform> | null = null;
  private lutDay: THREE.Data3DTexture;
  private lutNight: THREE.Data3DTexture;
  private lutStorm: THREE.Data3DTexture;

  // Lights
  private sunLight: THREE.DirectionalLight;
  private moonLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private heldTorchLight: THREE.PointLight;
  private torchParticleTimer = 0;
  private fog: THREE.FogExp2;

  // Clouds
  private cloudMeshes: THREE.Mesh[] = [];
  private cloudMaterials: THREE.ShaderMaterial[] = [];

  // PBR Atlas & Terrain Materials
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private atlas!: PBRAtlasSet;
  private macroMap: THREE.DataTexture;
  private cloudMap: THREE.DataTexture;
  private crackTex: THREE.CanvasTexture;
  private spriteTex: THREE.CanvasTexture;
  private terrainUniforms!: TerrainShaderUniforms;
  private waterUniforms!: WaterShaderUniforms;
  private opaqueMat!: THREE.MeshStandardMaterial;
  private cutoutMat!: THREE.MeshPhysicalMaterial;
  private waterMat!: THREE.ShaderMaterial;

  // World, Audio, Particles, Weather, AI
  private seed = Math.floor(Math.random() * 899999 + 100000);
  private currentWorldId: string | undefined = undefined;
  private currentWorldName: string | undefined = undefined;
  private currentSeedInput: string | undefined = undefined;
  private world!: VoxelWorld;
  private chunkWorkerPool: ChunkWorkerPool | null = null;
  public audio: ProceduralAudioEngine;
  private particles: ParticleSystem;
  private weather: WeatherSystem;
  private aiManager!: AIManager;
  private projectiles!: ProjectileManager;
  private playerProfile: PlayerProfileStats = createDefaultProfile();
  private directorStats: DirectorSavedStats = createDefaultDirectorStats();

  // Selection Outline, Mining Crack Cube, 1st-Person Hand & 3rd-Person Player Rig
  private highlightMesh: THREE.LineSegments;
  private crackMesh: THREE.Mesh;
  private handRoot: THREE.Group;
  private handArmGroup: THREE.Group;
  private heldItemHolder: THREE.Group;
  private playerRig: PlayerCharacterRig;
  private playerPreviewRenderer: PlayerPreviewRenderer | null = null;
  private rigHeldItemKey = '';
  private cameraMode: 0 | 1 | 2 = 0; // 0 = 1st person, 1 = 3rd person back, 2 = 3rd person front
  private heldItemKey = '';
  private swingTimer = 0;
  private miningSwingPhase = 0;
  private miningHitPulse = 0;
  private isMiningActive = false;
  private eatAnimTimer = 0;
  private eatProgress = 0;
  private eatBiteTimer = 0;
  private eatPostDelay = 0;
  private eatSlotIndex = -1;
  private isEatingActive = false;
  private bowDrawProgress = 0;
  private isDrawingBow = false;
  private bowSlotIndex = -1;
  private bowNoArrowToastCooldown = 0;
  private isBlockingShield = false;
  private shieldRaiseBlend = 0;
  private shieldImpactPulse = 0;
  private ladderClimbDist = 0;
  private walkBobPhase = 0;
  private swimAnimPhase = 0;
  private cameraShake = 0;
  private damagePulse = 0;
  private sneakBlend = 0;
  private swimTiltBlend = 0;

  // Live 3D Held Cartographic Treasure Map State
  private treasureMapInspect = false;
  private treasureMapInspectBlend = 0;
  private heldMapCanvas: HTMLCanvasElement | null = null;
  private heldMapCtx: CanvasRenderingContext2D | null = null;
  private heldMapTexture: THREE.CanvasTexture | null = null;
  private heldMapBaseCanvas: HTMLCanvasElement | null = null;
  private heldMapBounds: TreasureMapBounds | null = null;
  private heldMapBaseKey = '';
  private heldMapLastDrawTime = -999;

  // AI Debug 3D Visualizers (F6)
  private showAiDebug = false;
  private aiDebugGroup = new THREE.Group();
  private aiPathLine: THREE.Line;
  private aiSoundRings: THREE.LineLoop[] = [];

  // Player State
  public playState: PlayState = 'title';
  private gameMode: GameMode = 'survival';
  private playerRole: PlayerRole = 'player';
  private customSpawn: { x: number; y: number; z: number } | null = null;
  private bedSpawn: SavedBedSpawn | null = null;
  private sleepState: { phase: 'fadingIn' | 'sleeping' | 'fadingOut'; timer: number; bedPos: [number, number, number] } | null = null;
  private sleepFadeOpacity = 0;
  private inputSuspended = false;
  private playerPos = new THREE.Vector3(0.5, 36, 0.5);
  private playerVel = new THREE.Vector3(0, 0, 0);
  private yaw = 0;
  private pitch = -0.1;
  private onGround = false;
  private flying = false;
  private sprinting = false;
  private doubleTapSprinting = false;
  private health = 20;
  private hunger = 20;
  private hungerSaturation = 2.0;
  private air = MAX_AIR;
  private drownTimer = 0;
  private cactusDamageCooldown = 0;
  private timeOfDay = 0.28; // Bright morning vista
  private hotbarIndex = 0;
  private slots: SlotArray = createInitialInventory();
  private armor: ArmorSlots = createInitialArmorSlots();
  private unlockedRecipes: Set<string> = new Set();

  // Mining & Fall tracking
  private activeMineKey = '';
  private activeMineProgress = 0;
  private activeMineHitCooldown = 0;
  private attackCooldown = 0;
  private fallPeakY = 0;
  private footstepDist = 0;
  private swimStrokeDist = 0;
  private bubbleTimer = 0;
  private ambienceSampleTimer = 0;
  private localTreeDensity = 0;
  private localWaterProximity = 0;
  private localNearbyOcean = 0;
  private inWater = false;
  private eyesUnderwater = false;
  private wasInWater = false;
  private wasEyesUnderwater = false;
  private lastWPressTime = 0;
  private lastSpacePressTime = 0;
  private lastTargetHit: RaycastHit | null = null;
  private targetInteractionHint: string | null = null;
  private boats: BoatEntity[] = [];
  private nextBoatId = 1;
  private ridingBoatId: number | null = null;
  private lastTargetBoat: BoatEntity | null = null;
  private furnaces = new Map<string, FurnaceState>();
  private activeFurnaceKey: string | null = null;
  private chests = new Map<string, SlotArray>();
  private activeChestKey: string | null = null;
  private activeChestPartnerKey: string | null = null;
  private droppedTreasureTargets = new WeakMap<THREE.Object3D, TreasureTarget>();
  private furnaceParticleTimer = 0;
  private furnaceUiSyncTimer = 0;

  // Input flags
  private keys = new Set<string>();
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private rightClickCooldown = 0;
  private pointerLocked = false;
  private ignorePointerWarpUntil = 0;

  // Loop & Performance Metrics
  private disposed = false;
  private rafId = 0;
  private afterDrawTimer = 0;
  private lastFrameMs = performance.now();
  private simTime = 0;
  private renderScale = 1.0;
  private frameTimesMs: number[] = [];
  private fps = 60;
  private low1Fps = 60;
  private telemetryTimer = 0;
  private scaleAdjustCooldown = 0;

  constructor(opts: {
    container: HTMLElement;
    onTelemetry: (t: EngineTelemetry) => void;
    onStateSignal: (sig: EngineSignal) => void;
    onIconsReady: (icons: Record<string, string>) => void;
  }) {
    this.container = opts.container;
    this.onTelemetry = opts.onTelemetry;
    this.onStateSignal = opts.onStateSignal;
    this.onIconsReady = opts.onIconsReady;

    this.isSoftwareGl = detectSoftwareGl();
    if (this.isSoftwareGl) {
      this.renderScale = 0.65;
    }

    // 1. Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const initRw = Math.max(1, Math.floor(w * (this.isSoftwareGl ? this.renderScale : 1)));
    const initRh = Math.max(1, Math.floor(h * (this.isSoftwareGl ? this.renderScale : 1)));
    this.renderer.setSize(initRw, initRh, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene & Camera
    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0x9dc7e8, 0.0085);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(this.settings.fov, w / h, 0.1, 560);
    this.scene.add(this.camera);

    // 3. PMREM + RoomEnvironment Fallback + Sky Dome
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    const roomScene = new RoomEnvironment();
    this.roomEnvFallback = this.pmrem.fromScene(roomScene, 0.04);
    roomScene.dispose();
    this.scene.environment = this.roomEnvFallback.texture;

    const skyMain = createAtmosphericSkyMaterial();
    this.skyUniforms = skyMain.uniforms;
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(460, 32, 20), skyMain.material);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    const skyBake = createAtmosphericSkyMaterial();
    this.skyBakeUniforms = skyBake.uniforms;
    this.skyBakeScene = new THREE.Scene();
    this.skyBakeScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 12), skyBake.material));

    // 4. Lighting (World block lighting is handled per-voxel via chunk flood-fill; held torch keeps a handheld PointLight)
    this.hemiLight = new THREE.HemisphereLight(0xaad2ff, 0x5c4f3d, 0.72);
    this.scene.add(this.hemiLight);

    this.heldTorchLight = new THREE.PointLight(0xffae58, 0, 14, 1.65);
    this.scene.add(this.heldTorchLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4dc, 2.3);
    this.sunLight.castShadow = !this.isSoftwareGl;
    const preset = QUALITY_PRESETS[this.settings.quality];
    this.sunLight.shadow.mapSize.set(preset.shadowRes, preset.shadowRes);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 220;
    const sExt = 52;
    this.sunLight.shadow.camera.left = -sExt;
    this.sunLight.shadow.camera.right = sExt;
    this.sunLight.shadow.camera.top = sExt;
    this.sunLight.shadow.camera.bottom = -sExt;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x7aa4e6, 0.0);
    this.scene.add(this.moonLight);

    // 5. Textures & Terrain Materials
    this.macroMap = generateMacroNoiseTexture();
    this.cloudMap = generateCloudTexture();
    this.crackTex = generateCrackStagesTexture();
    this.spriteTex = generateParticleSprite();
    this.lutDay = generateColorLUT3D('day');
    this.lutNight = generateColorLUT3D('night');
    this.lutStorm = generateColorLUT3D('storm');

    this.buildTerrainAtlasAndMaterials();

    // 6. Volumetric Cloud Planes (3 layers on GPU, 1 lightweight layer on Software-GL)
    const cloudLayerCount = this.isSoftwareGl ? 1 : 3;
    for (let i = 0; i < cloudLayerCount; i++) {
      const mat = createCloudLayerMaterial(this.cloudMap, i);
      const geo = new THREE.PlaneGeometry(780, 780);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 164 + i * 8;
      mesh.frustumCulled = false;
      this.cloudMeshes.push(mesh);
      this.cloudMaterials.push(mat);
      this.scene.add(mesh);
    }

    // 7. Audio, Particles, Weather, World, AI
    this.audio = new ProceduralAudioEngine();
    this.audio.setMasterVolume(this.settings.masterVolume);
    this.audio.setCategoryVolumes(this.settings.audioVolumes);
    this.particles = new ParticleSystem(this.scene, this.spriteTex);
    this.weather = new WeatherSystem(this.scene);
    this.chunkWorkerPool = new ChunkWorkerPool(undefined, this.isSoftwareGl ? 1 : 2);

    this.initWorldAndAI(this.seed);

    // 8. Block Highlight & Crack Mesh
    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006));
    this.highlightMesh = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 })
    );
    this.highlightMesh.visible = false;
    this.scene.add(this.highlightMesh);

    const crackGeo = new THREE.BoxGeometry(1.004, 1.004, 1.004);
    const crackMat = new THREE.MeshBasicMaterial({
      map: this.crackTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.crackMesh = new THREE.Mesh(crackGeo, crackMat);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    // 9. First-person Hand & Held Item Rig (arm points forward into scene like Minecraft)
    this.handRoot = new THREE.Group();
    this.handRoot.position.set(0.46, -0.34, -0.44);
    this.camera.add(this.handRoot);

    this.handArmGroup = createFirstPersonArmRig();
    this.handArmGroup.position.set(0.05, -0.04, 0.14);
    this.handArmGroup.rotation.set(0.24, 0.35, -0.14);
    this.handRoot.add(this.handArmGroup);

    this.heldItemHolder = new THREE.Group();
    this.heldItemHolder.position.set(-0.02, 0.05, -0.06);
    this.heldItemHolder.rotation.set(-0.18, 0.14, 0.08);
    this.handRoot.add(this.heldItemHolder);

    // 9b. Articulated 3D Player Character Rig (visible in F5 3rd-person perspectives)
    this.playerRig = createPlayerCharacterRig();
    this.playerRig.root.visible = false;
    this.scene.add(this.playerRig.root);

    // 10. AI Debug 3D Visualizers (pre-allocated 64-vertex path buffer)
    const pathGeo = new THREE.BufferGeometry();
    pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    pathGeo.setDrawRange(0, 0);
    this.aiPathLine = new THREE.Line(
      pathGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 })
    );
    this.aiDebugGroup.add(this.aiPathLine);
    for (let i = 0; i < 6; i++) {
      const ringGeo = new THREE.BufferGeometry();
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(ang), 0.12, Math.sin(ang)));
      }
      ringGeo.setFromPoints(pts);
      const loop = new THREE.LineLoop(
        ringGeo,
        new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.75 })
      );
      loop.visible = false;
      this.aiSoundRings.push(loop);
      this.aiDebugGroup.add(loop);
    }
    this.aiDebugGroup.visible = false;
    this.scene.add(this.aiDebugGroup);

    // 11. Render offscreen 3D PBR Inventory Icons once
    const icons = renderAllItemIcons(this.renderer, this.atlas, this.scene.environment);
    this.onIconsReady(icons);

    // 12. Composer Pipeline & Sky PMREM Bake
    this.rebuildComposer();
    this.updateSkyAndLights(0);
    if (!this.isSoftwareGl) {
      this.bakeSkyEnvironment();
    }

    // 13. Events & Start Loop
    this.bindEvents();
    this.positionTitleCamera(0);
    this.scheduleLoop();
  }

  private buildTerrainAtlasAndMaterials(): void {
    const preset = QUALITY_PRESETS[this.settings.quality];
    const effectiveTile = this.isSoftwareGl ? 16 : preset.tileSize;
    const maxAniso = this.isSoftwareGl ? 1 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const oldAtlas = this.atlas;
    this.atlas = generatePBRAtlases(effectiveTile, maxAniso);

    const { opaqueMat, cutoutMat, uniforms } = createTerrainMaterials(
      this.atlas,
      this.macroMap,
      this.cloudMap,
      preset.normalORM && !this.isSoftwareGl,
      preset.pom && !this.isSoftwareGl,
      preset.pomSteps
    );

    if (!this.waterMat) {
      const w = createWaterMaterial();
      this.waterMat = w.material;
      this.waterUniforms = w.uniforms;
    }

    const oldOpaque = this.opaqueMat;
    const oldCutout = this.cutoutMat;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    this.terrainUniforms = uniforms;

    if (this.world) {
      this.world.setMaterials(this.atlas, this.opaqueMat, this.cutoutMat, this.waterMat);
    }
    if (oldAtlas) oldAtlas.dispose();
    if (oldOpaque) oldOpaque.dispose();
    if (oldCutout) oldCutout.dispose();
  }

  private clearBoats(): void {
    for (const b of this.boats) {
      this.scene.remove(b.rig.root);
      b.rig.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).geometry.dispose();
        }
      });
    }
    this.boats = [];
    this.ridingBoatId = null;
    this.lastTargetBoat = null;
  }

  private initWorldAndAI(
    seed: number,
    diffs?: Array<[string, Array<[number, number]>]>,
    snowLayers?: Array<[string, number]>,
    torchFacings?: Array<[string, 'UP' | 'N' | 'S' | 'E' | 'W']>,
    opts?: {
      skipInitialWildlife?: boolean;
      syncCenterX?: number;
      syncCenterZ?: number;
      waterLevels?: Array<[string, number]>;
      coveredPlants?: Array<[string, number]>;
      blockMeta?: Array<[string, BlockMeta]>;
    }
  ): void {
    this.seed = seed;
    this.clearBoats();
    if (this.projectiles) this.projectiles.dispose();
    if (this.world) this.world.dispose();
    if (this.aiManager) this.aiManager.dispose();
    this.projectiles = new ProjectileManager(this.scene);

    this.world = new VoxelWorld(
      this.seed,
      this.atlas,
      this.opaqueMat,
      this.cutoutMat,
      this.waterMat,
      this.chunkWorkerPool
    );
    if (diffs && diffs.length > 0) {
      this.world.loadDiffs(diffs);
    }
    if (snowLayers && snowLayers.length > 0) {
      this.world.loadSnowLayers(snowLayers);
    }
    if (opts?.coveredPlants && opts.coveredPlants.length > 0) {
      this.world.loadCoveredPlants(opts.coveredPlants);
    }
    if (torchFacings && torchFacings.length > 0) {
      this.world.loadTorchFacings(torchFacings);
    }
    if (opts?.blockMeta && opts.blockMeta.length > 0) {
      this.world.loadBlockMeta(opts.blockMeta);
    }
    if (opts?.waterLevels && opts.waterLevels.length > 0) {
      this.world.loadWaterLevels(opts.waterLevels);
    }
    this.scene.add(this.world.sceneGroup);

    // Synchronously generate spawn/saved area so vista & ground are ready immediately
    const syncRad = this.isSoftwareGl ? 2 : 3;
    const syncX = opts?.syncCenterX ?? 0;
    const syncZ = opts?.syncCenterZ ?? 0;
    this.world.ensureAreaSync(syncX, syncZ, syncRad);

    this.aiManager = new AIManager(
      this.scene,
      this.world,
      this.particles,
      this.audio,
      this.playerProfile,
      this.directorStats
    );
    this.aiManager.onCreeperExplode = (pos, radius, agentId) => {
      this.handleCreeperExplosion(pos, radius, agentId);
    };
    this.aiManager.onBabyBorn = () => {
      this.onStateSignal({ type: 'toast', message: getUI(this.settings.language).toastAnimalBred });
    };

    const spawnY = this.world.getSurfaceY(0.5, 0.5);
    this.playerPos.set(0.5, spawnY, 0.5);
    this.fallPeakY = spawnY;
    this.yaw = this.pickOpenVistaYaw(0.5, spawnY, 0.5);
    this.pitch = -0.08;
    this.syncGeneratedChests();
    if (!opts?.skipInitialWildlife) {
      this.aiManager.spawnInitialWildlife(this.playerPos);
    }
  }

  private syncGeneratedChests(): void {
    if (!this.world || this.world.newlyGeneratedChests.length === 0) return;
    while (this.world.newlyGeneratedChests.length > 0) {
      const info = this.world.newlyGeneratedChests.pop()!;
      if (this.chests.has(info.key)) continue;
      if (info.kind === 'ruin' && info.ruinX !== undefined && info.ruinZ !== undefined) {
        this.chests.set(info.key, generateSunkenRuinChestLoot(info.ruinX, info.ruinZ, this.seed));
      } else if (info.kind === 'mine') {
        const [cx, , cz] = info.key.split(',').map(Number);
        this.chests.set(info.key, generateMineChestLoot(cx || 0, cz || 0, this.seed));
      } else {
        const [cx, , cz] = info.key.split(',').map(Number);
        this.chests.set(info.key, generateBuriedTreasureChestLoot(cx || 0, cz || 0, this.seed));
      }
    }
  }

  // Pick a yaw direction at spawn that faces open meadow / scenic water rather than tree trunk/wall
  private pickOpenVistaYaw(x: number, y: number, z: number): number {
    let bestYaw = Math.atan2(-(21 - x), -(15 - z));
    let bestScore = -Infinity;
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      _tmpVecA.set(-Math.sin(ang), 0, -Math.cos(ang));
      _tmpVecB.set(x, y + 1.5, z);
      const hit = this.world.raycast(_tmpVecB, _tmpVecA, 24);
      const distScore = hit ? hit.distance : 28;
      const aheadY = this.world.getSurfaceY(x + _tmpVecA.x * 8, z + _tmpVecA.z * 8);
      const farY = this.world.getSurfaceY(x + _tmpVecA.x * 20, z + _tmpVecA.z * 20);
      const slopeBonus = aheadY <= y + 2 ? 4 : -4;
      const waterBonus = distScore > 8 && farY <= WATER_LEVEL + 1 ? 14 : 0;
      // Gentle bias toward the guaranteed Spawn Lake cove around (21, 15)
      const toLakeX = 21 - x;
      const toLakeZ = 15 - z;
      const lakeLen = Math.hypot(toLakeX, toLakeZ) || 1;
      const lakeAlign = (_tmpVecA.x * toLakeX + _tmpVecA.z * toLakeZ) / lakeLen;
      const score = distScore + slopeBonus + waterBonus + lakeAlign * 6;
      if (score > bestScore) {
        bestScore = score;
        bestYaw = ang;
      }
    }
    return bestYaw;
  }

  private rebuildComposer(): void {
    const buildGen = ++this.composerBuildGen;
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    this.cinemaUniforms = null;

    if (this.isSoftwareGl || !this.settings.postProcessing) {
      return;
    }

    const preset = QUALITY_PRESETS[this.settings.quality];
    void import('./postProcessing')
      .then(({ buildPostComposer }) => {
        if (this.disposed || buildGen !== this.composerBuildGen || !this.settings.postProcessing) {
          return;
        }
        const w = Math.max(1, Math.floor((this.container.clientWidth || window.innerWidth) * this.renderScale));
        const h = Math.max(1, Math.floor((this.container.clientHeight || window.innerHeight) * this.renderScale));
        const built = buildPostComposer({
          renderer: this.renderer,
          scene: this.scene,
          camera: this.camera,
          width: w,
          height: h,
          gtao: preset.gtao,
          bloom: preset.bloom,
          lutDay: this.lutDay,
          lutNight: this.lutNight,
          lutStorm: this.lutStorm,
        });
        this.composer = built.composer;
        this.cinemaUniforms = built.cinemaUniforms;
      })
      .catch(() => {
        // Fallback to direct renderer if post-processing chunk fails to load
      });
  }

  private bakeSkyEnvironment(): void {
    try {
      this.skyBakeUniforms.uSunDir.value.copy(this.skyUniforms.uSunDir.value);
      this.skyBakeUniforms.uMoonDir.value.copy(this.skyUniforms.uMoonDir.value);
      this.skyBakeUniforms.uCloudCover.value = this.skyUniforms.uCloudCover.value;
      this.skyBakeUniforms.uStorminess.value = this.skyUniforms.uStorminess.value;
      this.skyBakeUniforms.uFogColor.value.copy(this.skyUniforms.uFogColor.value);
      const nextRT = this.pmrem.fromScene(this.skyBakeScene, 0.03);
      if (this.envRenderTarget) this.envRenderTarget.dispose();
      this.envRenderTarget = nextRT;
      this.scene.environment = nextRT.texture;
      this.lastEnvBakeSunY = this.skyUniforms.uSunDir.value.y;
    } catch {
      if (this.roomEnvFallback) this.scene.environment = this.roomEnvFallback.texture;
    }
  }

  // ============================================================================
  // PUBLIC API FOR REACT SHELL
  // ============================================================================

  public startNewGame(
    mode: GameMode,
    opts?: {
      seed?: number;
      worldId?: string;
      worldName?: string;
      seedInput?: string;
      role?: PlayerRole;
      spawnNearLake?: boolean;
      spawnNearOcean?: boolean;
      spawnNearDesert?: boolean;
    }
  ): void {
    this.audio.unlock();
    this.gameMode = mode;
    this.playerRole = opts?.role ?? getDefaultRoleForMode(mode);
    this.customSpawn = null;
    this.bedSpawn = null;
    this.sleepState = null;
    this.sleepFadeOpacity = 0;
    this.inputSuspended = false;
    this.playerProfile = createDefaultProfile();
    this.directorStats = createDefaultDirectorStats();
    const newSeed =
      opts?.seed !== undefined && Number.isFinite(opts.seed)
        ? Math.max(1, Math.floor(Math.abs(opts.seed)))
        : Math.floor(Math.random() * 899999 + 100000);
    this.currentWorldId = opts?.worldId;
    this.currentWorldName = opts?.worldName;
    this.currentSeedInput = opts?.seedInput ?? String(newSeed);
    this.initWorldAndAI(newSeed);

    if (opts?.spawnNearDesert) {
      let desertX = 110;
      let desertZ = 0;
      let foundDesert = false;
      for (let rad = 64; rad <= 420 && !foundDesert; rad += 16) {
        for (let a = 0; a < 24; a++) {
          const ang = (a / 24) * Math.PI * 2;
          const tx = Math.round(Math.cos(ang) * rad);
          const tz = Math.round(Math.sin(ang) * rad);
          if (
            getBiomeBlend(tx, tz, this.seed) > 0.68 &&
            getOceanBlend(tx, tz, this.seed) < 0.14 &&
            getTerrainHeight(tx, tz, this.seed) > WATER_LEVEL + 2
          ) {
            desertX = tx;
            desertZ = tz;
            foundDesert = true;
            break;
          }
        }
      }
      this.world.ensureAreaSync(desertX, desertZ, this.isSoftwareGl ? 2 : 3);
      let sx = desertX + 0.5;
      let sz = desertZ + 0.5;
      let sy = this.world.getSurfaceY(sx, sz);
      let targetCactus: { x: number; y: number; z: number } | null = null;
      let bestDist = Infinity;
      for (let dz = -28; dz <= 28; dz++) {
        for (let dx = -28; dx <= 28; dx++) {
          const cx = desertX + dx;
          const cz = desertZ + dz;
          const baseY = Math.floor(this.world.getSurfaceY(cx + 0.5, cz + 0.5) - 0.01);
          if (baseY > WATER_LEVEL + 1 && this.world.getBlock(cx, baseY, cz) === BLOCK_IDS.CACTUS) {
            // Find an open sandy spot 3 blocks south/east/north/west facing this cactus cleanly
            for (const [ox, oz] of [[0, 3], [3, 0], [0, -3], [-3, 0], [0, 4], [4, 0]]) {
              const px = cx + ox + 0.5;
              const pz = cz + oz + 0.5;
              const py = this.world.getSurfaceY(px, pz);
              if (
                py > WATER_LEVEL + 1 &&
                this.world.getBlock(px, py - 1, pz) === BLOCK_IDS.SAND &&
                this.world.getBlock(px, py, pz) === BLOCK_IDS.AIR &&
                this.world.getBlock(px, py + 1, pz) === BLOCK_IDS.AIR
              ) {
                const d = Math.hypot(dx, dz);
                if (d < bestDist) {
                  bestDist = d;
                  sx = px;
                  sz = pz;
                  sy = py;
                  targetCactus = { x: cx + 0.5, y: baseY, z: cz + 0.5 };
                }
              }
            }
          }
        }
      }
      this.playerPos.set(sx, sy + 0.1, sz);
      this.fallPeakY = this.playerPos.y;
      if (targetCactus) {
        this.yaw = Math.atan2(-(targetCactus.x - sx), -(targetCactus.z - sz));
        this.pitch = -0.1;
      } else {
        this.yaw = 0;
        this.pitch = -0.12;
      }
    } else if (opts?.spawnNearOcean) {
      // Position on sandy western Ocean coast facing due West (-X) across open water
      this.world.ensureAreaSync(-48, 0, this.isSoftwareGl ? 3 : 4);
      let sx = -32.5;
      let sz = 0.5;
      let sy = Math.max(WATER_LEVEL + 2, this.world.getSurfaceY(sx, sz));
      for (const zTry of [0.5, -4.5, 4.5, -10.5, 10.5]) {
        let foundCoast = false;
        for (let x = -22; x >= -72; x--) {
          const tx = x + 0.5;
          const ty = this.world.getSurfaceY(tx, zTry);
          const isDryShore = ty >= WATER_LEVEL + 1 && !this.world.isWater(tx, WATER_LEVEL, zTry);
          if (isDryShore) {
            sx = tx;
            sz = zTry;
            sy = ty;
            // Stop once the block 2m further West transitions down to coast/water
            const westWater = this.world.isWater(tx - 3, WATER_LEVEL, zTry) || this.world.getSurfaceY(tx - 3, zTry) <= WATER_LEVEL;
            if (westWater) {
              foundCoast = true;
              break;
            }
          }
        }
        if (foundCoast) break;
      }
      this.playerPos.set(sx, sy + 0.1, sz);
      this.fallPeakY = this.playerPos.y;
      this.yaw = Math.PI * 0.5; // Look due West (-X) over Ocean & Dolphins
      this.pitch = -0.16;
      // Ensure a playful pod of dolphins swims offshore right in front of the player
      let placed = 0;
      for (let dist = 10; dist <= 34 && placed < 3; dist += 6) {
        const ox = Math.floor(sx - dist) + 0.5;
        const oz = sz + (placed - 1) * 5;
        if (this.world.isWater(ox, WATER_LEVEL, oz) && this.world.isWater(ox, WATER_LEVEL - 2, oz)) {
          this.aiManager.spawnDolphin(new THREE.Vector3(ox, WATER_LEVEL - 0.5, oz));
          placed++;
        }
      }
      // Spawn sea turtles & an incubating clutch right along the sandy ocean beach
      this.aiManager.spawnBeachTurtlesNear(this.playerPos, 3, true);
    } else if (opts?.spawnNearLake) {
      // Position on sandy shoreline looking straight across the Spawn Lake cove (21, 15)
      this.world.ensureAreaSync(21, 15, this.isSoftwareGl ? 2 : 3);
      let sx = 11.5;
      let sz = 11.5;
      let sy = this.world.getSurfaceY(sx, sz);
      for (let dist = 7; dist <= 22; dist++) {
        const tx = Math.floor(21 - dist * 0.88) + 0.5;
        const tz = Math.floor(15 - dist * 0.45) + 0.5;
        const ty = this.world.getSurfaceY(tx, tz);
        if (ty >= WATER_LEVEL + 1 && !this.world.isWater(tx, WATER_LEVEL, tz)) {
          sx = tx;
          sz = tz;
          sy = ty;
          if (ty <= WATER_LEVEL + 2) break;
        }
      }
      this.playerPos.set(sx, sy + 0.1, sz);
      this.fallPeakY = this.playerPos.y;
      this.yaw = Math.atan2(-(21 - sx), -(15 - sz));
      this.pitch = -0.22;
      this.aiManager.spawnBeachTurtlesNear(this.playerPos, 2, false);
    }

    this.slots = createInitialInventory();
    this.armor = createInitialArmorSlots();
    this.unlockedRecipes = new Set();
    this.furnaces.clear();
    this.activeFurnaceKey = null;
    this.chests.clear();
    this.activeChestKey = null;
    this.activeChestPartnerKey = null;
    this.heldTorchLight.intensity = 0;
    this.syncGeneratedChests();
    if (mode === 'creative') {
      // Populate 9 exact blocks cleanly in Creative hotbar + Wooden Boat & Treasure Map in bag
      const creativeItems = ['grass_block', 'dirt', 'sand', 'stone', 'wood', 'leaves', 'tall_grass', 'rose', 'gravel'];
      creativeItems.forEach((id, i) => {
        this.slots[i] = { itemId: id, count: 64 };
      });
      this.slots[9] = { itemId: 'boat', count: 1 };
      const starterTreasure = getBuriedTreasureSiteForRuin(-76, -6, this.seed);
      this.slots[10] = {
        itemId: 'treasure_map',
        count: 1,
        treasureTarget: { x: starterTreasure.x, z: starterTreasure.z },
      };
      this.flying = true;
    } else {
      this.flying = false;
    }

    this.hotbarIndex = 0;
    this.cameraMode = 0;
    this.health = 20;
    this.hunger = 20;
    this.hungerSaturation = 2.0;
    this.air = MAX_AIR;
    this.drownTimer = 0;
    this.cactusDamageCooldown = 0;
    this.inWater = false;
    this.eyesUnderwater = false;
    this.wasInWater = false;
    this.wasEyesUnderwater = false;
    this.swimStrokeDist = 0;
    this.bubbleTimer = 0;
    this.ambienceSampleTimer = 0;
    this.timeOfDay = 0.28;
    this.resetEatingState();
    this.resetBowState();
    this.eatAnimTimer = 0;
    this.eatPostDelay = 0;
    this.weather.setState('sunny', 0, 0, pickWeatherIntensity('sunny'));
    this.playState = 'playing';
    this.heldItemKey = '';
    this.rigHeldItemKey = '';
    updatePlayerArmorVisuals(this.playerRig, this.armor);
    this.handRoot.visible = true;
    this.playerRig.root.visible = false;
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.emitArmorSignal();
    this.pushTelemetryNow();
  }

  public loadSavedGame(save: SaveGameData): void {
    this.audio.unlock();
    this.gameMode = save.mode;
    this.playerRole = save.role ?? getDefaultRoleForMode(save.mode);
    this.customSpawn = save.customSpawn ? { ...save.customSpawn } : null;
    this.bedSpawn = save.bedSpawn
      ? {
          x: save.bedSpawn.x,
          y: save.bedSpawn.y,
          z: save.bedSpawn.z,
          bedPos: [...save.bedSpawn.bedPos] as [number, number, number],
        }
      : null;
    this.sleepState = null;
    this.sleepFadeOpacity = 0;
    this.inputSuspended = false;
    this.currentWorldId = save.worldId;
    this.currentWorldName = save.worldName;
    this.currentSeedInput = save.seedInput ?? String(save.seed);
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...save.settings,
      masterVolume: clampVolume(save.settings?.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(save.settings?.audioVolumes),
      keyBindings: normalizeKeyBindings(save.settings?.keyBindings),
    };
    this.playerProfile = { ...createDefaultProfile(), ...save.playerProfile };
    this.directorStats = { ...createDefaultDirectorStats(), ...save.directorStats };
    this.applySettingsSideEffects();

    const hasSavedMobs = Array.isArray(save.mobs);
    this.initWorldAndAI(save.seed, save.chunkDiffs, save.snowLayers, save.torchFacings, {
      skipInitialWildlife: hasSavedMobs,
      syncCenterX: save.player.x,
      syncCenterZ: save.player.z,
      waterLevels: save.waterLevels,
      coveredPlants: save.coveredPlants,
      blockMeta: save.blockMeta,
    });
    this.furnaces.clear();
    this.activeFurnaceKey = null;
    if (save.furnaces) {
      for (const [posKey, fState] of Object.entries(save.furnaces)) {
        this.furnaces.set(posKey, fState);
        const [fx, fy, fz] = posKey.split(',').map(Number);
        if (Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
          this.world.setBlockMeta(fx, fy, fz, {
            facing: fState.facing ?? 'S',
            lit: (fState.burnRemaining ?? 0) > 0,
          });
        }
      }
    }
    this.chests.clear();
    this.activeChestKey = null;
    this.activeChestPartnerKey = null;
    if (save.chests) {
      for (const [posKey, cSlots] of Object.entries(save.chests)) {
        this.chests.set(posKey, cloneSlots(cSlots));
      }
    }
    this.syncGeneratedChests();

    // Restore placed wooden boats
    if (Array.isArray(save.boats) && save.boats.length > 0) {
      for (const b of save.boats) {
        if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z)) continue;
        const rig = createBoatRig();
        const boat: BoatEntity = {
          id: this.nextBoatId++,
          pos: new THREE.Vector3(b.x, clamp(b.y, 1, CHUNK_HEIGHT - 2), b.z),
          physics: createBoatPhysicsState(Number.isFinite(b.yaw) ? b.yaw : 0),
          wakeDist: 0,
          rig,
        };
        rig.root.position.copy(boat.pos);
        rig.root.rotation.y = boat.physics.yaw;
        this.scene.add(rig.root);
        this.boats.push(boat);
      }
    }

    // Restore nearby animals, hostiles, aquatic creatures & birds
    if (hasSavedMobs && save.mobs) {
      this.aiManager.loadSavedMobs(save.mobs);
    }

    this.playerPos.set(save.player.x, save.player.y, save.player.z);
    this.fallPeakY = save.player.y;
    this.yaw = save.player.yaw;
    this.pitch = save.player.pitch;
    this.health = clamp(save.player.health, 1, 20);
    this.hunger = clamp(save.player.hunger, 0, 20);
    this.hungerSaturation = this.hunger >= 19.5 ? 2.0 : 0.5;
    this.air = MAX_AIR;
    this.drownTimer = 0;
    this.cactusDamageCooldown = 0;
    this.inWater = false;
    this.eyesUnderwater = false;
    this.wasInWater = false;
    this.wasEyesUnderwater = false;
    this.swimStrokeDist = 0;
    this.bubbleTimer = 0;
    this.ambienceSampleTimer = 0;
    this.flying = save.mode === 'creative' ? save.player.flying : false;
    this.hotbarIndex = clamp(save.hotbarIndex, 0, 8);
    this.slots = save.inventory && save.inventory.length === 36 ? save.inventory : createInitialInventory();
    this.armor = save.armor ? cloneArmorSlots(save.armor) : createInitialArmorSlots();
    if (Array.isArray(save.unlockedRecipes)) {
      this.unlockedRecipes = new Set(sanitizeUnlockedRecipes(save.unlockedRecipes));
    } else {
      // Backfill legacy saves silently from existing player items, armor, chests, and furnaces
      const legacyItems = new Set<string>([
        ...collectItemIdsFromSlots(this.slots),
        ...collectItemIdsFromArmor(this.armor),
      ]);
      for (const cSlots of this.chests.values()) {
        for (const id of collectItemIdsFromSlots(cSlots)) legacyItems.add(id);
      }
      for (const fState of this.furnaces.values()) {
        if (fState.input && fState.input.count > 0) legacyItems.add(fState.input.itemId);
        if (fState.fuel && fState.fuel.count > 0) legacyItems.add(fState.fuel.itemId);
        if (fState.output && fState.output.count > 0) legacyItems.add(fState.output.itemId);
      }
      this.unlockedRecipes = new Set(computeNewlyUnlockedRecipes([], legacyItems));
    }
    this.timeOfDay = save.timeOfDay ?? 0.28;
    this.resetEatingState();
    this.resetBowState();
    this.eatAnimTimer = 0;
    this.eatPostDelay = 0;
    const loadedWeather = save.weather?.current ?? 'sunny';
    const savedIntensity =
      save.weather?.intensity !== undefined
        ? clampWeatherIntensity(save.weather.intensity)
        : pickWeatherIntensity(loadedWeather);
    this.weather.setState(
      loadedWeather,
      save.weather?.wetness ?? 0,
      save.weather?.snowAmount ?? 0,
      savedIntensity
    );
    if (save.weather?.next && save.weather.transition > 0) {
      this.weather.nextId = save.weather.next;
      this.weather.nextIntensity = clampWeatherIntensity(save.weather.nextIntensity ?? savedIntensity);
      this.weather.transitionProgress = save.weather.transition;
    }

    this.playState = 'playing';
    this.cameraMode = 0;
    this.heldItemKey = '';
    this.rigHeldItemKey = '';
    updatePlayerArmorVisuals(this.playerRig, this.armor);
    this.handRoot.visible = true;
    this.playerRig.root.visible = false;
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.emitArmorSignal();
    this.pushTelemetryNow();
  }

  public buildSaveData(): SaveGameData {
    const furnacesRecord: Record<string, FurnaceState> = {};
    for (const [k, v] of this.furnaces.entries()) {
      furnacesRecord[k] = v;
    }
    const chestsRecord: Record<string, SlotArray> = {};
    for (const [k, v] of this.chests.entries()) {
      chestsRecord[k] = cloneSlots(v);
    }
    const savedBoats: SavedBoat[] = this.boats.map((b) => ({
      x: Math.round(b.pos.x * 100) / 100,
      y: Math.round(b.pos.y * 100) / 100,
      z: Math.round(b.pos.z * 100) / 100,
      yaw: Math.round(b.physics.yaw * 1000) / 1000,
    }));
    const savedMobs = this.aiManager.exportMobs(this.playerPos);

    return {
      version: 1,
      worldId: this.currentWorldId,
      worldName: this.currentWorldName,
      seedInput: this.currentSeedInput ?? String(this.seed),
      savedAt: new Date().toISOString(),
      seed: this.seed,
      mode: this.gameMode,
      role: this.playerRole,
      ...(this.customSpawn ? { customSpawn: { ...this.customSpawn } } : {}),
      ...(this.bedSpawn
        ? {
            bedSpawn: {
              ...this.bedSpawn,
              bedPos: [...this.bedSpawn.bedPos] as [number, number, number],
            },
          }
        : {}),
      player: {
        x: this.playerPos.x,
        y: this.playerPos.y,
        z: this.playerPos.z,
        yaw: this.yaw,
        pitch: this.pitch,
        health: this.health,
        hunger: this.hunger,
        flying: this.flying,
      },
      hotbarIndex: this.hotbarIndex,
      inventory: this.slots,
      armor: cloneArmorSlots(this.armor),
      unlockedRecipes: Array.from(this.unlockedRecipes),
      timeOfDay: this.timeOfDay,
      weather: {
        current: this.weather.currentId,
        next: this.weather.nextId,
        transition: this.weather.transitionProgress,
        wetness: this.weather.wetness,
        snowAmount: this.weather.snowAmount,
        intensity: this.weather.currentIntensity,
        nextIntensity: this.weather.nextIntensity,
      },
      settings: this.settings,
      chunkDiffs: this.world.exportDiffs(),
      snowLayers: this.world.exportSnowLayers(),
      coveredPlants: this.world.exportCoveredPlants(),
      torchFacings: this.world.exportTorchFacings(),
      blockMeta: this.world.exportBlockMeta(),
      waterLevels: this.world.exportWaterLevels(),
      furnaces: furnacesRecord,
      chests: chestsRecord,
      boats: savedBoats,
      mobs: savedMobs,
      playerProfile: this.playerProfile,
      directorStats: this.directorStats,
    };
  }

  private resetEatingState(): void {
    this.eatProgress = 0;
    this.eatBiteTimer = 0;
    this.eatSlotIndex = -1;
    this.isEatingActive = false;
  }

  private resetBowState(): void {
    this.bowDrawProgress = 0;
    this.isDrawingBow = false;
    this.bowSlotIndex = -1;
  }

  private releaseBowShot(): void {
    const activeSlot = this.slots[this.hotbarIndex];
    if (!activeSlot || activeSlot.itemId !== 'bow') return;
    if (this.bowDrawProgress < BOW_MIN_CHARGE) return;

    const isCreative = this.gameMode === 'creative';
    if (!isCreative) {
      const consumed = consumeItemById(this.slots, 'arrow', 1);
      if (!consumed.consumed) return;
      this.slots = consumed.slots;
    }

    const shot = computeBowShotParams(this.bowDrawProgress);
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.getAimOriginAndDir(origin, dir);
    // Offset slightly forward and right so arrow launches cleanly from bow hand without clipping camera
    origin.addScaledVector(dir, 0.45);
    origin.y -= 0.05;

    this.projectiles.spawnArrow({
      origin,
      direction: dir,
      speed: shot.speed,
      damage: shot.damage,
      crit: shot.crit,
      owner: 'player',
      pickupable: !isCreative,
    });

    this.audio.playBowShoot(this.bowDrawProgress, origin);
    this.aiManager.emitSound(origin, 'bow_shoot', 1.0);
    this.swingTimer = 0.2;

    if (!isCreative) {
      this.consumeHeldToolDurability(1);
    }
    this.syncHeldItemModel();
    this.emitInventorySignal();
  }

  public setPlayState(state: PlayState): void {
    this.playState = state;
    if (state !== 'playing') {
      this.keys.clear();
      this.sprinting = false;
      this.doubleTapSprinting = false;
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.resetEatingState();
      this.resetBowState();
      this.audio.updateWaterAmbience(false, false, 0);
      this.silenceBiomeAmbience();
      this.exitPointerLock();
    }
    this.pushTelemetryNow();
  }

  private silenceBiomeAmbience(): void {
    this.audio.updateBiomeAmbience(
      0,
      computeAmbienceMix({
        biomeBlend: 0,
        oceanBlend: 0,
        treeDensity: 0,
        waterProximity: 0,
        sunElev: 0,
        windSpeed: 0,
        precipType: 'none',
        precipIntensity: 0,
        eyesUnderwater: false,
        active: false,
      })
    );
    this.audio.updateBackgroundMusic(0, {
      active: false,
      sunElev: 0,
      biomeBlend: 0,
      oceanBlend: 0,
      eyesUnderwater: false,
    });
  }

  public respawnPlayer(): void {
    this.sleepState = null;
    this.sleepFadeOpacity = 0;
    let spawnedAtBed = false;
    if (this.bedSpawn) {
      const [bx, by, bz] = this.bedSpawn.bedPos;
      this.world.ensureAreaSync(bx, bz, this.isSoftwareGl ? 1 : 2);
      if (this.world.getBlock(bx, by, bz) === BLOCK_IDS.BED) {
        this.playerPos.set(this.bedSpawn.x, this.bedSpawn.y, this.bedSpawn.z);
        this.fallPeakY = this.bedSpawn.y;
        spawnedAtBed = true;
      } else {
        this.bedSpawn = null;
        this.onStateSignal({ type: 'toast', message: getUI(this.settings.language).toastBedMissing });
      }
    }
    if (!spawnedAtBed) {
      if (this.customSpawn) {
        this.world.ensureAreaSync(this.customSpawn.x, this.customSpawn.z, this.isSoftwareGl ? 1 : 2);
        this.playerPos.set(this.customSpawn.x, this.customSpawn.y, this.customSpawn.z);
        this.fallPeakY = this.customSpawn.y;
      } else {
        const sy = this.world.getSurfaceY(0.5, 0.5);
        this.playerPos.set(0.5, sy + 0.2, 0.5);
        this.fallPeakY = sy;
      }
    }
    this.playerVel.set(0, 0, 0);
    this.health = 20;
    this.hunger = 20;
    this.hungerSaturation = 2.0;
    this.air = MAX_AIR;
    this.drownTimer = 0;
    this.cactusDamageCooldown = 0;
    this.inWater = false;
    this.eyesUnderwater = false;
    this.wasInWater = false;
    this.wasEyesUnderwater = false;
    this.ambienceSampleTimer = 0;
    this.damagePulse = 0;
    this.resetEatingState();
    this.resetBowState();
    this.playState = 'playing';
    this.pushTelemetryNow();
  }

  public setInputSuspended(suspended: boolean): void {
    this.inputSuspended = suspended;
    if (suspended) {
      this.keys.clear();
      this.sprinting = false;
      this.doubleTapSprinting = false;
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.activeMineProgress = 0;
      this.activeMineKey = '';
      this.crackMesh.visible = false;
      this.resetEatingState();
      this.resetBowState();
      this.exitPointerLock();
    }
  }

  public getPlayerRole(): PlayerRole {
    return this.playerRole;
  }

  public setPlayerRole(role: PlayerRole): void {
    this.playerRole = role;
    this.pushTelemetryNow();
  }

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
    if (mode !== 'creative') {
      this.flying = false;
      this.unlockRecipesForItems(
        [...collectItemIdsFromSlots(this.slots), ...collectItemIdsFromArmor(this.armor)],
        { silent: true }
      );
    } else {
      this.health = 20;
      this.hunger = 20;
      this.air = MAX_AIR;
      this.drownTimer = 0;
    }
    this.pushTelemetryNow();
  }

  public getCommandContextMeta(): {
    role: PlayerRole;
    mode: GameMode;
    seed: number;
    seedInput: string;
    playerPos: [number, number, number];
    timeOfDay: number;
    customSpawn: { x: number; y: number; z: number } | null;
  } {
    return {
      role: this.playerRole,
      mode: this.gameMode,
      seed: this.seed,
      seedInput: this.currentSeedInput ?? String(this.seed),
      playerPos: [this.playerPos.x, this.playerPos.y, this.playerPos.z],
      timeOfDay: this.timeOfDay,
      customSpawn: this.customSpawn ? { ...this.customSpawn } : null,
    };
  }

  public giveItem(itemId: string, count: number): { added: number; overflow: number } {
    const def = ITEMS[itemId];
    if (!def || count <= 0) return { added: 0, overflow: count };
    const beforeRemaining = count;
    const result = addItemToInventory(this.slots, itemId, count);
    this.slots = result.slots;
    // If giving a treasure map, attach a valid buried treasure target so the map works immediately
    if (itemId === 'treasure_map' && result.remaining < beforeRemaining) {
      const site = getBuriedTreasureSiteForRuin(-76, -6, this.seed);
      for (const s of this.slots) {
        if (s && s.itemId === 'treasure_map' && !s.treasureTarget) {
          s.treasureTarget = { x: site.x, z: site.z };
        }
      }
    }
    const added = beforeRemaining - result.remaining;
    if (added > 0) {
      this.audio.playUIClick(1);
      this.syncHeldItemModel();
      this.emitInventorySignal();
      this.unlockRecipesForItems([itemId]);
      this.pushTelemetryNow();
    }
    return { added, overflow: result.remaining };
  }

  public clearInventory(itemId?: string): number {
    let removed = 0;
    const nextSlots: SlotArray = this.slots.map((slot) => {
      if (!slot) return null;
      if (!itemId || slot.itemId === itemId) {
        removed += slot.count;
        return null;
      }
      return slot;
    });
    this.slots = nextSlots;
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.pushTelemetryNow();
    return removed;
  }

  public teleportPlayer(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const clampedY = clamp(y, 1.5, CHUNK_HEIGHT - 2);
    this.world.ensureAreaSync(x, z, this.isSoftwareGl ? 1 : 2);
    if (this.ridingBoatId !== null) {
      this.ridingBoatId = null;
    }
    this.playerPos.set(x, clampedY, z);
    this.playerVel.set(0, 0, 0);
    this.fallPeakY = clampedY;
    this.pushTelemetryNow();
    return { x, y: clampedY, z };
  }

  public setCustomSpawn(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const clampedY = clamp(y, 1.5, CHUNK_HEIGHT - 2);
    this.customSpawn = { x, y: clampedY, z };
    return { ...this.customSpawn };
  }

  public teleportToSpawn(): { x: number; y: number; z: number } {
    if (this.customSpawn) {
      return this.teleportPlayer(this.customSpawn.x, this.customSpawn.y, this.customSpawn.z);
    }
    this.world.ensureAreaSync(0.5, 0.5, this.isSoftwareGl ? 1 : 2);
    const sy = this.world.getSurfaceY(0.5, 0.5);
    return this.teleportPlayer(0.5, sy + 0.2, 0.5);
  }

  public healPlayer(): void {
    this.health = 20;
    this.air = MAX_AIR;
    this.drownTimer = 0;
    this.damagePulse = 0;
    this.pushTelemetryNow();
  }

  public feedPlayer(): void {
    this.hunger = 20;
    this.hungerSaturation = 4.0;
    this.pushTelemetryNow();
  }

  public killPlayer(): void {
    this.health = 0;
    this.playState = 'gameover';
    this.keys.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.exitPointerLock();
    this.onStateSignal({ type: 'death', cause: 'generic' });
    this.pushTelemetryNow();
  }

  public summonMobs(species: SummonableMobId, count: number): number {
    const n = clamp(Math.floor(count), 1, 10);
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    let spawned = 0;

    for (let i = 0; i < n; i++) {
      const spread = n === 1 ? 0 : (i - (n - 1) / 2) * 1.4;
      const dist = 3.5 + (i % 3) * 1.1;
      const sx = this.playerPos.x + fwdX * dist + rightX * spread;
      const sz = this.playerPos.z + fwdZ * dist + rightZ * spread;
      const surfY = this.world.getSurfaceY(sx, sz);

      if (species === 'pig' || species === 'cow' || species === 'sheep' || species === 'chicken') {
        this.aiManager.spawnAnimal(species, new THREE.Vector3(sx, surfY + 0.1, sz), false);
        spawned++;
      } else if (species === 'zombie') {
        this.aiManager.spawnZombie(new THREE.Vector3(sx, surfY + 0.1, sz));
        spawned++;
      } else if (species === 'skeleton') {
        this.aiManager.spawnSkeleton(new THREE.Vector3(sx, surfY + 0.1, sz));
        spawned++;
      } else if (species === 'spider') {
        this.aiManager.spawnSpider(new THREE.Vector3(sx, surfY + 0.1, sz));
        spawned++;
      } else if (species === 'creeper') {
        this.aiManager.spawnCreeper(new THREE.Vector3(sx, surfY + 0.1, sz));
        spawned++;
      } else if (species === 'wolf') {
        this.aiManager.spawnWolf(new THREE.Vector3(sx, surfY + 0.1, sz), false, false, false);
        spawned++;
      } else if (species === 'fish' || species === 'cod' || species === 'salmon' || species === 'clownfish' || species === 'pufferfish') {
        const fishType = species === 'fish' ? 'cod' : species;
        const fy = this.world.isWater(sx, WATER_LEVEL, sz) ? WATER_LEVEL - 0.6 : Math.max(surfY + 0.3, this.playerPos.y + 0.4);
        this.aiManager.spawnFish(fishType, new THREE.Vector3(sx, fy, sz));
        spawned++;
      } else if (species === 'dolphin') {
        const dy = this.world.isWater(sx, WATER_LEVEL, sz) ? WATER_LEVEL - 0.5 : Math.max(surfY + 0.5, this.playerPos.y + 0.5);
        this.aiManager.spawnDolphin(new THREE.Vector3(sx, dy, sz));
        spawned++;
      } else if (species === 'turtle') {
        const pos = new THREE.Vector3(sx, surfY + 0.1, sz);
        this.aiManager.spawnTurtle(pos, false, pos, false);
        spawned++;
      } else if (species === 'seagull' || species === 'songbird') {
        const by = Math.max(surfY + 4.5, this.playerPos.y + 3.5);
        this.aiManager.spawnBird(species, new THREE.Vector3(sx, by, sz));
        spawned++;
      }
    }
    this.pushTelemetryNow();
    return spawned;
  }

  public killMobs(filter: MobKillFilter): number {
    const removed = this.aiManager.clearAgents(filter);
    this.pushTelemetryNow();
    return removed;
  }

  public toggleCameraPerspective(): 0 | 1 | 2 {
    this.cameraMode = ((this.cameraMode + 1) % 3) as 0 | 1 | 2;
    this.handRoot.visible = this.playState === 'playing' && this.cameraMode === 0;
    this.playerRig.root.visible = this.playState === 'playing' && this.cameraMode !== 0;
    this.pushTelemetryNow();
    return this.cameraMode;
  }

  public setTimeOfDay(time: number): void {
    const wrapped = ((time % 1) + 1) % 1;
    this.timeOfDay = wrapped;
    this.updateSkyAndLights(0);
    this.pushTelemetryNow();
  }

  public setHungerForTest(hunger: number): void {
    this.hunger = clamp(hunger, 0, 20);
    this.pushTelemetryNow();
  }

  public setWeather(weatherId: WeatherId, intensity?: number): void {
    this.weather.setState(
      weatherId,
      weatherId === 'rain' || weatherId === 'thunderstorm' ? 0.85 : 0,
      weatherId === 'snow' ? 0.85 : 0,
      intensity
    );
    this.pushTelemetryNow();
  }

  public setWeatherForTest(weatherId: WeatherId, intensity?: number): void {
    this.setWeather(weatherId, intensity);
  }

  public seedSnowLayers(layers: number): number {
    if (!this.world) return 0;
    const placed = this.world.seedSnowAllLoaded(layers);
    const surfY = this.world.getSurfaceY(this.playerPos.x, this.playerPos.z);
    if (this.playerPos.y < surfY) {
      this.playerPos.y = surfY;
      this.fallPeakY = surfY;
    }
    return placed;
  }

  public setArmorSlots(nextArmor: ArmorSlots): void {
    this.armor = cloneArmorSlots(nextArmor);
    updatePlayerArmorVisuals(this.playerRig, this.armor);
    this.emitArmorSignal();
    this.unlockRecipesForItems(collectItemIdsFromArmor(this.armor));
    this.pushTelemetryNow();
  }

  public renderPlayerPreview(canvas: HTMLCanvasElement, opts: PlayerPreviewRenderOpts): void {
    if (this.disposed) return;
    if (!this.playerPreviewRenderer) {
      this.playerPreviewRenderer = new PlayerPreviewRenderer();
    }
    this.playerPreviewRenderer.renderToCanvas(
      this.renderer,
      this.atlas,
      this.scene.environment,
      canvas,
      opts
    );
  }

  public getChestSlots(posKey: string): SlotArray | null {
    return this.chests.get(posKey) ?? null;
  }

  public setChestSlots(posKey: string, slots: SlotArray): void {
    const cloned = cloneSlots(slots);
    if (cloned.length >= 54 && this.activeChestKey === posKey && this.activeChestPartnerKey) {
      const leftSlots = cloneSlots(cloned.slice(0, 27));
      const rightSlots = cloneSlots(cloned.slice(27, 54));
      this.chests.set(this.activeChestKey, leftSlots);
      this.chests.set(this.activeChestPartnerKey, rightSlots);
      this.onStateSignal({
        type: 'chestUpdated',
        posKey,
        slots: [...leftSlots, ...rightSlots],
      });
      return;
    }
    this.chests.set(posKey, cloned);
    if (this.activeChestKey === posKey) {
      this.onStateSignal({ type: 'chestUpdated', posKey, slots: cloned });
    }
  }

  public closeActiveChest(): void {
    this.activeChestKey = null;
    this.activeChestPartnerKey = null;
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public updateSettings(next: GameSettings): void {
    const qualityChanged = next.quality !== this.settings.quality;
    const postChanged = next.postProcessing !== this.settings.postProcessing;
    const shadowChanged = next.shadowQuality !== this.settings.shadowQuality;
    this.settings = {
      ...next,
      masterVolume: clampVolume(next.masterVolume, DEFAULT_MASTER_VOLUME),
      audioVolumes: normalizeAudioVolumes(next.audioVolumes),
      keyBindings: normalizeKeyBindings(next.keyBindings),
    };
    this.applySettingsSideEffects(qualityChanged, postChanged, shadowChanged);
    this.pushTelemetryNow();
  }

  private applySettingsSideEffects(qualityChanged = true, postChanged = true, shadowChanged = true): void {
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.audio.setMasterVolume(this.settings.masterVolume);
    this.audio.setCategoryVolumes(this.settings.audioVolumes);

    if (qualityChanged) {
      this.buildTerrainAtlasAndMaterials();
    }
    if ((qualityChanged || shadowChanged) && !this.isSoftwareGl) {
      const preset = QUALITY_PRESETS[this.settings.quality];
      const mul = this.settings.shadowQuality === 'low' ? 0.5 : this.settings.shadowQuality === 'high' ? 1.0 : 1.0;
      const res = Math.max(512, Math.floor(preset.shadowRes * mul));
      if (this.sunLight.shadow.mapSize.x !== res) {
        this.sunLight.shadow.mapSize.set(res, res);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    if (qualityChanged || postChanged) {
      this.rebuildComposer();
    }
  }

  public cycleQualityPreset(): QualityPresetName {
    const idx = QUALITY_ORDER.indexOf(this.settings.quality);
    const next = QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length];
    this.updateSettings({ ...this.settings, quality: next });
    return next;
  }

  public toggleMute(): boolean {
    const next = !this.audio.muted;
    this.audio.setMuted(next);
    this.pushTelemetryNow();
    return next;
  }

  public toggleAiDebug(): boolean {
    this.showAiDebug = !this.showAiDebug;
    this.aiDebugGroup.visible = this.showAiDebug;
    this.pushTelemetryNow();
    return this.showAiDebug;
  }

  public setHotbarIndex(idx: number): void {
    const nextIdx = clamp(idx, 0, 8);
    if (nextIdx !== this.hotbarIndex) {
      this.resetEatingState();
      this.resetBowState();
    }
    this.hotbarIndex = nextIdx;
    this.syncHeldItemModel();
    this.emitInventorySignal();
  }

  public setInventorySlots(slots: SlotArray): void {
    this.slots = slots;
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.unlockRecipesForItems(collectItemIdsFromSlots(this.slots));
  }

  public unlockRecipesFromItems(itemIds: string[], craftedRecipeIds?: string[]): string[] {
    return this.unlockRecipesForItems(itemIds, { craftedRecipeIds });
  }

  private unlockRecipesForItems(
    itemIds: Iterable<string>,
    opts?: { craftedRecipeIds?: Iterable<string>; silent?: boolean }
  ): string[] {
    if (this.gameMode !== 'survival') return [];
    const newlyUnlocked = computeNewlyUnlockedRecipes(
      this.unlockedRecipes,
      itemIds,
      opts?.craftedRecipeIds
    );
    if (newlyUnlocked.length === 0) return [];
    for (const rid of newlyUnlocked) {
      this.unlockedRecipes.add(rid);
    }
    this.onStateSignal({
      type: 'recipesUnlocked',
      recipeIds: opts?.silent ? [] : newlyUnlocked,
      unlockedRecipes: Array.from(this.unlockedRecipes),
    });
    return newlyUnlocked;
  }

  /**
   * Throws an arbitrary item stack (e.g. from hotbar, inventory modal, chest, or furnace)
   * into the 3D world in front of the player along their camera look direction.
   */
  public dropItemStack(slot: InventorySlot | null): boolean {
    if (this.playState !== 'playing') return false;
    if (!slot || slot.count <= 0) return false;

    const itemId = slot.itemId;
    const dropCount = slot.count;
    const durability = slot.durability;
    const treasureTarget = slot.treasureTarget;

    // Throw forward from chest/eye height in camera look direction with pickup cooldown
    const cosP = Math.cos(this.pitch);
    const lookX = -Math.sin(this.yaw) * cosP;
    const lookY = Math.sin(this.pitch);
    const lookZ = -Math.cos(this.yaw) * cosP;

    const spawnPos = new THREE.Vector3(
      this.playerPos.x + lookX * 0.65,
      this.playerPos.y + 1.32 + lookY * 0.25,
      this.playerPos.z + lookZ * 0.65
    );
    const throwVel = new THREE.Vector3(
      lookX * 6.2 + (Math.random() - 0.5) * 0.45,
      clamp(lookY * 4.5 + 2.1, 0.8, 5.4),
      lookZ * 6.2 + (Math.random() - 0.5) * 0.45
    );

    const dropMesh = createItemModel(itemId, this.atlas);
    if (treasureTarget) {
      this.droppedTreasureTargets.set(dropMesh, { ...treasureTarget });
    }
    this.aiManager.spawnDroppedItem(itemId, dropCount, spawnPos, dropMesh, Boolean(ITEMS[itemId]?.rareGlow), {
      vel: throwVel,
      pickupDelay: 1.35,
      durability,
    });

    this.swingTimer = Math.max(this.swingTimer, 0.22);
    this.audio.playUIClick(0.88);
    return true;
  }

  /**
   * Drops 1 item (or the entire stack when `dropWholeStack` is true) from the active hotbar slot
   * in front of the player along their camera look direction.
   */
  public dropHeldItem(dropWholeStack = false): boolean {
    if (this.playState !== 'playing') return false;
    const slot = this.slots[this.hotbarIndex];
    const { dropped, remaining } = extractDropFromSlot(slot, dropWholeStack);
    if (!dropped) return false;

    const nextSlots = cloneSlots(this.slots);
    nextSlots[this.hotbarIndex] = remaining;
    this.slots = nextSlots;

    this.dropItemStack(dropped);
    this.resetEatingState();
    this.resetBowState();
    this.syncHeldItemModel();
    this.emitInventorySignal();
    return true;
  }

  public captureScreenshotDataUrl(): string {
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    return this.renderer.domElement.toDataURL('image/png');
  }

  public captureThumbnailDataUrl(width = 320, height = 180): string | null {
    try {
      if (this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      const src = this.renderer.domElement;
      if (!src || src.width <= 0 || src.height <= 0) return null;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      const srcAspect = src.width / src.height;
      const dstAspect = width / height;
      let sx = 0;
      let sy = 0;
      let sw = src.width;
      let sh = src.height;
      if (srcAspect > dstAspect) {
        sw = src.height * dstAspect;
        sx = (src.width - sw) * 0.5;
      } else {
        sh = src.width / dstAspect;
        sy = (src.height - sh) * 0.5;
      }
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      return dataUrl.startsWith('data:image/') ? dataUrl : null;
    } catch {
      return null;
    }
  }

  public requestPointerLock(): void {
    if (this.playState !== 'playing') return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Ignore pointer lock rejection in automated headless browsers
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  // ============================================================================
  // HELD ITEM MODEL & SELECTION
  // ============================================================================

  private syncHeldItemModel(): void {
    const slot = this.slots[this.hotbarIndex];
    const key = slot ? slot.itemId : '__empty__';

    if (key !== this.heldItemKey) {
      this.heldItemKey = key;
      if (key !== 'treasure_map') {
        this.treasureMapInspect = false;
      }

      while (this.heldItemHolder.children.length > 0) {
        const c = this.heldItemHolder.children[0];
        this.heldItemHolder.remove(c);
        c.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.geometry.dispose();
            if (m.userData.disposeMaterial && m.material) {
              if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
              else m.material.dispose();
            }
          }
        });
      }

      if (slot) {
        if (slot.itemId === 'treasure_map') {
          const scrollGroup = this.createHeldTreasureMapMesh();
          this.heldItemHolder.position.set(0, 0, 0);
          this.heldItemHolder.rotation.set(0, 0, 0);
          this.heldItemHolder.add(scrollGroup);
          this.handArmGroup.visible = false;
          this.heldMapLastDrawTime = -999;
          this.updateHeldTreasureMapTexture(true);
        } else {
          const model = createItemModel(slot.itemId, this.atlas);
          const def = ITEMS[slot.itemId];
          if (def?.toolKind === 'bow') {
            model.scale.setScalar(0.82);
            this.heldItemHolder.position.set(-0.08, 0.02, -0.10);
            this.heldItemHolder.rotation.set(-0.05, -0.44, 0.24);
          } else if (def?.toolKind === 'shield') {
            model.scale.setScalar(0.88);
            this.heldItemHolder.position.set(-0.06, -0.02, -0.10);
            this.heldItemHolder.rotation.set(0.06, -0.36, 0.08);
          } else if (slot.itemId === 'torch') {
            model.scale.setScalar(0.76);
            this.heldItemHolder.position.set(-0.04, 0.06, -0.08);
            this.heldItemHolder.rotation.set(0.10, 0.12, 0.06);
          } else if (def?.category === 'tool') {
            model.scale.setScalar(0.68);
            this.heldItemHolder.position.set(-0.02, 0.06, -0.08);
            this.heldItemHolder.rotation.set(-0.22, 0.14, 0.08);
          } else {
            model.scale.setScalar(0.56);
            this.heldItemHolder.position.set(-0.04, 0.05, -0.04);
            this.heldItemHolder.rotation.set(0.12, -0.38, 0.08);
          }
          this.heldItemHolder.add(model);
          this.handArmGroup.visible = false;
        }
      } else {
        this.handArmGroup.visible = true;
      }
    }

    // Also keep 3rd-person PlayerCharacterRig held item synced
    if (key !== this.rigHeldItemKey && this.playerRig) {
      this.rigHeldItemKey = key;
      const anchor = this.playerRig.heldItemAnchor;
      while (anchor.children.length > 0) {
        const c = anchor.children[0];
        anchor.remove(c);
        c.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).geometry.dispose();
          }
        });
      }
      if (slot) {
        const rigModel = createItemModel(slot.itemId, this.atlas);
        const def = ITEMS[slot.itemId];
        if (def?.toolKind === 'bow') {
          rigModel.scale.setScalar(0.95);
          rigModel.rotation.set(Math.PI * 0.46, 0, 0.06);
          rigModel.position.set(0.02, -0.08, -0.14);
        } else if (def?.toolKind === 'shield') {
          rigModel.scale.setScalar(0.96);
          rigModel.rotation.set(0.08, 0.25, 0);
          rigModel.position.set(-0.02, -0.04, -0.14);
        } else if (slot.itemId === 'torch') {
          rigModel.scale.setScalar(0.86);
          rigModel.rotation.set(-0.22, 0.1, 0);
          rigModel.position.set(0, -0.04, -0.10);
        } else if (def?.category === 'tool') {
          rigModel.scale.setScalar(0.92);
          rigModel.rotation.set(-Math.PI * 0.44, 0, 0);
          rigModel.position.set(0, -0.04, -0.14);
        } else {
          rigModel.scale.setScalar(0.68);
          rigModel.rotation.set(-0.4, 0.35, 0);
          rigModel.position.set(0, -0.02, -0.09);
        }
        anchor.add(rigModel);
      }
    }
  }

  // ============================================================================
  // INPUT & WINDOW EVENTS
  // ============================================================================

  private onResize = (): void => {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const rw = Math.max(1, Math.floor(w * (this.isSoftwareGl ? this.renderScale : 1)));
    const rh = Math.max(1, Math.floor(h * (this.isSoftwareGl ? this.renderScale : 1)));
    this.renderer.setSize(rw, rh, false);
    if (this.composer) {
      const cw = Math.max(1, Math.floor(w * this.renderScale));
      const ch = Math.max(1, Math.floor(h * this.renderScale));
      this.composer.setSize(cw, ch);
      if (this.cinemaUniforms) {
        this.cinemaUniforms.uResolution.value.set(cw, ch);
      }
    }
  };

  private isActionHeld(action: KeyAction): boolean {
    return isActionHeldInSet(this.keys, action, this.settings.keyBindings);
  }

  private matchesKey(code: string, action: KeyAction): boolean {
    return matchesAction(code, action, this.settings.keyBindings);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.playState !== 'playing' || this.inputSuspended) return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
    const code = e.code;

    // Allow Escape to cancel an active Bed sleep transition cleanly
    if (this.sleepState) {
      if (code === 'Escape') {
        e.preventDefault();
        this.sleepState = null;
        this.sleepFadeOpacity = 0;
        this.pushTelemetryNow();
      }
      return;
    }

    // Prevent browser shortcuts (e.g. Ctrl+S, Ctrl+D, Ctrl+A, Space scroll) when playing
    if (
      e.ctrlKey ||
      this.matchesKey(code, 'moveForward') ||
      this.matchesKey(code, 'moveBackward') ||
      this.matchesKey(code, 'moveLeft') ||
      this.matchesKey(code, 'moveRight') ||
      this.matchesKey(code, 'jump') ||
      this.matchesKey(code, 'sprint') ||
      this.matchesKey(code, 'sneak')
    ) {
      e.preventDefault();
    }

    // Double-tap Move Forward -> toggle sprint bonus (in addition to holding Sprint key)
    if (this.matchesKey(code, 'moveForward') && !e.repeat) {
      const now = performance.now();
      if (now - this.lastWPressTime < 280 && canSprintWithHunger(this.hunger, this.gameMode === 'creative')) {
        this.doubleTapSprinting = true;
      }
      this.lastWPressTime = now;
    }

    // Double-tap Jump in Creative -> toggle flying
    if (this.matchesKey(code, 'jump') && !e.repeat && this.gameMode === 'creative') {
      const now = performance.now();
      if (now - this.lastSpacePressTime < 280) {
        this.flying = !this.flying;
        this.playerVel.y = 0;
      }
      this.lastSpacePressTime = now;
    }

    if (code >= 'Digit1' && code <= 'Digit9') {
      const idx = parseInt(code.replace('Digit', ''), 10) - 1;
      this.setHotbarIndex(idx);
    }

    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (this.matchesKey(e.code, 'moveForward')) {
      this.doubleTapSprinting = false;
      this.sprinting = false;
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.playState !== 'playing') return;
    if (document.pointerLockElement === this.renderer.domElement) {
      if (performance.now() < this.ignorePointerWarpUntil) return;
      if (Math.abs(e.movementX) > 280 || Math.abs(e.movementY) > 280) return;
      const sens = 0.0022;
      this.yaw -= e.movementX * sens;
      this.pitch = clamp(this.pitch - e.movementY * sens, -Math.PI * 0.49, Math.PI * 0.49);
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.playState !== 'playing' || this.inputSuspended) return;
    if (e.target !== this.renderer.domElement) return;
    this.audio.unlock();
    if (!this.pointerLocked) {
      this.requestPointerLock();
    }
    if (e.button === 0) {
      this.mouseLeftDown = true;
      this.tryImmediateMeleeAttack();
    } else if (e.button === 2) {
      this.mouseRightDown = true;
      this.tryRightClickAction();
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseLeftDown = false;
      this.activeMineProgress = 0;
      this.activeMineKey = '';
      this.crackMesh.visible = false;
    } else if (e.button === 2) {
      const wasEating = this.isEatingActive || this.eatProgress > 0;
      const wasDrawing = this.isDrawingBow || this.bowDrawProgress > 0;
      this.mouseRightDown = false;
      if (wasDrawing) {
        this.releaseBowShot();
        this.resetBowState();
      }
      this.resetEatingState();
      if (wasEating || wasDrawing) this.pushTelemetryNow();
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.playState !== 'playing' || this.inputSuspended) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('[data-ui-modal], .voxel-scroll')) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    this.setHotbarIndex((this.hotbarIndex + dir + 9) % 9);
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.playState === 'playing') e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    if (locked && !this.pointerLocked) {
      this.ignorePointerWarpUntil = performance.now() + 90;
    }
    this.pointerLocked = locked;
    this.onStateSignal({ type: 'pointerLockChanged', locked: this.pointerLocked });
  };

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.sprinting = false;
    this.doubleTapSprinting = false;
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  // ============================================================================
  // MAIN SIMULATION & RENDER LOOP
  // ============================================================================

  private scheduleLoop(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  private afterDraw(fn: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = typeof gl.fenceSync === 'function' ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    gl.flush();
    const wait = () => {
      if (this.disposed) return;
      if (sync) {
        const res = gl.clientWaitSync(sync, 0, 0);
        if (res === gl.TIMEOUT_EXPIRED) {
          this.afterDrawTimer = window.setTimeout(wait, 16);
          return;
        }
        gl.deleteSync(sync);
      }
      this.afterDrawTimer = window.setTimeout(fn, 32);
    };
    this.afterDrawTimer = window.setTimeout(wait, 16);
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(0.08, Math.max(0.001, rawDt));
    const frameMs = rawDt * 1000;

    // Frame stats (FPS + Dynamic Resolution Scaling)
    if (frameMs > 0 && frameMs < 2000) {
      this.frameTimesMs.push(frameMs);
      if (this.frameTimesMs.length > 90) this.frameTimesMs.shift();
      let sumMs = 0;
      for (let i = 0; i < this.frameTimesMs.length; i++) sumMs += this.frameTimesMs[i];
      const avgMs = sumMs / this.frameTimesMs.length;
      this.fps = Math.round(1000 / Math.max(1, avgMs));

      // Dynamic resolution scaling with hysteresis (hardware GPU only)
      if (!this.isSoftwareGl && this.settings.postProcessing) {
        this.scaleAdjustCooldown -= dt;
        if (this.scaleAdjustCooldown <= 0) {
          if (avgMs > 19.5 && this.renderScale > 0.6) {
            this.renderScale = Math.max(0.6, +(this.renderScale - 0.1).toFixed(2));
            this.onResize();
            this.scaleAdjustCooldown = 2.0;
          } else if (avgMs < 13.5 && this.renderScale < 1.0) {
            this.renderScale = Math.min(1.0, +(this.renderScale + 0.1).toFixed(2));
            this.onResize();
            this.scaleAdjustCooldown = 3.0;
          }
        }
      }
    }

    this.simTime += dt;

    // Update sky, weather, world streaming, particles, AI depending on state
    if (this.playState === 'title') {
      this.timeOfDay = (this.timeOfDay + dt / 240) % 1;
      this.positionTitleCamera(this.simTime);
      const titleDist = this.isSoftwareGl ? 2 : Math.min(this.settings.renderDistance, 4);
      this.world.updateStreaming(this.camera.position.x, this.camera.position.z, titleDist, dt);
      this.weather.update(
        dt,
        this.camera.position,
        this.world,
        this.particles,
        this.audio,
        undefined,
        this.camera.position,
        this.camera.quaternion
      );
      this.particles.update(dt, this.camera, this.world);
      this.handRoot.visible = false;
      this.playerRig.root.visible = false;
      this.highlightMesh.visible = false;
      this.crackMesh.visible = false;
    } else if (this.playState === 'playing') {
      this.handRoot.visible = this.cameraMode === 0;
      this.playerRig.root.visible = this.cameraMode !== 0;
      this.timeOfDay = (this.timeOfDay + dt / this.settings.dayLengthSeconds) % 1;
      this.stepPlaying(dt);
    }

    this.updateSkyAndLights(dt);
    this.updateClouds(dt);

    if (this.showAiDebug && this.playState === 'playing') {
      this.updateAiDebug3DVisualizers();
    }

    // Render Scene
    if (this.composer && !this.isSoftwareGl && this.settings.postProcessing) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Throttled telemetry to React HUD (4 Hz normally, 20 Hz while actively eating or drawing bow)
    this.telemetryTimer += dt;
    const telemetryInterval = this.isEatingActive || this.isDrawingBow ? 0.05 : 0.25;
    if (this.telemetryTimer >= telemetryInterval) {
      this.telemetryTimer = 0;
      if (this.frameTimesMs.length > 0) {
        const sorted = [...this.frameTimesMs].sort((a, b) => b - a);
        const lowIdx = Math.max(0, Math.floor(sorted.length * 0.01));
        this.low1Fps = Math.round(1000 / Math.max(1, sorted[lowIdx] || 16.6));
      }
      this.pushTelemetryNow();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed) this.rafId = requestAnimationFrame(this.tick);
      });
    } else {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private positionTitleCamera(t: number): void {
    const lakeX = 21;
    const lakeZ = 15;
    const angle = -Math.PI * 0.78 + t * 0.08;
    const rad = 16;
    const cx = lakeX + Math.cos(angle) * rad;
    const cz = lakeZ + Math.sin(angle) * rad;
    const groundY = this.world.getSurfaceY(cx, cz);
    this.camera.position.set(cx, Math.max(groundY + 6.5, WATER_LEVEL + 7.5), cz);
    this.camera.lookAt(lakeX, WATER_LEVEL + 0.8, lakeZ);
  }

  private stepPlaying(dt: number): void {
    this.playerProfile.totalPlaySeconds += dt;
    const sunElev = this.skyUniforms.uSunDir.value.y;
    if (sunElev < -0.05) this.playerProfile.nightActivitySeconds += dt;
    else this.playerProfile.dayActivitySeconds += dt;

    // 0. Smooth Bed Sleep Sequence (fadingIn -> skip night & heal -> fadingOut)
    if (this.sleepState) {
      this.stepSleepSequence(dt);
    }

    // 1. Player Movement & Physics + Boat Water Simulation
    if (!this.sleepState) {
      this.stepPlayerPhysics(dt);
    }
    this.stepBoats(dt);

    // 2. World Streaming + Simulation (gravity blocks, grass spread, leaf decay)
    const effectiveRenderDist = this.isSoftwareGl ? Math.min(this.settings.renderDistance, 2) : this.settings.renderDistance;
    this.world.updateStreaming(this.playerPos.x, this.playerPos.z, effectiveRenderDist, dt);
    this.syncGeneratedChests();

    // Update animated 3D player character rig (F5 3rd-person views)
    this.stepPlayerCharacterRig(dt);

    // Emit dust puffs & soft landing thud when falling Sand/Gravel blocks land
    const landedBlocks = this.world.consumeLandedBlocks();
    for (const landed of landedBlocks) {
      const bDef = BLOCKS[landed.blockId];
      if (!bDef) continue;
      const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? _colSandDefault;
      this.particles.spawnBurst(landed.x, landed.y + 0.12, landed.z, tileAvg, 7, 2.1, 0.12, 0.45);
      _tmpVecA.set(landed.x, landed.y, landed.z);
      this.audio.playBlockHit(bDef.materialClass, 0.65, _tmpVecA);
    }

    // 3. Weather + Lightning + Hydro-Acoustics
    this.weather.update(
      dt,
      this.playerPos,
      this.world,
      this.particles,
      this.audio,
      (shake) => {
        if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, shake);
      },
      this.camera.position,
      this.camera.quaternion
    );
    this.audio.updateListener(this.playerPos, this.yaw);
    this.audio.updateWeatherAmbience(
      this.weather.blended.windSpeed,
      this.weather.effectivePrecipType === 'rain' ? this.weather.blended.precipIntensity : 0,
      this.weather.effectivePrecipType === 'hail' ? this.weather.blended.precipIntensity : 0,
      this.eyesUnderwater
    );
    const swimSpeedRatio = Math.hypot(this.playerVel.x, this.playerVel.y, this.playerVel.z) / WALK_SPEED;
    this.audio.updateWaterAmbience(this.eyesUnderwater, this.inWater, swimSpeedRatio);

    // 3b. Dynamic Biome & Ecology Ambience (Forest birds, ocean surf, desert wind, night crickets)
    this.ambienceSampleTimer -= dt;
    if (this.ambienceSampleTimer <= 0) {
      this.ambienceSampleTimer = 0.35;
      const metrics = computeLocalEnvironmentMetrics({
        playerX: this.playerPos.x,
        playerY: this.playerPos.y,
        playerZ: this.playerPos.z,
        inWater: this.inWater,
        sampleBlock: (wx, wy, wz) => this.world.getBlock(wx, wy, wz),
        sampleSurfaceY: (wx, wz) => this.world.getSurfaceY(wx, wz),
      });
      this.localTreeDensity = metrics.treeDensity;
      this.localWaterProximity = metrics.waterProximity;
      this.localNearbyOcean = Math.max(
        getOceanBlend(this.playerPos.x + 14, this.playerPos.z, this.seed),
        getOceanBlend(this.playerPos.x - 14, this.playerPos.z, this.seed),
        getOceanBlend(this.playerPos.x, this.playerPos.z + 14, this.seed),
        getOceanBlend(this.playerPos.x, this.playerPos.z - 14, this.seed)
      );
    }
    const biomeBlend = getBiomeBlend(this.playerPos.x, this.playerPos.z, this.seed);
    const oceanBlend = computeEffectiveOceanBlend(
      getOceanBlend(this.playerPos.x, this.playerPos.z, this.seed),
      [this.localNearbyOcean]
    );
    const ambienceMix = computeAmbienceMix({
      biomeBlend,
      oceanBlend,
      treeDensity: this.localTreeDensity,
      waterProximity: this.localWaterProximity,
      sunElev,
      windSpeed: this.weather.blended.windSpeed,
      precipType: this.weather.effectivePrecipType,
      precipIntensity: this.weather.blended.precipIntensity,
      eyesUnderwater: this.eyesUnderwater,
      active: true,
    });
    this.audio.updateBiomeAmbience(dt, ambienceMix);
    this.audio.updateBackgroundMusic(dt, {
      active: true,
      sunElev,
      biomeBlend,
      oceanBlend,
      eyesUnderwater: this.eyesUnderwater,
    });

    // 4. Particles, AI & Projectiles
    this.particles.update(dt, this.camera, this.world);
    this.getAimOriginAndDir(_tmpVecC, _lookDir);
    this.aiManager.update(
      dt,
      this.playerPos,
      _lookDir,
      this.health,
      this.hunger,
      sunElev,
      this.gameMode === 'creative',
      this.renderScale,
      (itemId) => createItemModel(itemId, this.atlas),
      (dmg, sourcePos) => this.damagePlayer(dmg, sourcePos, 'melee'),
      this.ridingBoatId !== null,
      (origin, dir, speed, damage, agentId) => {
        this.projectiles.spawnArrow({
          origin,
          direction: dir,
          speed,
          damage,
          crit: false,
          owner: 'skeleton',
          ownerAgentId: agentId,
          pickupable: false,
        });
      },
      this.slots[this.hotbarIndex]?.itemId ?? null
    );

    this.projectiles.update(dt, {
      world: this.world,
      aiManager: this.aiManager,
      playerPos: this.playerPos,
      playerRadius: PLAYER_RADIUS,
      playerHeight: PLAYER_HEIGHT,
      isCreative: this.gameMode === 'creative',
      particles: this.particles,
      audio: this.audio,
      onHitPlayer: (dmg, sourcePos) => this.damagePlayer(dmg, sourcePos, 'arrow'),
      onPickupArrow: () => {
        if (this.gameMode === 'creative') return true;
        const added = addItemToInventory(this.slots, 'arrow', 1);
        if (added.remaining === 0) {
          this.slots = added.slots;
          this.syncHeldItemModel();
          this.emitInventorySignal();
          this.unlockRecipesForItems(['arrow']);
          return true;
        }
        return false;
      },
    });

    // 5. Magnetic Dropped Item Pickup
    this.collectNearbyItems(dt);

    // 6. Raycast Target, Mining, Placing, Eating & Held Hand Animation
    this.stepInteractionAndHand(dt, _lookDir);

    // 6a. Popped Blocks (e.g. torches whose support block was mined or washed away by water)
    this.processPoppedBlocks();

    // 6b. Furnaces (Background smelting, voxel block-light sync, embers & active UI sync)
    this.stepFurnaces(dt);

    // 6c. Torches (Handheld torch glow & placed torch ember/smoke particles; world lighting uses voxel flood-fill)
    this.stepTorches(dt);

    // 7. Survival Vitals (Hunger drain, HP regen/starvation, Cactus contact & Underwater Drowning)
    if (this.gameMode === 'survival') {
      this.cactusDamageCooldown = Math.max(0, this.cactusDamageCooldown - dt);
      if (this.ridingBoatId === null && this.cactusDamageCooldown <= 0 && this.playState === 'playing') {
        const hitCactus = findTouchingCactus(
          this.playerPos.x,
          this.playerPos.y,
          this.playerPos.z,
          PLAYER_RADIUS,
          PLAYER_HEIGHT,
          (wx, wy, wz) => this.world.getBlock(wx, wy, wz)
        );
        if (hitCactus) {
          this.cactusDamageCooldown = CACTUS_DAMAGE_COOLDOWN_SEC;
          _tmpVecA.set(hitCactus.wx + 0.5, hitCactus.wy + 0.5, hitCactus.wz + 0.5);
          this.damagePlayer(CACTUS_CONTACT_DAMAGE, _tmpVecA, 'cactus');
          if (this.playState !== 'playing') return;
        }
      }

      const vitals = stepSurvivalVitals({
        health: this.health,
        hunger: this.hunger,
        saturation: this.hungerSaturation,
        sprinting: this.sprinting,
        jumping: !this.onGround && !this.flying && !this.inWater,
        dt,
      });
      this.health = vitals.health;
      this.hunger = vitals.hunger;
      this.hungerSaturation = vitals.saturation;

      const drown = stepDrowningVitals({
        air: this.air,
        drownTimer: this.drownTimer,
        health: this.health,
        eyesUnderwater: this.eyesUnderwater,
        isCreative: false,
        dt,
      });
      this.air = drown.air;
      this.drownTimer = drown.drownTimer;
      this.health = drown.health;

      if (drown.drownedHit && this.playState === 'playing') {
        this.damagePulse = 1.0;
        if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, 0.48);
        this.audio.playDrownTick();
        // Spawn frantic escaping bubbles in front of player face
        for (let i = 0; i < 6; i++) {
          this.particles.spawn(
            this.camera.position.x + _lookDir.x * 0.45 + (Math.random() - 0.5) * 0.4,
            this.camera.position.y - 0.12 + (Math.random() - 0.5) * 0.15,
            this.camera.position.z + _lookDir.z * 0.45 + (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 0.5,
            1.4 + Math.random() * 0.9,
            (Math.random() - 0.5) * 0.5,
            _colBubble,
            0.09,
            0.65,
            -0.18
          );
        }
        if (this.health <= 0) {
          this.onDeath('drowning');
          return;
        }
      } else if (this.health <= 0 && this.playState === 'playing') {
        this.onDeath('generic');
      }
    } else {
      this.air = MAX_AIR;
      this.drownTimer = 0;
      this.cactusDamageCooldown = 0;
    }
  }

  private stepPlayerPhysics(dt: number): void {
    // Boat riding overrides foot physics until Shift dismount
    if (this.ridingBoatId !== null) {
      const boat = this.boats.find((b) => b.id === this.ridingBoatId) ?? null;
      if (!boat) {
        this.ridingBoatId = null;
      } else {
        const dismount = this.isActionHeld('sneak') || this.isActionHeld('jump');
        if (dismount) {
          this.ridingBoatId = null;
          this.playerPos.set(boat.pos.x, WATER_LEVEL + 1.38, boat.pos.z);
          this.playerVel.set(boat.physics.velX * 0.4, 3.2, boat.physics.velZ * 0.4);
          this.fallPeakY = this.playerPos.y;
          this.onGround = false;
          this.audio.playWaterSplash(0.35, this.playerPos, true);
          return;
        }
        // Boat handles movement inside stepBoats; keep vitals dry and clear
        this.inWater = false;
        this.eyesUnderwater = false;
        this.wasInWater = false;
        this.wasEyesUnderwater = false;
        this.onGround = true;
        this.fallPeakY = this.playerPos.y;
        return;
      }
    }

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let mx = 0;
    let mz = 0;
    const movingForward = this.isActionHeld('moveForward');
    if (movingForward) { mx += forwardX; mz += forwardZ; }
    if (this.isActionHeld('moveBackward')) { mx -= forwardX; mz -= forwardZ; }
    if (this.isActionHeld('moveRight')) { mx += rightX; mz += rightZ; }
    if (this.isActionHeld('moveLeft')) { mx -= rightX; mz -= rightZ; }

    const moveLen = Math.hypot(mx, mz);
    if (moveLen > 0) {
      mx /= moveLen;
      mz /= moveLen;
    }

    const feetInWater = this.world.isWater(this.playerPos.x, this.playerPos.y + 0.15, this.playerPos.z);
    const waistInWater = this.world.isWater(this.playerPos.x, this.playerPos.y + 0.72, this.playerPos.z);
    const inWater = feetInWater || waistInWater;
    const onLadder =
      !this.flying &&
      (this.world.getBlock(this.playerPos.x, this.playerPos.y + 0.12, this.playerPos.z) === BLOCK_IDS.LADDER ||
        this.world.getBlock(this.playerPos.x, this.playerPos.y + 0.95, this.playerPos.z) === BLOCK_IDS.LADDER);
    const sneaking = !this.flying && this.isActionHeld('sneak');

    const wantSprint =
      (this.isActionHeld('sprint') || this.doubleTapSprinting) &&
      movingForward &&
      !sneaking &&
      moveLen > 0 &&
      canSprintWithHunger(this.hunger, this.gameMode === 'creative');
    this.sprinting = wantSprint && !this.isEatingActive && !this.isDrawingBow && !this.isBlockingShield && !onLadder;
    if (!wantSprint) {
      this.doubleTapSprinting = false;
    }
    if (this.sprinting) {
      this.playerProfile.sprintingSeconds += dt;
    }
    const eyeHeightOffset = sneaking && !inWater ? PLAYER_EYE_HEIGHT - 0.18 : PLAYER_EYE_HEIGHT;
    const eyeWorldY = this.playerPos.y + eyeHeightOffset;
    const eyeFracY = eyeWorldY - Math.floor(eyeWorldY);
    const eyesInWaterBlock = this.world.isWater(this.playerPos.x, eyeWorldY, this.playerPos.z);
    const eyesUnderwater =
      eyesInWaterBlock &&
      (eyeFracY < 0.88 || this.world.isWater(this.playerPos.x, eyeWorldY + 1, this.playerPos.z));

    this.inWater = inWater;
    this.eyesUnderwater = eyesUnderwater;

    // Water splash & submersion audio + surface spray
    if (inWater && !this.wasInWater) {
      const entrySpeed = Math.abs(this.playerVel.y);
      const splashAmp = THREE.MathUtils.clamp(0.48 + entrySpeed * 0.085, 0.42, 1.25);
      this.audio.playWaterSplash(splashAmp, this.playerPos, false);
      this.particles.spawnBurst(
        this.playerPos.x,
        WATER_LEVEL + 0.9,
        this.playerPos.z,
        _colSplash,
        entrySpeed > 4 ? 14 : 7,
        2.5,
        0.11,
        0.8
      );
    } else if (!inWater && this.wasInWater) {
      this.audio.playWaterSplash(0.45, this.playerPos, true);
    }

    if (eyesUnderwater && !this.wasEyesUnderwater) {
      // Submerged plunge bubble burst
      this.audio.playSwimStroke(true, 1.0);
      this.audio.playUnderwaterBubble();
      for (let i = 0; i < 6; i++) {
        this.particles.spawn(
          this.playerPos.x + (Math.random() - 0.5) * 0.6,
          eyeWorldY + (Math.random() - 0.5) * 0.3,
          this.playerPos.z + (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 0.6,
          1.1 + Math.random() * 0.7,
          (Math.random() - 0.5) * 0.6,
          _colBubble,
          0.085,
          0.7,
          -0.16
        );
      }
    } else if (!eyesUnderwater && this.wasEyesUnderwater) {
      // Surfacing gasp splash
      this.audio.playWaterSplash(0.38, this.playerPos, true);
    }
    this.wasInWater = inWater;
    this.wasEyesUnderwater = eyesUnderwater;

    // Dynamic FOV sprint kick + underwater refraction zoom + bow draw aim zoom
    const bowZoom = this.isDrawingBow ? this.bowDrawProgress * 8.0 : 0;
    const targetFov = this.settings.fov + (this.sprinting ? 4.5 : 0) - (eyesUnderwater ? 4.0 : 0) - bowZoom;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 10));
      this.camera.updateProjectionMatrix();
    }
    if (this.isEatingActive || this.isDrawingBow || this.isBlockingShield) {
      this.sprinting = false;
    }
    let speed = this.flying
      ? (this.sprinting ? FLY_SPEED * 1.45 : FLY_SPEED)
      : this.sprinting
      ? SPRINT_SPEED
      : sneaking
      ? WALK_SPEED * 0.55
      : WALK_SPEED;
    if (inWater && !this.flying) {
      speed *= waistInWater ? 0.65 : 0.8;
    }
    if (onLadder) {
      speed *= 0.68;
    }
    if (this.isEatingActive && !this.flying) {
      speed *= 0.52;
    } else if (this.isDrawingBow && !this.flying) {
      speed *= 0.62;
    } else if (this.isBlockingShield && !this.flying) {
      speed *= 0.55;
    }

    this.playerVel.x = THREE.MathUtils.lerp(
      this.playerVel.x,
      mx * speed,
      Math.min(1, dt * (this.onGround || this.flying ? 14 : inWater ? 8 : 6))
    );
    this.playerVel.z = THREE.MathUtils.lerp(
      this.playerVel.z,
      mz * speed,
      Math.min(1, dt * (this.onGround || this.flying ? 14 : inWater ? 8 : 6))
    );

    if (this.flying) {
      let vy = 0;
      if (this.isActionHeld('jump')) vy += FLY_SPEED * 0.75;
      if (this.isActionHeld('sneak')) vy -= FLY_SPEED * 0.75;
      this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, vy, Math.min(1, dt * 10));
      this.fallPeakY = this.playerPos.y;
    } else if (onLadder) {
      this.fallPeakY = this.playerPos.y;
      const climbingUp = this.isActionHeld('jump') || movingForward;
      this.playerVel.y = stepLadderClimbVelocity({
        climbingUp,
        holdingSneak: sneaking,
        currentVy: this.playerVel.y,
        dt,
      });
      this.ladderClimbDist += Math.abs(this.playerVel.y) * dt;
      if (this.ladderClimbDist >= 0.9) {
        this.ladderClimbDist = 0;
        this.audio.playFootstep('wood', 0);
      }
    } else if (inWater) {
      // Smooth swimming & buoyancy physics
      this.fallPeakY = this.playerPos.y;
      if (this.isActionHeld('jump')) {
        const swimUp = this.world.isWater(this.playerPos.x, this.playerPos.y + 0.9, this.playerPos.z) ? 4.4 : 6.2;
        this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, swimUp, Math.min(1, dt * 10));
      } else if (sneaking) {
        this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, -3.8, Math.min(1, dt * 8));
      } else {
        // Gentle water damping + slight buoyancy float near surface
        const targetVy = waistInWater ? 0.6 : -1.8;
        this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, targetVy, Math.min(1, dt * 5.5));
      }
    } else {
      if (this.isActionHeld('jump') && this.onGround) {
        this.playerVel.y = JUMP_VELOCITY;
        this.onGround = false;
        this.aiManager.emitSound(this.playerPos, 'jump', 0.8);
      }
      this.playerVel.y -= GRAVITY * dt;
    }

    // Axis-separated AABB vs Voxel solid collision (with smooth fractional auto-step up to 0.54m for snow layers
    // and automatic edge-guard while sneaking so players never walk off ledges/bridges).
    const canStep = this.onGround && !this.flying && !inWater;
    const sneakEdgeGuard = sneaking && canStep;
    const sampleTop = (bx: number, by: number, bz: number) => this.world.sampleSolidTopY(bx, by, bz);
    const stepOffsets = [0.14, 0.28, 0.42, 0.54];

    const nxRaw = this.playerPos.x + this.playerVel.x * dt;
    let nx = nxRaw;
    let edgeBlockedX = false;
    if (sneakEdgeGuard && nxRaw !== this.playerPos.x) {
      const guarded = resolveSneakAxisMove({
        curX: this.playerPos.x,
        curY: this.playerPos.y,
        curZ: this.playerPos.z,
        targetX: nxRaw,
        targetZ: this.playerPos.z,
        radius: PLAYER_RADIUS,
        sampleSolidTopY: sampleTop,
      });
      nx = guarded.x;
      edgeBlockedX = guarded.blocked;
    }

    if (!this.collidesAt(nx, this.playerPos.y, this.playerPos.z)) {
      this.playerPos.x = nx;
      if (edgeBlockedX) this.playerVel.x = 0;
    } else if (canStep) {
      let stepped = false;
      for (const s of stepOffsets) {
        if (
          !this.collidesAt(nx, this.playerPos.y + s, this.playerPos.z) &&
          (!sneakEdgeGuard ||
            hasSneakGroundSupport(nx, this.playerPos.y + s, this.playerPos.z, PLAYER_RADIUS, sampleTop))
        ) {
          this.playerPos.x = nx;
          this.playerPos.y += s;
          stepped = true;
          break;
        }
      }
      if (!stepped || edgeBlockedX) this.playerVel.x = 0;
    } else {
      this.playerVel.x = 0;
    }

    const nzRaw = this.playerPos.z + this.playerVel.z * dt;
    let nz = nzRaw;
    let edgeBlockedZ = false;
    if (sneakEdgeGuard && nzRaw !== this.playerPos.z) {
      const guarded = resolveSneakAxisMove({
        curX: this.playerPos.x,
        curY: this.playerPos.y,
        curZ: this.playerPos.z,
        targetX: this.playerPos.x,
        targetZ: nzRaw,
        radius: PLAYER_RADIUS,
        sampleSolidTopY: sampleTop,
      });
      nz = guarded.z;
      edgeBlockedZ = guarded.blocked;
    }

    if (!this.collidesAt(this.playerPos.x, this.playerPos.y, nz)) {
      this.playerPos.z = nz;
      if (edgeBlockedZ) this.playerVel.z = 0;
    } else if (canStep) {
      let stepped = false;
      for (const s of stepOffsets) {
        if (
          !this.collidesAt(this.playerPos.x, this.playerPos.y + s, nz) &&
          (!sneakEdgeGuard ||
            hasSneakGroundSupport(this.playerPos.x, this.playerPos.y + s, nz, PLAYER_RADIUS, sampleTop))
        ) {
          this.playerPos.z = nz;
          this.playerPos.y += s;
          stepped = true;
          break;
        }
      }
      if (!stepped || edgeBlockedZ) this.playerVel.z = 0;
    } else {
      this.playerVel.z = 0;
    }

    const ny = this.playerPos.y + this.playerVel.y * dt;
    if (!this.collidesAt(this.playerPos.x, ny, this.playerPos.z)) {
      this.playerPos.y = ny;
      this.onGround = false;
      if (this.playerPos.y > this.fallPeakY) this.fallPeakY = this.playerPos.y;
    } else {
      if (this.playerVel.y < 0) {
        const fallDist = this.fallPeakY - this.playerPos.y;
        if (this.gameMode === 'survival' && !this.flying && !inWater && fallDist > 3.5) {
          const dmg = Math.floor(fallDist - 3.0);
          if (dmg > 0) this.damagePlayer(dmg, this.playerPos);
        }
        this.onGround = true;
        this.fallPeakY = this.playerPos.y;
      }
      this.playerVel.y = 0;
    }

    if (this.playerPos.y < 1.2) {
      this.playerPos.y = this.world.getSurfaceY(this.playerPos.x, this.playerPos.z);
      this.playerVel.y = 0;
    }

    // Footstep / Swimming Cadence, Bubbles & AI Noise Emission
    const horizDist = Math.hypot(this.playerVel.x, this.playerVel.z) * dt;
    const totalWaterTravel = Math.hypot(this.playerVel.x, this.playerVel.y * 0.65, this.playerVel.z) * dt;
    if (inWater && !this.flying) {
      const isDeepSwim = waistInWater || eyesUnderwater || !this.onGround;
      if (isDeepSwim) {
        if (totalWaterTravel > 0.002) {
          this.swimStrokeDist += totalWaterTravel;
          const strokeStride = eyesUnderwater ? 1.85 : 1.55;
          if (this.swimStrokeDist >= strokeStride) {
            this.swimStrokeDist = 0;
            const speedRatio = Math.hypot(this.playerVel.x, this.playerVel.y, this.playerVel.z) / WALK_SPEED;
            this.audio.playSwimStroke(eyesUnderwater, speedRatio);
            this.aiManager.emitSound(this.playerPos, 'step', eyesUnderwater ? 0.35 : 0.7);
            if (!eyesUnderwater) {
              this.particles.spawnBurst(
                this.playerPos.x,
                WATER_LEVEL + 0.9,
                this.playerPos.z,
                _colSplash,
                3,
                1.4,
                0.08,
                0.7
              );
            }
          }
        }
      } else if (this.onGround && horizDist > 0.001) {
        // Shallow ankle-deep wading slosh
        this.footstepDist += horizDist;
        if (this.footstepDist >= 1.65) {
          this.footstepDist = 0;
          this.audio.playFootstep('water', 1.0);
          this.aiManager.emitSound(this.playerPos, 'step', 0.75);
        }
      }

      if (eyesUnderwater) {
        this.bubbleTimer -= dt;
        if (this.bubbleTimer <= 0) {
          this.bubbleTimer = 0.75 + Math.random() * 0.9;
          this.audio.playUnderwaterBubble();
          _lookDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
          this.particles.spawn(
            this.playerPos.x + _lookDir.x * 0.35 + (Math.random() - 0.5) * 0.35,
            eyeWorldY - 0.08,
            this.playerPos.z + _lookDir.z * 0.35 + (Math.random() - 0.5) * 0.35,
            (Math.random() - 0.5) * 0.3,
            1.15 + Math.random() * 0.5,
            (Math.random() - 0.5) * 0.3,
            _colBubble,
            0.075,
            0.75,
            -0.14
          );
        }
      }
    } else if (this.onGround && horizDist > 0.001) {
      this.footstepDist += horizDist;
      const stepStride = this.sprinting ? 1.75 : 2.1;
      if (this.footstepDist >= stepStride) {
        this.footstepDist = 0;
        const underId = this.world.getBlock(
          Math.floor(this.playerPos.x),
          Math.floor(this.playerPos.y - 0.1),
          Math.floor(this.playerPos.z)
        );
        const mClass = BLOCKS[underId]?.materialClass ?? 'grass';
        this.audio.playFootstep(mClass, this.weather.wetness);
        this.aiManager.emitSound(this.playerPos, this.sprinting ? 'sprint' : 'step', this.sprinting ? 1.0 : 0.6);
      }
    }

    // Update Camera Transform + Walk Bob + Shake (1st / 3rd person back / 3rd person front)
    const eyeY = eyeWorldY;
    const speedNow = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (this.onGround && speedNow > 0.25) {
      this.walkBobPhase += speedNow * dt * 2.1;
    }
    const bobY =
      this.cameraMode === 0 && this.onGround
        ? Math.sin(this.walkBobPhase * 2) * 0.032 * Math.min(1, speedNow / WALK_SPEED)
        : 0;
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.4);
    const shakeX = (Math.random() - 0.5) * this.cameraShake * 0.14;
    const shakeY = (Math.random() - 0.5) * this.cameraShake * 0.14;

    this.applyPlayerCamera(this.playerPos.x + shakeX, eyeY + bobY + shakeY, this.playerPos.z, 0, false);
  }

  private getAimOriginAndDir(outOrigin: THREE.Vector3, outDir: THREE.Vector3): void {
    if (this.ridingBoatId !== null) {
      const boat = this.boats.find((b) => b.id === this.ridingBoatId);
      if (boat) {
        const seatBack = 0.22;
        outOrigin.set(
          boat.pos.x + Math.sin(boat.physics.yaw) * seatBack,
          boat.pos.y + 1.16,
          boat.pos.z + Math.cos(boat.physics.yaw) * seatBack
        );
      } else {
        outOrigin.set(this.playerPos.x, this.playerPos.y + PLAYER_EYE_HEIGHT, this.playerPos.z);
      }
    } else {
      const sneaking = !this.flying && !this.inWater && this.isActionHeld('sneak');
      const eyeOff = sneaking ? PLAYER_EYE_HEIGHT - 0.18 : PLAYER_EYE_HEIGHT;
      outOrigin.set(this.playerPos.x, this.playerPos.y + eyeOff, this.playerPos.z);
    }
    _tmpEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    outDir.set(0, 0, -1).applyEuler(_tmpEuler).normalize();
  }

  private applyPlayerCamera(
    eyeX: number,
    eyeY: number,
    eyeZ: number,
    boatRollAngle: number,
    ridingBoat: boolean
  ): void {
    if (this.cameraMode === 0) {
      this.camera.position.set(eyeX, eyeY, eyeZ);
      _tmpEuler.set(
        ridingBoat ? this.pitch : this.pitch,
        this.yaw,
        ridingBoat ? boatRollAngle * 0.28 : 0,
        'YXZ'
      );
      this.camera.quaternion.setFromEuler(_tmpEuler);
      return;
    }

    // 3rd-person spring-arm camera (mode 1 = over-shoulder behind player, mode 2 = full-body front portrait)
    _tmpEuler.set(this.pitch * 0.72, this.yaw, 0, 'YXZ');
    const viewDir = _tmpVecB.set(0, 0, -1).applyEuler(_tmpEuler).normalize();
    if (this.cameraMode === 1) {
      const pivot = _tmpVecA.set(
        eyeX + Math.cos(this.yaw) * 0.44,
        eyeY - 0.05,
        eyeZ - Math.sin(this.yaw) * 0.44
      );
      const desiredDist = 4.05;
      const armDir = _tmpVecC
        .copy(viewDir)
        .negate()
        .setY(-viewDir.y * 0.82 + 0.25)
        .normalize();
      const hit = this.world.raycast(pivot, armDir, desiredDist);
      const actualDist = hit ? Math.max(0.85, hit.distance - 0.35) : desiredDist;
      this.camera.position.copy(pivot).addScaledVector(armDir, actualDist);
      _tmpEuler.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(_tmpEuler);
    } else {
      const pivot = _tmpVecA.set(eyeX, eyeY - 0.48, eyeZ);
      const desiredDist = 3.9;
      const armDir = _tmpVecC
        .copy(viewDir)
        .setY(viewDir.y * 0.55 + 0.14)
        .normalize();
      const hit = this.world.raycast(pivot, armDir, desiredDist);
      const actualDist = hit ? Math.max(0.85, hit.distance - 0.35) : desiredDist;
      this.camera.position.copy(pivot).addScaledVector(armDir, actualDist);
      this.camera.lookAt(pivot.x, pivot.y + 0.08, pivot.z);
    }
  }

  private stepPlayerCharacterRig(dt: number): void {
    const rig = this.playerRig;
    if (!rig) return;

    const ridingBoat = this.ridingBoatId !== null ? this.boats.find((b) => b.id === this.ridingBoatId) ?? null : null;
    const sneaking = !ridingBoat && !this.flying && !this.inWater && this.isActionHeld('sneak');
    const swimming = !ridingBoat && this.inWater && !this.onGround && !this.flying;

    this.sneakBlend = THREE.MathUtils.lerp(this.sneakBlend, sneaking ? 1 : 0, Math.min(1, dt * 12));
    this.swimTiltBlend = THREE.MathUtils.lerp(this.swimTiltBlend, swimming ? 1 : 0, Math.min(1, dt * 8));

    const speed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const totalSpeed = Math.hypot(this.playerVel.x, this.playerVel.y, this.playerVel.z);
    if (swimming) {
      this.swimAnimPhase += dt * (4.0 + Math.min(2.2, totalSpeed * 0.85));
    }

    // Brief damage tint on skin & tunic (reset cleanly once pulse subsides)
    const lib = getSharedMaterialLib();
    const flashAmt = Math.max(0, this.damagePulse);
    if (flashAmt > 0.05) {
      lib.playerSkin.emissive.setRGB(flashAmt * 0.65, 0.02, 0.02);
      lib.playerSleeve.emissive.setRGB(flashAmt * 0.55, 0.02, 0.02);
    } else {
      lib.playerSkin.emissive.setRGB(0, 0, 0);
      lib.playerSleeve.emissive.setRGB(0, 0, 0);
    }

    if (this.cameraMode === 0) return;

    if (ridingBoat) {
      rig.root.position.set(ridingBoat.pos.x, ridingBoat.pos.y + 0.14, ridingBoat.pos.z);
      rig.root.rotation.set(ridingBoat.physics.pitchAngle, ridingBoat.physics.yaw, ridingBoat.physics.rollAngle);
      rig.bodyPivot.position.set(0, -0.34, 0.14);
      rig.bodyPivot.rotation.set(-0.08, 0, 0);

      // Seated legs tucked forward (-Z, toward bow floorboards)
      rig.leftLeg.rotation.set(1.26, 0.08, 0);
      rig.rightLeg.rotation.set(1.26, -0.08, 0);

      // Synchronized rowing arms reaching forward (-Z, toward oars)
      const rowEffort = Math.min(1, Math.max(Math.abs(ridingBoat.physics.driveImpulse), Math.abs(ridingBoat.physics.steerImpulse)));
      const phase = ridingBoat.physics.rowPhase;
      const pullAngle = rowEffort > 0.08 ? Math.sin(phase) * 0.46 * rowEffort : 0;
      const liftAngle = rowEffort > 0.08 ? Math.cos(phase) * 0.16 * rowEffort : 0;
      rig.leftArm.rotation.set(0.85 + pullAngle, 0.15, -0.18 - liftAngle);
      rig.rightArm.rotation.set(0.85 + pullAngle, -0.15, 0.18 + liftAngle);

      // Head looks toward current aim yaw relative to boat heading
      const relYaw = ((this.yaw - ridingBoat.physics.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      rig.headPivot.rotation.set(this.pitch * 0.65, clamp(relYaw, -1.05, 1.05), 0);
      return;
    }

    rig.root.position.copy(this.playerPos);
    rig.root.rotation.set(0, this.yaw, 0);

    // Swimming / Walking / Sneaking / Jumping posture
    const moveFactor = Math.min(1, speed / WALK_SPEED);
    const airborne = !this.onGround && !this.inWater && !this.flying;
    const stride = this.walkBobPhase * 1.15;

    const crouchY = -this.sneakBlend * 0.18 + this.swimTiltBlend * 0.52;
    const forwardLean =
      (this.sprinting ? 0.14 * moveFactor : 0.04 * moveFactor) +
      this.sneakBlend * 0.28 +
      this.swimTiltBlend * 1.24;
    rig.bodyPivot.position.set(0, crouchY, 0);
    rig.bodyPivot.rotation.set(-forwardLean, 0, 0);

    let lLegX = Math.sin(stride) * 0.72 * moveFactor;
    let rLegX = -Math.sin(stride) * 0.72 * moveFactor;
    let lArmX = -Math.sin(stride) * 0.64 * moveFactor;
    let rArmX = Math.sin(stride) * 0.64 * moveFactor;
    let lArmZ = -0.05 - Math.sin(this.simTime * 2.1) * 0.025;
    let rArmZ = 0.05 + Math.sin(this.simTime * 2.1) * 0.025;

    if (swimming) {
      // Freestyle crawl stroke & flutter kick when diving or treading water
      lLegX = Math.sin(this.swimAnimPhase * 1.6) * 0.55;
      rLegX = -Math.sin(this.swimAnimPhase * 1.6) * 0.55;
      lArmX = -0.65 + Math.cos(this.swimAnimPhase) * 0.85;
      rArmX = -0.65 - Math.cos(this.swimAnimPhase) * 0.85;
      lArmZ = -0.35 - Math.max(0, Math.sin(this.swimAnimPhase)) * 0.45;
      rArmZ = 0.35 + Math.max(0, -Math.sin(this.swimAnimPhase)) * 0.45;
    } else if (airborne) {
      lLegX = 0.34;
      rLegX = -0.32;
      lArmX = -0.42;
      rArmX = 0.28;
      lArmZ = -0.22;
      rArmZ = 0.22;
    } else if (this.sneakBlend > 0.1) {
      lLegX = THREE.MathUtils.lerp(lLegX, 0.24, this.sneakBlend * 0.6);
      rLegX = THREE.MathUtils.lerp(rLegX, -0.24, this.sneakBlend * 0.6);
    }

    // Active mining / melee chop / continuous eat overlay on right arm
    const clickSwing = this.swingTimer > 0 ? Math.sin((this.swingTimer / 0.26) * Math.PI) : 0;
    const mineChop = this.isMiningActive ? 0.5 - 0.5 * Math.cos(this.miningSwingPhase) : 0;
    const swing = Math.max(clickSwing, mineChop);
    const eatChew = this.isEatingActive
      ? 0.5 + 0.5 * Math.sin(this.simTime * 20.0)
      : this.eatAnimTimer > 0
      ? 0.5 + 0.5 * Math.sin((this.eatAnimTimer / 0.24) * Math.PI * 2)
      : 0;
    const eatProgressRaise = this.isEatingActive ? Math.min(1, this.eatProgress * 3.0) : 1;
    const eatAmt = eatChew * eatProgressRaise;

    if (this.isDrawingBow) {
      rArmX = -1.45 + this.pitch * 0.65;
      rArmZ = -0.06;
      lArmX = -1.35 + this.pitch * 0.55;
      lArmZ = 0.25 + this.bowDrawProgress * 0.2;
    } else if (this.shieldRaiseBlend > 0.05) {
      const sb = this.shieldRaiseBlend;
      rArmX = THREE.MathUtils.lerp(rArmX, -1.18 + this.pitch * 0.35 + this.shieldImpactPulse * 0.22, sb);
      rArmZ = THREE.MathUtils.lerp(rArmZ, -0.42, sb);
    } else if (swing > 0.02) {
      rArmX = -0.95 - swing * 0.92;
      rArmZ = 0.14 + swing * 0.22;
    } else if (this.isEatingActive || eatAmt > 0.05) {
      rArmX = -1.18 - eatAmt * 0.28;
      rArmZ = -0.32;
    }

    rig.leftLeg.rotation.set(lLegX, 0, 0);
    rig.rightLeg.rotation.set(rLegX, 0, 0);
    rig.leftArm.rotation.set(lArmX, 0, lArmZ);
    rig.rightArm.rotation.set(rArmX, 0, rArmZ);

    // Keep head looking smoothly along camera pitch even during crouch/swim tilt + gentle chew nod
    const eatHeadNod = this.isEatingActive ? Math.sin(this.simTime * 20.0) * 0.065 : 0;
    rig.headPivot.rotation.set(this.pitch * 0.85 + forwardLean * 0.72 + eatHeadNod, 0, 0);
  }

  private boatCollidesAt(x: number, y: number, z: number): boolean {
    const r = 0.68;
    const baseY = Math.floor(y + 0.15);
    for (const [ox, oz] of [
      [-r, -r],
      [r, -r],
      [-r, r],
      [r, r],
      [0, 0],
    ]) {
      if (this.world.isSolid(x + ox, baseY, z + oz) || this.world.isSolid(x + ox, baseY + 1, z + oz)) {
        return true;
      }
    }
    return false;
  }

  private stepBoats(dt: number): void {
    for (const boat of this.boats) {
      const isRidden = this.ridingBoatId === boat.id;
      const inWater = this.world.isWater(boat.pos.x, WATER_LEVEL, boat.pos.z);

      let fwd = 0;
      let turn = 0;
      if (isRidden) {
        if (this.isActionHeld('moveForward')) fwd += 1;
        if (this.isActionHeld('moveBackward')) fwd -= 1;
        if (this.isActionHeld('moveLeft')) turn += 1;
        if (this.isActionHeld('moveRight')) turn -= 1;
      }

      const physRes = stepBoatPhysics(boat.physics, {
        fwd,
        turn,
        inWater,
        simTime: this.simTime,
        boatId: boat.id,
        dt,
      });
      boat.physics = physRes.state;

      if (isRidden) {
        this.yaw += physRes.yawDelta;
        boat.wakeDist += physRes.speed * dt;
        if (physRes.strokeTriggered) {
          this.audio.playSwimStroke(false, 0.72);
          const cosY = Math.cos(boat.physics.yaw);
          const sinY = Math.sin(boat.physics.yaw);
          if (Math.abs(physRes.leftOarActive) > 0.25) {
            const ox = boat.pos.x - cosY * 1.15;
            const oz = boat.pos.z + sinY * 1.15;
            this.particles.spawnBurst(ox, WATER_LEVEL + 0.9, oz, _colSplash, 4, 1.4, 0.08, 0.6);
          }
          if (Math.abs(physRes.rightOarActive) > 0.25) {
            const ox = boat.pos.x + cosY * 1.15;
            const oz = boat.pos.z - sinY * 1.15;
            this.particles.spawnBurst(ox, WATER_LEVEL + 0.9, oz, _colSplash, 4, 1.4, 0.08, 0.6);
          }
        }
        if (inWater && boat.wakeDist >= 2.0) {
          boat.wakeDist = 0;
          const sternX = boat.pos.x + Math.sin(boat.physics.yaw) * 1.05;
          const sternZ = boat.pos.z + Math.cos(boat.physics.yaw) * 1.05;
          this.particles.spawnBurst(sternX, WATER_LEVEL + 0.92, sternZ, _colSplash, 3, 1.3, 0.07, 0.6);
        }
      }

      const nx = boat.pos.x + boat.physics.velX * dt;
      if (!this.boatCollidesAt(nx, boat.pos.y, boat.pos.z)) {
        boat.pos.x = nx;
      } else {
        boat.physics.velX = 0;
      }

      const nz = boat.pos.z + boat.physics.velZ * dt;
      if (!this.boatCollidesAt(boat.pos.x, boat.pos.y, nz)) {
        boat.pos.z = nz;
      } else {
        boat.physics.velZ = 0;
      }

      const targetY = this.world.isWater(boat.pos.x, WATER_LEVEL, boat.pos.z)
        ? WATER_LEVEL + 0.84 + Math.sin(this.simTime * 2.3 + boat.id) * 0.04
        : this.world.getSurfaceY(boat.pos.x, boat.pos.z);
      boat.pos.y = THREE.MathUtils.lerp(boat.pos.y, targetY, Math.min(1, dt * 8));

      boat.rig.root.position.copy(boat.pos);
      boat.rig.root.rotation.y = boat.physics.yaw;
      boat.rig.hull.rotation.z = boat.physics.rollAngle;
      boat.rig.hull.rotation.x = boat.physics.pitchAngle;

      // Differential paddle strokes matching water-catch impulse and turning side
      const paddleEffort = Math.max(Math.abs(boat.physics.driveImpulse), Math.abs(boat.physics.steerImpulse));
      if (isRidden && paddleEffort > 0.08) {
        const phase = boat.physics.rowPhase;
        const lTargetY = Math.sin(phase) * 0.62 * physRes.leftOarActive;
        const lTargetZ = Math.cos(phase) * 0.26 * Math.abs(physRes.leftOarActive) - 0.04;
        const rTargetY = -Math.sin(phase) * 0.62 * physRes.rightOarActive;
        const rTargetZ = -Math.cos(phase) * 0.26 * Math.abs(physRes.rightOarActive) + 0.04;
        const blend = Math.min(1, dt * 11);
        boat.rig.leftOar.rotation.y = THREE.MathUtils.lerp(boat.rig.leftOar.rotation.y, lTargetY, blend);
        boat.rig.leftOar.rotation.z = THREE.MathUtils.lerp(boat.rig.leftOar.rotation.z, lTargetZ, blend);
        boat.rig.rightOar.rotation.y = THREE.MathUtils.lerp(boat.rig.rightOar.rotation.y, rTargetY, blend);
        boat.rig.rightOar.rotation.z = THREE.MathUtils.lerp(boat.rig.rightOar.rotation.z, rTargetZ, blend);
      } else {
        boat.rig.leftOar.rotation.y = THREE.MathUtils.lerp(boat.rig.leftOar.rotation.y, 0.25, Math.min(1, dt * 6));
        boat.rig.leftOar.rotation.z = THREE.MathUtils.lerp(boat.rig.leftOar.rotation.z, 0.14, Math.min(1, dt * 6));
        boat.rig.rightOar.rotation.y = THREE.MathUtils.lerp(boat.rig.rightOar.rotation.y, -0.25, Math.min(1, dt * 6));
        boat.rig.rightOar.rotation.z = THREE.MathUtils.lerp(boat.rig.rightOar.rotation.z, -0.14, Math.min(1, dt * 6));
      }

      if (isRidden) {
        this.playerPos.set(boat.pos.x, boat.pos.y + 0.12, boat.pos.z);
        this.playerVel.set(boat.physics.velX, 0, boat.physics.velZ);
        // Sit slightly aft on the rower bench so bow prow & both oars stay visible in 1st person,
        // or orbit via F5 spring-arm in 3rd-person!
        const seatBack = 0.22;
        const camX = boat.pos.x + Math.sin(boat.physics.yaw) * seatBack;
        const camZ = boat.pos.z + Math.cos(boat.physics.yaw) * seatBack;
        const seatEyeY = boat.pos.y + 1.16;
        this.applyPlayerCamera(camX, seatEyeY, camZ, boat.physics.rollAngle, true);
      }
    }
  }

  private collidesAt(x: number, y: number, z: number): boolean {
    const minX = Math.floor(x - PLAYER_RADIUS);
    const maxX = Math.floor(x + PLAYER_RADIUS);
    // Start at floor(y) - 1 so 1.55m-tall fences & closed fence gates block jumping over them
    const minY = Math.max(0, Math.floor(y) - 1);
    const maxY = Math.floor(y + PLAYER_HEIGHT - 0.05);
    const minZ = Math.floor(z - PLAYER_RADIUS);
    const maxZ = Math.floor(z + PLAYER_RADIUS);
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          const bid = this.world.getBlock(bx, by, bz);
          if (bid === BLOCK_IDS.AIR || bid === BLOCK_IDS.WATER || !BLOCKS[bid]?.solid) continue;
          const layers = bid === BLOCK_IDS.SNOW_LAYER ? this.world.getSnowLayers(bx, by, bz) : 1;
          const meta = this.world.blockMeta.get(`${bx},${by},${bz}`);
          if (doesPlayerAabbOverlapBlock(x, y, z, PLAYER_RADIUS, PLAYER_HEIGHT, bx, by, bz, bid, 0, layers, meta)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private stepSleepSequence(dt: number): void {
    const st = this.sleepState;
    if (!st) return;
    st.timer += dt;
    if (st.phase === 'fadingIn') {
      this.sleepFadeOpacity = clamp(st.timer / 0.55, 0, 1);
      if (st.timer >= 0.55) {
        st.phase = 'sleeping';
        st.timer = 0;
        this.sleepFadeOpacity = 1;
        // Skip night to crisp morning, clear storm/rain to sunny, gently restore +2 HP
        this.timeOfDay = 0.25;
        if (this.weather.currentId !== 'sunny') {
          this.weather.setState('sunny', 0, this.weather.snowAmount, pickWeatherIntensity('sunny'));
        }
        this.health = Math.min(20, this.health + 2);
        this.onStateSignal({ type: 'toast', message: getUI(this.settings.language).toastBedSlept });
      }
    } else if (st.phase === 'sleeping') {
      this.sleepFadeOpacity = 1;
      if (st.timer >= 0.5) {
        st.phase = 'fadingOut';
        st.timer = 0;
      }
    } else {
      this.sleepFadeOpacity = clamp(1 - st.timer / 0.55, 0, 1);
      if (st.timer >= 0.55) {
        this.sleepState = null;
        this.sleepFadeOpacity = 0;
      }
    }
    this.pushTelemetryNow();
  }

  private findSafeBedWakePos(bx: number, by: number, bz: number): { x: number; y: number; z: number } {
    const offsets: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (const [ox, oz] of offsets) {
      const wx = bx + ox;
      const wz = bz + oz;
      if (
        this.world.isSolid(wx, by - 1, wz) &&
        !this.world.isSolid(wx, by, wz) &&
        !this.world.isSolid(wx, by + 1, wz) &&
        !this.world.isWater(wx, by, wz)
      ) {
        return { x: wx + 0.5, y: by + 0.05, z: wz + 0.5 };
      }
    }
    return { x: bx + 0.5, y: by + 0.65, z: bz + 0.5 };
  }

  private handleCreeperExplosion(pos: THREE.Vector3, radius: number, agentId: number): void {
    const destroyed = this.world.applyExplosionCrater(pos.x, pos.y, pos.z, radius);
    this.particles.spawnExplosion(pos.x, pos.y, pos.z);
    this.audio.playExplosion(pos);
    this.aiManager.emitSound(pos, 'block_break', 1.6);
    if (this.settings.cameraShake) {
      const distP = this.playerPos.distanceTo(pos);
      if (distP < 16) {
        this.cameraShake = Math.max(this.cameraShake, clamp(1.1 - distP * 0.06, 0.25, 1.0));
      }
    }

    // Drop ~35% of blasted blocks in survival (capped at 18 drops for smooth framerate)
    if (this.gameMode === 'survival' && destroyed.length > 0) {
      let dropCount = 0;
      for (const cell of destroyed) {
        if (dropCount >= 18) break;
        if (Math.random() > 0.35) continue;
        const dropItem = getBlockDrop(cell.blockId, null);
        if (!dropItem) continue;
        const dropMesh = createItemModel(dropItem, this.atlas);
        dropMesh.scale.setScalar(0.55);
        this.aiManager.spawnDroppedItem(
          dropItem,
          1,
          new THREE.Vector3(cell.wx + 0.5, cell.wy + 0.5, cell.wz + 0.5),
          dropMesh,
          ITEMS[dropItem]?.rareGlow
        );
        dropCount++;
      }
    }

    // Distance-based blast damage & knockback on Player
    const blastReach = radius * 1.65;
    const distPlayer = this.playerPos.distanceTo(pos);
    if (distPlayer < blastReach) {
      const blastDmg = computeExplosionDamage(distPlayer, blastReach, 16);
      if (blastDmg > 0) {
        this.damagePlayer(blastDmg, pos, 'explosion');
      }
    }

    // Blast damage to nearby entities
    for (const a of this.aiManager.agents) {
      if (a.dead || a.id === agentId) continue;
      const d = a.pos.distanceTo(pos);
      if (d < blastReach) {
        const mobDmg = computeExplosionDamage(d, blastReach, 15);
        if (mobDmg > 0) {
          this.aiManager.damageAgent(a, mobDmg, pos, false);
        }
      }
    }
  }

  private damagePlayer(
    dmg: number,
    sourcePos: THREE.Vector3,
    cause: 'generic' | 'melee' | 'arrow' | 'cactus' | 'explosion' = 'generic'
  ): boolean {
    if (this.gameMode === 'creative' || this.playState !== 'playing') return false;

    // Active Shield Block Evaluation (blocks frontal skeleton arrows, melee strikes & softens explosions)
    const shieldRes = evaluateShieldBlock({
      isBlocking: this.isBlockingShield,
      playerX: this.playerPos.x,
      playerZ: this.playerPos.z,
      playerForwardX: -Math.sin(this.yaw),
      playerForwardZ: -Math.cos(this.yaw),
      sourceX: sourcePos.x,
      sourceZ: sourcePos.z,
      rawDamage: dmg,
      attackKind: cause,
    });

    if (shieldRes.blocked) {
      this.shieldImpactPulse = 1.0;
      if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, cause === 'explosion' ? 0.55 : 0.24);
      this.audio.playShieldBlock(cause === 'arrow');

      // Metallic-wooden spark burst in front of the raised shield
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      this.particles.spawnBurst(
        this.playerPos.x + fwdX * 0.55,
        this.playerPos.y + 1.25,
        this.playerPos.z + fwdZ * 0.55,
        _colShieldSpark,
        cause === 'arrow' ? 10 : 8,
        3.2,
        0.075,
        0.35
      );

      // Mild braced knockback on player
      const push = new THREE.Vector3().subVectors(this.playerPos, sourcePos).setY(0);
      if (push.lengthSq() > 0.001) {
        push.normalize();
        this.playerVel.x += push.x * (cause === 'explosion' ? 7.5 : 4.5) * shieldRes.knockbackScale;
        this.playerVel.z += push.z * (cause === 'explosion' ? 7.5 : 4.5) * shieldRes.knockbackScale;
      }

      // Stagger & shove back melee attackers (zombies / sword skeletons / spiders)
      if (shieldRes.staggerAttacker) {
        let closest: (typeof this.aiManager.agents)[number] | null = null;
        let bestD2 = 9.0;
        for (const a of this.aiManager.agents) {
          if (a.dead || (a.kind !== 'zombie' && a.kind !== 'skeleton' && a.kind !== 'spider')) continue;
          const d2 = a.pos.distanceToSquared(sourcePos);
          if (d2 < bestD2) {
            bestD2 = d2;
            closest = a;
          }
        }
        if (closest) {
          const shove = new THREE.Vector3().subVectors(closest.pos, this.playerPos).setY(0);
          if (shove.lengthSq() > 0.001) {
            shove.normalize();
            closest.vel.x = shove.x * 5.8;
            closest.vel.z = shove.z * 5.8;
            closest.vel.y = Math.max(closest.vel.y, 2.4);
          }
          closest.attackCooldown = Math.max(closest.attackCooldown, 0.75);
        }
      }

      this.consumeHeldToolDurability(shieldRes.durabilityCost);
      // Explosions partially penetrate even a raised shield (remainingDamage > 0)
      if (shieldRes.remainingDamage <= 0.001) {
        return true;
      }
      dmg = shieldRes.remainingDamage;
    }

    const defense = computeArmorDefense(this.armor);
    const effectiveDmg = applyArmorDamageReduction(dmg, defense);
    this.health = Math.max(0, this.health - effectiveDmg);
    this.playerProfile.damageTaken += effectiveDmg;
    this.damagePulse = 1.0;
    if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, 0.55);
    this.audio.playDamage(this.playerPos);

    if (defense > 0) {
      const wearRes = damageEquippedArmor(this.armor, 1);
      this.armor = wearRes.armor;
      updatePlayerArmorVisuals(this.playerRig, this.armor);
      for (const brokenId of wearRes.brokenItems) {
        this.audio.playToolBreak();
        this.onStateSignal({
          type: 'armorBroken',
          itemName: getItemName(brokenId, this.settings.language),
        });
      }
      this.emitArmorSignal();
    }

    // Knockback away from attacker or cactus
    const push = new THREE.Vector3().subVectors(this.playerPos, sourcePos).setY(0);
    if (push.lengthSq() > 0.001) {
      push.normalize();
      this.playerVel.x += push.x * 5.0;
      this.playerVel.z += push.z * 5.0;
      this.playerVel.y = Math.max(this.playerVel.y, 4.2);
    }

    if (this.health <= 0) {
      this.onDeath(cause === 'cactus' ? 'cactus' : 'generic');
    }
    return false;
  }

  private onDeath(cause: 'generic' | 'drowning' | 'cactus' = 'generic'): void {
    this.playState = 'gameover';
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.isBlockingShield = false;
    this.shieldRaiseBlend = 0;
    this.shieldImpactPulse = 0;
    this.resetEatingState();
    this.resetBowState();
    this.audio.updateWaterAmbience(false, false, 0);
    this.silenceBiomeAmbience();
    this.exitPointerLock();
    this.onStateSignal({ type: 'death', cause });
    this.pushTelemetryNow();
  }

  private collectNearbyItems(dt: number): void {
    _tmpVecA.copy(this.playerPos);
    _tmpVecA.y += 0.9;
    for (let i = this.aiManager.droppedItems.length - 1; i >= 0; i--) {
      const d = this.aiManager.droppedItems[i];
      if (d.age < (d.pickupDelay ?? 0.35)) continue;
      const dist = d.pos.distanceTo(this.playerPos);
      if (dist < 2.8) {
        _tmpVecB.subVectors(_tmpVecA, d.pos).normalize();
        d.pos.addScaledVector(_tmpVecB, Math.min(dist, dt * 11));
        d.mesh.position.copy(d.pos);
      }
      if (dist < 1.15) {
        const treasureTarget = this.droppedTreasureTargets.get(d.mesh);
        const { slots, remaining } = addItemToInventory(
          this.slots,
          d.itemId,
          d.count,
          d.durability,
          treasureTarget
        );
        if (remaining < d.count) {
          this.slots = slots;
          this.audio.playUIClick(1);
          this.syncHeldItemModel();
          this.emitInventorySignal();
          this.unlockRecipesForItems([d.itemId]);
        }
        if (remaining <= 0) {
          this.scene.remove(d.mesh);
          d.mesh.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
          });
          this.aiManager.droppedItems.splice(i, 1);
        } else {
          d.count = remaining;
        }
      }
    }
  }

  private tryImmediateMeleeAttack(): void {
    const heldId = this.slots[this.hotbarIndex]?.itemId ?? null;
    const heldDef = heldId ? ITEMS[heldId] : null;
    const swingWeight =
      heldDef?.toolKind === 'axe' || heldDef?.toolKind === 'pickaxe'
        ? 1.25
        : heldDef?.toolKind === 'shovel'
        ? 1.0
        : heldDef?.toolKind === 'sword'
        ? 0.9
        : 0.85;

    // Always trigger crisp visual swing & air whoosh on LMB press
    if (this.swingTimer <= 0.05) {
      this.swingTimer = 0.26;
      this.audio.playSwing(swingWeight);
    }

    if (this.attackCooldown > 0) return;
    this.getAimOriginAndDir(_tmpVecA, _lookDir);

    // Break an aimed Wooden Boat (unless currently riding it)
    if (this.lastTargetBoat && this.ridingBoatId !== this.lastTargetBoat.id) {
      const boat = this.lastTargetBoat;
      this.particles.spawnBurst(boat.pos.x, boat.pos.y + 0.3, boat.pos.z, _colWoodSnap, 12, 2.5, 0.12);
      this.audio.playBlockHit('wood', 1.0, boat.pos);
      if (this.gameMode === 'survival') {
        const dropMesh = createItemModel('boat', this.atlas);
        dropMesh.scale.setScalar(0.58);
        this.aiManager.spawnDroppedItem('boat', 1, boat.pos.clone().add(new THREE.Vector3(0, 0.35, 0)), dropMesh, false);
      }
      this.scene.remove(boat.rig.root);
      boat.rig.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      this.boats = this.boats.filter((b) => b.id !== boat.id);
      this.lastTargetBoat = null;
      this.attackCooldown = 0.25;
      return;
    }

    const hitAgent = this.raycastAgent(_tmpVecA, _lookDir, 3.6);
    if (hitAgent) {
      const dmg = getMeleeDamage(heldId, hitAgent.kind);
      this.aiManager.damageAgent(hitAgent, dmg, this.playerPos, true);
      this.attackCooldown = 0.32;
      this.swingTimer = 0.26;
      this.aiManager.emitSound(hitAgent.pos, 'damage', 1.0);
      if (this.gameMode === 'survival' && heldDef?.maxDurability) {
        const durCost = heldDef.toolKind === 'pickaxe' ? 2 : 1;
        this.consumeHeldToolDurability(durCost);
      }
    }
  }

  private consumeHeldToolDurability(cost: number): void {
    if (this.gameMode !== 'survival' || cost <= 0) return;
    const res = damageToolInSlot(this.slots, this.hotbarIndex, cost);
    if (res.slots !== this.slots) {
      this.slots = res.slots;
      if (res.broken && res.brokenItemId) {
        this.audio.playToolBreak();
        this.getAimOriginAndDir(_tmpVecA, _lookDir);
        _tmpVecA.addScaledVector(_lookDir, 0.75);
        _tmpVecA.y -= 0.18;
        this.particles.spawnBurst(_tmpVecA.x, _tmpVecA.y, _tmpVecA.z, _colWoodSnap, 10, 2.2, 0.08, 0.45);
        this.onStateSignal({
          type: 'toolBroken',
          itemName: getItemName(res.brokenItemId, this.settings.language),
        });
        this.syncHeldItemModel();
      }
      this.emitInventorySignal();
    }
  }

  private raycastAgent(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) {
    let best: typeof this.aiManager.agents[number] | null = null;
    let bestD = maxDist;
    for (const a of this.aiManager.agents) {
      if (a.dead) continue;
      const yOffset =
        a.kind === 'fish'
          ? 0.04
          : a.kind === 'dolphin'
            ? 0.15
            : a.kind === 'bird'
              ? 0.14
              : a.kind === 'turtle'
                ? a.isBaby
                  ? 0.16
                  : 0.28
                : a.kind === 'zombie' || a.kind === 'skeleton'
                  ? 1.0
                  : a.kind === 'creeper'
                    ? 0.92
                    : a.kind === 'spider'
                      ? 0.36
                      : a.kind === 'wolf'
                        ? 0.44
                        : 0.48;
      _tmpVecB.set(a.pos.x, a.pos.y + yOffset, a.pos.z);
      _tmpVecC.subVectors(_tmpVecB, origin);
      const proj = _tmpVecC.dot(dir);
      if (proj < 0 || proj > bestD) continue;
      const perpSq = _tmpVecC.lengthSq() - proj * proj;
      const radius =
        a.kind === 'fish'
          ? 0.45
          : a.kind === 'dolphin'
            ? 0.95
            : a.kind === 'bird'
              ? a.species === 'seagull'
                ? 0.56
                : 0.36
              : a.kind === 'turtle'
                ? a.isBaby
                  ? 0.36
                  : 0.64
                : a.kind === 'spider'
                  ? 0.85
                  : a.kind === 'creeper'
                    ? 0.65
                    : a.kind === 'wolf'
                      ? 0.62
                      : a.species === 'chicken'
                        ? 0.45
                        : 0.72;
      if (perpSq <= radius * radius && this.world.hasLineOfSight(origin, _tmpVecB)) {
        bestD = proj;
        best = a;
      }
    }
    return best;
  }

  private raycastBoat(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): BoatEntity | null {
    let best: BoatEntity | null = null;
    let bestD = maxDist;
    for (const b of this.boats) {
      if (b.id === this.ridingBoatId) continue;
      _tmpVecB.set(b.pos.x, b.pos.y + 0.25, b.pos.z);
      _tmpVecC.subVectors(_tmpVecB, origin);
      const proj = _tmpVecC.dot(dir);
      if (proj < 0 || proj > bestD) continue;
      const perpSq = _tmpVecC.lengthSq() - proj * proj;
      if (perpSq <= 0.95 * 0.95 && this.world.hasLineOfSight(origin, _tmpVecB)) {
        bestD = proj;
        best = b;
      }
    }
    return best;
  }

  private raycastWaterSurface(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): { x: number; y: number; z: number } | null {
    const step = 0.12;
    for (let d = 0.4; d <= maxDist; d += step) {
      const px = origin.x + dir.x * d;
      const py = origin.y + dir.y * d;
      const pz = origin.z + dir.z * d;
      const bx = Math.floor(px);
      const by = Math.floor(py);
      const bz = Math.floor(pz);
      if (this.world.isSolid(bx, by, bz)) return null;
      if (this.world.isWater(bx, by, bz) && this.world.getBlock(bx, by + 1, bz) === BLOCK_IDS.AIR) {
        return { x: px, y: by + 0.84, z: pz };
      }
    }
    return null;
  }

  public getFurnaceState(posKey: string): FurnaceState | null {
    return this.furnaces.get(posKey) ?? null;
  }

  public setFurnaceState(posKey: string, next: FurnaceState): void {
    this.furnaces.set(posKey, next);
    const [fx, fy, fz] = posKey.split(',').map(Number);
    if (Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
      this.world.setBlockMeta(fx, fy, fz, {
        facing: next.facing,
        lit: next.burnRemaining > 0,
      });
    }
    if (this.activeFurnaceKey === posKey) {
      this.onStateSignal({ type: 'furnaceUpdated', posKey, state: next });
    }
  }

  public closeActiveFurnace(): void {
    this.activeFurnaceKey = null;
  }

  private processPoppedBlocks(): void {
    const popped = this.world.consumePoppedBlocks();
    if (popped.length === 0) return;
    for (const ev of popped) {
      const bDef = BLOCKS[ev.blockId];
      if (!bDef) continue;
      const pos = new THREE.Vector3(ev.wx + 0.5, ev.wy + 0.42, ev.wz + 0.5);
      const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? _colTileDefault;
      this.particles.spawnBurst(pos.x, pos.y, pos.z, tileAvg, 6, 1.8, 0.085);
      this.audio.playBlockHit(bDef.materialClass, 0.85, pos);
      if (this.gameMode === 'survival') {
        const dropItem = getBlockDrop(ev.blockId, null);
        if (dropItem) {
          const dropMesh = createItemModel(dropItem, this.atlas);
          dropMesh.scale.setScalar(0.55);
          this.aiManager.spawnDroppedItem(dropItem, 1, pos, dropMesh, ITEMS[dropItem]?.rareGlow);
        }
      }
    }
  }

  private stepFurnaces(dt: number): void {
    this.furnaceParticleTimer += dt;
    this.furnaceUiSyncTimer += dt;
    const emitParticles = this.furnaceParticleTimer >= 0.18;
    if (emitParticles) this.furnaceParticleTimer = 0;
    const syncUi = this.furnaceUiSyncTimer >= 0.1;
    if (syncUi) this.furnaceUiSyncTimer = 0;

    for (const [posKey, state] of this.furnaces.entries()) {
      const [fx, fy, fz] = posKey.split(',').map(Number);
      if (this.world.getBlock(fx, fy, fz) !== BLOCK_IDS.FURNACE) {
        this.furnaces.delete(posKey);
        continue;
      }

      const stepped = stepFurnace(state, dt);
      if (stepped.state !== state) {
        this.furnaces.set(posKey, stepped.state);
      }
      if (stepped.litChanged) {
        this.world.setBlockMeta(fx, fy, fz, {
          facing: stepped.state.facing,
          lit: stepped.isLit,
        });
      }
      if (stepped.smeltedCount > 0) {
        this.audio.playCraftSuccess();
      }
      if (this.activeFurnaceKey === posKey && (syncUi || stepped.smeltedCount > 0 || stepped.litChanged)) {
        this.onStateSignal({ type: 'furnaceUpdated', posKey, state: stepped.state });
      }

      if (stepped.isLit && emitParticles) {
        const dx = fx + 0.5 - this.playerPos.x;
        const dy = fy + 0.5 - this.playerPos.y;
        const dz = fz + 0.5 - this.playerPos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < 20 * 20) {
          const ox = stepped.state.facing === 'E' ? 0.56 : stepped.state.facing === 'W' ? -0.56 : 0;
          const oz = stepped.state.facing === 'S' ? 0.56 : stepped.state.facing === 'N' ? -0.56 : 0;
          this.particles.spawnBurst(fx + 0.5 + ox, fy + 0.45, fz + 0.5 + oz, _colEmber, 1, 0.85, 0.06, 0.55);
          this.particles.spawnBurst(fx + 0.5 + ox * 0.7, fy + 0.92, fz + 0.5 + oz * 0.7, _colSmoke, 1, 0.55, 0.08, 0.85);
        }
      }
    }
  }

  private stepTorches(dt: number): void {
    this.torchParticleTimer += dt;
    const emitParticles = this.torchParticleTimer >= 0.20;
    if (emitParticles) this.torchParticleTimer = 0;

    // Held torch warm illumination in hand
    const heldId = this.slots[this.hotbarIndex]?.itemId;
    if (heldId === 'torch' && !this.eyesUnderwater) {
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      this.heldTorchLight.position.set(
        _tmpVecA.x + _lookDir.x * 0.55,
        _tmpVecA.y + _lookDir.y * 0.35 - 0.12,
        _tmpVecA.z + _lookDir.z * 0.55
      );
      this.heldTorchLight.intensity =
        2.25 + Math.sin(this.simTime * 12.5) * 0.16 + Math.cos(this.simTime * 19.3) * 0.1;
    } else {
      this.heldTorchLight.intensity = 0;
    }

    if (!emitParticles) return;

    // Emit gentle rising flame embers & smoke wisps on nearby placed torches (lighting is per-voxel flood-fill)
    let particlesEmitted = 0;
    const particleDistSq = 24 * 24;

    for (const posKey of this.world.torchPositions) {
      const [tx, ty, tz] = posKey.split(',').map(Number);
      if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) continue;
      const dx = tx + 0.5 - this.playerPos.x;
      const dy = ty + 0.5 - this.playerPos.y;
      const dz = tz + 0.5 - this.playerPos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq >= particleDistSq) continue;
      if (this.world.getBlock(tx, ty, tz) !== BLOCK_IDS.TORCH) continue;

      const [tipX, tipY, tipZ] = this.world.getTorchTipPosition(tx, ty, tz);
      particlesEmitted++;
      this.particles.spawn(
        tipX + (Math.random() - 0.5) * 0.06,
        tipY + 0.02,
        tipZ + (Math.random() - 0.5) * 0.06,
        (Math.random() - 0.5) * 0.18,
        0.45 + Math.random() * 0.35,
        (Math.random() - 0.5) * 0.18,
        _colEmber,
        0.055,
        0.42 + Math.random() * 0.18,
        -0.25
      );
      if (Math.random() < 0.45) {
        this.particles.spawn(
          tipX + (Math.random() - 0.5) * 0.05,
          tipY + 0.07,
          tipZ + (Math.random() - 0.5) * 0.05,
          (Math.random() - 0.5) * 0.14,
          0.55 + Math.random() * 0.25,
          (Math.random() - 0.5) * 0.14,
          _colSmoke,
          0.075,
          0.65 + Math.random() * 0.25,
          -0.3
        );
      }
      if (particlesEmitted >= 16) break;
    }
  }

  private tryRightClickAction(): void {
    if (this.sleepState) return;
    const sneaking = this.isActionHeld('sneak');
    const heldSlotNow = this.slots[this.hotbarIndex];

    // Right-click interaction with Wolves (tame/heal/sit) and Animals (feed/breed)
    if (!sneaking && this.ridingBoatId === null) {
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      const hitAgent = this.raycastAgent(_tmpVecA, _lookDir, 4.2);
      if (hitAgent && (hitAgent.kind === 'wolf' || hitAgent.kind === 'animal')) {
        const res = this.aiManager.interactWithAgent(hitAgent, heldSlotNow?.itemId ?? null);
        if (res.handled) {
          this.mouseRightDown = false;
          this.swingTimer = 0.2;
          if (res.consumeItem && this.gameMode === 'survival') {
            this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
            this.syncHeldItemModel();
            this.emitInventorySignal();
          }
          if (res.toastKey) {
            const ui = getUI(this.settings.language);
            this.onStateSignal({ type: 'toast', message: ui[res.toastKey] });
          }
          return;
        }
      }
    }

    // Board aimed Wooden Boat and align view forward over the bow
    if (this.lastTargetBoat && !sneaking && this.ridingBoatId !== this.lastTargetBoat.id) {
      this.mouseRightDown = false;
      this.ridingBoatId = this.lastTargetBoat.id;
      this.yaw = this.lastTargetBoat.physics.yaw;
      this.pitch = clamp(this.pitch, -0.55, 0.35);
      this.flying = false;
      this.sprinting = false;
      this.playerVel.set(0, 0, 0);
      this.audio.playUIClick(1);
      return;
    }

    if (this.lastTargetHit && !sneaking) {
      if (this.lastTargetHit.blockId === BLOCK_IDS.BED) {
        const { wx, wy, wz } = this.lastTargetHit;
        const ui = getUI(this.settings.language);
        const wake = this.findSafeBedWakePos(wx, wy, wz);
        const sameBed =
          this.bedSpawn &&
          Math.abs(this.bedSpawn.bedPos[0] - wx) <= 1 &&
          this.bedSpawn.bedPos[1] === wy &&
          Math.abs(this.bedSpawn.bedPos[2] - wz) <= 1;
        this.bedSpawn = { x: wake.x, y: wake.y, z: wake.z, bedPos: [wx, wy, wz] };
        if (!sameBed) {
          this.onStateSignal({ type: 'toast', message: ui.toastBedSpawnSet });
        }

        const nearHostiles = this.aiManager.hasHostilesNear(this.playerPos, 8);
        const elig = canSleepNow(this.timeOfDay, this.weather.currentId, nearHostiles);
        this.mouseRightDown = false;
        if (!elig.allowed) {
          this.audio.playUIClick(0.7);
          this.onStateSignal({
            type: 'toast',
            message: elig.reason === 'monsters' ? ui.toastBedMonstersNearby : ui.toastBedDaytime,
          });
          return;
        }

        this.keys.clear();
        this.sprinting = false;
        this.doubleTapSprinting = false;
        this.mouseLeftDown = false;
        this.sleepState = { phase: 'fadingIn', timer: 0, bedPos: [wx, wy, wz] };
        this.sleepFadeOpacity = 0.02;
        this.audio.playBedSleep();
        this.pushTelemetryNow();
        return;
      }
      if (this.lastTargetHit.blockId === BLOCK_IDS.CRAFTING_TABLE) {
        this.mouseRightDown = false;
        this.exitPointerLock();
        this.onStateSignal({ type: 'openCraftingTable' });
        return;
      }
      if (this.lastTargetHit.blockId === BLOCK_IDS.FURNACE) {
        const posKey = `${this.lastTargetHit.wx},${this.lastTargetHit.wy},${this.lastTargetHit.wz}`;
        if (!this.furnaces.has(posKey)) {
          const existingMeta = this.world.blockMeta.get(posKey);
          const fFacing: FurnaceFacing =
            existingMeta?.facing && existingMeta.facing !== 'UP' ? existingMeta.facing : 'S';
          this.furnaces.set(posKey, createFurnaceState(fFacing));
        }
        this.mouseRightDown = false;
        this.activeFurnaceKey = posKey;
        this.exitPointerLock();
        this.onStateSignal({ type: 'openFurnace', posKey });
        return;
      }
      if (this.lastTargetHit.blockId === BLOCK_IDS.WOODEN_DOOR) {
        const { wx, wy, wz } = this.lastTargetHit;
        const posKey = `${wx},${wy},${wz}`;
        const curMeta = this.world.blockMeta.get(posKey) ?? {};
        const nextOpen = !curMeta.open;
        const isTop = curMeta.half === 'top' || this.world.getBlock(wx, wy - 1, wz) === BLOCK_IDS.WOODEN_DOOR;
        const botY = isTop ? wy - 1 : wy;
        const topY = botY + 1;
        const facing = curMeta.facing ?? this.world.blockMeta.get(`${wx},${botY},${wz}`)?.facing ?? 'S';
        this.world.setBlockMeta(wx, botY, wz, { facing, open: nextOpen, half: 'bottom' });
        if (this.world.getBlock(wx, topY, wz) === BLOCK_IDS.WOODEN_DOOR) {
          this.world.setBlockMeta(wx, topY, wz, { facing, open: nextOpen, half: 'top' });
        }
        this.swingTimer = 0.16;
        this.mouseRightDown = false;
        _tmpVecA.set(wx + 0.5, botY + 1.0, wz + 0.5);
        this.audio.playDoorToggle(nextOpen, _tmpVecA);
        return;
      }
      if (this.lastTargetHit.blockId === BLOCK_IDS.FENCE_GATE) {
        const { wx, wy, wz } = this.lastTargetHit;
        const posKey = `${wx},${wy},${wz}`;
        const curMeta = this.world.blockMeta.get(posKey) ?? {};
        const nextOpen = !curMeta.open;
        this.world.setBlockMeta(wx, wy, wz, { facing: curMeta.facing ?? 'S', open: nextOpen });
        this.swingTimer = 0.16;
        this.mouseRightDown = false;
        _tmpVecA.set(wx + 0.5, wy + 0.5, wz + 0.5);
        this.audio.playDoorToggle(nextOpen, _tmpVecA);
        return;
      }
      if (isChestBlock(this.lastTargetHit.blockId)) {
        const isStorage = this.lastTargetHit.blockId === BLOCK_IDS.STORAGE_CHEST;
        const wx = this.lastTargetHit.wx;
        const wy = this.lastTargetHit.wy;
        const wz = this.lastTargetHit.wz;
        const posKey = `${wx},${wy},${wz}`;
        this.syncGeneratedChests();

        // Check for paired Double Storage Chest (54 combined slots = left[0..26] + right[27..53])
        const cMeta = isStorage ? this.world.blockMeta.get(posKey) : undefined;
        if (isStorage && (cMeta?.chestHalf === 'left' || cMeta?.chestHalf === 'right')) {
          const [pdx, pdz] = getDoubleChestPartnerOffset(cMeta.facing, cMeta.chestHalf);
          const px = wx + pdx;
          const pz = wz + pdz;
          if (this.world.getBlock(px, wy, pz) === BLOCK_IDS.STORAGE_CHEST) {
            const partnerKey = `${px},${wy},${pz}`;
            const leftKey = cMeta.chestHalf === 'left' ? posKey : partnerKey;
            const rightKey = cMeta.chestHalf === 'left' ? partnerKey : posKey;
            let leftSlots = this.chests.get(leftKey);
            if (!leftSlots) {
              leftSlots = createEmptyChestSlots();
              this.chests.set(leftKey, leftSlots);
            }
            let rightSlots = this.chests.get(rightKey);
            if (!rightSlots) {
              rightSlots = createEmptyChestSlots();
              this.chests.set(rightKey, rightSlots);
            }
            this.mouseRightDown = false;
            this.activeChestKey = leftKey;
            this.activeChestPartnerKey = rightKey;
            this.audio.playUIClick(1);
            this.exitPointerLock();
            this.onStateSignal({
              type: 'openChest',
              posKey: leftKey,
              slots: [...cloneSlots(leftSlots), ...cloneSlots(rightSlots)],
              chestKind: 'storage',
            });
            return;
          }
        }

        let chestSlots = this.chests.get(posKey);
        if (!chestSlots) {
          if (!isStorage) {
            const genInfo = this.world.generatedChests.get(posKey);
            if (genInfo?.kind === 'ruin' && genInfo.ruinX !== undefined && genInfo.ruinZ !== undefined) {
              chestSlots = generateSunkenRuinChestLoot(genInfo.ruinX, genInfo.ruinZ, this.seed);
            } else if (genInfo?.kind === 'mine') {
              chestSlots = generateMineChestLoot(wx, wz, this.seed);
            } else if (genInfo?.kind === 'buried') {
              chestSlots = generateBuriedTreasureChestLoot(wx, wz, this.seed);
            } else {
              chestSlots = createEmptyChestSlots();
            }
          } else {
            chestSlots = createEmptyChestSlots();
          }
          this.chests.set(posKey, chestSlots);
        }
        this.mouseRightDown = false;
        this.activeChestKey = posKey;
        this.activeChestPartnerKey = null;
        this.audio.playUIClick(1);
        this.exitPointerLock();
        this.onStateSignal({
          type: 'openChest',
          posKey,
          slots: cloneSlots(chestSlots),
          chestKind: isStorage ? 'storage' : 'treasure',
        });
        return;
      }
    }

    const slot = this.slots[this.hotbarIndex];
    if (!slot) return;
    const def = ITEMS[slot.itemId];
    if (!def) return;

    // Treasure Map: right-click toggles raising the parchment scroll closer for reading
    if (slot.itemId === 'treasure_map') {
      this.mouseRightDown = false;
      this.treasureMapInspect = !this.treasureMapInspect;
      this.audio.playUIClick(this.treasureMapInspect ? 1.05 : 0.9);
      this.pushTelemetryNow();
      return;
    }

    // Place Wooden Boat on water surface (or shore)
    if (slot.itemId === 'boat') {
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      const waterHit = this.raycastWaterSurface(_tmpVecA, _lookDir, 8.0);
      let bx = 0;
      let by = 0;
      let bz = 0;
      let canSpawn = false;
      if (waterHit) {
        bx = waterHit.x;
        by = waterHit.y;
        bz = waterHit.z;
        canSpawn = !this.boatCollidesAt(bx, by, bz);
      } else if (this.lastTargetHit) {
        bx = this.lastTargetHit.wx + this.lastTargetHit.nx + 0.5;
        by = this.lastTargetHit.wy + this.lastTargetHit.ny + 0.02;
        bz = this.lastTargetHit.wz + this.lastTargetHit.nz + 0.5;
        canSpawn = !this.boatCollidesAt(bx, by, bz);
      }
      if (canSpawn) {
        const rig = createBoatRig();
        const boat: BoatEntity = {
          id: this.nextBoatId++,
          pos: new THREE.Vector3(bx, by, bz),
          physics: createBoatPhysicsState(this.yaw),
          wakeDist: 0,
          rig,
        };
        rig.root.position.copy(boat.pos);
        rig.root.rotation.y = boat.physics.yaw;
        this.scene.add(rig.root);
        this.boats.push(boat);
        this.swingTimer = 0.2;
        this.audio.playBlockHit('wood', 0.6, boat.pos);
        if (waterHit) {
          this.audio.playWaterSplash(0.55, boat.pos, false);
          this.particles.spawnBurst(bx, WATER_LEVEL + 0.9, bz, _colSplash, 8, 2.2, 0.1, 0.75);
        }
        if (this.gameMode === 'survival') {
          this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
          this.syncHeldItemModel();
          this.emitInventorySignal();
        }
      }
      return;
    }

    // Empty Iron Bucket: scoop a water source block into a Water Bucket
    if (slot.itemId === 'bucket') {
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      const waterHit = this.world.raycast(_tmpVecA, _lookDir, 5.2, true);
      if (
        waterHit &&
        waterHit.blockId === BLOCK_IDS.WATER &&
        this.world.getWaterLevel(waterHit.wx, waterHit.wy, waterHit.wz) === WATER_LEVEL_SOURCE
      ) {
        if (this.world.scoopWaterSource(waterHit.wx, waterHit.wy, waterHit.wz, true)) {
          this.swingTimer = 0.22;
          const pos = new THREE.Vector3(waterHit.wx + 0.5, waterHit.wy + 0.65, waterHit.wz + 0.5);
          this.audio.playWaterSplash(0.62, pos, true);
          this.particles.spawnBurst(pos.x, pos.y, pos.z, _colSplash, 10, 2.1, 0.09, 0.65);
          if (this.gameMode === 'survival') {
            if (slot.count <= 1) {
              const next = cloneSlots(this.slots);
              next[this.hotbarIndex] = { itemId: 'water_bucket', count: 1 };
              this.slots = next;
            } else {
              const afterConsume = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
              const added = addItemToInventory(afterConsume, 'water_bucket', 1);
              this.slots = added.slots;
              if (added.remaining > 0) {
                const dropMesh = createItemModel('water_bucket', this.atlas);
                dropMesh.scale.setScalar(0.55);
                this.aiManager.spawnDroppedItem('water_bucket', 1, pos, dropMesh, true);
              }
            }
            this.syncHeldItemModel();
            this.emitInventorySignal();
            this.unlockRecipesForItems(['water_bucket']);
          }
        }
      }
      return;
    }

    // Water Bucket: pour a flowing water source block
    if (slot.itemId === 'water_bucket') {
      if (this.lastTargetHit) {
        const h = this.lastTargetHit;
        const replaceTarget = isWaterReplaceable(h.blockId);
        const px = replaceTarget ? h.wx : h.wx + h.nx;
        const py = replaceTarget ? h.wy : h.wy + h.ny;
        const pz = replaceTarget ? h.wz : h.wz + h.nz;
        if (py >= 1 && py < CHUNK_HEIGHT - 1) {
          const prev = this.world.getBlock(px, py, pz);
          if (prev === BLOCK_IDS.WATER || isWaterReplaceable(prev)) {
            this.world.placeWaterSource(px, py, pz, true);
            this.swingTimer = 0.22;
            const pos = new THREE.Vector3(px + 0.5, py + 0.55, pz + 0.5);
            this.audio.playWaterSplash(0.78, pos, false);
            this.particles.spawnBurst(pos.x, pos.y, pos.z, _colSplash, 12, 2.4, 0.1, 0.72);
            if (this.gameMode === 'survival') {
              const next = cloneSlots(this.slots);
              next[this.hotbarIndex] = { itemId: 'bucket', count: 1 };
              this.slots = next;
              this.syncHeldItemModel();
              this.emitInventorySignal();
              this.unlockRecipesForItems(['bucket']);
            }
          }
        }
      }
      return;
    }

    // Bow requires continuous RMB hold to draw & release to fire
    if (def.toolKind === 'bow') {
      const hasArrows = this.gameMode === 'creative' || countItemById(this.slots, 'arrow') > 0;
      if (!hasArrows) {
        this.audio.playUIClick(0);
        if (this.bowNoArrowToastCooldown <= 0) {
          this.bowNoArrowToastCooldown = 1.6;
          this.onStateSignal({ type: 'noArrows' });
        }
      } else {
        this.audio.playBowDraw();
      }
      return;
    }

    // Shield requires continuous RMB hold inside stepInteractionAndHand
    if (def.toolKind === 'shield') {
      return;
    }

    // Food items require continuous RMB hold (~1.6s) inside stepInteractionAndHand
    if (def.category === 'food') {
      return;
    }

    // Lily Pad: place directly on top of a water surface block
    if (slot.itemId === 'lily_pad') {
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      const wHit = this.world.raycast(_tmpVecA, _lookDir, 5.2, true);
      if (wHit && wHit.blockId === BLOCK_IDS.WATER) {
        const lx = wHit.wx;
        const ly = wHit.wy + 1;
        const lz = wHit.wz;
        if (ly < CHUNK_HEIGHT - 1 && this.world.getBlock(lx, ly, lz) === BLOCK_IDS.AIR) {
          this.world.setBlock(lx, ly, lz, BLOCK_IDS.LILY_PAD, true, true);
          this.swingTimer = 0.18;
          _tmpVecA.set(lx + 0.5, ly + 0.05, lz + 0.5);
          this.audio.playBlockHit('plant', 0.65, _tmpVecA);
          if (this.gameMode === 'survival') {
            this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
            this.syncHeldItemModel();
            this.emitInventorySignal();
          }
          return;
        }
      }
      return;
    }

    // Place block on targeted face (or stack Snow Layers 1 -> 8)
    if (def.category === 'block' && def.blockId && this.lastTargetHit) {
      const h = this.lastTargetHit;
      const bDef = BLOCKS[def.blockId];

      // Stacking snow_layer directly on an existing partial SNOW_LAYER (< 8 layers)
      if (def.blockId === BLOCK_IDS.SNOW_LAYER && h.blockId === BLOCK_IDS.SNOW_LAYER) {
        const curLayers = this.world.getSnowLayers(h.wx, h.wy, h.wz);
        if (curLayers < SNOW_MAX_LAYERS) {
          const nextLayers = curLayers + 1;
          const curTop = h.wy + getSnowLayerHeight(curLayers);
          const nextTop = h.wy + getSnowLayerHeight(nextLayers);
          const overlapsXZ =
            this.playerPos.x + PLAYER_RADIUS > h.wx &&
            this.playerPos.x - PLAYER_RADIUS < h.wx + 1 &&
            this.playerPos.z + PLAYER_RADIUS > h.wz &&
            this.playerPos.z - PLAYER_RADIUS < h.wz + 1;
          if (overlapsXZ && this.playerPos.y >= curTop - 0.06) {
            if (this.collidesAt(this.playerPos.x, nextTop, this.playerPos.z)) return;
            this.playerPos.y = Math.max(this.playerPos.y, nextTop);
          } else if (
            overlapsXZ &&
            doesPlayerAabbOverlapBlock(
              this.playerPos.x,
              this.playerPos.y,
              this.playerPos.z,
              PLAYER_RADIUS,
              PLAYER_HEIGHT,
              h.wx,
              h.wy,
              h.wz,
              BLOCK_IDS.SNOW_LAYER,
              0,
              nextLayers
            )
          ) {
            return;
          }
          this.world.setSnowLayer(h.wx, h.wy, h.wz, nextLayers, true, true);
          this.swingTimer = 0.18;
          _tmpVecA.set(h.wx + 0.5, h.wy + nextTop - h.wy, h.wz + 0.5);
          this.audio.playBlockHit(bDef.materialClass, 0.5, _tmpVecA);
          this.aiManager.emitSound(_tmpVecA, 'block_place', 0.8);
          this.playerProfile.blocksBuilt++;
          if (this.gameMode === 'survival') {
            this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
            this.syncHeldItemModel();
            this.emitInventorySignal();
          }
          return;
        }
      }

      // Stacking matching Half-Slab into a full Double Slab on top/bottom click
      if (isSlabBlock(def.blockId) && h.blockId === def.blockId) {
        const curMeta = this.world.blockMeta.get(`${h.wx},${h.wy},${h.wz}`);
        const curHalf = curMeta?.half ?? 'bottom';
        if (curHalf !== 'double' && ((curHalf === 'bottom' && h.ny > 0) || (curHalf === 'top' && h.ny < 0))) {
          if (
            doesPlayerAabbOverlapBlock(
              this.playerPos.x,
              this.playerPos.y,
              this.playerPos.z,
              PLAYER_RADIUS,
              PLAYER_HEIGHT,
              h.wx,
              h.wy,
              h.wz,
              def.blockId,
              0,
              8,
              { half: 'double' }
            )
          ) {
            return;
          }
          this.world.setBlockMeta(h.wx, h.wy, h.wz, { half: 'double' });
          this.swingTimer = 0.18;
          _tmpVecA.set(h.wx + 0.5, h.wy + 0.5, h.wz + 0.5);
          this.audio.playBlockHit(bDef.materialClass, 0.5, _tmpVecA);
          this.aiManager.emitSound(_tmpVecA, 'block_place', 0.9);
          this.playerProfile.blocksBuilt++;
          if (this.gameMode === 'survival') {
            this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
            this.syncHeldItemModel();
            this.emitInventorySignal();
          }
          return;
        }
      }

      // Replacing a single thin snow layer directly with another block
      const replaceThinSnow =
        def.blockId !== BLOCK_IDS.SNOW_LAYER &&
        h.blockId === BLOCK_IDS.SNOW_LAYER &&
        this.world.getSnowLayers(h.wx, h.wy, h.wz) === 1;
      const px = replaceThinSnow ? h.wx : h.wx + h.nx;
      const py = replaceThinSnow ? h.wy : h.wy + h.ny;
      const pz = replaceThinSnow ? h.wz : h.wz + h.nz;
      if (py < 1 || py >= CHUNK_HEIGHT - 1) return;

      const prevBlock = this.world.getBlock(px, py, pz);
      const belowBlock = this.world.getBlock(px, py - 1, pz);

      // Compute horizontal facing helpers
      const dxPl = this.playerPos.x - (px + 0.5);
      const dzPl = this.playerPos.z - (pz + 0.5);
      const facingTowardPlayer: FurnaceFacing =
        Math.abs(dxPl) > Math.abs(dzPl) ? (dxPl >= 0 ? 'E' : 'W') : dzPl >= 0 ? 'S' : 'N';
      const lookX = -Math.sin(this.yaw);
      const lookZ = -Math.cos(this.yaw);
      const facingLookDir: FurnaceFacing =
        Math.abs(lookX) > Math.abs(lookZ) ? (lookX >= 0 ? 'E' : 'W') : lookZ >= 0 ? 'S' : 'N';

      // Dedicated Torch Placement (floor & wall attachment; never hangs from ceiling)
      let torchFacing: 'UP' | 'N' | 'S' | 'E' | 'W' | null = null;
      let ladderFacing: 'N' | 'S' | 'E' | 'W' | null = null;
      let pendingMeta: BlockMeta | null = null;

      if (def.blockId === BLOCK_IDS.TORCH) {
        if (!replaceThinSnow && h.ny < 0) return;
        const canReplaceTarget =
          prevBlock === BLOCK_IDS.AIR ||
          (replaceThinSnow && prevBlock === BLOCK_IDS.SNOW_LAYER);
        if (!canReplaceTarget) return;

        if (replaceThinSnow || h.ny > 0) {
          if (!isTorchSupportedOn(belowBlock)) return;
          torchFacing = 'UP';
        } else {
          if (!isTorchSupportedOn(h.blockId)) return;
          torchFacing = h.nx > 0 ? 'E' : h.nx < 0 ? 'W' : h.nz > 0 ? 'S' : 'N';
        }
      } else if (def.blockId === BLOCK_IDS.LADDER) {
        if (replaceThinSnow || h.ny !== 0) return;
        if (prevBlock !== BLOCK_IDS.AIR || !isLadderSupportedOn(h.blockId)) return;
        ladderFacing = h.nx > 0 ? 'E' : h.nx < 0 ? 'W' : h.nz > 0 ? 'S' : 'N';
        pendingMeta = { facing: ladderFacing };
      } else if (def.blockId === BLOCK_IDS.VINE) {
        if (replaceThinSnow || h.ny !== 0) return;
        if (prevBlock !== BLOCK_IDS.AIR || !BLOCKS[h.blockId]?.solid) return;
        const vineFacing: 'N' | 'S' | 'E' | 'W' = h.nx > 0 ? 'E' : h.nx < 0 ? 'W' : h.nz > 0 ? 'S' : 'N';
        pendingMeta = { facing: vineFacing };
      } else if (def.blockId === BLOCK_IDS.BED) {
        const bedFacing = facingLookDir;
        const [bdx, bdz] = getBedPartnerOffset(bedFacing, 'foot');
        const headX = px + bdx;
        const headZ = pz + bdz;
        const headPrev = this.world.getBlock(headX, py, headZ);
        const headBelow = this.world.getBlock(headX, py - 1, headZ);
        const footOk = canPlaceBlockAt(def.blockId, prevBlock, belowBlock, replaceThinSnow);
        const headOk = canPlaceBlockAt(def.blockId, headPrev, headBelow, false);
        const headOverlapsPlayer = doesPlayerAabbOverlapBlock(
          this.playerPos.x,
          this.playerPos.y,
          this.playerPos.z,
          PLAYER_RADIUS,
          PLAYER_HEIGHT,
          headX,
          py,
          headZ,
          BLOCK_IDS.BED
        );
        if (!footOk || !headOk || headOverlapsPlayer) {
          this.onStateSignal({ type: 'toast', message: getUI(this.settings.language).toastBedNoSpace });
          return;
        }
        pendingMeta = { facing: bedFacing, bedPart: 'foot' };
      } else if (def.blockId === BLOCK_IDS.WOODEN_DOOR) {
        if (py + 1 >= CHUNK_HEIGHT - 1) return;
        const aboveTarget = this.world.getBlock(px, py + 1, pz);
        if (
          !isDoorSupportedOn(belowBlock) ||
          !canPlaceBlockAt(def.blockId, prevBlock, belowBlock, replaceThinSnow) ||
          (aboveTarget !== BLOCK_IDS.AIR && BLOCKS[aboveTarget]?.solid)
        ) {
          return;
        }
        pendingMeta = { facing: facingTowardPlayer, open: false, half: 'bottom' };
      } else if (!canPlaceBlockAt(def.blockId, prevBlock, belowBlock, replaceThinSnow)) {
        return;
      }

      let doubleChestPartner: { x: number; y: number; z: number; meta: BlockMeta } | null = null;
      if (isStairBlock(def.blockId)) {
        pendingMeta = { facing: facingLookDir };
      } else if (isSlabBlock(def.blockId)) {
        pendingMeta = { half: h.ny < 0 ? 'top' : 'bottom' };
      } else if (def.blockId === BLOCK_IDS.FENCE_GATE) {
        pendingMeta = { facing: facingTowardPlayer, open: false };
      } else if (def.blockId === BLOCK_IDS.STORAGE_CHEST) {
        pendingMeta = { facing: facingTowardPlayer };
        const isSneaking = isActionHeldInSet(this.keys, 'sneak', this.settings.keyBindings);
        if (!isSneaking) {
          const horizDirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          // Pass 1: pair along existing neighbor's facing axis
          for (const [dx, dz] of horizDirs) {
            const nx = px + dx;
            const nz = pz + dz;
            if (this.world.getBlock(nx, py, nz) !== BLOCK_IDS.STORAGE_CHEST) continue;
            const nbMeta = this.world.blockMeta.get(`${nx},${py},${nz}`);
            if (nbMeta?.chestHalf) continue;
            const nbFacing = normalizeCardinalFacing(nbMeta?.facing, 'S');
            const [ldx, ldz] = getDoubleChestPartnerOffset(nbFacing, 'left');
            if (px === nx + ldx && pz === nz + ldz) {
              pendingMeta = { facing: nbFacing, chestHalf: 'right' };
              doubleChestPartner = { x: nx, y: py, z: nz, meta: { ...nbMeta, facing: nbFacing, chestHalf: 'left' } };
              break;
            }
            if (px === nx - ldx && pz === nz - ldz) {
              pendingMeta = { facing: nbFacing, chestHalf: 'left' };
              doubleChestPartner = { x: nx, y: py, z: nz, meta: { ...nbMeta, facing: nbFacing, chestHalf: 'right' } };
              break;
            }
          }
          // Pass 2: pair along player's facing axis if neighbor was rotated differently
          if (!doubleChestPartner) {
            const [ldx, ldz] = getDoubleChestPartnerOffset(facingTowardPlayer, 'left');
            for (const [dx, dz] of horizDirs) {
              const nx = px + dx;
              const nz = pz + dz;
              if (this.world.getBlock(nx, py, nz) !== BLOCK_IDS.STORAGE_CHEST) continue;
              const nbMeta = this.world.blockMeta.get(`${nx},${py},${nz}`);
              if (nbMeta?.chestHalf) continue;
              if (px === nx + ldx && pz === nz + ldz) {
                pendingMeta = { facing: facingTowardPlayer, chestHalf: 'right' };
                doubleChestPartner = { x: nx, y: py, z: nz, meta: { ...nbMeta, facing: facingTowardPlayer, chestHalf: 'left' } };
                break;
              }
              if (px === nx - ldx && pz === nz - ldz) {
                pendingMeta = { facing: facingTowardPlayer, chestHalf: 'left' };
                doubleChestPartner = { x: nx, y: py, z: nz, meta: { ...nbMeta, facing: facingTowardPlayer, chestHalf: 'right' } };
                break;
              }
            }
          }
        }
      } else if (def.blockId === BLOCK_IDS.TREASURE_CHEST) {
        pendingMeta = { facing: facingTowardPlayer };
      }

      // Prevent trapping player inside solid placed block (respecting fractional snow layer, slab, stair, door height)
      if (bDef?.solid) {
        const placeLayers = def.blockId === BLOCK_IDS.SNOW_LAYER ? 1 : 8;
        if (
          doesPlayerAabbOverlapBlock(
            this.playerPos.x,
            this.playerPos.y,
            this.playerPos.z,
            PLAYER_RADIUS,
            PLAYER_HEIGHT,
            px,
            py,
            pz,
            def.blockId,
            0,
            placeLayers,
            pendingMeta ?? undefined
          )
        ) {
          return;
        }
      }

      if (def.blockId === BLOCK_IDS.SNOW_LAYER) {
        this.world.setSnowLayer(px, py, pz, 1, true, true);
      } else if (def.blockId === BLOCK_IDS.TORCH && torchFacing) {
        this.world.blockMeta.set(`${px},${py},${pz}`, { facing: torchFacing });
        this.world.setBlock(px, py, pz, BLOCK_IDS.TORCH, true, true);
      } else if (def.blockId === BLOCK_IDS.WOODEN_DOOR && pendingMeta) {
        this.world.blockMeta.set(`${px},${py},${pz}`, { ...pendingMeta, half: 'bottom' });
        this.world.setBlock(px, py, pz, BLOCK_IDS.WOODEN_DOOR, true, true);
        this.world.blockMeta.set(`${px},${py + 1},${pz}`, { ...pendingMeta, half: 'top' });
        this.world.setBlock(px, py + 1, pz, BLOCK_IDS.WOODEN_DOOR, true, true);
      } else if (def.blockId === BLOCK_IDS.BED && pendingMeta) {
        const bedFacing = normalizeCardinalFacing(pendingMeta.facing, 'S');
        const [bdx, bdz] = getBedPartnerOffset(bedFacing, 'foot');
        this.world.blockMeta.set(`${px},${py},${pz}`, { facing: bedFacing, bedPart: 'foot' });
        this.world.setBlock(px, py, pz, BLOCK_IDS.BED, true, true);
        this.world.blockMeta.set(`${px + bdx},${py},${pz + bdz}`, { facing: bedFacing, bedPart: 'head' });
        this.world.setBlock(px + bdx, py, pz + bdz, BLOCK_IDS.BED, true, true);
      } else {
        if (pendingMeta) {
          this.world.blockMeta.set(`${px},${py},${pz}`, pendingMeta);
        }
        this.world.setBlock(px, py, pz, def.blockId, true, true);
        if (doubleChestPartner) {
          this.world.setBlockMeta(
            doubleChestPartner.x,
            doubleChestPartner.y,
            doubleChestPartner.z,
            doubleChestPartner.meta
          );
        }
      }
      if (def.blockId === BLOCK_IDS.FURNACE) {
        const fState = createFurnaceState(facingTowardPlayer);
        this.furnaces.set(`${px},${py},${pz}`, fState);
        this.world.setBlockMeta(px, py, pz, { facing: facingTowardPlayer, lit: false });
      }
      this.swingTimer = 0.18;
      _tmpVecA.set(px + 0.5, py + 0.5, pz + 0.5);
      this.audio.playBlockHit(bDef.materialClass, 0.5, _tmpVecA);
      this.aiManager.emitSound(_tmpVecA, 'block_place', 1.0);
      this.playerProfile.blocksBuilt++;
      if (py > this.world.getSurfaceY(px, pz) + 3) {
        this.playerProfile.highBuildingEvents++;
      }
      if (this.gameMode === 'survival') {
        this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
        this.syncHeldItemModel();
        this.emitInventorySignal();
      }
    }
  }

  private stepInteractionAndHand(dt: number, _lookDirArg: THREE.Vector3): void {
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.swingTimer = Math.max(0, this.swingTimer - dt);
    this.miningHitPulse = Math.max(0, this.miningHitPulse - dt * 5.0);
    this.eatAnimTimer = Math.max(0, this.eatAnimTimer - dt);
    this.eatPostDelay = Math.max(0, this.eatPostDelay - dt);
    this.bowNoArrowToastCooldown = Math.max(0, this.bowNoArrowToastCooldown - dt);
    this.rightClickCooldown = Math.max(0, this.rightClickCooldown - dt);
    this.damagePulse = Math.max(0, this.damagePulse - dt * 2.2);

    this.getAimOriginAndDir(_tmpVecA, _lookDir);
    const boatHit = this.raycastBoat(_tmpVecA, _lookDir, 4.8);
    this.lastTargetBoat = boatHit;

    const hit = boatHit ? null : this.world.raycast(_tmpVecA, _lookDir, 5.2);
    this.lastTargetHit = hit;
    const ui = getUI(this.settings.language);

    if (this.ridingBoatId !== null) {
      this.highlightMesh.visible = false;
      this.targetInteractionHint = formatBoatHint(this.settings.keyBindings, this.settings.language);
    } else if (boatHit) {
      this.highlightMesh.visible = false;
      this.targetInteractionHint = ui.hintBoatBoard;
    } else if (hit) {
      this.highlightMesh.visible = true;
      const pulse = 0.55 + 0.35 * Math.sin(this.simTime * 5.0);
      (this.highlightMesh.material as THREE.LineBasicMaterial).opacity = pulse;
      const hScale = 1.0 + this.miningHitPulse * 0.028;
      if (hit.blockId === BLOCK_IDS.TORCH) {
        const [tipX, tipY, tipZ] = this.world.getTorchTipPosition(hit.wx, hit.wy, hit.wz);
        this.highlightMesh.position.set(tipX, tipY - 0.32, tipZ);
        this.highlightMesh.scale.set(hScale * 0.28, hScale * 0.72, hScale * 0.28);
      } else if (isSlabBlock(hit.blockId)) {
        const slabHalf = this.world.blockMeta.get(`${hit.wx},${hit.wy},${hit.wz}`)?.half ?? 'bottom';
        const sH = slabHalf === 'double' ? 1.0 : 0.5;
        const sY = slabHalf === 'top' ? hit.wy + 0.75 : hit.wy + sH * 0.5;
        this.highlightMesh.position.set(hit.wx + 0.5, sY, hit.wz + 0.5);
        this.highlightMesh.scale.set(hScale, hScale * sH, hScale);
      } else {
        const hitHeightFrac =
          hit.blockId === BLOCK_IDS.SNOW_LAYER
            ? getSnowLayerHeight(this.world.getSnowLayers(hit.wx, hit.wy, hit.wz))
            : hit.blockId === BLOCK_IDS.BED
              ? 0.5625
              : hit.blockId === BLOCK_IDS.LILY_PAD
                ? 0.08
                : 1.0;
        this.highlightMesh.position.set(hit.wx + 0.5, hit.wy + hitHeightFrac * 0.5, hit.wz + 0.5);
        const xzInset = hit.blockId === BLOCK_IDS.CACTUS ? 0.875 : 1.0;
        this.highlightMesh.scale.set(hScale * xzInset, hScale * hitHeightFrac, hScale * xzInset);
      }
      if (hit.blockId === BLOCK_IDS.CRAFTING_TABLE) {
        this.targetInteractionHint = ui.hintCraftingTable;
      } else if (hit.blockId === BLOCK_IDS.FURNACE) {
        this.targetInteractionHint = ui.hintFurnace;
      } else if (hit.blockId === BLOCK_IDS.BED) {
        this.targetInteractionHint = ui.hintBed;
      } else if (hit.blockId === BLOCK_IDS.TREASURE_CHEST) {
        this.targetInteractionHint = ui.hintChest;
      } else if (hit.blockId === BLOCK_IDS.STORAGE_CHEST) {
        const chestMeta = this.world.blockMeta.get(`${hit.wx},${hit.wy},${hit.wz}`);
        this.targetInteractionHint = chestMeta?.chestHalf ? ui.hintDoubleChest : ui.hintStorageChest;
      } else if (hit.blockId === BLOCK_IDS.WOODEN_DOOR) {
        this.targetInteractionHint = ui.hintDoor;
      } else if (hit.blockId === BLOCK_IDS.FENCE_GATE) {
        this.targetInteractionHint = ui.hintGate;
      } else {
        const heldId = this.slots[this.hotbarIndex]?.itemId;
        if (heldId === 'water_bucket') {
          this.targetInteractionHint = ui.hintBucketPlace;
        } else if (heldId === 'bucket') {
          const wHit = this.world.raycast(_tmpVecA, _lookDir, 5.2, true);
          this.targetInteractionHint =
            wHit &&
            wHit.blockId === BLOCK_IDS.WATER &&
            this.world.getWaterLevel(wHit.wx, wHit.wy, wHit.wz) === WATER_LEVEL_SOURCE
              ? ui.hintBucketScoop
              : null;
        } else if (heldId === 'shield' && !this.isBlockingShield) {
          this.targetInteractionHint = ui.hintShieldBlock;
        } else {
          this.targetInteractionHint = null;
        }
      }
    } else {
      this.highlightMesh.visible = false;
      const heldId = this.slots[this.hotbarIndex]?.itemId;
      if (heldId === 'boat' && this.raycastWaterSurface(_tmpVecA, _lookDir, 8.0)) {
        this.targetInteractionHint = ui.hintBoatWater;
      } else if (heldId === 'bucket') {
        const wHit = this.world.raycast(_tmpVecA, _lookDir, 5.2, true);
        this.targetInteractionHint =
          wHit &&
          wHit.blockId === BLOCK_IDS.WATER &&
          this.world.getWaterLevel(wHit.wx, wHit.wy, wHit.wz) === WATER_LEVEL_SOURCE
            ? ui.hintBucketScoop
            : null;
      } else if (heldId === 'shield' && !this.isBlockingShield) {
        this.targetInteractionHint = ui.hintShieldBlock;
      } else {
        this.targetInteractionHint = null;
      }
    }

    // Mob right-click contextual prompt (Wolf taming / sitting / Animal feeding)
    if (this.ridingBoatId === null && !boatHit) {
      const heldIdNow = this.slots[this.hotbarIndex]?.itemId ?? null;
      const aimedMob = this.raycastAgent(_tmpVecA, _lookDir, 4.2);
      if (aimedMob) {
        if (aimedMob.kind === 'wolf') {
          if (!aimedMob.tamed && canTameWolfItem(heldIdNow)) {
            this.targetInteractionHint = ui.hintTameWolf;
          } else if (aimedMob.tamed) {
            this.targetInteractionHint = getWolfMeatHealAmount(heldIdNow) > 0 ? ui.hintFeedAnimal : ui.hintWolfSit;
          }
        } else if (aimedMob.kind === 'animal' && !aimedMob.isBaby && canFeedAnimalItem(aimedMob.species, heldIdNow)) {
          this.targetInteractionHint = ui.hintFeedAnimal;
        }
      }
    }

    // Continuous Mining on LMB hold with rhythmic chop cycles
    this.isMiningActive = false;
    if (this.mouseLeftDown && hit) {
      const key = `${hit.wx},${hit.wy},${hit.wz}`;
      if (key !== this.activeMineKey) {
        this.activeMineKey = key;
        this.activeMineProgress = 0;
      }

      const heldId = this.slots[this.hotbarIndex]?.itemId ?? null;
      const duration = getMiningDuration(hit.blockId, heldId, this.gameMode === 'creative');

      if (Number.isFinite(duration)) {
        this.isMiningActive = true;
        this.activeMineProgress += dt / Math.max(0.05, duration);
        this.miningSwingPhase += dt * 19.5;
        this.activeMineHitCooldown -= dt;
        const bDef = BLOCKS[hit.blockId];
        if (this.activeMineHitCooldown <= 0 && bDef) {
          this.activeMineHitCooldown = 0.28;
          this.miningHitPulse = 1.0;
          _tmpVecA.set(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5);
          this.audio.playBlockHit(bDef.materialClass, Math.min(0.9, this.activeMineProgress), _tmpVecA);
          const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? _colTileDefault;
          this.particles.spawnBurst(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5, tileAvg, 5, 2.0, 0.095);
        }

        // Show 10-stage crack texture on cube
        const stage = clamp(Math.floor(this.activeMineProgress * 10), 0, 9);
        this.updateCrackOverlay(hit, stage);

        if (this.activeMineProgress >= 1.0) {
          this.breakBlockAt(hit, heldId);
          this.activeMineProgress = 0;
          this.activeMineKey = '';
          this.crackMesh.visible = false;
        }
      } else {
        this.crackMesh.visible = false;
      }
    } else {
      this.activeMineProgress = 0;
      this.activeMineKey = '';
      this.crackMesh.visible = false;
      if (!this.mouseLeftDown) {
        this.miningSwingPhase = 0;
      }
    }

    if (this.mouseRightDown && this.rightClickCooldown <= 0) {
      this.rightClickCooldown = 0.24;
    }

    // Continuous Held-to-Eat Loop (~1.6s chew duration with rhythmic bites & crumbs)
    const sneaking = this.isActionHeld('sneak');
    const aimingInteractive =
      Boolean(boatHit) ||
      Boolean(
        hit &&
          !sneaking &&
          (hit.blockId === BLOCK_IDS.CRAFTING_TABLE ||
            hit.blockId === BLOCK_IDS.FURNACE ||
            hit.blockId === BLOCK_IDS.BED ||
            isChestBlock(hit.blockId) ||
            isDoorOrGateBlock(hit.blockId))
      );
    const activeSlot = this.slots[this.hotbarIndex];
    const canEatNow =
      this.mouseRightDown &&
      this.eatPostDelay <= 0 &&
      !aimingInteractive &&
      isEdibleNow(activeSlot?.itemId, this.hunger, this.gameMode === 'creative');

    if (this.eatSlotIndex !== this.hotbarIndex) {
      this.eatProgress = 0;
      this.eatBiteTimer = 0;
    }
    this.eatSlotIndex = this.hotbarIndex;

    const eatStep = stepEatingProgress(
      { progress: this.eatProgress, biteTimer: this.eatBiteTimer },
      canEatNow,
      dt
    );
    this.eatProgress = eatStep.progress;
    this.eatBiteTimer = eatStep.biteTimer;
    this.isEatingActive = canEatNow && !eatStep.completed && eatStep.progress > 0;

    if (eatStep.biteTriggered && activeSlot) {
      this.audio.playEat();
      const fid = activeSlot.itemId;
      const crumbHex =
        fid === 'golden_apple'
          ? '#facc15'
          : fid === 'egg'
          ? '#f5eedc'
          : fid === 'raw_cod'
          ? '#cbd5e1'
          : fid === 'clownfish'
          ? '#fb923c'
          : fid === 'pufferfish'
          ? '#fde047'
          : fid.startsWith('raw_')
          ? '#e07a68'
          : '#b45309';
      _colFoodCrumb.set(crumbHex);
      this.getAimOriginAndDir(_tmpVecA, _lookDir);
      const mouthX = _tmpVecA.x + _lookDir.x * 0.42;
      const mouthY = _tmpVecA.y - 0.14 + _lookDir.y * 0.42;
      const mouthZ = _tmpVecA.z + _lookDir.z * 0.42;
      for (let i = 0; i < 4; i++) {
        this.particles.spawn(
          mouthX + (Math.random() - 0.5) * 0.14,
          mouthY + (Math.random() - 0.5) * 0.08,
          mouthZ + (Math.random() - 0.5) * 0.14,
          _lookDir.x * 0.85 + (Math.random() - 0.5) * 1.1,
          0.95 + Math.random() * 0.8,
          _lookDir.z * 0.85 + (Math.random() - 0.5) * 1.1,
          _colFoodCrumb,
          0.048,
          0.35 + Math.random() * 0.15,
          1.1
        );
      }
    }

    if (eatStep.completed && activeSlot) {
      const foodDef = ITEMS[activeSlot.itemId];
      if (foodDef?.hungerRestore) {
        this.hunger = Math.min(20, this.hunger + foodDef.hungerRestore);
        this.hungerSaturation = Math.min(8, this.hungerSaturation + foodDef.hungerRestore * 0.65);
        this.health = Math.min(20, this.health + (foodDef.healRestore ?? 1));
      }
      if (this.gameMode === 'survival') {
        this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
      }
      this.eatAnimTimer = 0.24;
      this.eatPostDelay = 0.25;
      this.isEatingActive = false;
      this.syncHeldItemModel();
      this.emitInventorySignal();
    }

    // Continuous Held-to-Draw Bow Loop (0.85s full draw; release RMB to fire)
    const holdingBow = activeSlot?.itemId === 'bow';
    const hasArrows = this.gameMode === 'creative' || countItemById(this.slots, 'arrow') > 0;
    const canDrawBow = this.mouseRightDown && !aimingInteractive && holdingBow && hasArrows;
    if (this.bowSlotIndex !== this.hotbarIndex) {
      this.bowDrawProgress = 0;
    }
    this.bowSlotIndex = this.hotbarIndex;
    const bowStep = stepBowDraw(this.bowDrawProgress, canDrawBow, hasArrows, dt);
    this.bowDrawProgress = bowStep.progress;
    this.isDrawingBow = canDrawBow && this.bowDrawProgress > 0;

    // Continuous Held-to-Block Shield Loop (hold RMB with Shield to raise frontal defense)
    const holdingShield = activeSlot?.itemId === 'shield';
    this.isBlockingShield = this.mouseRightDown && !aimingInteractive && holdingShield && this.ridingBoatId === null;
    this.shieldRaiseBlend = THREE.MathUtils.lerp(
      this.shieldRaiseBlend,
      this.isBlockingShield ? 1 : 0,
      Math.min(1, dt * 14)
    );
    this.shieldImpactPulse = Math.max(0, this.shieldImpactPulse - dt * 5.2);

    // First-person Hand & Held Item Motion (substantial framing + crisp chop/swing/eat/bow draw/shield brace)
    const speed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const swayX = Math.cos(this.walkBobPhase) * 0.018 * Math.min(1, speed / WALK_SPEED);
    const swayY = Math.abs(Math.sin(this.walkBobPhase)) * -0.02 * Math.min(1, speed / WALK_SPEED);
    const idleY = Math.sin(this.simTime * 2.1) * 0.007;

    const clickSwing = this.swingTimer > 0 ? Math.sin((this.swingTimer / 0.26) * Math.PI) : 0;
    const mineChop = this.isMiningActive ? 0.5 - 0.5 * Math.cos(this.miningSwingPhase) : 0;
    const mineTwist = this.isMiningActive ? Math.sin(this.miningSwingPhase) : 0;
    const activeSwing = Math.max(clickSwing, mineChop);
    const eatChewPhase = this.isEatingActive
      ? 0.5 + 0.5 * Math.sin(this.simTime * 20.0)
      : this.eatAnimTimer > 0
      ? 0.5 + 0.5 * Math.sin((this.eatAnimTimer / 0.24) * Math.PI * 2)
      : 0;
    const eatLift = this.isEatingActive
      ? Math.min(1, this.eatProgress * 4.0)
      : this.eatAnimTimer > 0
      ? Math.min(1, this.eatAnimTimer / 0.12)
      : 0;
    const eatAmt = eatLift * (0.68 + 0.32 * eatChewPhase);
    const drawAmt = this.isDrawingBow ? this.bowDrawProgress : 0;
    const drawTremor = drawAmt >= 0.92 ? Math.sin(this.simTime * 42.0) * 0.004 : 0;

    if (holdingBow) {
      updateBowDrawVisuals(this.heldItemHolder, drawAmt, this.isDrawingBow || (hasArrows && !this.isMiningActive));
      updateBowDrawVisuals(this.playerRig.heldItemAnchor, drawAmt, this.isDrawingBow || hasArrows);
      // Smoothly bring bow from hero diagonal carry into upright aimed crosshair stance while drawing
      this.heldItemHolder.rotation.set(
        THREE.MathUtils.lerp(-0.05, -0.02, drawAmt),
        THREE.MathUtils.lerp(-0.44, -0.04, drawAmt),
        THREE.MathUtils.lerp(0.24, 0.03, drawAmt)
      );
      this.heldItemHolder.position.set(
        THREE.MathUtils.lerp(-0.08, -0.03, drawAmt),
        THREE.MathUtils.lerp(0.02, 0.05, drawAmt),
        THREE.MathUtils.lerp(-0.10, -0.14, drawAmt)
      );
    }

    const isEmpty = !this.slots[this.hotbarIndex];
    const holdingMap = this.slots[this.hotbarIndex]?.itemId === 'treasure_map';

    if (holdingMap) {
      this.updateHeldTreasureMapTexture(false);
      const targetInspect = this.treasureMapInspect ? 1 : 0;
      this.treasureMapInspectBlend = THREE.MathUtils.lerp(
        this.treasureMapInspectBlend,
        targetInspect,
        Math.min(1, dt * 10)
      );
      const ib = this.treasureMapInspectBlend;
      // Lower-right readable carry pose -> raised center inspection pose on right-click
      const mapX = THREE.MathUtils.lerp(0.25, 0.0, ib) + swayX * (1 - ib * 0.65);
      const mapY = THREE.MathUtils.lerp(-0.15, -0.02, ib) + (swayY + idleY) * (1 - ib * 0.65);
      const mapZ = THREE.MathUtils.lerp(-0.56, -0.44, ib);
      this.handRoot.position.set(mapX, mapY, mapZ);
      this.handRoot.rotation.set(
        THREE.MathUtils.lerp(-0.14, -0.02, ib),
        THREE.MathUtils.lerp(-0.24, 0.0, ib),
        THREE.MathUtils.lerp(0.04, 0.0, ib)
      );
      return;
    }

    if (holdingShield) {
      const sb = this.shieldRaiseBlend;
      const imp = this.shieldImpactPulse;
      this.heldItemHolder.position.set(
        THREE.MathUtils.lerp(-0.06, -0.22, sb),
        THREE.MathUtils.lerp(-0.02, 0.08, sb) - imp * 0.03,
        THREE.MathUtils.lerp(-0.10, -0.02, sb) + imp * 0.08
      );
      this.heldItemHolder.rotation.set(
        THREE.MathUtils.lerp(0.06, -0.04, sb) + imp * 0.16,
        THREE.MathUtils.lerp(-0.36, -0.08, sb),
        THREE.MathUtils.lerp(0.08, 0.16, sb) - imp * 0.10
      );
    }

    const baseX = isEmpty ? 0.46 : 0.39;
    const baseY = isEmpty ? -0.34 : -0.33;
    const baseZ = isEmpty ? -0.44 : -0.54;

    this.handRoot.position.set(
      baseX + swayX * (1 - this.shieldRaiseBlend * 0.7) - activeSwing * 0.16 - eatAmt * 0.24 - drawAmt * 0.14 + drawTremor,
      baseY + (swayY + idleY) * (1 - this.shieldRaiseBlend * 0.65) - activeSwing * 0.09 + eatAmt * 0.17 + drawAmt * 0.11,
      baseZ - activeSwing * 0.18 + eatAmt * 0.14 + drawAmt * 0.12
    );
    this.handRoot.rotation.set(
      -activeSwing * 0.88 + eatAmt * 0.36 + drawAmt * 0.05,
      activeSwing * 0.34 + mineTwist * 0.15 + drawAmt * 0.08,
      activeSwing * 0.24 + mineTwist * 0.12 + drawAmt * 0.05
    );
  }

  private getActiveTreasureTarget(): { x: number; z: number } | null {
    const heldSlot = this.slots[this.hotbarIndex];
    if (!heldSlot || heldSlot.itemId !== 'treasure_map') return null;
    if (heldSlot.treasureTarget) return heldSlot.treasureTarget;
    const site = getBuriedTreasureSiteForRuin(-76, -6, this.seed);
    return { x: site.x, z: site.z };
  }

  private createHeldTreasureMapMesh(): THREE.Group {
    if (!this.heldMapCanvas) {
      this.heldMapCanvas = document.createElement('canvas');
      this.heldMapCanvas.width = TREASURE_MAP_RES;
      this.heldMapCanvas.height = TREASURE_MAP_RES;
      this.heldMapCtx = this.heldMapCanvas.getContext('2d');
      this.heldMapTexture = new THREE.CanvasTexture(this.heldMapCanvas);
      this.heldMapTexture.colorSpace = THREE.SRGBColorSpace;
      this.heldMapTexture.minFilter = THREE.LinearFilter;
      this.heldMapTexture.magFilter = THREE.LinearFilter;
      this.heldMapTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    }

    const group = new THREE.Group();
    const mapSize = 0.34;

    // Front live cartographic chart face (MeshBasicMaterial keeps parchment crisp & readable in any lighting)
    const frontMat = new THREE.MeshBasicMaterial({
      map: this.heldMapTexture,
      toneMapped: false,
    });
    const frontPlane = new THREE.Mesh(new THREE.PlaneGeometry(mapSize, mapSize), frontMat);
    frontPlane.position.set(0, 0, 0.004);
    frontPlane.userData.disposeMaterial = true;
    group.add(frontPlane);

    // Warm parchment backing sheet for thickness
    const backMat = new THREE.MeshStandardMaterial({
      color: 0xcab07e,
      roughness: 0.9,
      metalness: 0.02,
    });
    const backSheet = new THREE.Mesh(new THREE.BoxGeometry(mapSize + 0.014, mapSize + 0.012, 0.006), backMat);
    backSheet.userData.disposeMaterial = true;
    group.add(backSheet);

    // Carved wooden scroll dowels (top & bottom) with brass endcaps
    const dowelMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.78, metalness: 0.05 });
    const knobMat = new THREE.MeshStandardMaterial({ color: 0xd4a446, roughness: 0.35, metalness: 0.65 });
    const dowelLen = mapSize + 0.064;
    for (const sy of [-1, 1]) {
      const dowel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, dowelLen, 10), dowelMat);
      dowel.rotation.z = Math.PI * 0.5;
      dowel.position.set(0, sy * (mapSize * 0.5 + 0.008), 0.002);
      dowel.userData.disposeMaterial = true;
      group.add(dowel);

      for (const sx of [-1, 1]) {
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), knobMat);
        knob.position.set(sx * (dowelLen * 0.5 + 0.004), sy * (mapSize * 0.5 + 0.008), 0.002);
        knob.userData.disposeMaterial = true;
        group.add(knob);
      }
    }

    // Subtle right-hand thumb/forearm gripping the right edge of the scroll
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a780, roughness: 0.85, metalness: 0.02 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.88, metalness: 0.02 });
    const handThumb = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.075, 0.036), skinMat);
    handThumb.position.set(mapSize * 0.5 + 0.008, -0.055, 0.004);
    handThumb.rotation.z = 0.12;
    handThumb.userData.disposeMaterial = true;
    group.add(handThumb);

    const wrist = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.14, 0.064), sleeveMat);
    wrist.position.set(mapSize * 0.5 + 0.032, -0.155, -0.006);
    wrist.rotation.z = -0.18;
    wrist.userData.disposeMaterial = true;
    group.add(wrist);

    return group;
  }

  private updateHeldTreasureMapTexture(force: boolean): void {
    const target = this.getActiveTreasureTarget();
    if (!target || !this.heldMapCtx || !this.heldMapTexture) return;
    if (!force && this.simTime - this.heldMapLastDrawTime < 0.08) return;
    this.heldMapLastDrawTime = this.simTime;

    const baseKey = `${this.seed}:${target.x},${target.z}:${this.settings.language}`;
    if (baseKey !== this.heldMapBaseKey || !this.heldMapBaseCanvas || !this.heldMapBounds) {
      this.heldMapBaseKey = baseKey;
      const built = buildTreasureMapBaseCanvas(
        this.seed,
        target.x,
        target.z,
        this.settings.language,
        TREASURE_MAP_RES
      );
      this.heldMapBaseCanvas = built.canvas;
      this.heldMapBounds = built.bounds;
    }

    const dx = target.x + 0.5 - this.playerPos.x;
    const dz = target.z + 0.5 - this.playerPos.z;
    const nearTarget = Math.hypot(dx, dz) <= 4.5;

    renderTreasureMapFrame(
      this.heldMapCtx,
      this.heldMapBaseCanvas,
      this.heldMapBounds,
      this.playerPos.x,
      this.playerPos.z,
      this.yaw,
      target.x,
      target.z,
      nearTarget,
      this.simTime
    );
    this.heldMapTexture.needsUpdate = true;
  }

  private updateCrackOverlay(hit: RaycastHit, stage: number): void {
    this.crackMesh.visible = true;
    const hitHeightFrac =
      hit.blockId === BLOCK_IDS.SNOW_LAYER
        ? getSnowLayerHeight(this.world.getSnowLayers(hit.wx, hit.wy, hit.wz))
        : 1.0;
    this.crackMesh.position.set(hit.wx + 0.5, hit.wy + hitHeightFrac * 0.5, hit.wz + 0.5);
    this.crackMesh.scale.set(1, hitHeightFrac, 1);
    const uvAttr = this.crackMesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const u0 = stage / 10;
    const u1 = (stage + 1) / 10;
    // BoxGeometry has 24 vertices (4 per face)
    for (let i = 0; i < uvAttr.count; i += 4) {
      uvAttr.setXY(i, u0, 1);
      uvAttr.setXY(i + 1, u1, 1);
      uvAttr.setXY(i + 2, u0, 0);
      uvAttr.setXY(i + 3, u1, 0);
    }
    uvAttr.needsUpdate = true;
  }

  private breakBlockAt(hit: RaycastHit, heldId: string | null): void {
    const bDef = BLOCKS[hit.blockId];
    if (!bDef || hit.blockId === BLOCK_IDS.BEDROCK) return;

    const posKey = `${hit.wx},${hit.wy},${hit.wz}`;
    const brokenFurnace = hit.blockId === BLOCK_IDS.FURNACE ? this.furnaces.get(posKey) : undefined;
    if (hit.blockId === BLOCK_IDS.FURNACE) {
      this.furnaces.delete(posKey);
      if (this.activeFurnaceKey === posKey) {
        this.activeFurnaceKey = null;
      }
    }
    let brokenChest: SlotArray | undefined;
    if (isChestBlock(hit.blockId)) {
      this.syncGeneratedChests();
      brokenChest = this.chests.get(posKey);
      // If a naturally generated treasure/mine/ruin chest is broken before ever being opened,
      // resolve its deterministic loot table so its contents spill onto the ground rather than vanishing.
      if (!brokenChest && hit.blockId === BLOCK_IDS.TREASURE_CHEST) {
        const genInfo = this.world.generatedChests.get(posKey);
        if (genInfo?.kind === 'ruin' && genInfo.ruinX !== undefined && genInfo.ruinZ !== undefined) {
          brokenChest = generateSunkenRuinChestLoot(genInfo.ruinX, genInfo.ruinZ, this.seed);
        } else if (genInfo?.kind === 'mine') {
          brokenChest = generateMineChestLoot(hit.wx, hit.wz, this.seed);
        } else if (genInfo?.kind === 'buried') {
          brokenChest = generateBuriedTreasureChestLoot(hit.wx, hit.wz, this.seed);
        }
      }
      this.chests.delete(posKey);
      this.world.generatedChests.delete(posKey);
      if (this.activeChestKey === posKey || this.activeChestPartnerKey === posKey) {
        this.activeChestKey = null;
        this.activeChestPartnerKey = null;
      }
    }
    const prevMeta = this.world.blockMeta.get(posKey);
    const isDoubleSlab = isSlabBlock(hit.blockId) && prevMeta?.half === 'double';
    // When breaking either half of a 2-block Wooden Door, cleanly clear the partner half too
    if (hit.blockId === BLOCK_IDS.WOODEN_DOOR) {
      const isTop = prevMeta?.half === 'top' || this.world.getBlock(hit.wx, hit.wy - 1, hit.wz) === BLOCK_IDS.WOODEN_DOOR;
      const partnerY = isTop ? hit.wy - 1 : hit.wy + 1;
      if (partnerY > 0 && partnerY < CHUNK_HEIGHT && this.world.getBlock(hit.wx, partnerY, hit.wz) === BLOCK_IDS.WOODEN_DOOR) {
        this.world.setBlock(hit.wx, partnerY, hit.wz, BLOCK_IDS.AIR, true, true);
      }
    }
    // When breaking either half of a 2-block Bed, clear its partner half too (and clear bedSpawn if it pointed here)
    if (hit.blockId === BLOCK_IDS.BED) {
      const [bdx, bdz] = getBedPartnerOffset(prevMeta?.facing, prevMeta?.bedPart ?? 'foot');
      const px2 = hit.wx + bdx;
      const pz2 = hit.wz + bdz;
      if (this.world.getBlock(px2, hit.wy, pz2) === BLOCK_IDS.BED) {
        this.world.setBlock(px2, hit.wy, pz2, BLOCK_IDS.AIR, true, true);
      }
      if (
        this.bedSpawn &&
        this.bedSpawn.bedPos[1] === hit.wy &&
        ((this.bedSpawn.bedPos[0] === hit.wx && this.bedSpawn.bedPos[2] === hit.wz) ||
          (this.bedSpawn.bedPos[0] === px2 && this.bedSpawn.bedPos[2] === pz2))
      ) {
        this.bedSpawn = null;
      }
    }

    const adjacentWaterSources =
      (this.world.getWaterLevel(hit.wx + 1, hit.wy, hit.wz) === WATER_LEVEL_SOURCE ? 1 : 0) +
      (this.world.getWaterLevel(hit.wx - 1, hit.wy, hit.wz) === WATER_LEVEL_SOURCE ? 1 : 0) +
      (this.world.getWaterLevel(hit.wx, hit.wy, hit.wz + 1) === WATER_LEVEL_SOURCE ? 1 : 0) +
      (this.world.getWaterLevel(hit.wx, hit.wy, hit.wz - 1) === WATER_LEVEL_SOURCE ? 1 : 0);
    const underwaterSourceFill =
      hit.wy <= WATER_LEVEL &&
      (adjacentWaterSources >= 2 ||
        (this.world.isWater(hit.wx, hit.wy + 1, hit.wz) && adjacentWaterSources >= 1));
    const replacementBlock =
      isWaterLoggedPlant(hit.blockId) || underwaterSourceFill ? BLOCK_IDS.WATER : BLOCK_IDS.AIR;
    this.world.setBlock(hit.wx, hit.wy, hit.wz, replacementBlock, true, true);
    const pos = new THREE.Vector3(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5);
    this.audio.playBlockHit(bDef.materialClass, 1.0, pos);
    this.aiManager.emitSound(pos, 'block_break', 1.0);
    this.playerProfile.blocksMined++;

    const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? _colTileDefault;
    this.particles.spawnBurst(pos.x, pos.y, pos.z, tileAvg, 12, 2.8, 0.13);

    // Always spill stored container contents (chest / furnace) onto the ground on destruction
    // in both Survival and Creative modes so items never silently vanish.
    const containerDrops = [
      ...extractContainerDropStacks(
        brokenFurnace ? [brokenFurnace.input, brokenFurnace.fuel, brokenFurnace.output] : null
      ),
      ...extractContainerDropStacks(brokenChest),
    ];
    for (let di = 0; di < containerDrops.length; di++) {
      const extra = containerDrops[di];
      const extraMesh = createItemModel(extra.itemId, this.atlas);
      extraMesh.scale.setScalar(0.55);
      if (extra.treasureTarget) {
        this.droppedTreasureTargets.set(extraMesh, extra.treasureTarget);
      }
      const ang = (di / Math.max(1, containerDrops.length)) * Math.PI * 2 + Math.random() * 0.65;
      const spread = 0.14 + Math.random() * 0.14;
      const dropPos = new THREE.Vector3(
        pos.x + Math.cos(ang) * spread,
        pos.y + 0.08,
        pos.z + Math.sin(ang) * spread
      );
      const dropVel = new THREE.Vector3(
        Math.cos(ang) * (1.2 + Math.random() * 1.4),
        2.6 + Math.random() * 1.5,
        Math.sin(ang) * (1.2 + Math.random() * 1.4)
      );
      this.aiManager.spawnDroppedItem(
        extra.itemId,
        extra.count,
        dropPos,
        extraMesh,
        ITEMS[extra.itemId]?.rareGlow,
        { vel: dropVel, pickupDelay: 0.55, durability: extra.durability }
      );
    }

    if (this.gameMode === 'survival') {
      const dropItem = getBlockDrop(hit.blockId, heldId);
      if (dropItem) {
        const dropCount = isDoubleSlab ? 2 : 1;
        const dropMesh = createItemModel(dropItem, this.atlas);
        dropMesh.scale.setScalar(0.55);
        this.aiManager.spawnDroppedItem(dropItem, dropCount, pos, dropMesh, ITEMS[dropItem]?.rareGlow);
      }
      if (heldId && bDef.solid) {
        const heldDef = ITEMS[heldId];
        if (heldDef?.maxDurability) {
          const durCost = heldDef.toolKind === 'sword' && bDef.materialClass !== 'leaf' ? 2 : 1;
          this.consumeHeldToolDurability(durCost);
        }
      }
    }
  }

  // ============================================================================
  // SKY, LIGHTS, CLOUDS, POSTFX UNIFORMS
  // ============================================================================

  private updateSkyAndLights(dt: number): void {
    // 0.25 = sunrise, 0.5 = noon, 0.75 = sunset, 0.0/1.0 = midnight (continuous period = 1.0)
    const sDir = computeSunDirection(this.timeOfDay);
    _sunDir.set(sDir.x, sDir.y, sDir.z);
    _moonDir.copy(_sunDir).negate();

    const sunElev = _sunDir.y;
    const atmo = computeDayNightAtmosphere(sunElev);
    const {
      dayFactor,
      skyLuminance,
      goldenHourFactor,
      twilightFactor,
      sunIntensity,
      moonIntensity,
      hemiIntensity,
      envIntensity,
    } = atmo;
    const stormDark = this.weather.blended.cloudDarkness;
    const lightMul = this.weather.blended.lightMultiplier;

    this.skyUniforms.uSunDir.value.copy(_sunDir);
    this.skyUniforms.uMoonDir.value.copy(_moonDir);
    this.skyUniforms.uTime.value = this.simTime;
    this.skyUniforms.uCloudCover.value = this.weather.blended.cloudDensity;
    this.skyUniforms.uStorminess.value = stormDark;
    this.skyUniforms.uLightningFlash.value = this.weather.lightningFlash;
    const rainbow =
      this.weather.effectivePrecipType === 'rain' && sunElev > 0.02 && sunElev < 0.45 ? 0.8 : 0.0;
    this.skyUniforms.uRainbowStrength.value = THREE.MathUtils.lerp(
      this.skyUniforms.uRainbowStrength.value,
      rainbow,
      Math.min(1, dt * 1.5)
    );

    // Multi-stage fog transition: Night -> Blue-Hour Twilight -> Golden Sunset -> Day
    _colFog
      .copy(_colNightFog)
      .lerp(_colDayFog, dayFactor)
      .lerp(_colSunsetFog, goldenHourFactor * 0.45)
      .lerp(_colTwilightFog, twilightFactor * 0.42)
      .lerp(_colStormFog, stormDark * 0.72);
    if (this.weather.lightningFlash > 0.05) {
      _colFog.lerp(_colFlash, this.weather.lightningFlash * 0.5);
    }

    const eyesUnderwater = this.playState === 'playing' && this.eyesUnderwater;

    this.skyUniforms.uFogColor.value.copy(_colFog);
    const baseFogDens = 0.0055 * (6 / Math.max(2, this.settings.renderDistance));
    const surfaceFogDens = baseFogDens * this.weather.blended.fogMultiplier;

    if (eyesUnderwater) {
      this.fog.color.copy(_colUnderFog).multiplyScalar(0.24 + 0.76 * skyLuminance);
      this.fog.density = 0.068;
    } else {
      this.fog.color.copy(_colFog);
      this.fog.density = surfaceFogDens;
    }

    // Keep Sky Dome centered on camera
    this.skyMesh.position.copy(this.camera.position);

    // Smooth Sun, Moon & Hemisphere Lights with overlapping blue-hour crossfade (zero sudden drops)
    const warmBlend = Math.min(1, goldenHourFactor * 0.7 + twilightFactor * 0.5);
    _colSun.copy(_colSunDay).lerp(_colSunSet, warmBlend);
    this.sunLight.color.copy(_colSun);
    this.sunLight.intensity = sunIntensity * lightMul + this.weather.lightningFlash * 3.5;

    this.moonLight.color.setHex(0x88b2f2);
    this.moonLight.intensity = moonIntensity * lightMul;
    this.moonLight.position.copy(this.camera.position).addScaledVector(_moonDir, 90);

    this.hemiLight.intensity = hemiIntensity * (0.65 + 0.35 * lightMul) + this.weather.lightningFlash * 0.9;
    this.hemiLight.color.copy(_colFog).lerp(_colHemiTint, 0.35);
    _colGround.copy(_colGroundNight).lerp(_colGroundDay, dayFactor).lerp(_colGroundDusk, twilightFactor * 0.48);
    this.hemiLight.groundColor.copy(_colGround);

    // Smooth IBL ambient reflection intensity across day & twilight
    this.scene.environmentIntensity = envIntensity;

    // Texel-snapped directional shadow camera following player (§4.5)
    const targetAnchor = this.playState === 'title' ? _titleAnchor : this.playerPos;
    const shadowRes = this.sunLight.shadow.mapSize.x || 1024;
    const texelWorld = (52 * 2) / shadowRes;
    const snapX = Math.round(targetAnchor.x / texelWorld) * texelWorld;
    const snapY = Math.round(targetAnchor.y / texelWorld) * texelWorld;
    const snapZ = Math.round(targetAnchor.z / texelWorld) * texelWorld;
    _shadowSunDir.copy(_sunDir);
    if (_shadowSunDir.y < 0.05) {
      _shadowSunDir.y = 0.05;
      _shadowSunDir.normalize();
    }
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(snapX, snapY, snapZ).addScaledVector(_shadowSunDir, 95);

    // Terrain Shader Uniforms
    this.terrainUniforms.uTime.value = this.simTime;
    this.terrainUniforms.uSunDir.value.copy(_sunDir);
    this.terrainUniforms.uWetness.value = this.weather.wetness;
    this.terrainUniforms.uSnowAmount.value = this.weather.snowAmount;
    this.terrainUniforms.uWindVec.value.copy(this.weather.windVec);
    this.terrainUniforms.uCloudShadowStrength.value = 0.14 + this.weather.blended.cloudDensity * 0.25;
    this.terrainUniforms.uBounceColor.value.setRGB(
      0.28 * skyLuminance + 0.05 + twilightFactor * 0.04,
      0.26 * skyLuminance + 0.05 + twilightFactor * 0.015,
      0.21 * skyLuminance + 0.06 + twilightFactor * 0.04
    );

    // Beautiful Water Shader Uniforms (animated waves, Fresnel reflection, caustics, fog sync)
    _colSkyZenith
      .copy(_colSkyZenithNight)
      .lerp(_colSkyZenithDay, dayFactor)
      .lerp(_colSkyZenithTwilight, twilightFactor * 0.55)
      .lerp(_colStormFog, stormDark * 0.55);
    this.waterUniforms.uTime.value = this.simTime;
    this.waterUniforms.uSunDir.value.copy(_sunDir);
    this.waterUniforms.uSunColor.value.copy(_colSun);
    this.waterUniforms.uMoonDir.value.copy(_moonDir);
    this.waterUniforms.uSkyHorizon.value.copy(_colFog);
    this.waterUniforms.uSkyZenith.value.copy(_colSkyZenith);
    this.waterUniforms.uFogColor.value.copy(this.fog.color);
    this.waterUniforms.uFogDensity.value = this.fog.density;
    this.waterUniforms.uWindVec.value.copy(this.weather.windVec);
    this.waterUniforms.uStorminess.value = stormDark;
    this.waterUniforms.uLightningFlash.value = this.weather.lightningFlash;
    this.waterUniforms.uCameraUnderwater.value = eyesUnderwater ? 1.0 : 0.0;

    // Periodic PMREM sky rebake when sun moves noticeably (more frequent near horizon twilight)
    this.envBakeTimer += dt;
    const nearHorizon = Math.abs(sunElev) < 0.38;
    const bakeMinInterval = nearHorizon ? 0.35 : 1.6;
    const bakeElevThreshold = nearHorizon ? 0.012 : 0.03;
    if (!this.isSoftwareGl && this.envBakeTimer > bakeMinInterval && Math.abs(sunElev - this.lastEnvBakeSunY) > bakeElevThreshold) {
      this.envBakeTimer = 0;
      this.bakeSkyEnvironment();
    }

    // Cinematic PostFX uniforms
    if (this.cinemaUniforms) {
      const preset = QUALITY_PRESETS[this.settings.quality];
      this.cinemaUniforms.uTime.value = this.simTime;
      this.cinemaUniforms.uNightBlend.value = 1 - dayFactor;
      this.cinemaUniforms.uStormBlend.value = stormDark;
      this.cinemaUniforms.uDamagePulse.value = this.damagePulse;
      this.cinemaUniforms.uRaindrops.value =
        preset.lensRaindrops && this.weather.effectivePrecipType === 'rain' ? this.weather.blended.precipIntensity : 0.0;

      // Project sun into normalized screen space for God Rays
      _tmpVecB.copy(this.camera.position).addScaledVector(_sunDir, 100);
      _tmpVecB.project(this.camera);
      const lookingAtSun = _tmpVecB.z < 1 && sunElev > -0.05;
      this.cinemaUniforms.uSunScreenPos.value.set(_tmpVecB.x * 0.5 + 0.5, _tmpVecB.y * 0.5 + 0.5);
      const godRayFade = THREE.MathUtils.smoothstep(sunElev, -0.05, 0.22);
      this.cinemaUniforms.uGodRaysStrength.value =
        preset.godRays && lookingAtSun ? Math.max(0, 1 - stormDark) * godRayFade * 0.85 : 0.0;
    }
  }

  private updateClouds(dt: number): void {
    const preset = QUALITY_PRESETS[this.settings.quality];
    const activeLayers = this.isSoftwareGl ? 1 : preset.cloudLayers;
    const sunDir = this.skyUniforms.uSunDir.value;
    const atmo = computeDayNightAtmosphere(sunDir.y);
    const speed = this.weather.blended.cloudSpeed;

    this.terrainUniforms.uCloudOffset.value.x += this.weather.windVec.x * speed * dt * 0.002;
    this.terrainUniforms.uCloudOffset.value.y += this.weather.windVec.y * speed * dt * 0.002;

    for (let i = 0; i < this.cloudMeshes.length; i++) {
      const mesh = this.cloudMeshes[i];
      const mat = this.cloudMaterials[i];
      mesh.visible = i < activeLayers;
      if (!mesh.visible) continue;
      mesh.position.x = this.camera.position.x;
      mesh.position.z = this.camera.position.z;
      mat.uniforms.uOffset.value.x += this.weather.windVec.x * speed * dt * (0.0018 + i * 0.0005);
      mat.uniforms.uOffset.value.y += this.weather.windVec.y * speed * dt * (0.0018 + i * 0.0005);
      mat.uniforms.uDensity.value = this.weather.blended.cloudDensity;
      mat.uniforms.uDarkness.value = this.weather.blended.cloudDarkness;
      mat.uniforms.uSunDir.value.copy(sunDir);
      mat.uniforms.uSunColor.value.copy(this.sunLight.color);
      mat.uniforms.uSkyColor.value.copy(this.fog.color);
      mat.uniforms.uLightningFlash.value = this.weather.lightningFlash;
      mat.uniforms.uDayFactor.value = atmo.dayFactor;
      mat.uniforms.uTwilightFactor.value = atmo.twilightFactor;
    }
  }

  private updateAiDebug3DVisualizers(): void {
    const snap = this.aiManager.getDebugSnapshot(this.playerPos);
    const pts = snap.closestAgentDump?.pathPoints ?? [];
    if (pts.length >= 2) {
      const count = Math.min(64, pts.length);
      const posAttr = this.aiPathLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        posAttr.setXYZ(i, pts[i][0], pts[i][1] + 0.15, pts[i][2]);
      }
      posAttr.needsUpdate = true;
      this.aiPathLine.geometry.setDrawRange(0, count);
      this.aiPathLine.visible = true;
    } else {
      this.aiPathLine.geometry.setDrawRange(0, 0);
      this.aiPathLine.visible = false;
    }

    const sounds = snap.recentSoundNodes;
    for (let i = 0; i < this.aiSoundRings.length; i++) {
      const ring = this.aiSoundRings[i];
      const s = sounds[i];
      if (s) {
        ring.visible = true;
        ring.position.set(s.x, s.y + 0.1, s.z);
        ring.scale.set(s.radius * 0.35, 1, s.radius * 0.35);
      } else {
        ring.visible = false;
      }
    }
  }

  private emitInventorySignal(): void {
    this.onStateSignal({
      type: 'inventoryChanged',
      slots: this.slots,
      hotbarIndex: this.hotbarIndex,
    });
  }

  private emitArmorSignal(): void {
    this.onStateSignal({
      type: 'armorChanged',
      armor: cloneArmorSlots(this.armor),
      defense: computeArmorDefense(this.armor),
    });
  }

  private pushTelemetryNow(): void {
    const info = this.renderer.info;
    const vramEstMb = Math.round(
      (info.memory.textures * 1.4 + info.memory.geometries * 0.18 + (this.composer ? 28 : 4)) * 10
    ) / 10;
    const lang = this.settings.language;

    // Active Treasure Map compass guidance when held in hand
    let activeTreasureMap: TreasureMapTelemetry | null = null;
    const heldSlot = this.slots[this.hotbarIndex];
    if (heldSlot && heldSlot.itemId === 'treasure_map') {
      const target =
        heldSlot.treasureTarget ??
        (() => {
          const site = getBuriedTreasureSiteForRuin(-76, -6, this.seed);
          return { x: site.x, z: site.z };
        })();
      const dx = target.x + 0.5 - this.playerPos.x;
      const dz = target.z + 0.5 - this.playerPos.z;
      const distance = Math.hypot(dx, dz);
      // Forward vector of player camera yaw is (-sin(yaw), -cos(yaw))
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const dotFwd = (dx * fwdX + dz * fwdZ) / Math.max(0.001, distance);
      const dotRight = (dx * rightX + dz * rightZ) / Math.max(0.001, distance);
      const relDeg = (Math.atan2(dotRight, dotFwd) * 180) / Math.PI;
      activeTreasureMap = {
        x: target.x,
        z: target.z,
        distance,
        relativeAngleDeg: relDeg,
        nearTarget: distance <= 4.5,
        playerYaw: this.yaw,
        inspectOpen: this.treasureMapInspect,
      };
    }

    const px = Math.floor(this.playerPos.x);
    const py = Math.floor(this.playerPos.y + 0.9);
    const pz = Math.floor(this.playerPos.z);
    const biomeProfile = sampleBiomeProfile(this.playerPos.x, this.playerPos.z, this.seed);
    const biomeBlendVal = biomeProfile.desertBlend;
    const oceanBlendVal = biomeProfile.oceanBlend;
    const rawBiome = getBiomeName(biomeBlendVal, oceanBlendVal, biomeProfile.id);
    const surfH = getTerrainHeight(px, pz, this.seed);
    let caveLabel: string | null = null;
    if (py <= surfH) {
      const caveAtPlayer = sampleCaveAt(px, py, pz, surfH, oceanBlendVal, this.seed, biomeBlendVal);
      if (caveAtPlayer.carved) {
        caveLabel = getCaveTypeLabel(caveAtPlayer.caveType, lang);
      }
    }

    this.onTelemetry({
      fps: this.fps,
      low1Fps: this.low1Fps,
      pos: [this.playerPos.x, this.playerPos.y, this.playerPos.z],
      chunk: [Math.floor(this.playerPos.x / CHUNK_SIZE), Math.floor(this.playerPos.z / CHUNK_SIZE)],
      biome: getBiomeLabel(rawBiome, lang),
      caveLabel,
      weatherId: this.weather.currentId,
      weatherLabel:
        this.weather.effectivePrecipType === 'snow' && this.weather.currentId === 'rain'
          ? getWeatherLabel('snow', lang)
          : this.weather.effectivePrecipType === 'snow' && this.weather.currentId === 'thunderstorm'
            ? lang === 'en'
              ? 'Snowstorm'
              : 'Schneesturm'
            : getWeatherLabel(this.weather.currentId, lang),
      weatherIntensity: Math.round(this.weather.intensityLevel),
      timeOfDay: this.timeOfDay,
      seed: this.seed,
      quality: this.settings.quality,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      renderScale: this.renderScale,
      vramEstMb,
      health: this.health,
      hunger: this.hunger,
      air: this.air,
      armorDefense: computeArmorDefense(this.armor),
      inWater: this.inWater,
      eyesUnderwater: this.eyesUnderwater,
      flying: this.flying,
      sprinting: this.sprinting,
      muted: this.audio.muted,
      pointerLocked: this.pointerLocked,
      hotbarIndex: this.hotbarIndex,
      slots: this.slots,
      armor: cloneArmorSlots(this.armor),
      unlockedRecipes: Array.from(this.unlockedRecipes),
      mode: this.gameMode,
      role: this.playerRole,
      cameraMode: this.cameraMode,
      isSoftwareGl: this.isSoftwareGl,
      aiDebug: this.aiManager.getDebugSnapshot(this.playerPos),
      miningProgress: this.activeMineProgress,
      eatProgress: this.isEatingActive ? this.eatProgress : 0,
      bowDrawProgress: this.isDrawingBow ? this.bowDrawProgress : 0,
      isBlockingShield: this.isBlockingShield,
      arrowCount: countItemById(this.slots, 'arrow'),
      targetInteractionHint: this.targetInteractionHint,
      activeTreasureMap,
      isSleeping: Boolean(this.sleepState),
      sleepFadeOpacity: this.sleepFadeOpacity,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.afterDrawTimer);
    this.unbindEvents();
    this.exitPointerLock();

    this.clearBoats();
    this.heldMapTexture?.dispose();
    this.heldMapTexture = null;
    this.heldMapCanvas = null;
    this.heldMapCtx = null;
    this.heldMapBaseCanvas = null;
    this.playerPreviewRenderer?.dispose();
    this.playerPreviewRenderer = null;
    this.playerRig.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).geometry.dispose();
      }
    });
    this.world.dispose();
    this.chunkWorkerPool?.dispose();
    this.chunkWorkerPool = null;
    this.aiManager.dispose();
    this.projectiles?.dispose();
    this.particles.dispose();
    this.weather.dispose();
    this.atlas.dispose();
    this.macroMap.dispose();
    this.cloudMap.dispose();
    this.crackTex.dispose();
    this.spriteTex.dispose();
    this.lutDay.dispose();
    this.lutNight.dispose();
    this.lutStorm.dispose();
    this.opaqueMat.dispose();
    this.cutoutMat.dispose();
    this.waterMat.dispose();
    if (this.composer) this.composer.dispose();
    if (this.envRenderTarget) this.envRenderTarget.dispose();
    if (this.roomEnvFallback) this.roomEnvFallback.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
