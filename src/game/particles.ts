// ============================================================================
// GPU-INSTANCED POOLED PARTICLE SYSTEM (ZERO GC IN RENDER LOOP)
// ============================================================================

import * as THREE from 'three';
import { type VoxelWorld } from './world';

const MAX_PARTICLES = 960;
const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  gravityScale: number;
  r: number;
  g: number;
  b: number;
}

export class ParticleSystem {
  public mesh: THREE.InstancedMesh;
  private pool: ParticleSlot[] = [];
  private cursor = 0;

  constructor(scene: THREE.Scene, spriteTex: THREE.Texture) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: spriteTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({
        active: false,
        x: 0, y: -999, z: 0,
        vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1,
        size: 0.1, gravityScale: 1,
        r: 1, g: 1, b: 1,
      });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      this.mesh.setColorAt(i, _col.setRGB(1, 1, 1));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    scene.add(this.mesh);
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color,
    size = 0.14,
    maxLife = 0.55,
    gravityScale = 1.0
  ): void {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = 0;
    p.maxLife = maxLife;
    p.size = size;
    p.gravityScale = gravityScale;
    const jitter = 0.85 + Math.random() * 0.3;
    p.r = Math.min(1, color.r * jitter);
    p.g = Math.min(1, color.g * jitter);
    p.b = Math.min(1, color.b * jitter);
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    count = 10,
    speed = 2.6,
    size = 0.14,
    gravityScale = 1.0
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.7) * speed;
      this.spawn(
        x + (Math.random() - 0.5) * 0.35,
        y + (Math.random() - 0.5) * 0.35,
        z + (Math.random() - 0.5) * 0.35,
        Math.cos(a) * spd,
        (0.4 + Math.random() * 0.8) * speed,
        Math.sin(a) * spd,
        color,
        size * (0.75 + Math.random() * 0.5),
        0.35 + Math.random() * 0.35,
        gravityScale
      );
    }
  }

  public spawnHearts(x: number, y: number, z: number, count = 7): void {
    const heartCol = _col.setRGB(0.98, 0.28, 0.48);
    for (let i = 0; i < count; i++) {
      this.spawn(
        x + (Math.random() - 0.5) * 0.7,
        y + 0.35 + Math.random() * 0.45,
        z + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 0.55,
        0.75 + Math.random() * 0.55,
        (Math.random() - 0.5) * 0.55,
        heartCol,
        0.18 + Math.random() * 0.08,
        0.85 + Math.random() * 0.45,
        -0.06
      );
    }
  }

  public spawnSmokePuffs(x: number, y: number, z: number, count = 6): void {
    const smokeCol = _col.setRGB(0.45, 0.46, 0.48);
    for (let i = 0; i < count; i++) {
      this.spawn(
        x + (Math.random() - 0.5) * 0.5,
        y + 0.3 + Math.random() * 0.3,
        z + (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 0.8,
        0.65 + Math.random() * 0.45,
        (Math.random() - 0.5) * 0.8,
        smokeCol,
        0.22 + Math.random() * 0.1,
        0.7 + Math.random() * 0.35,
        -0.04
      );
    }
  }

  public spawnExplosion(x: number, y: number, z: number, radius = 3.2): void {
    const fireCol = new THREE.Color(1.0, 0.62, 0.16);
    const coreCol = new THREE.Color(1.0, 0.94, 0.58);
    const smokeCol = new THREE.Color(0.24, 0.24, 0.26);
    const scale = Math.max(0.7, radius / 3.0);

    // Bright fiery shockwave burst
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.25) * Math.PI;
      const spd = (2.8 + Math.random() * 5.2) * scale;
      this.spawn(
        x + (Math.random() - 0.5) * 0.5,
        y + 0.4 + (Math.random() - 0.5) * 0.5,
        z + (Math.random() - 0.5) * 0.5,
        Math.cos(a) * Math.cos(elev) * spd,
        Math.sin(elev) * spd + 1.8,
        Math.sin(a) * Math.cos(elev) * spd,
        i % 3 === 0 ? coreCol : fireCol,
        0.26 + Math.random() * 0.22,
        0.35 + Math.random() * 0.32,
        0.35
      );
    }

    // Lingering billowing smoke cloud
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (1.1 + Math.random() * 3.1) * scale;
      this.spawn(
        x + (Math.random() - 0.5) * 1.1,
        y + 0.45 + Math.random() * 0.9,
        z + (Math.random() - 0.5) * 1.1,
        Math.cos(a) * spd,
        1.1 + Math.random() * 2.2,
        Math.sin(a) * spd,
        smokeCol,
        0.42 + Math.random() * 0.34,
        0.75 + Math.random() * 0.65,
        -0.08
      );
    }
  }

  public update(dt: number, camera: THREE.Camera, world: VoxelWorld): void {
    const camQuat = camera.quaternion;
    let colorDirty = false;
    let anyUpdated = false;
    let activeCount = 0;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      anyUpdated = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.mesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      activeCount++;
      p.vy -= 14.0 * p.gravityScale * dt;
      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      const nz = p.z + p.vz * dt;

      // Voxel floor collision & short bounce
      if (p.vy < 0 && world.isSolid(nx, ny - 0.04, nz)) {
        p.vy = -p.vy * 0.38;
        p.vx *= 0.65;
        p.vz *= 0.65;
      } else {
        p.x = nx;
        p.y = ny;
        p.z = nz;
      }

      const fade = 1.0 - p.life / p.maxLife;
      const s = p.size * (0.4 + 0.6 * fade);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.quaternion.copy(camQuat);
      _dummy.scale.set(s, s, s);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);

      _col.setRGB(p.r, p.g, p.b);
      this.mesh.setColorAt(i, _col);
      colorDirty = true;
    }

    this.mesh.visible = activeCount > 0;
    if (anyUpdated) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    if (colorDirty && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
