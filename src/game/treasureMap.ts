// ============================================================================
// REAL CARTOGRAPHIC TREASURE MAP: DETERMINISTIC TERRAIN CHART & LIVE MARKERS
// ============================================================================

import { WATER_LEVEL, type Language } from './constants';
import { getBiomeBlend, getOceanBlend, getTerrainHeight, hash2D } from './noise';

export const TREASURE_MAP_WORLD_SPAN = 224;
export const TREASURE_MAP_RES = 256;

export interface TreasureMapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  span: number;
}

export interface ProjectedMapPoint {
  u: number;
  v: number;
  clampedU: number;
  clampedV: number;
  outOfBounds: boolean;
}

export function computeTreasureMapBounds(
  targetX: number,
  targetZ: number,
  span = TREASURE_MAP_WORLD_SPAN
): TreasureMapBounds {
  // Deterministic subtle offset so the crimson X sits naturally inside the chart
  // rather than always dead-center on every map.
  const ox = Math.round((hash2D(targetX * 0.13, targetZ * 0.13, 419) - 0.5) * (span * 0.24));
  const oz = Math.round((hash2D(targetX * 0.13 + 7.1, targetZ * 0.13 - 3.7, 911) - 0.5) * (span * 0.24));
  const centerX = Math.round((targetX + ox) / 8) * 8;
  const centerZ = Math.round((targetZ + oz) / 8) * 8;
  const half = span * 0.5;
  return {
    minX: centerX - half,
    maxX: centerX + half,
    minZ: centerZ - half,
    maxZ: centerZ + half,
    centerX,
    centerZ,
    span,
  };
}

export function projectWorldToMapUv(
  wx: number,
  wz: number,
  bounds: TreasureMapBounds
): ProjectedMapPoint {
  const u = (wx - bounds.minX) / bounds.span;
  const v = (wz - bounds.minZ) / bounds.span;
  const outOfBounds = u < 0.03 || u > 0.97 || v < 0.03 || v > 0.97;
  return {
    u,
    v,
    clampedU: Math.max(0.045, Math.min(0.955, u)),
    clampedV: Math.max(0.045, Math.min(0.955, v)),
    outOfBounds,
  };
}

export function playerYawToMapRotationRad(playerYaw: number): number {
  // World forward is (-sin(yaw), -cos(yaw)) in (X, Z); on a North-up map (+X right, +Z down),
  // rotating an upward pointer (0, -1) by -yaw yields (-sin(yaw), -cos(yaw)).
  return playerYaw === 0 ? 0 : -playerYaw;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Generates the static weathered-parchment cartographic terrain map onto an offscreen canvas.
 */
export function buildTreasureMapBaseCanvas(
  seed: number,
  targetX: number,
  targetZ: number,
  language: Language = 'de',
  size = TREASURE_MAP_RES
): { canvas: HTMLCanvasElement; bounds: TreasureMapBounds } {
  const bounds = computeTreasureMapBounds(targetX, targetZ);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas, bounds };

  const margin = Math.round(size * 0.075);
  const innerSize = size - margin * 2;

  // 1. Aged parchment outer border background
  const bgGrad = ctx.createRadialGradient(
    size * 0.48,
    size * 0.46,
    size * 0.1,
    size * 0.5,
    size * 0.5,
    size * 0.72
  );
  bgGrad.addColorStop(0, '#ead8b1');
  bgGrad.addColorStop(0.72, '#d8be8c');
  bgGrad.addColorStop(1, '#b69462');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle parchment paper fibers & age mottling
  for (let i = 0; i < 420; i++) {
    const px = hash2D(i * 1.7, seed * 0.01, 13) * size;
    const py = hash2D(i * 2.3, seed * 0.01, 29) * size;
    const r = 1 + hash2D(i, 3, 71) * 5.5;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(92, 62, 31, 0.06)' : 'rgba(255, 245, 220, 0.07)';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Sample real deterministic terrain height/biome grid across the chart interior
  const gridN = 112;
  const heights = new Float32Array(gridN * gridN);
  const biomes = new Float32Array(gridN * gridN);
  const oceans = new Float32Array(gridN * gridN);
  const step = bounds.span / gridN;

  for (let gz = 0; gz < gridN; gz++) {
    const wz = bounds.minZ + (gz + 0.5) * step;
    for (let gx = 0; gx < gridN; gx++) {
      const wx = bounds.minX + (gx + 0.5) * step;
      const idx = gz * gridN + gx;
      heights[idx] = getTerrainHeight(wx, wz, seed);
      biomes[idx] = getBiomeBlend(wx, wz, seed);
      oceans[idx] = getOceanBlend(wx, wz, seed);
    }
  }

  // Render pixel-crisp hillshaded parchment cartography into an offscreen image buffer
  const mapBuf = document.createElement('canvas');
  mapBuf.width = gridN;
  mapBuf.height = gridN;
  const mapCtx = mapBuf.getContext('2d');
  if (mapCtx) {
    const img = mapCtx.createImageData(gridN, gridN);
    const data = img.data;

    for (let gz = 0; gz < gridN; gz++) {
      for (let gx = 0; gx < gridN; gx++) {
        const idx = gz * gridN + gx;
        const h = heights[idx];
        const b = biomes[idx];
        const oc = oceans[idx];
        const isWater = h <= WATER_LEVEL;

        const hL = heights[gz * gridN + Math.max(0, gx - 1)];
        const hR = heights[gz * gridN + Math.min(gridN - 1, gx + 1)];
        const hU = heights[Math.max(0, gz - 1) * gridN + gx];
        const hD = heights[Math.min(gridN - 1, gz + 1) * gridN + gx];

        // Check if this pixel sits on a land-water shoreline
        const bordersWater =
          hL <= WATER_LEVEL || hR <= WATER_LEVEL || hU <= WATER_LEVEL || hD <= WATER_LEVEL;
        const bordersLand =
          hL > WATER_LEVEL || hR > WATER_LEVEL || hU > WATER_LEVEL || hD > WATER_LEVEL;

        const paperGrain = (hash2D(gx * 0.9, gz * 0.9, seed ^ 197) - 0.5) * 12;

        let r = 216;
        let g = 194;
        let bl = 148;

        if (isWater) {
          const depth = Math.max(0, WATER_LEVEL - h);
          const shallowFactor = Math.min(1, depth / 11);
          // Hand-tinted nautical blue-slate ink wash (lighter turquoise near coasts, deeper indigo offshore)
          r = 152 - shallowFactor * 54 - oc * 14;
          g = 178 - shallowFactor * 48 - oc * 10;
          bl = 176 - shallowFactor * 26 + oc * 4;

          // Subtle wave hatching lines in open water
          if (depth >= 2 && gz % 6 === 0 && ((gx + gz * 3) % 11) < 5) {
            r -= 14;
            g -= 13;
            bl -= 8;
          }
          // Coastal shallow contour glow
          if (bordersLand) {
            r += 24;
            g += 20;
            bl += 10;
          }
        } else {
          // NW directional hillshading
          const slopeX = (hR - hL) * 0.5;
          const slopeZ = (hD - hU) * 0.5;
          const shade = Math.max(-0.32, Math.min(0.32, (-slopeX - slopeZ) * 0.085));
          const elev = Math.max(0, h - WATER_LEVEL);

          if (elev <= 2.3 || (bordersWater && elev <= 3.5)) {
            // Coastal beach / sand spit
            r = 229;
            g = 205;
            bl = 152;
          } else if (b > 0.56) {
            // Desert / warm sandstone dunes
            r = 219;
            g = 186;
            bl = 122;
          } else if (elev > 16) {
            // Highland ridge / rocky peaks
            r = 176;
            g = 166;
            bl = 142;
          } else {
            // Verdant plains, meadows & rolling hills in antique cartographic sage-olive
            const hillMix = Math.min(1, elev / 14);
            r = 168 - hillMix * 16 + b * 24;
            g = 182 - hillMix * 12 + b * 6;
            bl = 122 - hillMix * 12;
          }

          // Apply hillshade
          r *= 1 + shade;
          g *= 1 + shade;
          bl *= 1 + shade;

          // Subtle topographic contour ink every 5 blocks of elevation
          const contourBand = Math.floor(h / 5);
          if (
            Math.floor(hL / 5) !== contourBand ||
            Math.floor(hU / 5) !== contourBand
          ) {
            r -= 20;
            g -= 18;
            bl -= 14;
          }

          // Crisp sepia inked coastline along shore edges
          if (bordersWater) {
            r = 96;
            g = 72;
            bl = 46;
          }
        }

        const p = idx * 4;
        data[p] = clampByte(r + paperGrain);
        data[p + 1] = clampByte(g + paperGrain * 0.9);
        data[p + 2] = clampByte(bl + paperGrain * 0.75);
        data[p + 3] = 255;
      }
    }
    mapCtx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(mapBuf, margin, margin, innerSize, innerSize);
    ctx.restore();
  }

  // 3. Subtle nautical rhumb / grid lines inside chart
  ctx.save();
  ctx.strokeStyle = 'rgba(84, 58, 30, 0.14)';
  ctx.lineWidth = 1;
  const gridDivs = 4;
  for (let i = 1; i < gridDivs; i++) {
    const pos = margin + (innerSize * i) / gridDivs;
    ctx.beginPath();
    ctx.moveTo(pos, margin);
    ctx.lineTo(pos, margin + innerSize);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(margin, pos);
    ctx.lineTo(margin + innerSize, pos);
    ctx.stroke();
  }
  ctx.restore();

  // 4. Aged vignette & double sepia cartographer frame
  const vig = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    innerSize * 0.34,
    size * 0.5,
    size * 0.5,
    size * 0.68
  );
  vig.addColorStop(0, 'rgba(65, 42, 18, 0)');
  vig.addColorStop(1, 'rgba(65, 42, 18, 0.28)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#5c3d1e';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(margin - 1, margin - 1, innerSize + 2, innerSize + 2);
  ctx.strokeStyle = 'rgba(92, 61, 30, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(margin - 5, margin - 5, innerSize + 10, innerSize + 10);

  // Corner brass/ink rivets
  const corners = [
    [margin - 3, margin - 3],
    [margin + innerSize + 3, margin - 3],
    [margin - 3, margin + innerSize + 3],
    [margin + innerSize + 3, margin + innerSize + 3],
  ];
  ctx.fillStyle = '#5c3d1e';
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Hand-drawn crimson X at the buried treasure location
  const tProj = projectWorldToMapUv(targetX + 0.5, targetZ + 0.5, bounds);
  const tx = margin + tProj.clampedU * innerSize;
  const ty = margin + tProj.clampedV * innerSize;

  ctx.save();
  // Soft crimson wash halo for instant readability over any biome
  ctx.fillStyle = 'rgba(248, 232, 198, 0.65)';
  ctx.beginPath();
  ctx.arc(tx, ty, size * 0.056, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(153, 27, 27, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(tx, ty, size * 0.068, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Hand-brushed bold red X
  const xr = size * 0.042;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#450a0a';
  ctx.lineWidth = Math.max(4.6, size * 0.022);
  ctx.beginPath();
  ctx.moveTo(tx - xr, ty - xr * 0.92);
  ctx.lineTo(tx + xr, ty + xr * 0.96);
  ctx.moveTo(tx + xr * 0.94, ty - xr);
  ctx.lineTo(tx - xr * 0.96, ty + xr * 0.94);
  ctx.stroke();

  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = Math.max(3.0, size * 0.014);
  ctx.beginPath();
  ctx.moveTo(tx - xr, ty - xr * 0.92);
  ctx.lineTo(tx + xr, ty + xr * 0.96);
  ctx.moveTo(tx + xr * 0.94, ty - xr);
  ctx.lineTo(tx - xr * 0.96, ty + xr * 0.94);
  ctx.stroke();
  ctx.restore();

  // 6. Ornate Compass Rose in top-left corner with clean padding inside border
  const roseX = margin + size * 0.145;
  const roseY = margin + size * 0.145;
  const roseR = size * 0.055;
  ctx.save();
  ctx.translate(roseX, roseY);
  ctx.fillStyle = 'rgba(235, 217, 180, 0.84)';
  ctx.beginPath();
  ctx.arc(0, 0, roseR * 1.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(92, 61, 30, 0.72)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Diagonal minor points
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((Math.PI / 4) + (i * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, -roseR * 0.72);
    ctx.lineTo(roseR * 0.16, 0);
    ctx.lineTo(0, roseR * 0.72);
    ctx.lineTo(-roseR * 0.16, 0);
    ctx.closePath();
    ctx.fillStyle = '#7c5a34';
    ctx.fill();
    ctx.restore();
  }

  // Cardinal major points (North in crimson-gold)
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, -roseR);
    ctx.lineTo(roseR * 0.22, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = i === 0 ? '#b91c1c' : '#4a3118';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -roseR);
    ctx.lineTo(-roseR * 0.22, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = i === 0 ? '#ef4444' : '#d6b984';
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = '#3b240e';
  ctx.font = `700 ${Math.max(8, Math.round(size * 0.036))}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const eastLabel = language === 'de' ? 'O' : 'E';
  ctx.fillText('N', 0, -roseR * 1.56);
  ctx.fillText('S', 0, roseR * 1.58);
  ctx.fillText(eastLabel, roseR * 1.56, 0.5);
  ctx.fillText('W', -roseR * 1.58, 0.5);
  ctx.restore();

  // 7. Cartographic scale bar at bottom-left (50 blocks)
  const barLen = (50 / bounds.span) * innerSize;
  const barX = margin + size * 0.04;
  const barY = margin + innerSize - size * 0.045;
  ctx.save();
  ctx.fillStyle = 'rgba(235, 217, 180, 0.78)';
  ctx.fillRect(barX - 4, barY - 12, barLen + 8, 18);
  ctx.strokeStyle = '#4a3118';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + barLen, barY);
  ctx.moveTo(barX, barY - 3);
  ctx.lineTo(barX, barY + 2);
  ctx.moveTo(barX + barLen * 0.5, barY - 2);
  ctx.lineTo(barX + barLen * 0.5, barY + 2);
  ctx.moveTo(barX + barLen, barY - 3);
  ctx.lineTo(barX + barLen, barY + 2);
  ctx.stroke();
  ctx.fillStyle = '#3b240e';
  ctx.font = `600 ${Math.max(8, Math.round(size * 0.032))}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText('50m', barX + barLen * 0.5, barY - 4);
  ctx.restore();

  return { canvas, bounds };
}

/**
 * Draws the cached terrain chart + live rotating player arrow onto a target canvas.
 */
export function renderTreasureMapFrame(
  targetCtx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  bounds: TreasureMapBounds,
  playerX: number,
  playerZ: number,
  playerYaw: number,
  targetX: number,
  targetZ: number,
  nearTarget: boolean,
  simTime: number
): void {
  const size = targetCtx.canvas.width;
  const margin = Math.round(size * 0.075);
  const innerSize = size - margin * 2;

  targetCtx.clearRect(0, 0, size, size);
  targetCtx.drawImage(baseCanvas, 0, 0, size, size);

  // Subtle golden pulse around X when standing right above the buried treasure
  if (nearTarget) {
    const tProj = projectWorldToMapUv(targetX + 0.5, targetZ + 0.5, bounds);
    const tx = margin + tProj.clampedU * innerSize;
    const ty = margin + tProj.clampedV * innerSize;
    const pulse = 0.5 + 0.5 * Math.sin(simTime * 5.2);
    targetCtx.save();
    targetCtx.strokeStyle = `rgba(220, 38, 38, ${(0.45 + pulse * 0.45).toFixed(2)})`;
    targetCtx.lineWidth = 2.4;
    targetCtx.beginPath();
    targetCtx.arc(tx, ty, size * (0.062 + pulse * 0.022), 0, Math.PI * 2);
    targetCtx.stroke();
    targetCtx.restore();
  }

  // Live player position & heading pointer
  const pProj = projectWorldToMapUv(playerX, playerZ, bounds);
  const px = margin + pProj.clampedU * innerSize;
  const py = margin + pProj.clampedV * innerSize;
  const rot = playerYawToMapRotationRad(playerYaw);

  targetCtx.save();
  targetCtx.translate(px, py);
  targetCtx.rotate(rot);

  const r = pProj.outOfBounds ? size * 0.036 : size * 0.044;

  // Drop shadow for legibility
  targetCtx.fillStyle = 'rgba(30, 18, 8, 0.42)';
  targetCtx.beginPath();
  targetCtx.moveTo(0, -r * 1.15 + 1.5);
  targetCtx.lineTo(r * 0.85, r * 0.92 + 1.5);
  targetCtx.lineTo(0, r * 0.42 + 1.5);
  targetCtx.lineTo(-r * 0.85, r * 0.92 + 1.5);
  targetCtx.closePath();
  targetCtx.fill();

  // Crisp ivory-white pointer with dark sepia ink outline
  targetCtx.beginPath();
  targetCtx.moveTo(0, -r * 1.18);
  targetCtx.lineTo(r * 0.82, r * 0.88);
  targetCtx.lineTo(0, r * 0.36);
  targetCtx.lineTo(-r * 0.82, r * 0.88);
  targetCtx.closePath();
  targetCtx.fillStyle = pProj.outOfBounds ? '#fde68a' : '#fffdf7';
  targetCtx.fill();
  targetCtx.strokeStyle = '#291709';
  targetCtx.lineWidth = Math.max(1.8, size * 0.0085);
  targetCtx.stroke();

  // Inner dark dot at center
  targetCtx.fillStyle = '#78350f';
  targetCtx.beginPath();
  targetCtx.arc(0, r * 0.05, Math.max(1.5, r * 0.2), 0, Math.PI * 2);
  targetCtx.fill();
  targetCtx.restore();
}
