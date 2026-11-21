// ============================================================================
// WEATHER STATE MACHINE: HIGH-FIDELITY PRECIP (RAIN STREAKS, 3D HAIL + BOUNCES,
// 4-VARIANT CRYSTALLINE SNOWFLAKES, WATER/GROUND RIPPLES) & SNOW ACCUMULATION
// ============================================================================

import * as THREE from 'three';
import { WATER_LEVEL, WEATHER_DEFS, type WeatherId, type WeatherParams } from './constants';
import { fbm2D, hash2D, isColdSnowyZoneAt, resolveLocalPrecipitationType, type LocalPrecipType } from './noise';
import { type ParticleSystem } from './particles';
import {
  SNOW_NATURAL_MAX_LAYERS,
  clampWeatherIntensity,
  getWeatherIntensityFactor,
  pickWeatherIntensity,
  scaleWeatherParamsByIntensity,
} from './rules';
import { generateRainStreakTexture, generateSnowflakeTexture } from './textures';
import { type VoxelWorld } from './world';
import { type ProceduralAudioEngine } from './audio';

const RAIN_COUNT = 3400;
const SNOW_COUNT = 3600;
const HAIL_COUNT = 1500;
const HAIL_BOUNCE_COUNT = 200;
const RIPPLE_COUNT = 200;

const RAIN_RADII = [10, 22, 42, 74] as const;
const SNOW_RADII = [10, 22, 44, 76] as const;
const HAIL_RADII = [12, 24, 44, 72] as const;
const CURTAIN_RADII = [42, 72, 108] as const;

function createPrecipCurtainTexture(mode: 'rain' | 'snow' | 'hail'): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    if (mode === 'rain') {
      for (let i = 0; i < 240; i++) {
        const x = hash2D(i, 1, 9101) * w;
        const y = hash2D(i, 2, 9101) * h;
        const len = 14 + hash2D(i, 3, 9101) * 18;
        const alpha = 0.16 + hash2D(i, 4, 9101) * 0.28;
        for (const oy of [-h, 0, h]) {
          const yy = y + oy;
          if (yy + len < 0 || yy > h) continue;
          const grad = ctx.createLinearGradient(x, yy, x + 1.4, yy + len);
          grad.addColorStop(0, 'rgba(220,238,255,0)');
          grad.addColorStop(0.55, `rgba(226,242,255,${alpha.toFixed(2)})`);
          grad.addColorStop(1, 'rgba(220,238,255,0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, yy);
          ctx.lineTo(x + 1.4, yy + len);
          ctx.stroke();
        }
      }
    } else if (mode === 'snow') {
      for (let i = 0; i < 360; i++) {
        const x = hash2D(i, 1, 4219) * w;
        const y = hash2D(i, 2, 4219) * h;
        const r = 1.2 + hash2D(i, 3, 4219) * 2.5;
        const alpha = 0.24 + hash2D(i, 4, 4219) * 0.42;
        for (const ox of [-w, 0, w]) {
          const xx = x + ox;
          if (xx + r < 0 || xx - r > w) continue;
          for (const oy of [-h, 0, h]) {
            const yy = y + oy;
            if (yy + r < 0 || yy - r > h) continue;
            const grad = ctx.createRadialGradient(xx, yy, 0, xx, yy, r);
            grad.addColorStop(0, `rgba(248,252,255,${alpha.toFixed(2)})`);
            grad.addColorStop(0.65, `rgba(232,245,255,${(alpha * 0.5).toFixed(2)})`);
            grad.addColorStop(1, 'rgba(232,245,255,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(xx, yy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    } else {
      for (let i = 0; i < 200; i++) {
        const x = hash2D(i, 1, 7331) * w;
        const y = hash2D(i, 2, 7331) * h;
        const len = 6 + hash2D(i, 3, 7331) * 7;
        const alpha = 0.24 + hash2D(i, 4, 7331) * 0.28;
        ctx.strokeStyle = `rgba(225,244,255,${alpha.toFixed(2)})`;
        ctx.lineWidth = 1.7;
        for (const oy of [-h, 0, h]) {
          const yy = y + oy;
          if (yy + len < 0 || yy > h) continue;
          ctx.beginPath();
          ctx.moveTo(x, yy);
          ctx.lineTo(x + 1.0, yy + len);
          ctx.stroke();
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const _dummy = new THREE.Object3D();
const _col = new THREE.Color();
const _splashColor = new THREE.Color(0xcde4fa);
const _hailChipColor = new THREE.Color(0xeef6ff);
const _mistColor = new THREE.Color(0xdbe8f5);
const _leafColorA = new THREE.Color(0x528f3d);
const _leafColorB = new THREE.Color(0xd4a448);
const _sparkColor = new THREE.Color(0xbae6fd);

const _fallDir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _basisRight = new THREE.Vector3();
const _basisUp = new THREE.Vector3();
const _basisFwd = new THREE.Vector3();
const _rotMat = new THREE.Matrix4();
const _spinQuat = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);
const _fallbackCamPos = new THREE.Vector3();
const _fallbackCamQuat = new THREE.Quaternion();

interface PrecipParticle {
  x: number;
  y: number;
  z: number;
  depthLayer: number; // 0 = near, 1 = mid, 2 = far
  phase: number;
  size: number;
  speedMul: number;
  tile: number;
  rot: number;
  rotSpeed: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
}

interface HailBounce {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  size: number;
  life: number;
  maxLife: number;
  bouncesLeft: number;
}

interface ImpactRipple {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  duration: number;
  maxScale: number;
}

export class WeatherSystem {
  public currentId: WeatherId = 'sunny';
  public nextId: WeatherId = 'partly_cloudy';
  public currentIntensity: number;
  public nextIntensity: number;
  public intensityLevel: number;
  public transitionProgress = 0;
  public transitionDuration = 30;
  public stateHoldTimer = 85;
  public wetness = 0;
  public snowAmount = 0;
  public windVec = new THREE.Vector2(0.8, 0.25);
  public lightningFlash = 0;

  public blended: WeatherParams;
  public effectivePrecipType: LocalPrecipType = 'none';
  public inSnowyZone = false;

  private rainStreakTex: THREE.CanvasTexture;
  private snowflakeTex: THREE.CanvasTexture;
  private rainCurtainTex: THREE.CanvasTexture;
  private snowCurtainTex: THREE.CanvasTexture;
  private hailCurtainTex: THREE.CanvasTexture;

  private rainMesh: THREE.InstancedMesh;
  private snowMesh: THREE.InstancedMesh;
  private hailMesh: THREE.InstancedMesh;
  private rippleMesh: THREE.InstancedMesh;
  private curtainMeshes: THREE.Mesh[] = [];
  private curtainMats: THREE.MeshBasicMaterial[] = [];

  private snowTileAttr: THREE.InstancedBufferAttribute;
  private snowFadeAttr: THREE.InstancedBufferAttribute;
  private rippleFadeAttr: THREE.InstancedBufferAttribute;

  private rainData: PrecipParticle[] = [];
  private snowData: PrecipParticle[] = [];
  private hailData: PrecipParticle[] = [];
  private hailBounces: HailBounce[] = [];
  private hailBounceCursor = 0;
  private ripples: ImpactRipple[] = [];
  private rippleCursor = 0;

  private lightningGroup = new THREE.Group();
  private lightningLight: THREE.PointLight | null = null;
  private lightningTimer = 0;
  private doubleFlashPending = 0;
  private nextStrikeCooldown = 8;
  private pendingThunders: Array<{ delay: number; distance: number; pos: THREE.Vector3 }> = [];
  private simTime = 0;
  private ambienceTimer = 0;
  private snowAccumTimer = 0;
  private coldRainSnowAccumTimer = 0;
  private snowMeltTimer = 0;

  constructor(scene: THREE.Scene) {
    const initialIntensity = pickWeatherIntensity(this.currentId);
    this.currentIntensity = initialIntensity;
    this.nextIntensity = initialIntensity;
    this.intensityLevel = initialIntensity;
    this.blended = scaleWeatherParamsByIntensity(WEATHER_DEFS[this.currentId], initialIntensity);

    this.rainStreakTex = generateRainStreakTexture();
    this.snowflakeTex = generateSnowflakeTexture();
    this.rainCurtainTex = createPrecipCurtainTexture('rain');
    this.snowCurtainTex = createPrecipCurtainTexture('snow');
    this.hailCurtainTex = createPrecipCurtainTexture('hail');

    // 1. Tapered Camera-Aligned Rain Streaks (4 wide shells reaching out to 74m)
    const rainGeo = new THREE.PlaneGeometry(1, 1);
    const rainMat = new THREE.MeshBasicMaterial({
      map: this.rainStreakTex,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, RAIN_COUNT);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rainMesh.visible = false;

    for (let i = 0; i < RAIN_COUNT; i++) {
      const m = i % 10;
      const layer = m < 2 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3;
      const radius = RAIN_RADII[layer];
      this.rainData.push({
        x: (Math.random() - 0.5) * radius * 2,
        y: Math.random() * 28,
        z: (Math.random() - 0.5) * radius * 2,
        depthLayer: layer,
        phase: Math.random() * Math.PI * 2,
        size: 0.85 + Math.random() * 0.55,
        speedMul: 0.86 + Math.random() * 0.34,
        tile: 0,
        rot: 0,
        rotSpeed: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
      });
      this.rainMesh.setColorAt(i, _col.setRGB(0.88, 0.95, 1.0));
    }
    if (this.rainMesh.instanceColor) this.rainMesh.instanceColor.needsUpdate = true;

    // 2. 4-Variant Crystalline Snowflakes (2x2 Sprite Sheet + Near-Camera Fade)
    const snowGeo = new THREE.PlaneGeometry(1, 1);
    const snowTiles = new Float32Array(SNOW_COUNT);
    const snowFades = new Float32Array(SNOW_COUNT);
    this.snowTileAttr = new THREE.InstancedBufferAttribute(snowTiles, 1);
    this.snowFadeAttr = new THREE.InstancedBufferAttribute(snowFades, 1);
    this.snowFadeAttr.setUsage(THREE.DynamicDrawUsage);
    snowGeo.setAttribute('aTile', this.snowTileAttr);
    snowGeo.setAttribute('aFade', this.snowFadeAttr);

    const snowMat = new THREE.MeshBasicMaterial({
      map: this.snowflakeTex,
      transparent: true,
      opacity: 0.97,
      alphaTest: 0.01,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    snowMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aTile;
          attribute float aFade;
          varying float vTile;
          varying float vFade;
        `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vTile = aTile;
          vFade = aFade;
        `
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vTile;
          varying float vFade;
        `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #ifdef USE_MAP
            float sTile = floor(vTile + 0.5);
            float sCol = mod(sTile, 2.0);
            float sRow = floor(sTile * 0.5);
            vec2 snowUv = vMapUv * 0.5 + vec2(sCol * 0.5, (1.0 - sRow) * 0.5);
            vec4 sampledDiffuseColor = texture2D(map, snowUv);
            diffuseColor *= sampledDiffuseColor;
          #endif
          diffuseColor.a *= vFade;
        `
        );
    };

    this.snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, SNOW_COUNT);
    this.snowMesh.frustumCulled = false;
    this.snowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.snowMesh.visible = false;

    for (let i = 0; i < SNOW_COUNT; i++) {
      const m = i % 10;
      const layer = m < 2 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3;
      const radius = SNOW_RADII[layer];
      const roll = Math.random();
      const tile = roll < 0.34 ? 0 : roll < 0.6 ? 1 : roll < 0.84 ? 2 : 3;
      snowTiles[i] = tile;
      snowFades[i] = 1.0;
      this.snowData.push({
        x: (Math.random() - 0.5) * radius * 2,
        y: Math.random() * 26,
        z: (Math.random() - 0.5) * radius * 2,
        depthLayer: layer,
        phase: Math.random() * Math.PI * 2,
        size: 0.16 + Math.random() * 0.22,
        speedMul: 0.72 + Math.random() * 0.56,
        tile,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 2.1,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
      });
      const iceContrast = i % 3 === 0 ? 0.92 : 1.0;
      this.snowMesh.setColorAt(i, _col.setRGB(0.92 * iceContrast, 0.97 * iceContrast, 1.0));
    }
    if (this.snowMesh.instanceColor) this.snowMesh.instanceColor.needsUpdate = true;

    // 3. 3D Faceted Ice Hailstones + Real Bouncing Hail Pool
    const hailGeo = new THREE.IcosahedronGeometry(0.062, 0);
    const hailMat = new THREE.MeshStandardMaterial({
      color: 0xeef8ff,
      roughness: 0.1,
      metalness: 0.08,
      emissive: 0x4b7499,
      emissiveIntensity: 0.44,
    });
    this.hailMesh = new THREE.InstancedMesh(hailGeo, hailMat, HAIL_COUNT + HAIL_BOUNCE_COUNT);
    this.hailMesh.frustumCulled = false;
    this.hailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hailMesh.visible = false;

    for (let i = 0; i < HAIL_COUNT; i++) {
      const m = i % 10;
      const layer = m < 2 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3;
      const radius = HAIL_RADII[layer];
      this.hailData.push({
        x: (Math.random() - 0.5) * radius * 2,
        y: Math.random() * 28,
        z: (Math.random() - 0.5) * radius * 2,
        depthLayer: layer,
        phase: Math.random() * Math.PI * 2,
        size: 0.68 + Math.random() * 0.78,
        speedMul: 0.85 + Math.random() * 0.32,
        tile: 0,
        rot: 0,
        rotSpeed: 0,
        rx: Math.random() * Math.PI * 2,
        ry: Math.random() * Math.PI * 2,
        rz: Math.random() * Math.PI * 2,
        vrx: (Math.random() - 0.5) * 14,
        vry: (Math.random() - 0.5) * 14,
        vrz: (Math.random() - 0.5) * 14,
      });
      const iceShade = 0.86 + Math.random() * 0.14;
      this.hailMesh.setColorAt(i, _col.setRGB(iceShade * 0.92, iceShade * 0.98, iceShade));
    }
    for (let i = 0; i < HAIL_BOUNCE_COUNT; i++) {
      this.hailBounces.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        size: 1,
        life: 0,
        maxLife: 0.6,
        bouncesLeft: 2,
      });
      this.hailMesh.setColorAt(HAIL_COUNT + i, _col.setRGB(0.92, 0.98, 1.0));
    }
    if (this.hailMesh.instanceColor) this.hailMesh.instanceColor.needsUpdate = true;

    // 4. Concentric Impact Ripples (Water & Damp Ground)
    const rippleGeo = new THREE.RingGeometry(0.24, 0.5, 20);
    rippleGeo.rotateX(-Math.PI / 2);
    const rippleFades = new Float32Array(RIPPLE_COUNT);
    this.rippleFadeAttr = new THREE.InstancedBufferAttribute(rippleFades, 1);
    this.rippleFadeAttr.setUsage(THREE.DynamicDrawUsage);
    rippleGeo.setAttribute('aFade', this.rippleFadeAttr);

    const rippleMat = new THREE.MeshBasicMaterial({
      color: 0xeaf6ff,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    rippleMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aFade;
          varying float vFade;
        `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vFade = aFade;
        `
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vFade;
        `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #include <map_fragment>
          diffuseColor.a *= vFade;
        `
        );
    };

    this.rippleMesh = new THREE.InstancedMesh(rippleGeo, rippleMat, RIPPLE_COUNT);
    this.rippleMesh.frustumCulled = false;
    this.rippleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rippleMesh.visible = false;

    for (let i = 0; i < RIPPLE_COUNT; i++) {
      this.ripples.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        age: 0,
        duration: 0.45,
        maxScale: 1.0,
      });
      rippleFades[i] = 0;
    }

    // 5. Distant Atmospheric Precipitation Curtains (fills visible world all the way to the horizon)
    for (let i = 0; i < CURTAIN_RADII.length; i++) {
      const r = CURTAIN_RADII[i];
      const geo = new THREE.CylinderGeometry(r, r, 76, 28, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        map: this.snowCurtainTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.BackSide,
        fog: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.curtainMeshes.push(mesh);
      this.curtainMats.push(mat);
      scene.add(mesh);
    }

    scene.add(this.rainMesh);
    scene.add(this.snowMesh);
    scene.add(this.hailMesh);
    scene.add(this.rippleMesh);
    scene.add(this.lightningGroup);
  }

  public setState(id: WeatherId, wetness?: number, snowAmount?: number, intensity?: number): void {
    this.currentId = id;
    this.nextId = id;
    const resolvedIntensity = intensity !== undefined ? clampWeatherIntensity(intensity) : pickWeatherIntensity(id);
    this.currentIntensity = resolvedIntensity;
    this.nextIntensity = resolvedIntensity;
    this.intensityLevel = resolvedIntensity;
    this.transitionProgress = 0;
    this.blended = scaleWeatherParamsByIntensity(WEATHER_DEFS[id], resolvedIntensity);
    this.effectivePrecipType = resolveLocalPrecipitationType(this.blended.precipType, this.inSnowyZone);
    if (wetness !== undefined) this.wetness = wetness;
    if (snowAmount !== undefined) this.snowAmount = snowAmount;
  }

  public triggerNextWeather(): void {
    const ids: WeatherId[] = ['sunny', 'partly_cloudy', 'cloudy', 'rain', 'thunderstorm', 'snow', 'hail', 'windy'];
    const pick = ids[Math.floor(Math.random() * ids.length)];
    const pickInt = pickWeatherIntensity(pick);
    if (pick === this.currentId && pickInt === this.currentIntensity) {
      return;
    }
    this.nextId = pick;
    this.nextIntensity = pickInt;
    this.transitionProgress = 0.001;
    this.transitionDuration = 22 + Math.random() * 32;
  }

  private spawnRipple(x: number, y: number, z: number, maxScale: number, duration: number): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % RIPPLE_COUNT;
    r.active = true;
    r.x = x;
    r.y = y;
    r.z = z;
    r.age = 0;
    r.duration = duration;
    r.maxScale = maxScale;
  }

  private spawnHailBounce(x: number, y: number, z: number, size: number): void {
    const b = this.hailBounces[this.hailBounceCursor];
    this.hailBounceCursor = (this.hailBounceCursor + 1) % HAIL_BOUNCE_COUNT;
    const ang = Math.random() * Math.PI * 2;
    const horiz = 1.4 + Math.random() * 2.5;
    b.active = true;
    b.x = x;
    b.y = y + 0.06;
    b.z = z;
    b.vx = Math.cos(ang) * horiz + this.windVec.x * 0.25;
    b.vy = 2.6 + Math.random() * 2.7;
    b.vz = Math.sin(ang) * horiz + this.windVec.y * 0.25;
    b.rx = Math.random() * Math.PI * 2;
    b.ry = Math.random() * Math.PI * 2;
    b.rz = Math.random() * Math.PI * 2;
    b.size = size;
    b.life = 0;
    b.maxLife = 0.55 + Math.random() * 0.35;
    b.bouncesLeft = 2;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    world: VoxelWorld,
    particles: ParticleSystem,
    audio: ProceduralAudioEngine,
    onLightningCameraShake?: (amount: number) => void,
    camPos?: THREE.Vector3,
    camQuat?: THREE.Quaternion
  ): void {
    this.simTime += dt;

    const viewPos = camPos ?? _fallbackCamPos.set(playerPos.x, playerPos.y + 1.62, playerPos.z);
    const viewQuat = camQuat ?? _fallbackCamQuat;

    // 1. State Machine Hold & Transitions
    if (this.transitionProgress > 0) {
      this.transitionProgress += dt / this.transitionDuration;
      if (this.transitionProgress >= 1) {
        this.currentId = this.nextId;
        this.currentIntensity = this.nextIntensity;
        this.intensityLevel = this.currentIntensity;
        this.transitionProgress = 0;
        this.stateHoldTimer = 70 + Math.random() * 140;
      }
    } else {
      this.stateHoldTimer -= dt;
      if (this.stateHoldTimer <= 0) {
        this.triggerNextWeather();
      }
    }

    const a = scaleWeatherParamsByIntensity(WEATHER_DEFS[this.currentId], this.currentIntensity);
    const b = scaleWeatherParamsByIntensity(WEATHER_DEFS[this.nextId], this.nextIntensity);
    const t = this.transitionProgress > 0 ? THREE.MathUtils.smoothstep(this.transitionProgress, 0, 1) : 0;
    this.intensityLevel = THREE.MathUtils.lerp(this.currentIntensity, this.nextIntensity, t);
    const intFactor = getWeatherIntensityFactor(this.intensityLevel);

    this.blended.cloudDensity = THREE.MathUtils.lerp(a.cloudDensity, b.cloudDensity, t);
    this.blended.cloudSpeed = THREE.MathUtils.lerp(a.cloudSpeed, b.cloudSpeed, t);
    this.blended.cloudDarkness = THREE.MathUtils.lerp(a.cloudDarkness, b.cloudDarkness, t);
    this.blended.precipIntensity = THREE.MathUtils.lerp(a.precipIntensity, b.precipIntensity, t);
    this.blended.lightMultiplier = THREE.MathUtils.lerp(a.lightMultiplier, b.lightMultiplier, t);
    this.blended.fogMultiplier = THREE.MathUtils.lerp(a.fogMultiplier, b.fogMultiplier, t);
    this.blended.windSpeed = THREE.MathUtils.lerp(a.windSpeed, b.windSpeed, t);
    this.blended.wetnessTarget = THREE.MathUtils.lerp(a.wetnessTarget, b.wetnessTarget, t);
    this.blended.snowTarget = THREE.MathUtils.lerp(a.snowTarget, b.snowTarget, t);
    this.blended.precipType = t > 0.5 ? b.precipType : a.precipType;
    this.blended.id = t > 0.5 ? b.id : a.id;
    this.blended.label = t > 0.5 ? b.label : a.label;

    // 1b. Local Cold/Snowy Zone Check: in Taiga and snowy alpine peaks, rain falls as snow
    const surfaceY = world.getSurfaceY(playerPos.x, playerPos.z);
    this.inSnowyZone = isColdSnowyZoneAt(playerPos.x, Math.max(playerPos.y, surfaceY), playerPos.z, world.seed);
    const globalPType = this.blended.precipType;
    const pType = resolveLocalPrecipitationType(globalPType, this.inSnowyZone);
    this.effectivePrecipType = pType;

    // 2. Smooth Wetness & Snow Shader Frost (keep snowy zones dry/frosty without bleeding global shader frost onto nearby temperate plains)
    const rainTurnedSnow = globalPType === 'rain' && this.inSnowyZone;
    const effWetTarget = rainTurnedSnow ? 0.04 : this.blended.wetnessTarget;
    const effSnowTarget = this.blended.snowTarget;

    const wetRate = (effWetTarget > this.wetness ? 0.12 : 0.05) * (0.65 + 0.65 * intFactor);
    this.wetness = THREE.MathUtils.lerp(this.wetness, effWetTarget, Math.min(1, dt * wetRate));
    const snowRate = (effSnowTarget > this.snowAmount ? 0.04 : 0.035) * (0.65 + 0.65 * intFactor);
    this.snowAmount = THREE.MathUtils.lerp(this.snowAmount, effSnowTarget, Math.min(1, dt * snowRate));

    // 3. Perlin-modulated Wind Vector with Sweeping Gusts
    const gust = fbm2D(this.simTime * 0.16, 3.7, 2, 2, 0.5, 42);
    const angle = 0.35 + (fbm2D(this.simTime * 0.05, 9.1, 2, 2, 0.5, 99) - 0.5) * 1.15;
    const speed = this.blended.windSpeed * (0.62 + gust * 0.85);
    this.windVec.set(Math.cos(angle) * speed, Math.sin(angle) * speed);

    const pInt = this.blended.precipIntensity;
    const isThunder = this.blended.id === 'thunderstorm';

    // 4A. Tapered Camera-Aligned Rain Streaks
    if (pType === 'rain' && pInt >= 0.02) {
      this.rainMesh.visible = true;
      const activeCount = Math.floor(RAIN_COUNT * Math.min(1, pInt));
      this.rainMesh.count = activeCount;
      const rMat = this.rainMesh.material as THREE.MeshBasicMaterial;
      const skyBright = 0.72 + 0.28 * this.blended.lightMultiplier + this.lightningFlash * 0.35;
      rMat.color.setRGB(0.86 * skyBright, 0.94 * skyBright, 1.0 * skyBright);
      rMat.opacity = 0.56 + pInt * 0.36;

      const fallSpeedBase = (isThunder ? 22.5 : 18.5) * (0.76 + 0.36 * intFactor);
      _fallDir.set(this.windVec.x * 0.24, -1.0, this.windVec.y * 0.24).normalize();
      _basisUp.copy(_fallDir).negate();

      for (let i = 0; i < activeCount; i++) {
        const p = this.rainData[i];
        const radius = RAIN_RADII[p.depthLayer] ?? RAIN_RADII[3];

        p.x += this.windVec.x * 1.18 * dt;
        p.z += this.windVec.y * 1.18 * dt;
        p.y -= fallSpeedBase * p.speedMul * dt;

        if (p.x - playerPos.x > radius) p.x -= radius * 2;
        if (p.x - playerPos.x < -radius) p.x += radius * 2;
        if (p.z - playerPos.z > radius) p.z -= radius * 2;
        if (p.z - playerPos.z < -radius) p.z += radius * 2;

        const groundY = world.getSurfaceY(p.x, p.z);
        const onWater = groundY <= WATER_LEVEL;
        const splashSurfaceY = onWater ? WATER_LEVEL + 0.88 : groundY;
        if (p.y < splashSurfaceY || p.y < playerPos.y - 16 || p.y > playerPos.y + 30) {
          if (
            p.y < splashSurfaceY &&
            Math.hypot(p.x - playerPos.x, p.z - playerPos.z) < 38 &&
            !isColdSnowyZoneAt(p.x, groundY, p.z, world.seed)
          ) {
            if (onWater) {
              if (Math.random() < 0.45 + 0.45 * intFactor) {
                this.spawnRipple(p.x, splashSurfaceY + 0.04, p.z, 1.1 + Math.random() * 0.65, 0.48 + Math.random() * 0.22);
              }
              if (Math.random() < 0.30 + 0.35 * intFactor) {
                particles.spawn(
                  p.x,
                  splashSurfaceY + 0.06,
                  p.z,
                  (Math.random() - 0.5) * 1.6,
                  1.9 + Math.random() * 1.0,
                  (Math.random() - 0.5) * 1.6,
                  _splashColor,
                  0.085,
                  0.24,
                  0.9
                );
              }
            } else if (Math.random() < 0.42) {
              if (Math.random() < 0.55) {
                this.spawnRipple(p.x, splashSurfaceY + 0.03, p.z, 0.52 + Math.random() * 0.26, 0.3);
              }
              particles.spawn(
                p.x,
                splashSurfaceY + 0.05,
                p.z,
                (Math.random() - 0.5) * 1.6,
                1.5 + Math.random() * 0.8,
                (Math.random() - 0.5) * 1.6,
                _splashColor,
                0.075,
                0.22,
                0.95
              );
            }
          }
          p.x = playerPos.x + (Math.random() - 0.5) * radius * 2;
          p.z = playerPos.z + (Math.random() - 0.5) * radius * 2;
          p.y = playerPos.y + 13 + Math.random() * 10;
        }

        const camDist = Math.hypot(p.x - viewPos.x, p.y - viewPos.y, p.z - viewPos.z);
        if (camDist < 0.7 || !world.isSkyExposed(p.x, p.y, p.z)) {
          _dummy.scale.set(0, 0, 0);
        } else {
          _toCam.set(viewPos.x - p.x, viewPos.y - p.y, viewPos.z - p.z);
          _basisRight.crossVectors(_basisUp, _toCam);
          if (_basisRight.lengthSq() < 1e-5) {
            _basisRight.set(1, 0, 0);
          } else {
            _basisRight.normalize();
          }
          _basisFwd.crossVectors(_basisRight, _basisUp).normalize();
          _rotMat.makeBasis(_basisRight, _basisUp, _basisFwd);

          _dummy.position.set(p.x, p.y, p.z);
          _dummy.quaternion.setFromRotationMatrix(_rotMat);
          const nearFade = THREE.MathUtils.clamp((camDist - 0.7) / 1.0, 0, 1);
          const width = (0.040 + p.depthLayer * 0.012) * p.size * (0.78 + 0.34 * intFactor) * nearFade;
          const length = (isThunder ? 1.48 : 1.12) * (0.88 + p.depthLayer * 0.26) * p.size * (0.80 + 0.36 * intFactor);
          _dummy.scale.set(width, length, 1);
        }
        _dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.rainMesh.visible = false;
      this.rainMesh.count = 0;
    }

    // 4B. 4-Variant Crystalline Snowflakes + Uniform World-Wide Physical Snow Accumulation
    if (pType === 'snow' && pInt >= 0.02) {
      this.snowMesh.visible = true;
      const activeCount = Math.floor(SNOW_COUNT * Math.min(1, pInt));
      this.snowMesh.count = activeCount;
      const fallSpeedBase = 1.65 + 1.05 * intFactor;
      const snowFades = this.snowFadeAttr.array as Float32Array;

      for (let i = 0; i < activeCount; i++) {
        const p = this.snowData[i];
        const radius = SNOW_RADII[p.depthLayer] ?? SNOW_RADII[3];

        const swirlX =
          Math.sin(this.simTime * 1.65 + p.phase) * 1.35 +
          Math.cos(this.simTime * 3.1 + p.phase * 1.7) * 0.52;
        const swirlZ =
          Math.cos(this.simTime * 1.45 + p.phase) * 1.35 +
          Math.sin(this.simTime * 2.7 + p.phase * 1.3) * 0.52;
        const flutterY = Math.sin(this.simTime * 2.3 + p.phase * 2.1) * 0.32;

        p.x += (this.windVec.x * 1.12 + swirlX) * dt;
        p.z += (this.windVec.y * 1.12 + swirlZ) * dt;
        p.y -= (fallSpeedBase * p.speedMul - flutterY) * dt;
        p.rot += p.rotSpeed * dt;

        if (p.x - playerPos.x > radius) p.x -= radius * 2;
        if (p.x - playerPos.x < -radius) p.x += radius * 2;
        if (p.z - playerPos.z > radius) p.z -= radius * 2;
        if (p.z - playerPos.z < -radius) p.z += radius * 2;

        const groundY = world.getSurfaceY(p.x, p.z);
        const splashSurfaceY = groundY <= WATER_LEVEL ? WATER_LEVEL + 0.88 : groundY;
        if (p.y < splashSurfaceY || p.y < playerPos.y - 16 || p.y > playerPos.y + 30) {
          p.x = playerPos.x + (Math.random() - 0.5) * radius * 2;
          p.z = playerPos.z + (Math.random() - 0.5) * radius * 2;
          p.y = playerPos.y + 13 + Math.random() * 14;
        }

        const camDist = Math.hypot(p.x - viewPos.x, p.y - viewPos.y, p.z - viewPos.z);
        if (camDist < 0.45 || !world.isSkyExposed(p.x, p.y, p.z)) {
          _dummy.scale.set(0, 0, 0);
          snowFades[i] = 0;
        } else {
          const nearFade = THREE.MathUtils.smoothstep(camDist, 0.45, 1.35);
          const farFade = 1.0 - THREE.MathUtils.smoothstep(camDist, 64, 86);
          const groundFade = THREE.MathUtils.smoothstep(p.y - splashSurfaceY, 0.0, 0.22);
          snowFades[i] = nearFade * farFade * groundFade;

          const s = p.size * (0.86 + 0.34 * intFactor) * (0.95 + p.depthLayer * 0.24);
          _dummy.position.set(p.x, p.y, p.z);
          _spinQuat.setFromAxisAngle(_zAxis, p.rot);
          _dummy.quaternion.copy(viewQuat).multiply(_spinQuat);
          _dummy.scale.set(s, s, s);
        }
        _dummy.updateMatrix();
        this.snowMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.snowMesh.instanceMatrix.needsUpdate = true;
      this.snowFadeAttr.needsUpdate = true;

      // Global snowfall accumulation across all loaded chunks (organic pace)
      if (globalPType === 'snow') {
        this.snowAccumTimer += dt * pInt * (0.42 + 0.72 * intFactor);
        if (this.snowAccumTimer >= 1.2) {
          this.snowAccumTimer = 0;
          const colsPerChunk = Math.max(2, Math.round(2 + 5 * intFactor));
          world.stepSnowAccumulation(playerPos.x, playerPos.z, colsPerChunk, SNOW_NATURAL_MAX_LAYERS, false);
        }
      } else {
        this.snowAccumTimer = 0;
      }
    } else {
      this.snowMesh.visible = false;
      this.snowMesh.count = 0;
      this.snowAccumTimer = 0;
    }

    // 4B-1. Physical Snow Accumulation in Cold/Snowy Regions during Global Rain/Thunderstorm
    // Runs both while standing inside Taiga/alpine peaks AND when nearby snowy zones are loaded during rain
    if (globalPType === 'rain' && pInt >= 0.02) {
      this.coldRainSnowAccumTimer += dt * pInt * (0.65 + 0.95 * intFactor);
      if (this.coldRainSnowAccumTimer >= 0.75) {
        this.coldRainSnowAccumTimer = 0;
        const colsPerChunk = Math.max(4, Math.round(4 + 8 * intFactor));
        world.stepSnowAccumulation(playerPos.x, playerPos.z, colsPerChunk, SNOW_NATURAL_MAX_LAYERS, true);
      }
    } else {
      this.coldRainSnowAccumTimer = 0;
    }

    // Gentle uniform world-wide snow melting during sunny/warm clear skies (preserve cold snowy zones during rain)
    if (effSnowTarget === 0 && !rainTurnedSnow && this.snowAmount < 0.2) {
      this.snowMeltTimer += dt;
      if (this.snowMeltTimer >= 0.7) {
        this.snowMeltTimer = 0;
        world.stepSnowMelting(playerPos.x, playerPos.z, 6, globalPType === 'rain');
      }
    } else {
      this.snowMeltTimer = 0;
    }

    // 4B-2. Distant Atmospheric Precipitation Curtains (extends rain/snow/hail visibly to horizon)
    const showCurtain = pType !== 'none' && pInt >= 0.05;
    if (showCurtain) {
      const activeTex =
        pType === 'snow' ? this.snowCurtainTex : pType === 'hail' ? this.hailCurtainTex : this.rainCurtainTex;
      const scrollYSpeed = pType === 'snow' ? 0.14 : pType === 'hail' ? 1.15 : 1.55;
      const scrollXSpeed = pType === 'snow' ? 0.06 : 0.18;
      activeTex.offset.y = (activeTex.offset.y + dt * scrollYSpeed * (0.7 + 0.5 * intFactor)) % 1;
      activeTex.offset.x = (activeTex.offset.x + dt * scrollXSpeed * this.windVec.x * 0.2) % 1;
      activeTex.repeat.set(pType === 'snow' ? 8 : 10, pType === 'snow' ? 3 : 2);
      const skyBright = 0.72 + 0.28 * this.blended.lightMultiplier + this.lightningFlash * 0.28;

      for (let i = 0; i < this.curtainMeshes.length; i++) {
        const mesh = this.curtainMeshes[i];
        const mat = this.curtainMats[i];
        mesh.visible = true;
        mesh.position.set(playerPos.x, playerPos.y + 12, playerPos.z);
        mesh.rotation.y = this.simTime * (pType === 'snow' ? 0.015 : 0.008) * (i % 2 === 0 ? 1 : -1);
        const tiltScale = pType === 'snow' ? 0.018 : 0.024;
        mesh.rotation.x = THREE.MathUtils.clamp(this.windVec.y * tiltScale, -0.14, 0.14);
        mesh.rotation.z = THREE.MathUtils.clamp(-this.windVec.x * tiltScale, -0.14, 0.14);
        if (mat.map !== activeTex) {
          mat.map = activeTex;
          mat.needsUpdate = true;
        }
        const ringAlpha = (i === 0 ? 0.30 : i === 1 ? 0.38 : 0.34) * Math.min(1, pInt) * (0.65 + 0.35 * intFactor);
        mat.opacity = pType === 'snow' ? ringAlpha * 0.72 : ringAlpha;
        mat.color.setRGB(
          (pType === 'snow' ? 0.96 : 0.86) * skyBright,
          (pType === 'snow' ? 0.98 : 0.93) * skyBright,
          1.0 * skyBright
        );
      }
    } else {
      for (const mesh of this.curtainMeshes) {
        mesh.visible = false;
      }
    }

    // 4C. 3D Faceted Ice Hailstones + Real Ground Bounces
    let activeBounces = 0;
    for (let i = 0; i < HAIL_BOUNCE_COUNT; i++) {
      const b = this.hailBounces[i];
      if (!b.active) {
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.hailMesh.setMatrixAt(HAIL_COUNT + i, _dummy.matrix);
        continue;
      }
      b.life += dt;
      if (b.life >= b.maxLife) {
        b.active = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.hailMesh.setMatrixAt(HAIL_COUNT + i, _dummy.matrix);
        continue;
      }
      activeBounces++;
      b.vy -= 26.0 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      b.rx += dt * 11;
      b.ry += dt * 9;

      const gY = world.getSurfaceY(b.x, b.z);
      if (b.y <= gY + 0.04) {
        if (b.bouncesLeft > 0 && Math.abs(b.vy) > 1.3) {
          b.y = gY + 0.05;
          b.vy = Math.abs(b.vy) * 0.44;
          b.vx *= 0.72;
          b.vz *= 0.72;
          b.bouncesLeft--;
        } else {
          b.active = false;
        }
      }

      const fadeScale = 1.0 - THREE.MathUtils.smoothstep(b.life, b.maxLife * 0.6, b.maxLife);
      const s = b.size * fadeScale;
      _dummy.position.set(b.x, b.y, b.z);
      _dummy.rotation.set(b.rx, b.ry, b.rz);
      _dummy.scale.set(s, s * 0.85, s);
      _dummy.updateMatrix();
      this.hailMesh.setMatrixAt(HAIL_COUNT + i, _dummy.matrix);
    }

    const hailActive = pType === 'hail' && pInt >= 0.02;
    const activeFallingHail = hailActive ? Math.floor(HAIL_COUNT * Math.min(1, pInt)) : 0;

    if (hailActive || activeBounces > 0) {
      this.hailMesh.visible = true;
      this.hailMesh.count = hailActive ? HAIL_COUNT + HAIL_BOUNCE_COUNT : HAIL_COUNT + HAIL_BOUNCE_COUNT;

      for (let i = 0; i < HAIL_COUNT; i++) {
        if (i >= activeFallingHail) {
          _dummy.position.set(0, -999, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.hailMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const p = this.hailData[i];
        const radius = HAIL_RADII[p.depthLayer] ?? HAIL_RADII[3];

        p.x += this.windVec.x * 0.95 * dt;
        p.z += this.windVec.y * 0.95 * dt;
        p.y -= (20.5 + 8.5 * intFactor) * p.speedMul * dt;
        p.rx += p.vrx * dt;
        p.ry += p.vry * dt;
        p.rz += p.vrz * dt;

        if (p.x - playerPos.x > radius) p.x -= radius * 2;
        if (p.x - playerPos.x < -radius) p.x += radius * 2;
        if (p.z - playerPos.z > radius) p.z -= radius * 2;
        if (p.z - playerPos.z < -radius) p.z += radius * 2;

        const groundY = world.getSurfaceY(p.x, p.z);
        const onWater = groundY <= WATER_LEVEL;
        const splashSurfaceY = onWater ? WATER_LEVEL + 0.88 : groundY;

        if (p.y < splashSurfaceY || p.y < playerPos.y - 16 || p.y > playerPos.y + 30) {
          if (p.y < splashSurfaceY && Math.hypot(p.x - playerPos.x, p.z - playerPos.z) < 36) {
            if (onWater) {
              this.spawnRipple(p.x, splashSurfaceY + 0.03, p.z, 1.15 + Math.random() * 0.55, 0.5);
              if (Math.random() < 0.65) {
                particles.spawn(
                  p.x,
                  splashSurfaceY + 0.06,
                  p.z,
                  (Math.random() - 0.5) * 2.2,
                  2.6 + Math.random() * 1.2,
                  (Math.random() - 0.5) * 2.2,
                  _splashColor,
                  0.1,
                  0.28,
                  1.1
                );
              }
            } else {
              if (Math.random() < 0.72) {
                this.spawnHailBounce(p.x, splashSurfaceY, p.z, p.size);
              }
              if (Math.random() < 0.42) {
                particles.spawn(
                  p.x,
                  splashSurfaceY + 0.05,
                  p.z,
                  (Math.random() - 0.5) * 2.8,
                  2.4 + Math.random() * 1.0,
                  (Math.random() - 0.5) * 2.8,
                  _hailChipColor,
                  0.075,
                  0.24,
                  1.3
                );
              }
            }
          }
          p.x = playerPos.x + (Math.random() - 0.5) * radius * 2;
          p.z = playerPos.z + (Math.random() - 0.5) * radius * 2;
          p.y = playerPos.y + 15 + Math.random() * 11;
        }

        const camDist = Math.hypot(p.x - viewPos.x, p.y - viewPos.y, p.z - viewPos.z);
        if (camDist < 0.6 || !world.isSkyExposed(p.x, p.y, p.z)) {
          _dummy.scale.set(0, 0, 0);
        } else {
          _dummy.position.set(p.x, p.y, p.z);
          _dummy.rotation.set(p.rx, p.ry, p.rz);
          const s = p.size * (0.78 + 0.36 * intFactor) * (0.9 + p.depthLayer * 0.12);
          _dummy.scale.set(s, s * 0.88, s * 1.08);
        }
        _dummy.updateMatrix();
        this.hailMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.hailMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.hailMesh.visible = false;
      this.hailMesh.count = 0;
    }

    // 4D. Concentric Surface Impact Ripples
    let activeRipples = 0;
    const rippleFades = this.rippleFadeAttr.array as Float32Array;
    for (let i = 0; i < RIPPLE_COUNT; i++) {
      const r = this.ripples[i];
      if (!r.active) {
        rippleFades[i] = 0;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.rippleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      r.age += dt;
      if (r.age >= r.duration) {
        r.active = false;
        rippleFades[i] = 0;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.rippleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      activeRipples++;
      const prog = r.age / r.duration;
      const scale = THREE.MathUtils.lerp(0.16, r.maxScale, 1.0 - Math.pow(1.0 - prog, 2.0));
      rippleFades[i] = (1.0 - prog) * (1.0 - prog) * 0.85;
      _dummy.position.set(r.x, r.y, r.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(scale, 1, scale);
      _dummy.updateMatrix();
      this.rippleMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.rippleMesh.visible = activeRipples > 0;
    if (activeRipples > 0) {
      this.rippleMesh.instanceMatrix.needsUpdate = true;
      this.rippleFadeAttr.needsUpdate = true;
    }

    // 4E. Atmospheric Wind Motes / Leaves & Low Valley Mist Puffs
    this.ambienceTimer += dt;
    if (this.ambienceTimer >= 0.08) {
      this.ambienceTimer = 0;
      const windMag = this.windVec.length();
      if ((this.blended.id === 'windy' || windMag > 1.8) && Math.random() < 0.8) {
        const ax = playerPos.x + (Math.random() - 0.5) * 68 - this.windVec.x * 2.5;
        const az = playerPos.z + (Math.random() - 0.5) * 68 - this.windVec.y * 2.5;
        const ay = Math.max(world.getSurfaceY(ax, az), WATER_LEVEL + 0.88) + 0.5 + Math.random() * 6.5;
        const col = Math.random() < 0.65 ? _leafColorA : _leafColorB;
        particles.spawn(
          ax,
          ay,
          az,
          this.windVec.x * 1.9 + (Math.random() - 0.5) * 1.2,
          0.35 + Math.sin(this.simTime * 3 + ax) * 0.6,
          this.windVec.y * 1.9 + (Math.random() - 0.5) * 1.2,
          col,
          0.14 + Math.random() * 0.08,
          1.6 + Math.random() * 0.9,
          0.02
        );
      }
      if ((pType === 'rain' || pType === 'snow') && pInt > 0.35 && Math.random() < 0.52) {
        const mx = playerPos.x + (Math.random() - 0.5) * 76;
        const mz = playerPos.z + (Math.random() - 0.5) * 76;
        const my = Math.max(world.getSurfaceY(mx, mz), WATER_LEVEL + 0.88) + 0.25;
        particles.spawn(
          mx,
          my,
          mz,
          this.windVec.x * 0.45,
          0.35 + Math.random() * 0.25,
          this.windVec.y * 0.45,
          _mistColor,
          0.75 + Math.random() * 0.55,
          1.5,
          -0.02
        );
      }
    }

    // 5. Thunderstorm Lightning Bolts (Double Flicker + Ground Impact Sparks + Delayed Thunder)
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.8);
    if (this.doubleFlashPending > 0) {
      this.doubleFlashPending -= dt;
      if (this.doubleFlashPending <= 0) {
        this.lightningFlash = Math.max(this.lightningFlash, 0.88);
      }
    }

    if (this.lightningTimer > 0) {
      this.lightningTimer -= dt;
      if (this.lightningLight) {
        this.lightningLight.intensity = Math.max(0, (this.lightningTimer / 0.22) * 14.0);
      }
      if (this.lightningTimer <= 0) {
        this.clearLightningMeshes();
      }
    }

    const isStorm =
      this.blended.id === 'thunderstorm' || (this.nextId === 'thunderstorm' && this.transitionProgress > 0.45);
    if (isStorm) {
      this.nextStrikeCooldown -= dt;
      if (this.nextStrikeCooldown <= 0) {
        this.nextStrikeCooldown = Math.max(2.2, 11.5 - 6.8 * intFactor) + Math.random() * (9.5 - 4.0 * intFactor);
        this.spawnLightningBolt(playerPos, world, particles);
        if (onLightningCameraShake) onLightningCameraShake(0.2 + 0.25 * intFactor);
      }
    }

    for (let i = this.pendingThunders.length - 1; i >= 0; i--) {
      this.pendingThunders[i].delay -= dt;
      if (this.pendingThunders[i].delay <= 0) {
        const th = this.pendingThunders.splice(i, 1)[0];
        audio.playThunder(th.distance, th.pos);
      }
    }

    audio.updateWeatherAmbience(
      this.blended.windSpeed,
      pType === 'rain' ? pInt : 0,
      pType === 'hail' ? pInt : 0
    );
  }

  private clearLightningMeshes(): void {
    while (this.lightningGroup.children.length > 0) {
      const child = this.lightningGroup.children[0];
      this.lightningGroup.remove(child);
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
    this.lightningLight = null;
  }

  private spawnLightningBolt(playerPos: THREE.Vector3, world: VoxelWorld, particles: ParticleSystem): void {
    this.clearLightningMeshes();
    const angle = Math.random() * Math.PI * 2;
    const dist = 36 + Math.random() * 78;
    const sx = playerPos.x + Math.cos(angle) * dist;
    const sz = playerPos.z + Math.sin(angle) * dist;
    const groundY = world.getSurfaceY(sx, sz);

    let cx = sx + (Math.random() - 0.5) * 10;
    let cy = Math.max(groundY + 78, playerPos.y + 85);
    let cz = sz + (Math.random() - 0.5) * 10;

    const boltMat = new THREE.MeshBasicMaterial({ color: 0xf8fbff });
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const addSegment = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      radius: number
    ) => {
      const p0 = new THREE.Vector3(x0, y0, z0);
      const p1 = new THREE.Vector3(x1, y1, z1);
      const segLen = Math.max(0.5, p0.distanceTo(p1));
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const geo = new THREE.CylinderGeometry(radius * 0.72, radius, segLen, 5);
      const m = new THREE.Mesh(geo, boltMat);
      m.position.copy(mid);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      this.lightningGroup.add(m);

      const auraGeo = new THREE.CylinderGeometry(radius * 3.4, radius * 3.4, segLen, 5);
      const aMesh = new THREE.Mesh(auraGeo, auraMat);
      aMesh.position.copy(mid);
      aMesh.quaternion.copy(m.quaternion);
      this.lightningGroup.add(aMesh);
    };

    const steps = 10;
    const startY = cy;
    for (let i = 0; i < steps; i++) {
      const frac = (i + 1) / steps;
      const targetX = THREE.MathUtils.lerp(cx, sx, frac * 0.55) + (i === steps - 1 ? 0 : (Math.random() - 0.5) * 9);
      const targetZ = THREE.MathUtils.lerp(cz, sz, frac * 0.55) + (i === steps - 1 ? 0 : (Math.random() - 0.5) * 9);
      const targetY = THREE.MathUtils.lerp(startY, groundY, frac);
      addSegment(cx, cy, cz, targetX, targetY, targetZ, 0.42 - i * 0.024);

      if (i > 1 && i < steps - 1 && Math.random() < 0.72) {
        let bx = targetX;
        let by = targetY;
        let bz = targetZ;
        const forkSteps = 2 + Math.floor(Math.random() * 2);
        for (let f = 0; f < forkSteps; f++) {
          const fnx = bx + (Math.random() - 0.5) * 14;
          const fny = by - 6 - Math.random() * 7;
          const fnz = bz + (Math.random() - 0.5) * 14;
          addSegment(bx, by, bz, fnx, fny, fnz, 0.16 - f * 0.03);
          bx = fnx;
          by = fny;
          bz = fnz;
        }
      }

      cx = targetX;
      cy = targetY;
      cz = targetZ;
    }

    const corona = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 10, 8),
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    corona.position.set(sx, groundY + 0.8, sz);
    this.lightningGroup.add(corona);

    const flashLight = new THREE.PointLight(0xbae6fd, 14, 95, 1.4);
    flashLight.position.set(sx, groundY + 4, sz);
    this.lightningGroup.add(flashLight);
    this.lightningLight = flashLight;

    particles.spawnBurst(sx, groundY + 0.4, sz, _sparkColor, 18, 6.2, 0.18, 0.55);

    this.lightningFlash = 1.0;
    this.doubleFlashPending = 0.09 + Math.random() * 0.06;
    this.lightningTimer = 0.22;

    this.pendingThunders.push({
      delay: Math.max(0.18, dist / 95),
      distance: dist,
      pos: new THREE.Vector3(sx, groundY + 12, sz),
    });
  }

  public dispose(): void {
    this.clearLightningMeshes();
    this.rainStreakTex.dispose();
    this.snowflakeTex.dispose();
    this.rainCurtainTex.dispose();
    this.snowCurtainTex.dispose();
    this.hailCurtainTex.dispose();
    for (const mesh of this.curtainMeshes) {
      mesh.geometry.dispose();
    }
    for (const mat of this.curtainMats) {
      mat.dispose();
    }
    this.curtainMeshes.length = 0;
    this.curtainMats.length = 0;
    this.rainMesh.geometry.dispose();
    (this.rainMesh.material as THREE.Material).dispose();
    this.snowMesh.geometry.dispose();
    (this.snowMesh.material as THREE.Material).dispose();
    this.hailMesh.geometry.dispose();
    (this.hailMesh.material as THREE.Material).dispose();
    this.rippleMesh.geometry.dispose();
    (this.rippleMesh.material as THREE.Material).dispose();
  }
}
