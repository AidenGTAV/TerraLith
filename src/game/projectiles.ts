// ============================================================================
// 3D ARROW PROJECTILE SYSTEM (PLAYER BOW & SKELETON ARCHERS)
// ============================================================================

import * as THREE from 'three';
import { createArrowProjectileMesh } from './models';
import { type VoxelWorld } from './world';
import { type AIManager, type AIAgent } from './ai';
import { type ParticleSystem } from './particles';
import { type ProceduralAudioEngine } from './audio';

export type ArrowOwner = 'player' | 'skeleton';

export const ARROW_GRAVITY = 16.0;
export const ARROW_AIR_DRAG = 0.08;
export const ARROW_WATER_DRAG = 3.2;
export const MAX_ACTIVE_ARROWS = 64;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Pure kinematic integration step for a flying arrow (unit-testable, no Three.js mesh needed). */
export function stepArrowKinematics(
  pos: Vec3Like,
  vel: Vec3Like,
  dt: number,
  inWater: boolean
): { pos: Vec3Like; vel: Vec3Like } {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const drag = Math.exp(-(inWater ? ARROW_WATER_DRAG : ARROW_AIR_DRAG) * safeDt);
  const nextVx = vel.x * drag;
  const nextVz = vel.z * drag;
  const nextVy = (vel.y - ARROW_GRAVITY * (inWater ? 0.45 : 1.0) * safeDt) * drag;
  return {
    pos: {
      x: pos.x + ((vel.x + nextVx) * 0.5) * safeDt,
      y: pos.y + ((vel.y + nextVy) * 0.5) * safeDt,
      z: pos.z + ((vel.z + nextVz) * 0.5) * safeDt,
    },
    vel: { x: nextVx, y: nextVy, z: nextVz },
  };
}

export interface ArrowProjectile {
  id: number;
  owner: ArrowOwner;
  ownerAgentId?: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  crit: boolean;
  stuck: boolean;
  stuckBlock: [number, number, number] | null;
  stuckAge: number;
  age: number;
  maxLifetime: number;
  pickupable: boolean;
  inWaterPrev: boolean;
  mesh: THREE.Group;
}

export interface SpawnArrowOptions {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  speed: number;
  damage: number;
  crit: boolean;
  owner: ArrowOwner;
  ownerAgentId?: number;
  pickupable: boolean;
}

export interface ProjectileUpdateContext {
  world: VoxelWorld;
  aiManager: AIManager;
  playerPos: THREE.Vector3;
  playerRadius: number;
  playerHeight: number;
  isCreative: boolean;
  particles: ParticleSystem;
  audio: ProceduralAudioEngine;
  onHitPlayer: (damage: number, sourcePos: THREE.Vector3) => boolean | void;
  onPickupArrow: () => boolean;
}

const _colCritTrail = new THREE.Color(0xfef08a);
const _colImpactWood = new THREE.Color(0xc2a47c);
const _colImpactHit = new THREE.Color(0xe11d48);
const _colWaterSplash = new THREE.Color(0xdbf0ff);
const _lookTarget = new THREE.Vector3();

function getAgentHitCylinder(a: AIAgent): { yMin: number; yMax: number; radius: number } {
  if (a.kind === 'zombie' || a.kind === 'skeleton') {
    return { yMin: a.pos.y, yMax: a.pos.y + 1.85, radius: 0.55 };
  }
  if (a.kind === 'fish') {
    return { yMin: a.pos.y - 0.25, yMax: a.pos.y + 0.35, radius: 0.42 };
  }
  if (a.kind === 'dolphin') {
    return { yMin: a.pos.y - 0.35, yMax: a.pos.y + 0.55, radius: 0.85 };
  }
  if (a.kind === 'bird') {
    const r = a.species === 'seagull' ? 0.5 : 0.34;
    return { yMin: a.pos.y - 0.15, yMax: a.pos.y + 0.42, radius: r };
  }
  if (a.kind === 'turtle') {
    const r = a.isBaby ? 0.34 : 0.62;
    return { yMin: a.pos.y, yMax: a.pos.y + (a.isBaby ? 0.32 : 0.55), radius: r };
  }
  // Land animals
  const r = a.species === 'chicken' ? 0.42 : a.species === 'cow' ? 0.72 : 0.62;
  const h = a.species === 'chicken' ? 0.72 : a.species === 'cow' ? 1.45 : 1.1;
  return { yMin: a.pos.y, yMax: a.pos.y + h, radius: r };
}

export class ProjectileManager {
  public arrows: ArrowProjectile[] = [];
  private scene: THREE.Scene;
  private nextId = 1;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnArrow(opts: SpawnArrowOptions): ArrowProjectile {
    // Enforce cap by pruning oldest arrow
    if (this.arrows.length >= MAX_ACTIVE_ARROWS) {
      const oldest = this.arrows.shift();
      if (oldest) this.removeArrowMesh(oldest);
    }

    const dir = opts.direction.clone().normalize();
    const vel = dir.multiplyScalar(opts.speed);
    const mesh = createArrowProjectileMesh();
    mesh.position.copy(opts.origin);
    _lookTarget.copy(opts.origin).add(vel);
    mesh.lookAt(_lookTarget);
    this.scene.add(mesh);

    const arrow: ArrowProjectile = {
      id: this.nextId++,
      owner: opts.owner,
      ownerAgentId: opts.ownerAgentId,
      pos: opts.origin.clone(),
      vel,
      damage: opts.damage,
      crit: opts.crit,
      stuck: false,
      stuckBlock: null,
      stuckAge: 0,
      age: 0,
      maxLifetime: 12.0,
      pickupable: opts.pickupable,
      inWaterPrev: false,
      mesh,
    };
    this.arrows.push(arrow);
    return arrow;
  }

  public update(dt: number, ctx: ProjectileUpdateContext): void {
    const safeDt = Math.min(0.08, Math.max(0.001, dt));

    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const arrow = this.arrows[i];
      arrow.age += safeDt;

      if (arrow.stuck) {
        arrow.stuckAge += safeDt;
        // Release arrow if its supporting block was mined away
        if (arrow.stuckBlock) {
          const [bx, by, bz] = arrow.stuckBlock;
          if (!ctx.world.isSolid(bx, by, bz)) {
            arrow.stuck = false;
            arrow.stuckBlock = null;
            arrow.vel.set(0, -1.0, 0);
            arrow.maxLifetime = arrow.age + 4.0;
            continue;
          }
        }

        // Player can pick up their own stuck arrows
        if (arrow.pickupable && arrow.stuckAge > 0.25) {
          const dx = arrow.pos.x - ctx.playerPos.x;
          const dy = arrow.pos.y - (ctx.playerPos.y + 0.9);
          const dz = arrow.pos.z - ctx.playerPos.z;
          if (dx * dx + dy * dy + dz * dz < 1.55 * 1.55) {
            if (ctx.onPickupArrow()) {
              ctx.audio.playUIClick(1);
              this.removeArrowAt(i);
              continue;
            }
          }
        }

        if (arrow.stuckAge >= 25.0) {
          this.removeArrowAt(i);
        }
        continue;
      }

      if (arrow.age >= arrow.maxLifetime || arrow.pos.y < 0.5) {
        this.removeArrowAt(i);
        continue;
      }

      const inWater = ctx.world.isWater(arrow.pos.x, arrow.pos.y, arrow.pos.z);
      if (inWater && !arrow.inWaterPrev) {
        ctx.audio.playWaterSplash(0.28, arrow.pos, false);
        ctx.particles.spawnBurst(arrow.pos.x, arrow.pos.y, arrow.pos.z, _colWaterSplash, 5, 1.8, 0.08, 0.45);
      }
      arrow.inWaterPrev = inWater;

      const prevX = arrow.pos.x;
      const prevY = arrow.pos.y;
      const prevZ = arrow.pos.z;

      const stepped = stepArrowKinematics(arrow.pos, arrow.vel, safeDt, inWater);
      arrow.vel.set(stepped.vel.x, stepped.vel.y, stepped.vel.z);

      const moveDx = stepped.pos.x - prevX;
      const moveDy = stepped.pos.y - prevY;
      const moveDz = stepped.pos.z - prevZ;
      const travelDist = Math.hypot(moveDx, moveDy, moveDz);
      const subSteps = Math.max(1, Math.min(12, Math.ceil(travelDist / 0.22)));

      let hitResolved = false;

      for (let s = 1; s <= subSteps; s++) {
        const frac = s / subSteps;
        const px = prevX + moveDx * frac;
        const py = prevY + moveDy * frac;
        const pz = prevZ + moveDz * frac;

        // 1. Check solid voxel collision
        const bx = Math.floor(px);
        const by = Math.floor(py);
        const bz = Math.floor(pz);
        if (ctx.world.isSolid(bx, by, bz)) {
          // Back off slightly so fletching remains visible protruding from block face
          const backFrac = Math.max(0, (s - 0.85) / subSteps);
          arrow.pos.set(
            prevX + moveDx * backFrac,
            prevY + moveDy * backFrac,
            prevZ + moveDz * backFrac
          );
          arrow.stuck = true;
          arrow.stuckBlock = [bx, by, bz];
          arrow.stuckAge = 0;
          arrow.mesh.position.copy(arrow.pos);
          ctx.audio.playArrowHit(false, arrow.pos);
          ctx.particles.spawnBurst(arrow.pos.x, arrow.pos.y, arrow.pos.z, _colImpactWood, 5, 1.8, 0.07, 0.35);
          hitResolved = true;
          break;
        }

        // 2. Check entity hit
        if (arrow.owner === 'player') {
          let struckAgent: AIAgent | null = null;
          for (const a of ctx.aiManager.agents) {
            if (a.dead) continue;
            const cyl = getAgentHitCylinder(a);
            if (py >= cyl.yMin - 0.12 && py <= cyl.yMax + 0.12) {
              const distXZSq = (px - a.pos.x) * (px - a.pos.x) + (pz - a.pos.z) * (pz - a.pos.z);
              if (distXZSq <= cyl.radius * cyl.radius) {
                struckAgent = a;
                break;
              }
            }
          }
          if (struckAgent) {
            arrow.pos.set(px, py, pz);
            ctx.aiManager.damageAgent(struckAgent, arrow.damage, arrow.pos, true);
            ctx.aiManager.emitSound(struckAgent.pos, 'damage', 1.0);
            ctx.audio.playArrowHit(true, arrow.pos);
            ctx.particles.spawnBurst(px, py, pz, _colImpactHit, arrow.crit ? 10 : 6, 2.4, 0.09, 0.4);
            this.removeArrowAt(i);
            hitResolved = true;
            break;
          }
        } else if (arrow.owner === 'skeleton' && !ctx.isCreative) {
          // Skeleton arrow hits player AABB
          const pMinY = ctx.playerPos.y;
          const pMaxY = ctx.playerPos.y + ctx.playerHeight;
          const hitRad = ctx.playerRadius + 0.16;
          if (py >= pMinY && py <= pMaxY) {
            const distXZSq =
              (px - ctx.playerPos.x) * (px - ctx.playerPos.x) +
              (pz - ctx.playerPos.z) * (pz - ctx.playerPos.z);
            if (distXZSq <= hitRad * hitRad) {
              arrow.pos.set(px, py, pz);
              const blockedByShield = Boolean(ctx.onHitPlayer(arrow.damage, arrow.pos));
              if (blockedByShield) {
                // Ricochet deflected arrow harmlessly away from the shield
                arrow.vel.multiplyScalar(-0.32);
                arrow.vel.y = Math.max(2.2, Math.abs(arrow.vel.y) * 0.4 + 1.8);
                arrow.owner = 'player';
                arrow.damage = 0;
                arrow.maxLifetime = arrow.age + 1.4;
                arrow.mesh.position.copy(arrow.pos);
              } else {
                ctx.audio.playArrowHit(true, arrow.pos);
                this.removeArrowAt(i);
              }
              hitResolved = true;
              break;
            }
          }
        }
      }

      if (hitResolved) continue;

      arrow.pos.set(stepped.pos.x, stepped.pos.y, stepped.pos.z);
      arrow.mesh.position.copy(arrow.pos);
      if (arrow.vel.lengthSq() > 0.01) {
        _lookTarget.copy(arrow.pos).add(arrow.vel);
        arrow.mesh.lookAt(_lookTarget);
      }

      // Subtle golden glint trail for fully-drawn crit arrows
      if (arrow.crit && Math.random() < safeDt * 24) {
        ctx.particles.spawn(
          arrow.pos.x,
          arrow.pos.y,
          arrow.pos.z,
          (Math.random() - 0.5) * 0.4,
          0.25,
          (Math.random() - 0.5) * 0.4,
          _colCritTrail,
          0.055,
          0.25,
          0.2
        );
      }
    }
  }

  private removeArrowAt(index: number): void {
    const arrow = this.arrows[index];
    if (!arrow) return;
    this.removeArrowMesh(arrow);
    this.arrows.splice(index, 1);
  }

  private removeArrowMesh(arrow: ArrowProjectile): void {
    this.scene.remove(arrow.mesh);
    arrow.mesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).geometry.dispose();
      }
    });
  }

  public dispose(): void {
    for (const a of this.arrows) {
      this.removeArrowMesh(a);
    }
    this.arrows = [];
  }
}
