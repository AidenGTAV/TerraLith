// ============================================================================
// TERRALITH 3D VOXEL ENGINE: RENDERER, COMPOSER, SKY/PMREM, PHYSICS, GAMEPLAY
// ============================================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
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
  WEATHER_DEFS,
  type BlockId,
  type GameMode,
  type GameSettings,
  type QualityPresetName,
} from './constants';
import { getBiomeBlend, getBiomeName, clamp } from './noise';
import {
  addItemToInventory,
  canSprintWithHunger,
  consumeItemFromSlot,
  createFurnaceState,
  createInitialInventory,
  damageToolInSlot,
  getBlockDrop,
  getMeleeDamage,
  getMiningDuration,
  stepFurnace,
  stepSurvivalVitals,
  type FurnaceFacing,
  type FurnaceState,
  type SlotArray,
} from './rules';
import {
  createDefaultDirectorStats,
  createDefaultProfile,
  type DirectorSavedStats,
  type PlayerProfileStats,
  type SaveGameData,
} from './storage';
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
  createCinematicPostMaterial,
  createTerrainMaterials,
  type SkyUniforms,
  type TerrainShaderUniforms,
} from './shaders';
import { VoxelWorld, type RaycastHit } from './world';
import { createFirstPersonArmRig, createItemModel, renderAllItemIcons } from './models';
import { ProceduralAudioEngine } from './audio';
import { ParticleSystem } from './particles';
import { WeatherSystem } from './weather';
import { AIManager, type AIDebugSnapshot } from './ai';

export type PlayState = 'title' | 'playing' | 'paused' | 'gameover';

export interface EngineTelemetry {
  fps: number;
  low1Fps: number;
  pos: [number, number, number];
  chunk: [number, number];
  biome: string;
  weatherLabel: string;
  timeOfDay: number;
  seed: number;
  quality: QualityPresetName;
  drawCalls: number;
  triangles: number;
  renderScale: number;
  vramEstMb: number;
  health: number;
  hunger: number;
  flying: boolean;
  sprinting: boolean;
  muted: boolean;
  pointerLocked: boolean;
  hotbarIndex: number;
  slots: SlotArray;
  mode: GameMode;
  isSoftwareGl: boolean;
  aiDebug: AIDebugSnapshot;
  miningProgress: number;
  targetInteractionHint: string | null;
}

export type EngineSignal =
  | { type: 'death' }
  | { type: 'pointerLockChanged'; locked: boolean }
  | { type: 'inventoryChanged'; slots: SlotArray; hotbarIndex: number }
  | { type: 'toolBroken'; itemName: string }
  | { type: 'openCraftingTable' }
  | { type: 'openFurnace'; posKey: string }
  | { type: 'furnaceUpdated'; posKey: string; state: FurnaceState };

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

  // Post Processing
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private gtaoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private cinemaPass: ShaderPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private outputPass: OutputPass | null = null;
  private cinemaUniforms: Record<string, THREE.IUniform> | null = null;
  private lutDay: THREE.Data3DTexture;
  private lutNight: THREE.Data3DTexture;
  private lutStorm: THREE.Data3DTexture;

  // Lights
  private sunLight: THREE.DirectionalLight;
  private moonLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private furnaceLight: THREE.PointLight;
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
  private opaqueMat!: THREE.MeshStandardMaterial;
  private cutoutMat!: THREE.MeshPhysicalMaterial;

  // World, Audio, Particles, Weather, AI
  private seed = Math.floor(Math.random() * 899999 + 100000);
  private world!: VoxelWorld;
  public audio: ProceduralAudioEngine;
  private particles: ParticleSystem;
  private weather: WeatherSystem;
  private aiManager!: AIManager;
  private playerProfile: PlayerProfileStats = createDefaultProfile();
  private directorStats: DirectorSavedStats = createDefaultDirectorStats();

  // Selection Outline, Mining Crack Cube & Held Hand Rig
  private highlightMesh: THREE.LineSegments;
  private crackMesh: THREE.Mesh;
  private handRoot: THREE.Group;
  private handArmGroup: THREE.Group;
  private heldItemHolder: THREE.Group;
  private heldItemKey = '';
  private swingTimer = 0;
  private miningSwingPhase = 0;
  private miningHitPulse = 0;
  private isMiningActive = false;
  private eatAnimTimer = 0;
  private walkBobPhase = 0;
  private cameraShake = 0;
  private damagePulse = 0;

  // AI Debug 3D Visualizers (F6)
  private showAiDebug = false;
  private aiDebugGroup = new THREE.Group();
  private aiPathLine: THREE.Line;
  private aiSoundRings: THREE.LineLoop[] = [];

  // Player State
  public playState: PlayState = 'title';
  private gameMode: GameMode = 'survival';
  private playerPos = new THREE.Vector3(0.5, 36, 0.5);
  private playerVel = new THREE.Vector3(0, 0, 0);
  private yaw = 0;
  private pitch = -0.1;
  private onGround = false;
  private flying = false;
  private sprinting = false;
  private health = 20;
  private hunger = 20;
  private timeOfDay = 0.28; // Bright morning vista
  private hotbarIndex = 0;
  private slots: SlotArray = createInitialInventory();

  // Mining & Fall tracking
  private activeMineKey = '';
  private activeMineProgress = 0;
  private activeMineHitCooldown = 0;
  private attackCooldown = 0;
  private fallPeakY = 0;
  private footstepDist = 0;
  private lastWPressTime = 0;
  private lastSpacePressTime = 0;
  private lastTargetHit: RaycastHit | null = null;
  private targetInteractionHint: string | null = null;
  private furnaces = new Map<string, FurnaceState>();
  private activeFurnaceKey: string | null = null;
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

    // 1. Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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

    // 4. Lighting
    this.hemiLight = new THREE.HemisphereLight(0xaad2ff, 0x5c4f3d, 0.72);
    this.scene.add(this.hemiLight);

    this.furnaceLight = new THREE.PointLight(0xff8c38, 0, 14, 1.8);
    this.scene.add(this.furnaceLight);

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

    // 6. 3 Stacked Cloud Planes
    for (let i = 0; i < 3; i++) {
      const mat = createCloudLayerMaterial(this.cloudMap, i);
      const geo = new THREE.PlaneGeometry(780, 780);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 110 + i * 7;
      mesh.frustumCulled = false;
      this.cloudMeshes.push(mesh);
      this.cloudMaterials.push(mat);
      this.scene.add(mesh);
    }

    // 7. Audio, Particles, Weather, World, AI
    this.audio = new ProceduralAudioEngine();
    this.audio.setMasterVolume(this.settings.masterVolume);
    this.particles = new ParticleSystem(this.scene, this.spriteTex);
    this.weather = new WeatherSystem(this.scene);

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

    const oldOpaque = this.opaqueMat;
    const oldCutout = this.cutoutMat;
    this.opaqueMat = opaqueMat;
    this.cutoutMat = cutoutMat;
    this.terrainUniforms = uniforms;

    if (this.world) {
      this.world.setMaterials(this.atlas, this.opaqueMat, this.cutoutMat);
    }
    if (oldAtlas) oldAtlas.dispose();
    if (oldOpaque) oldOpaque.dispose();
    if (oldCutout) oldCutout.dispose();
  }

  private initWorldAndAI(seed: number, diffs?: Array<[string, Array<[number, number]>]>): void {
    this.seed = seed;
    if (this.world) this.world.dispose();
    if (this.aiManager) this.aiManager.dispose();

    this.world = new VoxelWorld(this.seed, this.atlas, this.opaqueMat, this.cutoutMat);
    if (diffs && diffs.length > 0) {
      this.world.loadDiffs(diffs);
    }
    this.scene.add(this.world.sceneGroup);

    // Synchronously generate spawn area (radius 2 in software WebGL, 3 in hardware) so vista & ground are ready immediately
    const syncRad = this.isSoftwareGl ? 2 : 3;
    this.world.ensureAreaSync(0, 0, syncRad);

    this.aiManager = new AIManager(
      this.scene,
      this.world,
      this.particles,
      this.audio,
      this.playerProfile,
      this.directorStats
    );

    const spawnY = this.world.getSurfaceY(0.5, 0.5);
    this.playerPos.set(0.5, spawnY, 0.5);
    this.fallPeakY = spawnY;
    this.yaw = this.pickOpenVistaYaw(0.5, spawnY, 0.5);
    this.pitch = -0.08;
    this.aiManager.spawnInitialWildlife(this.playerPos);
  }

  // Pick a yaw direction at spawn that faces open meadow rather than tree trunk/wall
  private pickOpenVistaYaw(x: number, y: number, z: number): number {
    let bestYaw = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const dir = new THREE.Vector3(-Math.sin(ang), 0, -Math.cos(ang));
      const hit = this.world.raycast(new THREE.Vector3(x, y + 1.5, z), dir, 22);
      const distScore = hit ? hit.distance : 25;
      const aheadY = this.world.getSurfaceY(x + dir.x * 8, z + dir.z * 8);
      const slopeBonus = aheadY <= y + 2 ? 4 : -4;
      const score = distScore + slopeBonus;
      if (score > bestScore) {
        bestScore = score;
        bestYaw = ang;
      }
    }
    return bestYaw;
  }

  private rebuildComposer(): void {
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    this.renderPass = null;
    this.gtaoPass = null;
    this.bloomPass = null;
    this.cinemaPass = null;
    this.smaaPass = null;
    this.outputPass = null;
    this.cinemaUniforms = null;

    if (this.isSoftwareGl || !this.settings.postProcessing) {
      return;
    }

    const preset = QUALITY_PRESETS[this.settings.quality];
    const w = Math.max(1, Math.floor((this.container.clientWidth || window.innerWidth) * this.renderScale));
    const h = Math.max(1, Math.floor((this.container.clientHeight || window.innerHeight) * this.renderScale));

    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    composer.setSize(w, h);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);
    this.renderPass = renderPass;

    if (preset.gtao) {
      const gtaoPass = new GTAOPass(this.scene, this.camera, w, h);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.68;
      composer.addPass(gtaoPass);
      this.gtaoPass = gtaoPass;
    }

    if (preset.bloom) {
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.24, 0.42, 0.88);
      composer.addPass(bloomPass);
      this.bloomPass = bloomPass;
    }

    const cinemaMat = createCinematicPostMaterial();
    cinemaMat.uniforms.tLUTDay.value = this.lutDay;
    cinemaMat.uniforms.tLUTNight.value = this.lutNight;
    cinemaMat.uniforms.tLUTStorm.value = this.lutStorm;
    cinemaMat.uniforms.uResolution.value.set(w, h);
    const cinemaPass = new ShaderPass(cinemaMat);
    composer.addPass(cinemaPass);
    this.cinemaPass = cinemaPass;
    this.cinemaUniforms = cinemaMat.uniforms;

    const smaaPass = new SMAAPass();
    composer.addPass(smaaPass);
    this.smaaPass = smaaPass;

    const outputPass = new OutputPass();
    composer.addPass(outputPass);
    this.outputPass = outputPass;

    this.composer = composer;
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

  public startNewGame(mode: GameMode): void {
    this.audio.unlock();
    this.gameMode = mode;
    this.playerProfile = createDefaultProfile();
    this.directorStats = createDefaultDirectorStats();
    const newSeed = Math.floor(Math.random() * 899999 + 100000);
    this.initWorldAndAI(newSeed);

    this.slots = createInitialInventory();
    this.furnaces.clear();
    this.activeFurnaceKey = null;
    this.furnaceLight.intensity = 0;
    if (mode === 'creative') {
      // Populate 9 exact blocks cleanly in Creative hotbar
      const creativeItems = ['grass_block', 'dirt', 'sand', 'stone', 'wood', 'leaves', 'tall_grass', 'rose', 'gravel'];
      creativeItems.forEach((id, i) => {
        this.slots[i] = { itemId: id, count: 64 };
      });
      this.flying = true;
    } else {
      // Give Survival starter axe/sword? Prompt gives bare start -> wood/tools via crafting, let's give 0 items or basic tools?
      // Prompt says: "Alle 9 Blöcke im Inventar (Creative) bzw. durch Abbauen/Sammeln (Survival)". Keep Survival clean!
      this.flying = false;
    }

    this.hotbarIndex = 0;
    this.health = 20;
    this.hunger = 20;
    this.timeOfDay = 0.28;
    this.weather.setState('sunny', 0, 0);
    this.playState = 'playing';
    this.heldItemKey = '';
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.pushTelemetryNow();
  }

  public loadSavedGame(save: SaveGameData): void {
    this.audio.unlock();
    this.gameMode = save.mode;
    this.settings = { ...DEFAULT_SETTINGS, ...save.settings };
    this.playerProfile = { ...createDefaultProfile(), ...save.playerProfile };
    this.directorStats = { ...createDefaultDirectorStats(), ...save.directorStats };
    this.applySettingsSideEffects();

    this.initWorldAndAI(save.seed, save.chunkDiffs);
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
    this.playerPos.set(save.player.x, save.player.y, save.player.z);
    this.fallPeakY = save.player.y;
    this.yaw = save.player.yaw;
    this.pitch = save.player.pitch;
    this.health = clamp(save.player.health, 1, 20);
    this.hunger = clamp(save.player.hunger, 0, 20);
    this.flying = save.mode === 'creative' ? save.player.flying : false;
    this.hotbarIndex = clamp(save.hotbarIndex, 0, 8);
    this.slots = save.inventory && save.inventory.length === 36 ? save.inventory : createInitialInventory();
    this.timeOfDay = save.timeOfDay ?? 0.28;
    this.weather.setState(
      save.weather?.current ?? 'sunny',
      save.weather?.wetness ?? 0,
      save.weather?.snowAmount ?? 0
    );

    this.playState = 'playing';
    this.heldItemKey = '';
    this.syncHeldItemModel();
    this.emitInventorySignal();
    this.pushTelemetryNow();
  }

  public buildSaveData(): SaveGameData {
    const furnacesRecord: Record<string, FurnaceState> = {};
    for (const [k, v] of this.furnaces.entries()) {
      furnacesRecord[k] = v;
    }
    return {
      version: 1,
      savedAt: new Date().toISOString(),
      seed: this.seed,
      mode: this.gameMode,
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
      timeOfDay: this.timeOfDay,
      weather: {
        current: this.weather.currentId,
        next: this.weather.nextId,
        transition: this.weather.transitionProgress,
        wetness: this.weather.wetness,
        snowAmount: this.weather.snowAmount,
      },
      settings: this.settings,
      chunkDiffs: this.world.exportDiffs(),
      furnaces: furnacesRecord,
      playerProfile: this.playerProfile,
      directorStats: this.directorStats,
    };
  }

  public setPlayState(state: PlayState): void {
    this.playState = state;
    if (state !== 'playing') {
      this.keys.clear();
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.exitPointerLock();
    }
    this.pushTelemetryNow();
  }

  public respawnPlayer(): void {
    const sy = this.world.getSurfaceY(0.5, 0.5);
    this.playerPos.set(0.5, sy + 0.2, 0.5);
    this.playerVel.set(0, 0, 0);
    this.fallPeakY = sy;
    this.health = 20;
    this.hunger = 20;
    this.damagePulse = 0;
    this.playState = 'playing';
    this.pushTelemetryNow();
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public updateSettings(next: GameSettings): void {
    const qualityChanged = next.quality !== this.settings.quality;
    const postChanged = next.postProcessing !== this.settings.postProcessing;
    const shadowChanged = next.shadowQuality !== this.settings.shadowQuality;
    this.settings = { ...next };
    this.applySettingsSideEffects(qualityChanged, postChanged, shadowChanged);
    this.pushTelemetryNow();
  }

  private applySettingsSideEffects(qualityChanged = true, postChanged = true, shadowChanged = true): void {
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.audio.setMasterVolume(this.settings.masterVolume);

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
    this.hotbarIndex = clamp(idx, 0, 8);
    this.syncHeldItemModel();
    this.emitInventorySignal();
  }

  public setInventorySlots(slots: SlotArray): void {
    this.slots = slots;
    this.syncHeldItemModel();
    this.emitInventorySignal();
  }

  public captureScreenshotDataUrl(): string {
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    return this.renderer.domElement.toDataURL('image/png');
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
    if (key === this.heldItemKey) return;
    this.heldItemKey = key;

    while (this.heldItemHolder.children.length > 0) {
      const c = this.heldItemHolder.children[0];
      this.heldItemHolder.remove(c);
      c.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    }

    if (slot) {
      const model = createItemModel(slot.itemId, this.atlas);
      const def = ITEMS[slot.itemId];
      if (def?.category === 'tool') {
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
    } else {
      this.handArmGroup.visible = true;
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
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      const rw = Math.max(1, Math.floor(w * this.renderScale));
      const rh = Math.max(1, Math.floor(h * this.renderScale));
      this.composer.setSize(rw, rh);
      if (this.cinemaUniforms) {
        this.cinemaUniforms.uResolution.value.set(rw, rh);
      }
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.playState !== 'playing') return;
    const code = e.code;

    // Double-tap W -> sprint
    if (code === 'KeyW' && !e.repeat) {
      const now = performance.now();
      if (now - this.lastWPressTime < 280 && canSprintWithHunger(this.hunger, this.gameMode === 'creative')) {
        this.sprinting = true;
      }
      this.lastWPressTime = now;
    }

    // Double-tap Space in Creative -> toggle flying
    if (code === 'Space' && !e.repeat && this.gameMode === 'creative') {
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
    if (e.code === 'KeyW') {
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
    if (this.playState !== 'playing') return;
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
      this.mouseRightDown = false;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.playState !== 'playing') return;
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

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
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
      this.afterDrawTimer = window.setTimeout(fn, 80);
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

    // Frame stats (FPS + 1% low)
    if (frameMs > 0 && frameMs < 2000) {
      this.frameTimesMs.push(frameMs);
      if (this.frameTimesMs.length > 90) this.frameTimesMs.shift();
      const avgMs = this.frameTimesMs.reduce((a, b) => a + b, 0) / this.frameTimesMs.length;
      this.fps = Math.round(1000 / Math.max(1, avgMs));
      const sorted = [...this.frameTimesMs].sort((a, b) => b - a);
      const lowIdx = Math.max(0, Math.floor(sorted.length * 0.01));
      this.low1Fps = Math.round(1000 / Math.max(1, sorted[lowIdx] || avgMs));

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
      this.world.updateStreaming(this.camera.position.x, this.camera.position.z, Math.min(this.settings.renderDistance, 4), dt);
      this.weather.update(dt, this.camera.position, this.world, this.particles, this.audio);
      this.particles.update(dt, this.camera, this.world);
      this.handRoot.visible = false;
      this.highlightMesh.visible = false;
      this.crackMesh.visible = false;
    } else if (this.playState === 'playing') {
      this.handRoot.visible = true;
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

    // Throttled telemetry to React HUD (<= 4 Hz)
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.25) {
      this.telemetryTimer = 0;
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
    const angle = t * 0.08;
    const rad = 18;
    const cx = Math.cos(angle) * rad;
    const cz = Math.sin(angle) * rad;
    const groundY = this.world.getSurfaceY(cx, cz);
    this.camera.position.set(cx, Math.max(groundY + 7.5, 36), cz);
    this.camera.lookAt(0, groundY + 1.5, 0);
  }

  private stepPlaying(dt: number): void {
    this.playerProfile.totalPlaySeconds += dt;
    const sunElev = this.skyUniforms.uSunDir.value.y;
    if (sunElev < -0.05) this.playerProfile.nightActivitySeconds += dt;
    else this.playerProfile.dayActivitySeconds += dt;

    // 1. Player Movement & Physics
    this.stepPlayerPhysics(dt);

    // 2. World Streaming + Simulation (gravity blocks, grass spread, leaf decay)
    const effectiveRenderDist = this.isSoftwareGl ? Math.min(this.settings.renderDistance, 3) : this.settings.renderDistance;
    this.world.updateStreaming(this.playerPos.x, this.playerPos.z, effectiveRenderDist, dt);

    // Emit dust puffs & soft landing thud when falling Sand/Gravel blocks land
    const landedBlocks = this.world.consumeLandedBlocks();
    for (const landed of landedBlocks) {
      const bDef = BLOCKS[landed.blockId];
      if (!bDef) continue;
      const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? new THREE.Color(0xc2b280);
      this.particles.spawnBurst(landed.x, landed.y + 0.12, landed.z, tileAvg, 7, 2.1, 0.12, 0.45);
      this.audio.playBlockHit(bDef.materialClass, 0.65, new THREE.Vector3(landed.x, landed.y, landed.z));
    }

    // 3. Weather + Lightning
    this.weather.update(dt, this.playerPos, this.world, this.particles, this.audio, (shake) => {
      if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, shake);
    });
    this.audio.updateListener(this.playerPos, this.yaw);
    this.audio.updateWeatherAmbience(
      this.weather.blended.windSpeed,
      this.weather.blended.precipType === 'rain' ? this.weather.blended.precipIntensity : 0,
      this.weather.blended.precipType === 'hail' ? this.weather.blended.precipIntensity : 0
    );

    // 4. Particles & AI
    this.particles.update(dt, this.camera, this.world);
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.aiManager.update(
      dt,
      this.playerPos,
      lookDir,
      this.health,
      this.hunger,
      sunElev,
      this.gameMode === 'creative',
      this.renderScale,
      (itemId) => createItemModel(itemId, this.atlas),
      (dmg, sourcePos) => this.damagePlayer(dmg, sourcePos)
    );

    // 5. Magnetic Dropped Item Pickup
    this.collectNearbyItems(dt);

    // 6. Raycast Target, Mining, Placing, Eating & Held Hand Animation
    this.stepInteractionAndHand(dt, lookDir);

    // 6b. Furnaces (Background smelting, lighting, embers & active UI sync)
    this.stepFurnaces(dt);

    // 7. Survival Vitals (Hunger drain & HP regen/starvation)
    if (this.gameMode === 'survival') {
      const vitals = stepSurvivalVitals({
        health: this.health,
        hunger: this.hunger,
        sprinting: this.sprinting,
        jumping: !this.onGround && !this.flying,
        dt,
      });
      this.health = vitals.health;
      this.hunger = vitals.hunger;
      if (this.health <= 0 && this.playState === 'playing') {
        this.onDeath();
      }
    }
  }

  private stepPlayerPhysics(dt: number): void {
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let mx = 0;
    let mz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) { mx += forwardX; mz += forwardZ; }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) { mx -= forwardX; mz -= forwardZ; }
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) { mx += rightX; mz += rightZ; }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) { mx -= rightX; mz -= rightZ; }

    const moveLen = Math.hypot(mx, mz);
    if (moveLen > 0) {
      mx /= moveLen;
      mz /= moveLen;
    }

    if (this.sprinting && (!canSprintWithHunger(this.hunger, this.gameMode === 'creative') || moveLen === 0)) {
      this.sprinting = false;
    }
    if (this.sprinting) {
      this.playerProfile.sprintingSeconds += dt;
    }

    // Dynamic FOV sprint kick
    const targetFov = this.settings.fov + (this.sprinting ? 4.5 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 10));
      this.camera.updateProjectionMatrix();
    }

    const sneaking = !this.flying && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const speed = this.flying
      ? (this.sprinting ? FLY_SPEED * 1.45 : FLY_SPEED)
      : this.sprinting
      ? SPRINT_SPEED
      : sneaking
      ? WALK_SPEED * 0.55
      : WALK_SPEED;

    this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, mx * speed, Math.min(1, dt * (this.onGround || this.flying ? 14 : 6)));
    this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, mz * speed, Math.min(1, dt * (this.onGround || this.flying ? 14 : 6)));

    if (this.flying) {
      let vy = 0;
      if (this.keys.has('Space')) vy += FLY_SPEED * 0.75;
      if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) vy -= FLY_SPEED * 0.75;
      this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, vy, Math.min(1, dt * 10));
      this.fallPeakY = this.playerPos.y;
    } else {
      if (this.keys.has('Space') && this.onGround) {
        this.playerVel.y = JUMP_VELOCITY;
        this.onGround = false;
        this.aiManager.emitSound(this.playerPos, 'jump', 0.8);
      }
      this.playerVel.y -= GRAVITY * dt;
    }

    // Axis-separated AABB vs Voxel solid collision
    const nx = this.playerPos.x + this.playerVel.x * dt;
    if (!this.collidesAt(nx, this.playerPos.y, this.playerPos.z)) {
      this.playerPos.x = nx;
    } else {
      this.playerVel.x = 0;
    }

    const nz = this.playerPos.z + this.playerVel.z * dt;
    if (!this.collidesAt(this.playerPos.x, this.playerPos.y, nz)) {
      this.playerPos.z = nz;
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
        if (this.gameMode === 'survival' && !this.flying && fallDist > 3.5) {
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

    // Footstep sound & AI noise emission
    const horizDist = Math.hypot(this.playerVel.x, this.playerVel.z) * dt;
    if (this.onGround && horizDist > 0.001) {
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

    // Update Camera Transform + Walk Bob + Shake
    const eyeY = this.playerPos.y + (sneaking ? PLAYER_EYE_HEIGHT - 0.18 : PLAYER_EYE_HEIGHT);
    const speedNow = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (this.onGround && speedNow > 0.25) {
      this.walkBobPhase += speedNow * dt * 2.1;
    }
    const bobY = this.onGround ? Math.sin(this.walkBobPhase * 2) * 0.032 * Math.min(1, speedNow / WALK_SPEED) : 0;
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.4);
    const shakeX = (Math.random() - 0.5) * this.cameraShake * 0.14;
    const shakeY = (Math.random() - 0.5) * this.cameraShake * 0.14;

    this.camera.position.set(this.playerPos.x + shakeX, eyeY + bobY + shakeY, this.playerPos.z);
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  private collidesAt(x: number, y: number, z: number): boolean {
    const minX = Math.floor(x - PLAYER_RADIUS);
    const maxX = Math.floor(x + PLAYER_RADIUS);
    const minY = Math.floor(y);
    const maxY = Math.floor(y + PLAYER_HEIGHT - 0.05);
    const minZ = Math.floor(z - PLAYER_RADIUS);
    const maxZ = Math.floor(z + PLAYER_RADIUS);
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          if (this.world.isSolid(bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  private damagePlayer(dmg: number, sourcePos: THREE.Vector3): void {
    if (this.gameMode === 'creative' || this.playState !== 'playing') return;
    this.health = Math.max(0, this.health - dmg);
    this.playerProfile.damageTaken += dmg;
    this.damagePulse = 1.0;
    if (this.settings.cameraShake) this.cameraShake = Math.max(this.cameraShake, 0.55);
    this.audio.playDamage(this.playerPos);

    // Knockback away from attacker
    const push = new THREE.Vector3().subVectors(this.playerPos, sourcePos).setY(0);
    if (push.lengthSq() > 0.001) {
      push.normalize();
      this.playerVel.x += push.x * 5.0;
      this.playerVel.z += push.z * 5.0;
      this.playerVel.y = Math.max(this.playerVel.y, 4.2);
    }

    if (this.health <= 0) {
      this.onDeath();
    }
  }

  private onDeath(): void {
    this.playState = 'gameover';
    this.exitPointerLock();
    this.onStateSignal({ type: 'death' });
    this.pushTelemetryNow();
  }

  private collectNearbyItems(dt: number): void {
    for (let i = this.aiManager.droppedItems.length - 1; i >= 0; i--) {
      const d = this.aiManager.droppedItems[i];
      if (d.age < 0.35) continue;
      const dist = d.pos.distanceTo(this.playerPos);
      if (dist < 2.8) {
        const pull = new THREE.Vector3().subVectors(this.playerPos.clone().add(new THREE.Vector3(0, 0.9, 0)), d.pos);
        d.pos.addScaledVector(pull.normalize(), Math.min(dist, dt * 11));
        d.mesh.position.copy(d.pos);
      }
      if (dist < 1.15) {
        const { slots, remaining } = addItemToInventory(this.slots, d.itemId, d.count);
        if (remaining < d.count) {
          this.slots = slots;
          this.audio.playUIClick(1);
          this.syncHeldItemModel();
          this.emitInventorySignal();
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
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const hitAgent = this.raycastAgent(this.camera.position, lookDir, 3.6);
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
        const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        const snapPos = this.camera.position.clone().addScaledVector(lookDir, 0.75).add(new THREE.Vector3(0, -0.18, 0));
        this.particles.spawnBurst(snapPos.x, snapPos.y, snapPos.z, new THREE.Color(0xb8864e), 10, 2.2, 0.08, 0.45);
        this.onStateSignal({
          type: 'toolBroken',
          itemName: ITEMS[res.brokenItemId]?.name ?? 'Werkzeug',
        });
        this.syncHeldItemModel();
      }
      this.emitInventorySignal();
    }
  }

  private raycastAgent(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) {
    let best: typeof this.aiManager.agents[number] | null = null;
    let bestD = maxDist;
    const tmp = new THREE.Vector3();
    for (const a of this.aiManager.agents) {
      if (a.dead) continue;
      const center = tmp.set(a.pos.x, a.pos.y + (a.species === 'zombie' ? 1.0 : 0.48), a.pos.z);
      const toA = center.clone().sub(origin);
      const proj = toA.dot(dir);
      if (proj < 0 || proj > bestD) continue;
      const perpSq = toA.lengthSq() - proj * proj;
      const radius = a.species === 'chicken' ? 0.45 : 0.72;
      if (perpSq <= radius * radius && this.world.hasLineOfSight(origin, center)) {
        bestD = proj;
        best = a;
      }
    }
    return best;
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

  private stepFurnaces(dt: number): void {
    this.furnaceParticleTimer += dt;
    this.furnaceUiSyncTimer += dt;
    const emitParticles = this.furnaceParticleTimer >= 0.18;
    if (emitParticles) this.furnaceParticleTimer = 0;
    const syncUi = this.furnaceUiSyncTimer >= 0.1;
    if (syncUi) this.furnaceUiSyncTimer = 0;

    let nearestLitDistSq = 24 * 24;
    let nearestLitPos: THREE.Vector3 | null = null;
    let nearestLitFacing: FurnaceFacing = 'S';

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

      if (stepped.isLit) {
        const dx = fx + 0.5 - this.playerPos.x;
        const dy = fy + 0.5 - this.playerPos.y;
        const dz = fz + 0.5 - this.playerPos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < nearestLitDistSq) {
          nearestLitDistSq = dSq;
          nearestLitPos = new THREE.Vector3(fx + 0.5, fy + 0.5, fz + 0.5);
          nearestLitFacing = stepped.state.facing;
        }
        if (emitParticles && dSq < 20 * 20) {
          const ox = stepped.state.facing === 'E' ? 0.56 : stepped.state.facing === 'W' ? -0.56 : 0;
          const oz = stepped.state.facing === 'S' ? 0.56 : stepped.state.facing === 'N' ? -0.56 : 0;
          this.particles.spawnBurst(
            fx + 0.5 + ox,
            fy + 0.45,
            fz + 0.5 + oz,
            new THREE.Color(0xff9234),
            1,
            0.85,
            0.06,
            0.55
          );
          this.particles.spawnBurst(
            fx + 0.5 + ox * 0.7,
            fy + 0.92,
            fz + 0.5 + oz * 0.7,
            new THREE.Color(0x525760),
            1,
            0.55,
            0.08,
            0.85
          );
        }
      }
    }

    if (nearestLitPos) {
      const lx = nearestLitFacing === 'E' ? 0.72 : nearestLitFacing === 'W' ? -0.72 : 0;
      const lz = nearestLitFacing === 'S' ? 0.72 : nearestLitFacing === 'N' ? -0.72 : 0;
      this.furnaceLight.position.set(nearestLitPos.x + lx, nearestLitPos.y + 0.15, nearestLitPos.z + lz);
      this.furnaceLight.intensity = 2.6 + Math.sin(this.simTime * 15.0) * 0.35 + Math.cos(this.simTime * 23.0) * 0.2;
    } else {
      this.furnaceLight.intensity = 0;
    }
  }

  private tryRightClickAction(): void {
    const sneaking = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    if (this.lastTargetHit && !sneaking) {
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
          this.furnaces.set(posKey, createFurnaceState(existingMeta?.facing ?? 'S'));
        }
        this.mouseRightDown = false;
        this.activeFurnaceKey = posKey;
        this.exitPointerLock();
        this.onStateSignal({ type: 'openFurnace', posKey });
        return;
      }
    }

    const slot = this.slots[this.hotbarIndex];
    if (!slot) return;
    const def = ITEMS[slot.itemId];
    if (!def) return;

    // Eat food item on RMB
    if (def.category === 'food' && def.hungerRestore && (this.hunger < 20 || this.gameMode === 'creative')) {
      this.hunger = Math.min(20, this.hunger + def.hungerRestore);
      this.health = Math.min(20, this.health + 1);
      if (this.gameMode === 'survival') {
        this.slots = consumeItemFromSlot(this.slots, this.hotbarIndex, 1);
      }
      this.eatAnimTimer = 0.38;
      this.audio.playEat();
      this.syncHeldItemModel();
      this.emitInventorySignal();
      return;
    }

    // Place block on targeted face
    if (def.category === 'block' && def.blockId && this.lastTargetHit) {
      const h = this.lastTargetHit;
      const px = h.wx + h.nx;
      const py = h.wy + h.ny;
      const pz = h.wz + h.nz;
      if (py < 1 || py >= CHUNK_HEIGHT - 1) return;

      // Prevent trapping player inside solid placed block
      const bDef = BLOCKS[def.blockId];
      if (bDef?.solid) {
        const minX = Math.floor(this.playerPos.x - PLAYER_RADIUS);
        const maxX = Math.floor(this.playerPos.x + PLAYER_RADIUS);
        const minY = Math.floor(this.playerPos.y);
        const maxY = Math.floor(this.playerPos.y + PLAYER_HEIGHT - 0.05);
        const minZ = Math.floor(this.playerPos.z - PLAYER_RADIUS);
        const maxZ = Math.floor(this.playerPos.z + PLAYER_RADIUS);
        if (px >= minX && px <= maxX && py >= minY && py <= maxY && pz >= minZ && pz <= maxZ) {
          return;
        }
      }

      const prevBlock = this.world.getBlock(px, py, pz);
      if (prevBlock === BLOCK_IDS.AIR || !BLOCKS[prevBlock]?.solid) {
        this.world.setBlock(px, py, pz, def.blockId, true, true);
        if (def.blockId === BLOCK_IDS.FURNACE) {
          const dx = this.playerPos.x - (px + 0.5);
          const dz = this.playerPos.z - (pz + 0.5);
          let facing: FurnaceFacing = 'S';
          if (Math.abs(dx) > Math.abs(dz)) {
            facing = dx >= 0 ? 'E' : 'W';
          } else {
            facing = dz >= 0 ? 'S' : 'N';
          }
          const fState = createFurnaceState(facing);
          this.furnaces.set(`${px},${py},${pz}`, fState);
          this.world.setBlockMeta(px, py, pz, { facing, lit: false });
        }
        this.swingTimer = 0.18;
        this.audio.playBlockHit(bDef.materialClass, 0.5, new THREE.Vector3(px + 0.5, py + 0.5, pz + 0.5));
        this.aiManager.emitSound(new THREE.Vector3(px + 0.5, py + 0.5, pz + 0.5), 'block_place', 1.0);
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
  }

  private stepInteractionAndHand(dt: number, lookDir: THREE.Vector3): void {
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.swingTimer = Math.max(0, this.swingTimer - dt);
    this.miningHitPulse = Math.max(0, this.miningHitPulse - dt * 5.0);
    this.eatAnimTimer = Math.max(0, this.eatAnimTimer - dt);
    this.rightClickCooldown = Math.max(0, this.rightClickCooldown - dt);
    this.damagePulse = Math.max(0, this.damagePulse - dt * 2.2);

    const hit = this.world.raycast(this.camera.position, lookDir, 5.2);
    this.lastTargetHit = hit;

    if (hit) {
      this.highlightMesh.visible = true;
      this.highlightMesh.position.set(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5);
      const pulse = 0.55 + 0.35 * Math.sin(this.simTime * 5.0);
      (this.highlightMesh.material as THREE.LineBasicMaterial).opacity = pulse;
      this.highlightMesh.scale.setScalar(1.0 + this.miningHitPulse * 0.028);
      if (hit.blockId === BLOCK_IDS.CRAFTING_TABLE) {
        this.targetInteractionHint = 'Rechtsklick: Werkbank öffnen';
      } else if (hit.blockId === BLOCK_IDS.FURNACE) {
        this.targetInteractionHint = 'Rechtsklick: Ofen öffnen';
      } else {
        this.targetInteractionHint = null;
      }
    } else {
      this.highlightMesh.visible = false;
      this.targetInteractionHint = null;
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
          this.audio.playBlockHit(bDef.materialClass, Math.min(0.9, this.activeMineProgress), new THREE.Vector3(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5));
          const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? new THREE.Color(0x888888);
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

    // First-person Hand & Held Item Motion (substantial framing + crisp chop/swing/eat)
    const speed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const swayX = Math.cos(this.walkBobPhase) * 0.018 * Math.min(1, speed / WALK_SPEED);
    const swayY = Math.abs(Math.sin(this.walkBobPhase)) * -0.02 * Math.min(1, speed / WALK_SPEED);
    const idleY = Math.sin(this.simTime * 2.1) * 0.007;

    const clickSwing = this.swingTimer > 0 ? Math.sin((this.swingTimer / 0.26) * Math.PI) : 0;
    const mineChop = this.isMiningActive ? 0.5 - 0.5 * Math.cos(this.miningSwingPhase) : 0;
    const mineTwist = this.isMiningActive ? Math.sin(this.miningSwingPhase) : 0;
    const activeSwing = Math.max(clickSwing, mineChop);
    const eatAmt = this.eatAnimTimer > 0 ? Math.sin((this.eatAnimTimer / 0.38) * Math.PI * 3) * 0.5 + 0.5 : 0;

    const isEmpty = !this.slots[this.hotbarIndex];
    const baseX = isEmpty ? 0.46 : 0.39;
    const baseY = isEmpty ? -0.34 : -0.33;
    const baseZ = isEmpty ? -0.44 : -0.54;

    this.handRoot.position.set(
      baseX + swayX - activeSwing * 0.16 - eatAmt * 0.22,
      baseY + swayY + idleY - activeSwing * 0.09 + eatAmt * 0.16,
      baseZ - activeSwing * 0.18 + eatAmt * 0.12
    );
    this.handRoot.rotation.set(
      -activeSwing * 0.88 + eatAmt * 0.35,
      activeSwing * 0.34 + mineTwist * 0.15,
      activeSwing * 0.24 + mineTwist * 0.12
    );
  }

  private updateCrackOverlay(hit: RaycastHit, stage: number): void {
    this.crackMesh.visible = true;
    this.crackMesh.position.set(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5);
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

    this.world.setBlock(hit.wx, hit.wy, hit.wz, BLOCK_IDS.AIR, true, true);
    const pos = new THREE.Vector3(hit.wx + 0.5, hit.wy + 0.5, hit.wz + 0.5);
    this.audio.playBlockHit(bDef.materialClass, 1.0, pos);
    this.aiManager.emitSound(pos, 'block_break', 1.0);
    this.playerProfile.blocksMined++;

    const tileAvg = this.atlas.tileAvgColors[bDef.tileSide] ?? new THREE.Color(0x888888);
    this.particles.spawnBurst(pos.x, pos.y, pos.z, tileAvg, 12, 2.8, 0.13);

    if (this.gameMode === 'survival') {
      const dropItem = getBlockDrop(hit.blockId, heldId);
      if (dropItem) {
        const dropMesh = createItemModel(dropItem, this.atlas);
        dropMesh.scale.setScalar(0.55);
        this.aiManager.spawnDroppedItem(dropItem, 1, pos, dropMesh, ITEMS[dropItem]?.rareGlow);
      }
      if (brokenFurnace) {
        for (const extra of [brokenFurnace.input, brokenFurnace.fuel, brokenFurnace.output]) {
          if (extra && extra.count > 0) {
            const extraMesh = createItemModel(extra.itemId, this.atlas);
            extraMesh.scale.setScalar(0.55);
            this.aiManager.spawnDroppedItem(extra.itemId, extra.count, pos, extraMesh, ITEMS[extra.itemId]?.rareGlow);
          }
        }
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
    // 0.25 = sunrise, 0.5 = noon, 0.75 = sunset, 0.0/1.0 = midnight
    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2;
    const sunDir = new THREE.Vector3(
      Math.cos(sunAngle) * 0.75,
      Math.sin(sunAngle),
      Math.sin(sunAngle * 0.5) * 0.45 + 0.25
    ).normalize();
    const moonDir = sunDir.clone().negate();

    const sunElev = sunDir.y;
    const dayFactor = THREE.MathUtils.smoothstep(sunElev, -0.15, 0.22);
    const sunsetFactor = Math.exp(-Math.pow((sunElev - 0.06) * 10, 2));
    const stormDark = this.weather.blended.cloudDarkness;
    const lightMul = this.weather.blended.lightMultiplier;

    this.skyUniforms.uSunDir.value.copy(sunDir);
    this.skyUniforms.uMoonDir.value.copy(moonDir);
    this.skyUniforms.uTime.value = this.simTime;
    this.skyUniforms.uCloudCover.value = this.weather.blended.cloudDensity;
    this.skyUniforms.uStorminess.value = stormDark;
    this.skyUniforms.uLightningFlash.value = this.weather.lightningFlash;
    const rainbow =
      this.weather.blended.precipType === 'rain' && sunElev > 0.02 && sunElev < 0.45 ? 0.8 : 0.0;
    this.skyUniforms.uRainbowStrength.value = THREE.MathUtils.lerp(
      this.skyUniforms.uRainbowStrength.value,
      rainbow,
      Math.min(1, dt * 1.5)
    );

    // Match fog color to current horizon & weather
    const dayFog = new THREE.Color(0x9bc4e6);
    const sunsetFog = new THREE.Color(0xe69562);
    const nightFog = new THREE.Color(0x0b1324);
    const stormFog = new THREE.Color(0x4a5564);
    const fogColor = nightFog
      .clone()
      .lerp(dayFog, dayFactor)
      .lerp(sunsetFog, sunsetFactor * 0.55)
      .lerp(stormFog, stormDark * 0.72);
    if (this.weather.lightningFlash > 0.05) {
      fogColor.lerp(new THREE.Color(0xdbeafe), this.weather.lightningFlash * 0.5);
    }

    this.fog.color.copy(fogColor);
    this.skyUniforms.uFogColor.value.copy(fogColor);
    const baseFogDens = 0.0055 * (6 / Math.max(2, this.settings.renderDistance));
    this.fog.density = baseFogDens * this.weather.blended.fogMultiplier;

    // Keep Sky Dome centered on camera
    this.skyMesh.position.copy(this.camera.position);

    // Sun & Moon Light intensities + colors
    const sunColor = new THREE.Color(0xfff5e2).lerp(new THREE.Color(0xff9248), sunsetFactor * 0.85);
    this.sunLight.color.copy(sunColor);
    this.sunLight.intensity =
      (2.45 * THREE.MathUtils.smoothstep(sunElev, -0.05, 0.2) * lightMul + this.weather.lightningFlash * 3.5);

    this.moonLight.color.setHex(0x88b2f2);
    this.moonLight.intensity = 0.42 * (1 - dayFactor) * lightMul;
    this.moonLight.position.copy(this.camera.position).addScaledVector(moonDir, 90);

    this.hemiLight.intensity = (0.28 + 0.58 * dayFactor) * (0.65 + 0.35 * lightMul) + this.weather.lightningFlash * 0.9;
    this.hemiLight.color.copy(fogColor).lerp(new THREE.Color(0xdbeafe), 0.35);
    this.hemiLight.groundColor.setHex(dayFactor > 0.3 ? 0x5c5342 : 0x161b26);

    // Texel-snapped directional shadow camera following player (§4.5)
    const targetAnchor = this.playState === 'title' ? new THREE.Vector3(0, 32, 0) : this.playerPos;
    const shadowRes = this.sunLight.shadow.mapSize.x || 1024;
    const texelWorld = (52 * 2) / shadowRes;
    const snapX = Math.round(targetAnchor.x / texelWorld) * texelWorld;
    const snapY = Math.round(targetAnchor.y / texelWorld) * texelWorld;
    const snapZ = Math.round(targetAnchor.z / texelWorld) * texelWorld;
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(snapX, snapY, snapZ).addScaledVector(sunDir, 95);

    // Terrain Shader Uniforms
    this.terrainUniforms.uTime.value = this.simTime;
    this.terrainUniforms.uSunDir.value.copy(sunDir);
    this.terrainUniforms.uWetness.value = this.weather.wetness;
    this.terrainUniforms.uSnowAmount.value = this.weather.snowAmount;
    this.terrainUniforms.uWindVec.value.copy(this.weather.windVec);
    this.terrainUniforms.uCloudShadowStrength.value = 0.14 + this.weather.blended.cloudDensity * 0.25;
    this.terrainUniforms.uBounceColor.value.setRGB(
      0.28 * dayFactor + 0.05,
      0.26 * dayFactor + 0.05,
      0.21 * dayFactor + 0.06
    );

    // Periodic PMREM sky rebake when sun moves noticeably (hardware GPU only)
    this.envBakeTimer += dt;
    if (!this.isSoftwareGl && this.envBakeTimer > 4.0 && Math.abs(sunElev - this.lastEnvBakeSunY) > 0.08) {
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
        preset.lensRaindrops && this.weather.blended.precipType === 'rain' ? this.weather.blended.precipIntensity : 0.0;

      // Project sun into normalized screen space for God Rays
      const sunWorld = this.camera.position.clone().addScaledVector(sunDir, 100);
      const sunNdc = sunWorld.project(this.camera);
      const lookingAtSun = sunNdc.z < 1 && sunElev > 0.02;
      this.cinemaUniforms.uSunScreenPos.value.set(sunNdc.x * 0.5 + 0.5, sunNdc.y * 0.5 + 0.5);
      this.cinemaUniforms.uGodRaysStrength.value =
        preset.godRays && lookingAtSun ? Math.max(0, 1 - stormDark) * dayFactor * 0.85 : 0.0;
    }
  }

  private updateClouds(dt: number): void {
    const preset = QUALITY_PRESETS[this.settings.quality];
    const activeLayers = this.isSoftwareGl ? 1 : preset.cloudLayers;
    const sunDir = this.skyUniforms.uSunDir.value;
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

  private pushTelemetryNow(): void {
    const info = this.renderer.info;
    const vramEstMb = Math.round(
      (info.memory.textures * 1.4 + info.memory.geometries * 0.18 + (this.composer ? 28 : 4)) * 10
    ) / 10;

    this.onTelemetry({
      fps: this.fps,
      low1Fps: this.low1Fps,
      pos: [this.playerPos.x, this.playerPos.y, this.playerPos.z],
      chunk: [Math.floor(this.playerPos.x / CHUNK_SIZE), Math.floor(this.playerPos.z / CHUNK_SIZE)],
      biome: getBiomeName(getBiomeBlend(this.playerPos.x, this.playerPos.z, this.seed)),
      weatherLabel: WEATHER_DEFS[this.weather.currentId].label,
      timeOfDay: this.timeOfDay,
      seed: this.seed,
      quality: this.settings.quality,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      renderScale: this.renderScale,
      vramEstMb,
      health: this.health,
      hunger: this.hunger,
      flying: this.flying,
      sprinting: this.sprinting,
      muted: this.audio.muted,
      pointerLocked: this.pointerLocked,
      hotbarIndex: this.hotbarIndex,
      slots: this.slots,
      mode: this.gameMode,
      isSoftwareGl: this.isSoftwareGl,
      aiDebug: this.aiManager.getDebugSnapshot(this.playerPos),
      miningProgress: this.activeMineProgress,
      targetInteractionHint: this.targetInteractionHint,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.afterDrawTimer);
    this.unbindEvents();
    this.exitPointerLock();

    this.world.dispose();
    this.aiManager.dispose();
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
