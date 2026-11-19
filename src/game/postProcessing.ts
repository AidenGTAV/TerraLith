import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { createCinematicPostMaterial } from './shaders';

export interface PostComposerHandle {
  render: () => void;
  setSize: (width: number, height: number) => void;
  dispose: () => void;
}

export interface BuildPostComposerParams {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  gtao: boolean;
  bloom: boolean;
  lutDay: THREE.Data3DTexture;
  lutNight: THREE.Data3DTexture;
  lutStorm: THREE.Data3DTexture;
}

export function buildPostComposer(params: BuildPostComposerParams): {
  composer: PostComposerHandle;
  cinemaUniforms: Record<string, THREE.IUniform>;
} {
  const { renderer, scene, camera, width, height, gtao, bloom, lutDay, lutNight, lutStorm } = params;

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  if (gtao) {
    const gtaoPass = new GTAOPass(scene, camera, width, height);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.68;
    composer.addPass(gtaoPass);
  }

  if (bloom) {
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.42, 0.88);
    composer.addPass(bloomPass);
  }

  const cinemaMat = createCinematicPostMaterial();
  cinemaMat.uniforms.tLUTDay.value = lutDay;
  cinemaMat.uniforms.tLUTNight.value = lutNight;
  cinemaMat.uniforms.tLUTStorm.value = lutStorm;
  cinemaMat.uniforms.uResolution.value.set(width, height);
  const cinemaPass = new ShaderPass(cinemaMat);
  composer.addPass(cinemaPass);

  const smaaPass = new SMAAPass();
  composer.addPass(smaaPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    cinemaUniforms: cinemaMat.uniforms,
  };
}
