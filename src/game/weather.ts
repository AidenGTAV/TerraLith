// ============================================================================
// WEATHER STATE MACHINE: 8 STATES, BREATHTAKING PRECIP, MIST, WIND MOTES & LIGHTNING
// ============================================================================

import * as THREE from 'three';
import { WATER_LEVEL, WEATHER_DEFS, type WeatherId, type WeatherParams } from './constants';
import { fbm2D } from './noise';
import { type ParticleSystem } from './particles';
import { type VoxelWorld } from './world';
import { type ProceduralAudioEngine } from './audio';

const PRECIP_COUNT = 2000;
const _dummy = new THREE.Object3D();
const _splashColor = new THREE.Color(0xcde4fa);
const _hailColor = new THREE.Color(0xeef6ff);
const _mistColor = new THREE.Color(0xdbe8f5);
const _leafColorA = new THREE.Color(0x528f3d);
const _leafColorB = new THREE.Color(0xd4a448);
const _sparkColor = new THREE.Color(0xbae6fd);

export class WeatherSystem {
  public currentId: WeatherId = 'sunny';
  public nextId: WeatherId = 'partly_cloudy';
  public transitionProgress = 0;
  public transitionDuration = 30;
  public stateHoldTimer = 85;
  public wetness = 0;
  public snowAmount = 0;
  public windVec = new THREE.Vector2(0.8, 0.25);
  public lightningFlash = 0;

  public blended: WeatherParams = { ...WEATHER_DEFS.sunny };

  private precipMesh: THREE.InstancedMesh;
  private precipData: Array<{ x: number; y: number; z: number; depthLayer: number; phase: number }> = [];
  private lightningGroup = new THREE.Group();
  private lightningLight: THREE.PointLight | null = null;
  private lightningTimer = 0;
  private doubleFlashPending = 0;
  private nextStrikeCooldown = 8;
  private pendingThunders: Array<{ delay: number; distance: number; pos: THREE.Vector3 }> = [];
  private simTime = 0;
  private ambienceTimer = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.024, 0.65, 0.024);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.precipMesh = new THREE.InstancedMesh(geo, mat, PRECIP_COUNT);
    this.precipMesh.frustumCulled = false;
    this.precipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < PRECIP_COUNT; i++) {
      const layer = i % 3; // 0 = near, 1 = mid, 2 = far
      this.precipData.push({
        x: (Math.random() - 0.5) * 48,
        y: Math.random() * 28,
        z: (Math.random() - 0.5) * 48,
        depthLayer: layer,
        phase: Math.random() * Math.PI * 2,
      });
    }
    scene.add(this.precipMesh);
    scene.add(this.lightningGroup);
  }

  public setState(id: WeatherId, wetness?: number, snowAmount?: number): void {
    this.currentId = id;
    this.nextId = id;
    this.transitionProgress = 0;
    this.blended = { ...WEATHER_DEFS[id] };
    if (wetness !== undefined) this.wetness = wetness;
    if (snowAmount !== undefined) this.snowAmount = snowAmount;
  }

  public triggerNextWeather(forcedId?: WeatherId): void {
    const ids: WeatherId[] = ['sunny', 'partly_cloudy', 'cloudy', 'rain', 'thunderstorm', 'snow', 'hail', 'windy'];
    const pick = forcedId ?? ids[Math.floor(Math.random() * ids.length)];
    if (pick === this.currentId && !forcedId) return;
    this.nextId = pick;
    this.transitionProgress = 0.001;
    this.transitionDuration = 22 + Math.random() * 32;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    world: VoxelWorld,
    particles: ParticleSystem,
    audio: ProceduralAudioEngine,
    onLightningCameraShake?: (amount: number) => void
  ): void {
    this.simTime += dt;

    // 1. State Machine Hold & Transitions
    if (this.transitionProgress > 0) {
      this.transitionProgress += dt / this.transitionDuration;
      if (this.transitionProgress >= 1) {
        this.currentId = this.nextId;
        this.transitionProgress = 0;
        this.stateHoldTimer = 70 + Math.random() * 140;
      }
    } else {
      this.stateHoldTimer -= dt;
      if (this.stateHoldTimer <= 0) {
        this.triggerNextWeather();
      }
    }

    const a = WEATHER_DEFS[this.currentId];
    const b = WEATHER_DEFS[this.nextId];
    const t = this.transitionProgress > 0 ? THREE.MathUtils.smoothstep(this.transitionProgress, 0, 1) : 0;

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

    // 2. Smooth Wetness & Snow Accumulation
    const wetRate = this.blended.wetnessTarget > this.wetness ? 0.12 : 0.05;
    this.wetness = THREE.MathUtils.lerp(this.wetness, this.blended.wetnessTarget, Math.min(1, dt * wetRate));
    const snowRate = this.blended.snowTarget > this.snowAmount ? 0.06 : 0.035;
    this.snowAmount = THREE.MathUtils.lerp(this.snowAmount, this.blended.snowTarget, Math.min(1, dt * snowRate));

    // 3. Perlin-modulated Wind Vector with Sweeping Gusts
    const gust = fbm2D(this.simTime * 0.16, 3.7, 2, 2, 0.5, 42);
    const angle = 0.35 + (fbm2D(this.simTime * 0.05, 9.1, 2, 2, 0.5, 99) - 0.5) * 1.15;
    const speed = this.blended.windSpeed * (0.62 + gust * 0.85);
    this.windVec.set(Math.cos(angle) * speed, Math.sin(angle) * speed);

    // 4. Precipitation Particles (3 depth layers, strong wind tilt + splashes)
    const pType = this.blended.precipType;
    const pInt = this.blended.precipIntensity;
    if (pType === 'none' || pInt < 0.02) {
      this.precipMesh.visible = false;
      this.precipMesh.count = 0;
    } else {
      this.precipMesh.visible = true;
      const activeCount = Math.floor(PRECIP_COUNT * Math.min(1, pInt));
      this.precipMesh.count = activeCount;
      const pMat = this.precipMesh.material as THREE.MeshBasicMaterial;
      if (pType === 'snow') {
        pMat.color.setHex(0xf8fafc);
        pMat.opacity = 0.88;
      } else if (pType === 'hail') {
        pMat.color.setHex(0xe0f2fe);
        pMat.opacity = 0.92;
      } else {
        pMat.color.setHex(0xd6e6f5);
        pMat.opacity = 0.62;
      }

      const windTiltX = this.windVec.x * (pType === 'snow' ? 0.22 : 0.085);
      const windTiltZ = this.windVec.y * (pType === 'snow' ? 0.22 : 0.085);
      const fallSpeedBase = pType === 'snow' ? 2.6 : pType === 'hail' ? 25.0 : 20.5;

      for (let i = 0; i < activeCount; i++) {
        const p = this.precipData[i];
        const radius = p.depthLayer === 0 ? 11 : p.depthLayer === 1 ? 23 : 39;
        const speedMul = p.depthLayer === 0 ? 1.05 : p.depthLayer === 1 ? 0.9 : 0.78;

        let swirlX = 0;
        let swirlZ = 0;
        if (pType === 'snow') {
          swirlX = Math.sin(this.simTime * 2.2 + p.phase) * 1.65;
          swirlZ = Math.cos(this.simTime * 1.9 + p.phase) * 1.65;
        }

        p.x += (this.windVec.x * 1.05 + swirlX) * dt;
        p.z += (this.windVec.y * 1.05 + swirlZ) * dt;
        p.y -= fallSpeedBase * speedMul * dt;

        // Wrap around player box
        if (p.x - playerPos.x > radius) p.x -= radius * 2;
        if (p.x - playerPos.x < -radius) p.x += radius * 2;
        if (p.z - playerPos.z > radius) p.z -= radius * 2;
        if (p.z - playerPos.z < -radius) p.z += radius * 2;

        const groundY = world.getSurfaceY(p.x, p.z);
        const splashSurfaceY = groundY <= WATER_LEVEL ? WATER_LEVEL + 0.88 : groundY;
        if (p.y < splashSurfaceY || p.y < playerPos.y - 12 || p.y > playerPos.y + 25) {
          if (p.y < splashSurfaceY && Math.hypot(p.x - playerPos.x, p.z - playerPos.z) < 18) {
            if (pType === 'rain' && Math.random() < (groundY <= WATER_LEVEL ? 0.55 : 0.34)) {
              particles.spawn(
                p.x,
                splashSurfaceY + 0.06,
                p.z,
                (Math.random() - 0.5) * 1.5,
                1.6 + Math.random() * 0.8,
                (Math.random() - 0.5) * 1.5,
                _splashColor,
                0.085,
                0.24,
                0.85
              );
            } else if (pType === 'hail' && Math.random() < 0.5) {
              particles.spawn(
                p.x,
                splashSurfaceY + 0.06,
                p.z,
                (Math.random() - 0.5) * 2.8,
                2.8 + Math.random() * 1.0,
                (Math.random() - 0.5) * 2.8,
                _hailColor,
                0.11,
                0.3,
                1.25
              );
            }
          }
          p.x = playerPos.x + (Math.random() - 0.5) * radius * 2;
          p.z = playerPos.z + (Math.random() - 0.5) * radius * 2;
          p.y = playerPos.y + 15 + Math.random() * 11;
        }

        if (!world.isSkyExposed(p.x, p.y, p.z)) {
          _dummy.scale.set(0, 0, 0);
        } else {
          _dummy.position.set(p.x, p.y, p.z);
          if (pType === 'snow') {
            const flakeScale = 1.7 + p.depthLayer * 0.75;
            _dummy.rotation.set(this.simTime * 1.3 + p.phase, this.simTime * 0.8 + p.phase, 0);
            _dummy.scale.set(flakeScale * 2.3, flakeScale * 0.14, flakeScale * 2.3);
          } else if (pType === 'hail') {
            _dummy.rotation.set(windTiltZ, 0, -windTiltX);
            _dummy.scale.set(2.4, 0.24, 2.4);
          } else {
            _dummy.rotation.set(windTiltZ, 0, -windTiltX);
            _dummy.scale.set(0.72, 1.35 + p.depthLayer * 0.35, 0.72);
          }
        }
        _dummy.updateMatrix();
        this.precipMesh.setMatrixAt(i, _dummy.matrix);
      }
      if (activeCount > 0) {
        this.precipMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 4b. Atmospheric Wind Motes / Leaves & Low Valley Mist Puffs
    this.ambienceTimer += dt;
    if (this.ambienceTimer >= 0.08) {
      this.ambienceTimer = 0;
      const windMag = this.windVec.length();
      // Wind-swept foliage & golden pollen motes when breezy/windy
      if ((this.blended.id === 'windy' || windMag > 1.8) && Math.random() < 0.75) {
        const ax = playerPos.x + (Math.random() - 0.5) * 24 - this.windVec.x * 2.0;
        const az = playerPos.z + (Math.random() - 0.5) * 24 - this.windVec.y * 2.0;
        const ay = Math.max(world.getSurfaceY(ax, az), WATER_LEVEL + 0.88) + 0.5 + Math.random() * 5.0;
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
          1.4 + Math.random() * 0.8,
          0.02
        );
      }
      // Drifting damp ground mist wisps during rain, thunderstorm, or snow
      if ((pType === 'rain' || pType === 'snow') && pInt > 0.35 && Math.random() < 0.45) {
        const mx = playerPos.x + (Math.random() - 0.5) * 26;
        const mz = playerPos.z + (Math.random() - 0.5) * 26;
        const my = Math.max(world.getSurfaceY(mx, mz), WATER_LEVEL + 0.88) + 0.25;
        particles.spawn(
          mx,
          my,
          mz,
          this.windVec.x * 0.45,
          0.35 + Math.random() * 0.25,
          this.windVec.y * 0.45,
          _mistColor,
          0.65 + Math.random() * 0.5,
          1.3,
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
        this.nextStrikeCooldown = 4.5 + Math.random() * 9.5;
        this.spawnLightningBolt(playerPos, world, particles);
        if (onLightningCameraShake) onLightningCameraShake(0.35);
      }
    }

    // Process speed-of-sound delayed thunder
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

    // Impact glow corona & PointLight on terrain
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

    // Electric ground sparks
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
    this.precipMesh.geometry.dispose();
    (this.precipMesh.material as THREE.Material).dispose();
  }
}
