// ============================================================================
// CUSTOM GLSL SHADERS: ATMOSPHERIC SKY, PBR TERRAIN EXTENSIONS, VOLUMETRIC CLOUDS, POSTFX
// ============================================================================

import * as THREE from 'three';
import { WATER_LEVEL } from './constants';
import { type PBRAtlasSet } from './textures';

export interface SkyUniforms {
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uTime: { value: number };
  uCloudCover: { value: number };
  uStorminess: { value: number };
  uRainbowStrength: { value: number };
  uLightningFlash: { value: number };
  uFogColor: { value: THREE.Color };
}

export function createAtmosphericSkyMaterial(): { material: THREE.ShaderMaterial; uniforms: SkyUniforms } {
  const uniforms: SkyUniforms = {
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.4, -0.7, -0.3).normalize() },
    uTime: { value: 0 },
    uCloudCover: { value: 0.2 },
    uStorminess: { value: 0.0 },
    uRainbowStrength: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uFogColor: { value: new THREE.Color(0x9ec6e6) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uStorminess;
      uniform float uRainbowStrength;
      uniform float uLightningFlash;
      uniform vec3 uFogColor;

      varying vec3 vWorldDir;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      vec3 rainbowColor(float t) {
        vec3 c1 = vec3(0.95, 0.18, 0.15);
        vec3 c2 = vec3(0.95, 0.65, 0.12);
        vec3 c3 = vec3(0.20, 0.85, 0.35);
        vec3 c4 = vec3(0.18, 0.48, 0.95);
        vec3 c5 = vec3(0.58, 0.22, 0.88);
        if (t < 0.25) return mix(c1, c2, t * 4.0);
        if (t < 0.5) return mix(c2, c3, (t - 0.25) * 4.0);
        if (t < 0.75) return mix(c3, c4, (t - 0.5) * 4.0);
        return mix(c4, c5, (t - 0.75) * 4.0);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float sunElev = uSunDir.y;
        float up = max(dir.y, 0.001);

        // Rayleigh + Mie atmospheric scattering with smooth Golden Hour -> Blue Hour -> Night curve
        float tDay = clamp((sunElev - (-0.34)) / (0.40 - (-0.34)), 0.0, 1.0);
        float dayFactor = tDay * tDay * tDay * (tDay * (tDay * 6.0 - 15.0) + 10.0);
        float goldenFactor = exp(-pow((sunElev - 0.12) / 0.19, 2.0));
        float twilightFactor = exp(-pow((sunElev + 0.02) / 0.17, 2.0));

        vec3 zenithDay = vec3(0.12, 0.36, 0.78);
        vec3 horizonDay = vec3(0.62, 0.79, 0.94);
        vec3 goldenCol = vec3(0.98, 0.62, 0.28);
        vec3 twilightHorizonCol = vec3(0.86, 0.38, 0.34);
        vec3 twilightZenithCol = vec3(0.11, 0.14, 0.32);
        vec3 nightZenith = vec3(0.012, 0.022, 0.055);
        vec3 nightHorizon = vec3(0.035, 0.058, 0.115);

        vec3 skyDay = mix(horizonDay, zenithDay, pow(up, 0.58));
        skyDay = mix(skyDay, goldenCol, goldenFactor * pow(1.0 - up, 2.0) * 0.62);

        vec3 skyTwilight = mix(twilightHorizonCol, twilightZenithCol, pow(up, 0.48));
        vec3 skyNight = mix(nightHorizon, nightZenith, pow(up, 0.65));

        vec3 col = mix(skyNight, skyDay, dayFactor);
        col = mix(col, skyTwilight, twilightFactor * (0.42 + 0.44 * pow(1.0 - up, 1.8)));

        // Mie forward scattering around sun
        float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
        float mie = pow(sunCos, 6.0) * 0.32 + pow(sunCos, 48.0) * 0.65;
        vec3 sunGlowCol = mix(vec3(1.0, 0.48, 0.22), vec3(1.0, 0.96, 0.88), smoothstep(-0.04, 0.38, sunElev));
        col += sunGlowCol * mie * smoothstep(-0.22, 0.16, sunElev) * (1.0 - uStorminess * 0.7);

        // Sun disk + bloom core
        float sunDisk = smoothstep(0.9982, 0.9994, sunCos);
        col += sunGlowCol * sunDisk * 3.8 * smoothstep(-0.10, 0.10, sunElev) * (1.0 - uCloudCover * 0.65);

        // Moon disk + halo gently emerging during blue hour
        float moonCos = max(dot(dir, normalize(uMoonDir)), 0.0);
        float moonVis = smoothstep(0.18, -0.24, sunElev);
        float moonDisk = smoothstep(0.9986, 0.9993, moonCos);
        float moonHalo = pow(moonCos, 24.0) * 0.28;
        col += vec3(0.75, 0.84, 1.0) * (moonDisk * 1.4 + moonHalo) * moonVis * (1.0 - uCloudCover * 0.7);

        // Night Stars + Milky Way band fading softly as dusk deepens
        float starVis = smoothstep(-0.02, -0.28, sunElev);
        if (starVis > 0.01 && dir.y > 0.0) {
          vec3 starCell = floor(dir * 260.0);
          float h = hash31(starCell);
          if (h > 0.9935) {
            float twinkle = 0.7 + 0.3 * sin(uTime * 2.5 + h * 120.0);
            float brightness = smoothstep(0.9935, 1.0, h) * twinkle * smoothstep(0.02, 0.22, dir.y);
            col += vec3(0.85, 0.92, 1.0) * brightness * 1.6 * starVis * (1.0 - uCloudCover * 0.85);
          }
          // Milky Way subtle band
          float band = exp(-pow(dot(dir, normalize(vec3(0.4, 0.6, -0.65))) * 3.2, 2.0));
          col += vec3(0.06, 0.08, 0.14) * band * starVis * (1.0 - uCloudCover * 0.9);
        }

        // Storm darkening & lightning flash horizon bloom
        vec3 stormTint = mix(vec3(0.06, 0.08, 0.12), vec3(0.19, 0.23, 0.30), dayFactor);
        col = mix(col, stormTint, clamp(uStorminess * 0.85 + uCloudCover * 0.26, 0.0, 0.92));
        float horizonGlow = pow(1.0 - clamp(abs(dir.y), 0.0, 1.0), 1.6);
        col += vec3(0.68, 0.84, 1.0) * uLightningFlash * (1.1 + horizonGlow * 0.9);

        // Primary + Secondary Double Rainbow during rain + low sun (opposite to sun)
        if (uRainbowStrength > 0.01 && dir.y > 0.0) {
          float antiSun = dot(dir, -normalize(uSunDir));
          float angleDist = abs(antiSun - 0.743); // ~42 deg primary bow
          float arc = 1.0 - smoothstep(0.0, 0.042, angleDist);
          float t1 = clamp((antiSun - 0.701) / 0.084, 0.0, 1.0);
          col += rainbowColor(t1) * arc * uRainbowStrength * 0.34 * smoothstep(0.0, 0.14, dir.y);

          // Fainter inverted secondary Alexander bow (~51 deg)
          float angleDist2 = abs(antiSun - 0.629);
          float arc2 = 1.0 - smoothstep(0.0, 0.052, angleDist2);
          float t2 = clamp(1.0 - (antiSun - 0.577) / 0.104, 0.0, 1.0);
          col += rainbowColor(t2) * arc2 * uRainbowStrength * 0.14 * smoothstep(0.02, 0.18, dir.y);
        }

        // Horizon haze blend to match scene.fog
        float horizonBlend = pow(1.0 - clamp(abs(dir.y), 0.0, 1.0), 4.2);
        col = mix(col, uFogColor, horizonBlend * 0.75);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

export interface TerrainShaderUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uWetness: { value: number };
  uSnowAmount: { value: number };
  uWindVec: { value: THREE.Vector2 };
  uCloudOffset: { value: THREE.Vector2 };
  uCloudShadowStrength: { value: number };
  uBounceColor: { value: THREE.Color };
  uMacroMap: { value: THREE.Texture };
  uCloudMap: { value: THREE.Texture };
  uHeightMap: { value: THREE.Texture };
  uEnablePOM: { value: number };
  uPomSteps: { value: number };
  uTileSizeNorm: { value: number };
  uWaterLevel: { value: number };
}

export function createTerrainMaterials(
  atlas: PBRAtlasSet,
  macroMap: THREE.Texture,
  cloudMap: THREE.Texture,
  enableNormalORM: boolean,
  enablePOM: boolean,
  pomSteps: number
): {
  opaqueMat: THREE.MeshStandardMaterial;
  cutoutMat: THREE.MeshPhysicalMaterial;
  uniforms: TerrainShaderUniforms;
} {
  const sharedUniforms: TerrainShaderUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
    uWetness: { value: 0 },
    uSnowAmount: { value: 0 },
    uWindVec: { value: new THREE.Vector2(0.8, 0.3) },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uCloudShadowStrength: { value: 0.25 },
    uBounceColor: { value: new THREE.Color(0x4a4536) },
    uMacroMap: { value: macroMap },
    uCloudMap: { value: cloudMap },
    uHeightMap: { value: atlas.height },
    uEnablePOM: { value: enablePOM ? 1.0 : 0.0 },
    uPomSteps: { value: pomSteps },
    uTileSizeNorm: { value: atlas.tileSize / atlas.atlasPx },
    uWaterLevel: { value: WATER_LEVEL + 0.88 },
  };

  const applyTerrainShader = (mat: THREE.MeshStandardMaterial, isCutout: boolean) => {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, sharedUniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aAO;
          attribute float aSkyOcc;
          attribute float aBlockLight;
          attribute vec3 aTint;
          attribute float aSway;
          attribute float aSnowWeight;
          attribute vec4 aUvRect;
          varying float vAO;
          varying float vSkyOcc;
          varying float vBlockLight;
          varying vec3 vTint;
          varying float vSnowWeight;
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;
          varying vec4 vUvRect;
          uniform float uTime;
          uniform vec2 uWindVec;
        `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vAO = aAO;
          vSkyOcc = aSkyOcc;
          vBlockLight = aBlockLight;
          vTint = aTint;
          vSnowWeight = aSnowWeight;
          vUvRect = aUvRect;
          vec4 wpInit = modelMatrix * vec4(transformed, 1.0);
          if (aSway > 0.01) {
            float skyWindFactor = smoothstep(0.28, 0.72, aSkyOcc);
            float gust = sin(uTime * 2.4 + wpInit.x * 0.7 + wpInit.z * 0.6) * 0.5 + 0.5;
            float swayAmp = aSway * skyWindFactor * (0.04 + length(uWindVec) * 0.035) * (0.5 + gust);
            transformed.x += uWindVec.x * swayAmp;
            transformed.z += uWindVec.y * swayAmp;
          }
          vec4 wpFinal = modelMatrix * vec4(transformed, 1.0);
          vWorldPos = wpFinal.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
        `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vAO;
          varying float vSkyOcc;
          varying float vBlockLight;
          varying vec3 vTint;
          varying float vSnowWeight;
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;
          varying vec4 vUvRect;
          uniform float uTime;
          uniform vec3 uSunDir;
          uniform float uWetness;
          uniform float uSnowAmount;
          uniform vec2 uCloudOffset;
          uniform float uCloudShadowStrength;
          uniform vec3 uBounceColor;
          uniform sampler2D uMacroMap;
          uniform sampler2D uCloudMap;
          uniform sampler2D uHeightMap;
          uniform float uEnablePOM;
          uniform float uPomSteps;
          uniform float uWaterLevel;

          float terrainCausticPattern(vec2 p, float t) {
            vec2 p1 = p * 1.15 + vec2(t * 0.38, -t * 0.29);
            vec2 p2 = p * 1.62 + vec2(-t * 0.31, t * 0.44);
            float w1 = sin(p1.x + sin(p1.y * 1.4 + t * 0.7)) * cos(p1.y + cos(p1.x * 1.3 - t * 0.6));
            float w2 = sin(p2.x * 1.2 - cos(p2.y * 1.1)) * cos(p2.y * 1.3 + sin(p2.x * 1.4));
            float ridge = 1.0 - abs(w1 * 0.55 + w2 * 0.45);
            return pow(clamp(ridge, 0.0, 1.0), 4.0);
          }
        `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec2 pomUv = vMapUv;
          #ifdef USE_MAP
            // Parallax Occlusion Mapping (Hoch / Ultra, culled beyond 22m for GPU speed)
            vec3 toCamPom = cameraPosition - vWorldPos;
            if (uEnablePOM > 0.5 && vUvRect.z > 0.001 && dot(toCamPom, toCamPom) < 484.0) {
              vec3 viewDirW = normalize(toCamPom);
              // Simple tangent-space view approximation for axis-aligned voxel faces
              vec2 tShift = vec2(dot(viewDirW, vec3(1.0, 0.0, 0.0)), dot(viewDirW, vec3(0.0, 0.0, 1.0)));
              if (abs(vWorldNorm.x) > 0.5) tShift = vec2(viewDirW.z, viewDirW.y);
              else if (abs(vWorldNorm.z) > 0.5) tShift = vec2(viewDirW.x, viewDirW.y);
              vec2 localUv = (vMapUv - vUvRect.xy) / vUvRect.zw;
              float steps = max(4.0, uPomSteps);
              float layerDepth = 1.0 / steps;
              float curLayer = 0.0;
              vec2 deltaUv = -tShift * 0.035 / steps;
              vec2 curLocal = localUv;
              float hVal = 1.0 - texture2D(uHeightMap, vUvRect.xy + fract(curLocal) * vUvRect.zw).r;
              for (int i = 0; i < 14; i++) {
                if (float(i) >= steps || curLayer >= hVal) break;
                curLocal += deltaUv;
                curLayer += layerDepth;
                hVal = 1.0 - texture2D(uHeightMap, vUvRect.xy + clamp(curLocal, 0.001, 0.999) * vUvRect.zw).r;
              }
              pomUv = vUvRect.xy + clamp(curLocal, 0.001, 0.999) * vUvRect.zw;
            }
            vec4 sampledDiffuseColor = texture2D(map, pomUv);
            diffuseColor *= sampledDiffuseColor;
          #endif

          // Apply biome tint & world-space macro variation
          diffuseColor.rgb *= vTint;
          vec3 macroSample = texture2D(uMacroMap, vWorldPos.xz * 0.022).rgb;
          diffuseColor.rgb *= (0.86 + macroSample.r * 0.28);

          // Wetness on upward-facing surfaces: darken porous albedo & boost specular
          float upExposure = smoothstep(0.25, 0.85, vWorldNorm.y);
          float localWet = uWetness * upExposure * vSkyOcc;
          diffuseColor.rgb *= mix(1.0, 0.58, localWet);

          // Subtle winter frost rime on upward terrain faces + rich snow-white tree foliage when snowing
          float snowMask = smoothstep(0.15, 0.85, uSnowAmount * upExposure * vSkyOcc * (0.75 + 0.25 * macroSample.g));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.95, 1.0), snowMask * ${isCutout ? '0.10' : '0.22'});
          if (vSnowWeight > 0.5) {
            float leafTop = smoothstep(-0.2, 0.75, vWorldNorm.y);
            float canopyCoat = smoothstep(0.08, 0.86, uSnowAmount * (0.68 + 0.32 * leafTop) * (0.50 + 0.50 * vSkyOcc) * (0.82 + 0.18 * macroSample.g));
            #ifdef USE_MAP
              float leafDetail = clamp(dot(sampledDiffuseColor.rgb, vec3(0.30, 0.55, 0.15)) * 1.55, 0.64, 1.12);
            #else
              float leafDetail = 1.0;
            #endif
            vec3 snowyLeafCol = vec3(0.93, 0.96, 1.0) * mix(1.0, leafDetail, 0.42);
            diffuseColor.rgb = mix(diffuseColor.rgb, snowyLeafCol, canopyCoat * 0.88);
            snowMask = max(snowMask, canopyCoat);
          }
        `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          float roughnessFactor = roughness;
          #ifdef USE_ROUGHNESSMAP
            vec4 texelRoughness = texture2D(roughnessMap, pomUv);
            roughnessFactor *= texelRoughness.g;
          #endif
          roughnessFactor = clamp(roughnessFactor + (macroSample.g - 0.5) * 0.14, 0.08, 1.0);
          // Wetness reduces roughness exponentially for wet ground/puddle reflections
          roughnessFactor = mix(roughnessFactor, 0.12, localWet * 0.9);
          // Snow is crisp semi-matte crystalline
          roughnessFactor = mix(roughnessFactor, 0.45, snowMask * 0.5);
        `
        )
        .replace(
          '#include <lights_fragment_end>',
          /* glsl */ `
          #include <lights_fragment_end>
          // Vertex AO + Sky Occlusion + Cloud Shadows + Fake Warm Bounce Light + Leaf SSS
          float cloudSample = texture2D(uCloudMap, vWorldPos.xz * 0.0055 + uCloudOffset).r;
          float cloudShadow = 1.0 - smoothstep(0.42, 0.78, cloudSample) * uCloudShadowStrength * vSkyOcc;
          float aoTerm = vAO * (0.16 + 0.84 * vSkyOcc);
          reflectedLight.directDiffuse *= aoTerm * cloudShadow;
          reflectedLight.directSpecular *= aoTerm * cloudShadow;
          reflectedLight.indirectDiffuse *= aoTerm;
          reflectedLight.indirectSpecular *= aoTerm;

          // Warm ground bounce light on undersides (attenuated deep underground so caves stay dramatic)
          float downFacing = clamp(-vWorldNorm.y * 0.5 + 0.5, 0.0, 1.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uBounceColor * downFacing * 0.35 * vAO * (0.18 + 0.82 * vSkyOcc);

          // True Voxel Block-Light (Flood-Fill): warm torch/lantern/furnace illumination independent of sunlight
          if (vBlockLight > 0.002) {
            float flicker = 1.0 + 0.026 * sin(uTime * 7.4 + vWorldPos.x * 1.9 + vWorldPos.z * 2.3)
                                + 0.014 * cos(uTime * 13.1 + vWorldPos.y * 3.1);
            vec3 warmBlockCol = mix(vec3(1.0, 0.64, 0.30), vec3(1.0, 0.86, 0.62), vBlockLight) * flicker;
            float blockAO = 0.58 + 0.42 * vAO;
            reflectedLight.indirectDiffuse += diffuseColor.rgb * warmBlockCol * vBlockLight * 1.56 * blockAO;
            reflectedLight.indirectSpecular += warmBlockCol * vBlockLight * 0.14 * (1.0 - roughnessFactor * 0.65);
          }

          // Submerged terrain shoreline wet darkening + animated underwater caustics (sky-exposed waterbeds only, never dry caves)
          float surfaceSubmerged = smoothstep(0.55, 0.85, vSkyOcc);
          float subDepth = uWaterLevel - vWorldPos.y;
          if (surfaceSubmerged > 0.01 && subDepth > -0.25 && subDepth <= 0.25) {
            float dampEdge = smoothstep(0.25, -0.05, subDepth) * surfaceSubmerged;
            reflectedLight.directDiffuse *= mix(1.0, 0.72, dampEdge * 0.65);
          }
          if (surfaceSubmerged > 0.01 && subDepth > 0.0) {
            float sunHeight = smoothstep(-0.05, 0.3, uSunDir.y);
            float causticFade = exp(-subDepth * 0.16) * (0.25 + 0.75 * smoothstep(-0.2, 0.8, vWorldNorm.y)) * surfaceSubmerged;
            float caustics = terrainCausticPattern(vWorldPos.xz + vWorldPos.y * 0.25, uTime);
            reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.45, 0.88, 1.0) * caustics * causticFade * sunHeight * 0.78;
            vec3 waterTint = mix(vec3(1.0), vec3(0.42, 0.80, 0.92), clamp(subDepth * 0.22, 0.0, 0.75) * surfaceSubmerged);
            reflectedLight.directDiffuse *= waterTint;
            reflectedLight.indirectDiffuse *= waterTint;
          }

          ${
            isCutout
              ? /* glsl */ `
          // Subsurface Scattering approximation for leaves & plants
          vec3 viewDirW_sss = normalize(cameraPosition - vWorldPos);
          float backLit = pow(max(dot(-viewDirW_sss, normalize(uSunDir)), 0.0), 2.2);
          vec3 sssTint = mix(vec3(0.85, 1.05, 0.45), vec3(0.76, 0.88, 0.98), clamp(uSnowAmount * vSnowWeight, 0.0, 1.0));
          reflectedLight.directDiffuse += diffuseColor.rgb * sssTint * backLit * 0.72 * smoothstep(-0.12, 0.25, uSunDir.y);
          `
              : ''
          }
        `
        );
    };
  };

  const opaqueMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: atlas.albedo,
    normalMap: enableNormalORM ? atlas.normal : null,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: enableNormalORM ? atlas.orm : null,
    metalnessMap: enableNormalORM ? atlas.orm : null,
    roughness: 1.0,
    metalness: 0.85, // Multiplied by B channel in ORM (0 for dielectrics, 0.9 for nails/minerals)
    envMapIntensity: 0.9,
  });
  applyTerrainShader(opaqueMat, false);

  const cutoutMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: atlas.albedo,
    normalMap: enableNormalORM ? atlas.normal : null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: enableNormalORM ? atlas.orm : null,
    roughness: 1.0,
    metalness: 0.0,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    envMapIntensity: 0.75,
  });
  applyTerrainShader(cutoutMat, true);

  return { opaqueMat, cutoutMat, uniforms: sharedUniforms };
}

export interface WaterShaderUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uMoonDir: { value: THREE.Vector3 };
  uSkyHorizon: { value: THREE.Color };
  uSkyZenith: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uWindVec: { value: THREE.Vector2 };
  uStorminess: { value: number };
  uLightningFlash: { value: number };
  uCameraUnderwater: { value: number };
}

export function createWaterMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: WaterShaderUniforms;
} {
  const uniforms: WaterShaderUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5e2) },
    uMoonDir: { value: new THREE.Vector3(-0.4, -0.8, -0.3).normalize() },
    uSkyHorizon: { value: new THREE.Color(0x9bc4e6) },
    uSkyZenith: { value: new THREE.Color(0x1f5ec7) },
    uFogColor: { value: new THREE.Color(0x9bc4e6) },
    uFogDensity: { value: 0.0065 },
    uWindVec: { value: new THREE.Vector2(0.8, 0.25) },
    uStorminess: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uCameraUnderwater: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aDepth;
      attribute float aFoam;
      attribute float aWaveMask;
      attribute float aSkyOcc;
      attribute float aBlockLight;

      uniform float uTime;
      uniform vec2 uWindVec;
      uniform float uStorminess;

      varying vec3 vWorldPos;
      varying vec3 vGeomNorm;
      varying float vDepth;
      varying float vFoam;
      varying float vWaveMask;
      varying float vSkyOcc;
      varying float vBlockLight;
      varying float vFogDepth;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float calmFactor = 0.22 + 0.78 * clamp(aSkyOcc, 0.0, 1.0);
        float amp = (0.042 + uStorminess * 0.065) * aWaveMask * calmFactor;
        float w1 = sin(wp.x * 0.95 + wp.z * 0.45 + uTime * 2.15 + uWindVec.x * 0.25);
        float w2 = cos(wp.z * 1.15 - wp.x * 0.65 + uTime * 1.75 + uWindVec.y * 0.25);
        float w3 = sin((wp.x + wp.z) * 1.9 - uTime * 2.8);
        wp.y += (w1 * 0.5 + w2 * 0.35 + w3 * 0.15) * amp;

        vWorldPos = wp.xyz;
        vGeomNorm = normalize(mat3(modelMatrix) * normal);
        vDepth = aDepth;
        vFoam = aFoam;
        vWaveMask = aWaveMask;
        vSkyOcc = aSkyOcc;
        vBlockLight = aBlockLight;

        vec4 mvPos = viewMatrix * wp;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uMoonDir;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec2 uWindVec;
      uniform float uStorminess;
      uniform float uLightningFlash;
      uniform float uCameraUnderwater;

      varying vec3 vWorldPos;
      varying vec3 vGeomNorm;
      varying float vDepth;
      varying float vFoam;
      varying float vWaveMask;
      varying float vSkyOcc;
      varying float vBlockLight;
      varying float vFogDepth;

      float waterHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float waterNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = waterHash(i);
        float b = waterHash(i + vec2(1.0, 0.0));
        float c = waterHash(i + vec2(0.0, 1.0));
        float d = waterHash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      // Multi-octave wave height for analytical gradient normals
      float waveField(vec2 p, float t) {
        vec2 flow = uWindVec * 0.09;
        float h = 0.0;
        h += sin(p.x * 1.45 + p.y * 0.85 + t * 2.2 + flow.x) * 0.34;
        h += cos(p.y * 1.85 - p.x * 0.95 + t * 1.85 + flow.y) * 0.28;
        h += (waterNoise(p * 1.25 + vec2(t * 0.35, -t * 0.28)) - 0.5) * 0.48;
        h += (waterNoise(p * 3.1 + vec2(-t * 0.55, t * 0.42)) - 0.5) * 0.22;
        return h;
      }

      void main() {
        vec3 viewVec = cameraPosition - vWorldPos;
        float camDist = length(viewVec);
        vec3 V = viewVec / max(camDist, 0.0001);

        // Ensure front-facing normal even when viewed from underwater
        vec3 baseN = normalize(vGeomNorm);
        if (!gl_FrontFacing) baseN = -baseN;

        // Distance attenuation for micro-ripples prevents far shimmering aliasing
        float detailFade = 1.0 - smoothstep(18.0, 85.0, camDist);
        float rippleStrength = (0.12 + uStorminess * 0.14) * detailFade;

        vec3 N = baseN;
        if (abs(baseN.y) > 0.5) {
          float eps = 0.08;
          vec2 p = vWorldPos.xz;
          float hC = waveField(p, uTime);
          float hX = waveField(p + vec2(eps, 0.0), uTime);
          float hZ = waveField(p + vec2(0.0, eps), uTime);
          vec3 pert = vec3((hC - hX) / eps, 1.0, (hC - hZ) / eps);
          N = normalize(mix(baseN, normalize(pert) * sign(baseN.y), rippleStrength * 1.9));
        } else {
          // Subtle vertical shimmer along submerged block sides
          float sideWave = sin(vWorldPos.y * 5.5 + uTime * 3.2 + vWorldPos.x + vWorldPos.z);
          N = normalize(baseN + vec3(0.0, sideWave * 0.08 * detailFade, 0.0));
        }

        // Schlick Fresnel reflection coefficient
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.4);
        fresnel = clamp(fresnel * (0.85 + 0.25 * uStorminess), 0.05, 0.95);

        // Underground sky occlusion: caves reflect dark stone instead of bright daylight sky & white foam
        float skyVis = smoothstep(0.18, 0.90, clamp(vSkyOcc, 0.0, 1.0));

        // Sky reflection vector (darkens gracefully to cool cavern slate underground)
        vec3 R = reflect(-V, N);
        float reflUp = clamp(R.y, 0.0, 1.0);
        vec3 openSkyRefl = mix(uSkyHorizon, uSkyZenith, pow(reflUp, 0.55));
        vec3 caveRefl = vec3(0.03, 0.06, 0.09);
        vec3 reflCol = mix(caveRefl, openSkyRefl, skyVis);

        float sunElev = uSunDir.y;
        float tW = clamp((sunElev - (-0.34)) / (0.40 - (-0.34)), 0.0, 1.0);
        float dayFactor = tW * tW * tW * (tW * (tW * 6.0 - 15.0) + 10.0);
        float effDay = dayFactor * skyVis;
        float sunsetFactor = exp(-pow((sunElev - 0.02) / 0.16, 2.0));

        // Beer-Lambert depth color absorption: bright turquoise shallows -> deep cerulean ocean (dark slate-teal in caves)
        float depthNorm = clamp((vDepth - 0.5) / 5.5, 0.0, 1.0);
        vec3 shallowCol = mix(vec3(0.025, 0.08, 0.12), vec3(0.16, 0.66, 0.72), 0.14 + 0.86 * effDay);
        vec3 deepCol = mix(vec3(0.008, 0.025, 0.055), vec3(0.03, 0.20, 0.40), 0.15 + 0.85 * effDay);
        vec3 waterBody = mix(shallowCol, deepCol, smoothstep(0.0, 1.0, depthNorm));
        waterBody = mix(waterBody, waterBody * 0.65 + vec3(0.06, 0.10, 0.14), uStorminess * 0.55 * skyVis);

        // Subtle underwater caustic shimmer inside sunlit water volume
        float internalShimmer = waterNoise(vWorldPos.xz * 1.8 + vec2(uTime * 0.4, -uTime * 0.32));
        waterBody += vec3(0.04, 0.14, 0.16) * internalShimmer * (1.0 - depthNorm) * effDay;

        float reflWeight = fresnel * (uCameraUnderwater > 0.5 ? 0.35 : mix(0.38, 0.92, skyVis));
        vec3 col = mix(waterBody, reflCol, reflWeight);

        // Crisp Sun Specular Glints & Horizon Sheen (only where open to sky)
        vec3 sunDirN = normalize(uSunDir);
        if (sunElev > -0.14 && skyVis > 0.02) {
          vec3 H = normalize(sunDirN + V);
          float ndh = max(dot(N, H), 0.0);
          float specTight = pow(ndh, 240.0) * 2.4;
          float specBroad = pow(ndh, 36.0) * 0.26;
          float sunVis = smoothstep(-0.14, 0.24, sunElev) * (1.0 - uStorminess * 0.78) * skyVis;
          vec3 glintCol = mix(uSunColor, vec3(1.0, 0.72, 0.40), sunsetFactor * 0.62);
          col += glintCol * (specTight + specBroad) * sunVis;
        }

        // Cool Moonlight Specular Sparkle at Night
        float moonVis = smoothstep(0.16, -0.24, sunElev) * (1.0 - uStorminess * 0.75) * skyVis;
        if (moonVis > 0.01) {
          vec3 moonDirN = normalize(uMoonDir);
          vec3 Hm = normalize(moonDirN + V);
          float mSpec = pow(max(dot(N, Hm), 0.0), 140.0) * 0.65;
          col += vec3(0.68, 0.84, 1.0) * mSpec * moonVis;
        }

        // Lightning reflection flash on wave crests
        col += vec3(0.55, 0.76, 1.0) * uLightningFlash * (0.28 + fresnel * 0.55) * skyVis;

        // Animated Shoreline Foam along touching blocks & wave crest foam in storms (calm & subtle in caves)
        float foamNoise = waterNoise(vWorldPos.xz * 3.8 + vec2(uTime * 0.55, uTime * 0.42));
        float waveLap = 0.5 + 0.5 * sin(uTime * 2.6 + (vWorldPos.x + vWorldPos.z) * 1.4);
        float shoreFoam = smoothstep(0.28, 0.78, vFoam * (0.65 + 0.45 * foamNoise + 0.25 * waveLap)) * (0.14 + 0.86 * skyVis);
        float crestFoam = smoothstep(0.76, 0.96, foamNoise * (0.55 + uStorminess * 0.55)) * uStorminess * 0.35 * vWaveMask * skyVis;
        float foamFactor = clamp(shoreFoam + crestFoam, 0.0, 1.0);
        vec3 foamColor = mix(vec3(0.10, 0.17, 0.22), vec3(0.92, 0.97, 1.0), 0.16 + 0.84 * effDay);
        col = mix(col, foamColor, foamFactor * 0.82);

        // Depth-driven alpha: transparent shallows, richer opaque deep water & solid foam
        float baseAlpha = mix(0.42, 0.88, smoothstep(0.0, 1.0, depthNorm));
        float alpha = clamp(max(baseAlpha, fresnel * 0.78), 0.38, 0.94);
        alpha = mix(alpha, 0.92, foamFactor * 0.75);
        if (uCameraUnderwater > 0.5) {
          alpha *= 0.62;
        }

        // Warm voxel block-light reflection & underwater glow in caves and at night
        if (vBlockLight > 0.002) {
          float wFlicker = 1.0 + 0.025 * sin(uTime * 7.2 + vWorldPos.x * 1.6 + vWorldPos.z * 2.1);
          vec3 torchWaterCol = vec3(0.95, 0.76, 0.48) * vBlockLight * wFlicker;
          col += torchWaterCol * (0.34 + 0.38 * fresnel);
        }

        // Exponential Fog matching scene.fog (keep underground cave water from fading to bright daylight sky fog)
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        vec3 waterFogCol = mix(vec3(0.02, 0.04, 0.07), uFogColor, 0.18 + 0.82 * skyVis);
        col = mix(col, waterFogCol, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  return { material, uniforms };
}

// 3-Layer Self-Shadowing Silver-Lining Volumetric Cloud Material (§4.7)
export function createCloudLayerMaterial(
  cloudTex: THREE.Texture,
  layerIndex: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uCloudMap: { value: cloudTex },
      uOffset: { value: new THREE.Vector2(layerIndex * 0.23, layerIndex * 0.17) },
      uScale: { value: 1.0 + layerIndex * 0.35 },
      uDensity: { value: 0.5 },
      uDarkness: { value: 0.2 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5e0) },
      uSkyColor: { value: new THREE.Color(0x7aa4d4) },
      uLightningFlash: { value: 0.0 },
      uOpacity: { value: 0.78 - layerIndex * 0.14 },
      uLayerIdx: { value: layerIndex },
      uDayFactor: { value: 1.0 },
      uTwilightFactor: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uCloudMap;
      uniform vec2 uOffset;
      uniform float uScale;
      uniform float uDensity;
      uniform float uDarkness;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform float uLightningFlash;
      uniform float uOpacity;
      uniform float uLayerIdx;
      uniform float uDayFactor;
      uniform float uTwilightFactor;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 uv = vWorldPos.xz * 0.0018 * uScale + uOffset;
        float dBase = texture2D(uCloudMap, uv).r;
        float dDetail = texture2D(uCloudMap, uv * 2.4 + vec2(0.19, 0.37)).g;
        float d = clamp(dBase * 0.78 + dDetail * 0.26, 0.0, 1.0);

        // Self-shadowing via gradient toward sun
        vec2 sunStep = normalize(uSunDir.xz + vec2(0.001)) * 0.015;
        float dTowardSun = texture2D(uCloudMap, uv + sunStep).r;
        float selfShadow = clamp(1.0 - (dTowardSun - dBase) * 4.0, 0.22, 1.0);

        float thresh = mix(0.68, 0.16, uDensity);
        float alpha = smoothstep(thresh, thresh + 0.20, d);
        if (alpha < 0.02) discard;

        // Distance fade so clouds melt seamlessly into horizon
        float dist = length(vWorldPos.xz - cameraPosition.xz);
        float distFade = 1.0 - smoothstep(140.0, 350.0, dist);
        alpha *= distFade * uOpacity;

        // Silver-lining forward scatter when looking toward sun
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float forward = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 5.0);
        float edgeMask = 1.0 - smoothstep(thresh, thresh + 0.16, d);

        // Smooth day -> rose/peach twilight -> cool midnight cloudlit palette
        vec3 litCloud = mix(vec3(0.14, 0.19, 0.32), vec3(0.97, 0.98, 1.0), uDayFactor);
        litCloud = mix(litCloud, vec3(0.96, 0.62, 0.50), uTwilightFactor * 0.58);
        vec3 baseCol = mix(uSkyColor * 0.76, litCloud, selfShadow * (1.0 - uDarkness * 0.78));
        baseCol = mix(baseCol, vec3(0.15, 0.18, 0.25), uDarkness * 0.70);
        baseCol *= (0.86 + uLayerIdx * 0.07);
        baseCol += uSunColor * forward * (0.38 + edgeMask * 1.05) * (1.0 - uDarkness * 0.55) * (0.18 + 0.82 * uDayFactor + 0.35 * uTwilightFactor);

        // Internal thunderhead lightning glow illuminating dense cloud cores
        float corePulse = smoothstep(thresh + 0.1, thresh + 0.42, d);
        baseCol += vec3(0.62, 0.82, 1.0) * uLightningFlash * (0.45 + corePulse * 1.35);

        gl_FragColor = vec4(baseCol, alpha);
      }
    `,
  });
}

export function createCinematicPostMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      tDiffuse: { value: null },
      tLUTDay: { value: null },
      tLUTNight: { value: null },
      tLUTStorm: { value: null },
      uNightBlend: { value: 0.0 },
      uStormBlend: { value: 0.0 },
      uTime: { value: 0.0 },
      uResolution: { value: new THREE.Vector2(1440, 900) },
      uRaindrops: { value: 0.0 },
      uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
      uGodRaysStrength: { value: 0.0 },
      uDamagePulse: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      precision highp sampler3D;
      uniform sampler2D tDiffuse;
      uniform sampler3D tLUTDay;
      uniform sampler3D tLUTNight;
      uniform sampler3D tLUTStorm;
      uniform float uNightBlend;
      uniform float uStormBlend;
      uniform float uTime;
      uniform vec2 uResolution;
      uniform float uRaindrops;
      uniform vec2 uSunScreenPos;
      uniform float uGodRaysStrength;
      uniform float uDamagePulse;
      in vec2 vUv;
      out vec4 fragColor;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      vec3 sampleLUT(vec3 c) {
        vec3 sc = clamp(c, 0.0, 1.0);
        vec3 d = texture(tLUTDay, sc).rgb;
        vec3 n = texture(tLUTNight, sc).rgb;
        vec3 s = texture(tLUTStorm, sc).rgb;
        vec3 res = mix(d, n, uNightBlend);
        return mix(res, s, uStormBlend);
      }

      void main() {
        vec2 uv = vUv;
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));

        // Lens raindrops distortion & streaming trails (Hoch / Ultra during rain/thunderstorm)
        if (uRaindrops > 0.05) {
          vec2 grid = vec2(20.0, 11.0);
          vec2 cell = floor(uv * grid);
          vec2 local = fract(uv * grid) - 0.5;
          float h = hash12(cell);
          if (h > 0.56) {
            float fall = fract(uTime * (0.32 + h * 0.42) + h * 19.0);
            vec2 dropPos = vec2((h - 0.78) * 1.45, 0.5 - fall);
            float d = length((local - dropPos) * vec2(1.0, 0.45));
            float dropMask = smoothstep(0.18, 0.035, d) * uRaindrops;
            float trailMask = smoothstep(0.08, 0.01, abs(local.x - dropPos.x)) * smoothstep(0.32, 0.0, local.y - dropPos.y) * step(dropPos.y, local.y) * uRaindrops * 0.4;
            uv += (local - dropPos) * (dropMask + trailMask) * 0.052;
          }
        }

        // Edge Chromatic Aberration
        vec2 dir = uv - 0.5;
        float dist = length(dir);
        float ca = 0.0018 * dist;
        float r = texture(tDiffuse, uv - dir * ca).r;
        vec3 center = texture(tDiffuse, uv).rgb;
        float b = texture(tDiffuse, uv + dir * ca).b;
        vec3 col = vec3(r, center.g, b);

        // Subtle CAS-like 3x3 Sharpening
        vec3 n = texture(tDiffuse, uv + vec2(0.0, texel.y)).rgb;
        vec3 s = texture(tDiffuse, uv - vec2(0.0, texel.y)).rgb;
        vec3 e = texture(tDiffuse, uv + vec2(texel.x, 0.0)).rgb;
        vec3 w = texture(tDiffuse, uv - vec2(texel.x, 0.0)).rgb;
        vec3 blur = (n + s + e + w) * 0.25;
        col = clamp(col + (col - blur) * 0.22, 0.0, 4.0);

        // Radial God Rays approximation around projected sun screen position (Hoch / Ultra)
        if (uGodRaysStrength > 0.01) {
          vec2 delta = (uv - uSunScreenPos) * (1.0 / 12.0) * 0.65;
          vec2 rayUv = uv;
          float illum = 0.0;
          for (int i = 0; i < 12; i++) {
            rayUv -= delta;
            vec3 sCol = texture(tDiffuse, clamp(rayUv, 0.001, 0.999)).rgb;
            float bright = smoothstep(0.82, 1.35, dot(sCol, vec3(0.3, 0.55, 0.15)));
            illum += bright * (1.0 - float(i) / 12.0);
          }
          col += vec3(1.0, 0.88, 0.64) * (illum / 12.0) * uGodRaysStrength * 0.42;
        }

        // 3D LUT Color Grading
        col = mix(col, sampleLUT(col), 0.72);

        // Soft cinematic Vignette + damage pulse
        float vig = smoothstep(0.95, 0.32, dist);
        col *= mix(0.68, 1.0, vig);
        col = mix(col, vec3(0.85, 0.08, 0.06), uDamagePulse * (1.0 - vig) * 0.85);

        // Fine animated film grain
        float grain = (hash12(uv * uResolution + fract(uTime * 17.3) * 100.0) - 0.5) * 0.022;
        col += grain;

        fragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
  });
}
