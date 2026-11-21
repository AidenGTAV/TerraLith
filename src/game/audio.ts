// ============================================================================
// PROCEDURAL WEB AUDIO ENGINE: MULTI-LAYER SYNTHESIS, OUTDOOR REVERB, AMBIENCE
// ============================================================================

import * as THREE from 'three';
import { computeWaveEnvelope, type AmbienceMix } from './ambience';
import {
  AUDIO_CATEGORY_ORDER,
  DEFAULT_AUDIO_VOLUMES,
  DEFAULT_MASTER_VOLUME,
  clampVolume,
  normalizeAudioVolumes,
  type AudioCategory,
  type AudioVolumes,
} from './audioMix';
import { type MaterialClass } from './constants';
import { type AnimalSpecies, type BirdSpecies } from './models';
import {
  createInitialMusicSchedulerState,
  midiToHz,
  stepMusicScheduler,
  type MusicEnvironmentInput,
  type MusicNoteEvent,
  type MusicPhrase,
  type MusicSchedulerState,
} from './music';

interface CategoryBusPair {
  dry: GainNode;
  wet: GainNode;
}

export class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private categoryBuses: Partial<Record<AudioCategory, CategoryBusPair>> = {};

  private windLowFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windWhistleFilter: BiquadFilterNode | null = null;
  private windWhistleGain: GainNode | null = null;
  private rainBodyFilter: BiquadFilterNode | null = null;
  private rainBodyGain: GainNode | null = null;
  private rainPatterFilter: BiquadFilterNode | null = null;
  private rainPatterGain: GainNode | null = null;
  private waterSubFilter: BiquadFilterNode | null = null;
  private waterSubGain: GainNode | null = null;
  private waterFlowFilter: BiquadFilterNode | null = null;
  private waterFlowGain: GainNode | null = null;

  // Dynamic Biome & Ecology Ambience Bus + Beds
  private biomeBus: GainNode | null = null;
  private biomeLowpass: BiquadFilterNode | null = null;
  private wildlifeBus: GainNode | null = null;
  private wildlifeLowpass: BiquadFilterNode | null = null;
  private oceanSwellFilter: BiquadFilterNode | null = null;
  private oceanSwellGain: GainNode | null = null;
  private oceanSwellPanner: StereoPannerNode | null = null;
  private oceanCrashFilter: BiquadFilterNode | null = null;
  private oceanCrashGain: GainNode | null = null;
  private oceanCrashPanner: StereoPannerNode | null = null;
  private oceanFoamFilter: BiquadFilterNode | null = null;
  private oceanFoamGain: GainNode | null = null;
  private oceanFoamPanner: StereoPannerNode | null = null;
  private lakeLapFilter: BiquadFilterNode | null = null;
  private lakeLapGain: GainNode | null = null;
  private forestCanopyLowFilter: BiquadFilterNode | null = null;
  private forestCanopyLowGain: GainNode | null = null;
  private forestCanopyHighFilter: BiquadFilterNode | null = null;
  private forestCanopyHighGain: GainNode | null = null;
  private plainsBreezeFilter: BiquadFilterNode | null = null;
  private plainsBreezeGain: GainNode | null = null;
  private desertHollowFilter: BiquadFilterNode | null = null;
  private desertHollowGain: GainNode | null = null;
  private desertSandFilter: BiquadFilterNode | null = null;
  private desertSandGain: GainNode | null = null;

  // Bio-acoustic event scheduling cooldowns (seconds)
  private birdCooldown = 1.1;
  private woodpeckerCooldown = 8.0;
  private seagullCooldown = 3.2;
  private cricketCooldown = 0.6;
  private cricketFarCooldown = 1.1;
  private owlCooldown = 7.5;
  private frogCooldown = 2.5;
  private lastAmbienceMix: AmbienceMix | null = null;

  // Lush Procedural Background Music Bus (felt piano, warm pad, harp, cello & celesta)
  private musicBus: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private musicScheduler: MusicSchedulerState = createInitialMusicSchedulerState();
  private activeMusicPhrase: MusicPhrase | null = null;
  private musicPhraseElapsedSec = 0;
  private musicEventCursor = 0;

  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;
  private swimParity = 0;

  public muted = false;
  public masterVolume = DEFAULT_MASTER_VOLUME;
  public categoryVolumes: AudioVolumes = { ...DEFAULT_AUDIO_VOLUMES };
  private listenerPos = new THREE.Vector3();
  private listenerRight = new THREE.Vector3(1, 0, 0);
  private stepParity = 0;

  public unlock(): void {
    if (
      typeof navigator !== 'undefined' &&
      'userActivation' in navigator &&
      navigator.userActivation &&
      !navigator.userActivation.hasBeenActive
    ) {
      return;
    }
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 5;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;

      this.dryBus = this.ctx.createGain();
      this.dryBus.gain.value = 1.0;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.dryBus.connect(this.compressor);

      this.buildNoiseBuffers();
      this.buildOutdoorReverb();
      this.buildCategoryBuses();
      this.startAmbientBeds();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private buildCategoryBuses(): void {
    if (!this.ctx || !this.dryBus) return;
    this.categoryBuses = {};
    for (const cat of AUDIO_CATEGORY_ORDER) {
      const vol = this.categoryVolumes[cat];
      const dry = this.ctx.createGain();
      dry.gain.value = vol;
      dry.connect(this.dryBus);

      const wet = this.ctx.createGain();
      wet.gain.value = vol;
      if (this.reverbNode) {
        wet.connect(this.reverbNode);
      }
      this.categoryBuses[cat] = { dry, wet };
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  public setMasterVolume(v: number): void {
    this.masterVolume = clampVolume(v, DEFAULT_MASTER_VOLUME);
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  public setCategoryVolume(category: AudioCategory, v: number): void {
    const clamped = clampVolume(v, DEFAULT_AUDIO_VOLUMES[category]);
    this.categoryVolumes[category] = clamped;
    const pair = this.categoryBuses[category];
    if (pair && this.ctx) {
      const now = this.ctx.currentTime;
      pair.dry.gain.setTargetAtTime(clamped, now, 0.04);
      pair.wet.gain.setTargetAtTime(clamped, now, 0.04);
    }
  }

  public setCategoryVolumes(volumes: Partial<AudioVolumes>): void {
    const normalized = normalizeAudioVolumes(volumes);
    for (const cat of AUDIO_CATEGORY_ORDER) {
      this.setCategoryVolume(cat, normalized[cat]);
    }
  }

  public getCategoryVolumes(): AudioVolumes {
    return { ...this.categoryVolumes };
  }

  private isCategoryAudible(category: AudioCategory): boolean {
    return !this.muted && this.masterVolume > 0.001 && this.categoryVolumes[category] > 0.001;
  }

  public updateListener(pos: THREE.Vector3, yaw: number): void {
    this.listenerPos.copy(pos);
    this.listenerRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
  }

  public updateWeatherAmbience(
    windSpeed: number,
    rainIntensity: number,
    hailIntensity: number,
    eyesUnderwater = false
  ): void {
    if (
      !this.ctx ||
      !this.windLowGain ||
      !this.windLowFilter ||
      !this.windWhistleGain ||
      !this.windWhistleFilter ||
      !this.rainBodyGain ||
      !this.rainBodyFilter ||
      !this.rainPatterGain ||
      !this.rainPatterFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const wNorm = THREE.MathUtils.clamp((windSpeed - 0.5) / 4.2, 0, 1);
    const gustWave = 0.75 + 0.25 * Math.sin(now * 0.45);
    const muffle = eyesUnderwater ? 0.12 : 1.0;

    this.windLowGain.gain.setTargetAtTime((0.02 + wNorm * 0.18) * gustWave * muffle, now, 0.25);
    this.windLowFilter.frequency.setTargetAtTime((160 + wNorm * 340 * gustWave) * (eyesUnderwater ? 0.45 : 1.0), now, 0.25);

    this.windWhistleGain.gain.setTargetAtTime(Math.max(0, wNorm - 0.22) * 0.08 * gustWave * muffle, now, 0.25);
    this.windWhistleFilter.frequency.setTargetAtTime(520 + wNorm * 720 * gustWave, now, 0.3);

    const precip = Math.max(rainIntensity, hailIntensity);
    this.rainBodyGain.gain.setTargetAtTime((rainIntensity * 0.16 + hailIntensity * 0.09) * (eyesUnderwater ? 0.22 : 1.0), now, 0.2);
    this.rainBodyFilter.frequency.setTargetAtTime(eyesUnderwater ? 280 : hailIntensity > 0.2 ? 1200 : 780, now, 0.2);

    this.rainPatterGain.gain.setTargetAtTime(precip * 0.11 * (eyesUnderwater ? 0.06 : 1.0), now, 0.2);
    this.rainPatterFilter.frequency.setTargetAtTime(hailIntensity > 0.2 ? 3800 : 2500, now, 0.2);
  }

  public updateWaterAmbience(eyesUnderwater: boolean, inWater: boolean, swimSpeedRatio: number): void {
    if (
      !this.ctx ||
      !this.waterSubGain ||
      !this.waterSubFilter ||
      !this.waterFlowGain ||
      !this.waterFlowFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const speedClamped = THREE.MathUtils.clamp(swimSpeedRatio, 0, 1.4);

    if (eyesUnderwater) {
      // Deep immersive underwater hydrophone pressure hum + current rush
      const pulse = 0.88 + 0.12 * Math.sin(now * 1.9);
      this.waterSubGain.gain.setTargetAtTime((0.14 + speedClamped * 0.06) * pulse, now, 0.14);
      this.waterSubFilter.frequency.setTargetAtTime(145 + speedClamped * 55, now, 0.14);

      this.waterFlowGain.gain.setTargetAtTime(0.055 + speedClamped * 0.085, now, 0.12);
      this.waterFlowFilter.frequency.setTargetAtTime(240 + speedClamped * 190 * pulse, now, 0.12);
    } else if (inWater) {
      // Subtle surface water lapping around chest/waist
      const lap = 0.72 + 0.28 * Math.sin(now * 2.6);
      this.waterSubGain.gain.setTargetAtTime(0.028 * lap, now, 0.2);
      this.waterSubFilter.frequency.setTargetAtTime(190, now, 0.2);

      this.waterFlowGain.gain.setTargetAtTime((0.015 + speedClamped * 0.045) * lap, now, 0.18);
      this.waterFlowFilter.frequency.setTargetAtTime(520 + speedClamped * 320, now, 0.18);
    } else {
      this.waterSubGain.gain.setTargetAtTime(0.0, now, 0.18);
      this.waterFlowGain.gain.setTargetAtTime(0.0, now, 0.18);
    }
  }

  private buildNoiseBuffers(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const len = sr * 4;

    // White noise
    const white = this.ctx.createBuffer(1, len, sr);
    const wData = white.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = white;

    // Pink noise (Paul Kellet's refined filter)
    const pink = this.ctx.createBuffer(1, len, sr);
    const pData = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const wn = wData[i];
      b0 = 0.99886 * b0 + wn * 0.0555179;
      b1 = 0.99332 * b1 + wn * 0.0750759;
      b2 = 0.96900 * b2 + wn * 0.1538520;
      b3 = 0.86650 * b3 + wn * 0.3104856;
      b4 = 0.55000 * b4 + wn * 0.5329522;
      b5 = -0.7616 * b5 - wn * 0.0168980;
      pData[i] = THREE.MathUtils.clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + wn * 0.5362) * 0.11, -1, 1);
      b6 = wn * 0.115926;
    }
    this.pinkNoiseBuffer = pink;

    // Brown noise (warm sub-bass air/thunder body)
    const brown = this.ctx.createBuffer(1, len, sr);
    const brData = brown.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      lastOut = (lastOut + 0.025 * wData[i]) / 1.025;
      brData[i] = THREE.MathUtils.clamp(lastOut * 3.2, -1, 1);
    }
    this.brownNoiseBuffer = brown;
  }

  private buildOutdoorReverb(): void {
    if (!this.ctx || !this.compressor) return;
    const sr = this.ctx.sampleRate;
    const length = Math.floor(sr * 1.15);
    const impulse = this.ctx.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Early outdoor slap echoes + smooth diffused valley tail
        const earlyBoost = i < sr * 0.09 && Math.random() < 0.04 ? 1.8 : 1.0;
        const env = Math.pow(1 - t, 2.8) * earlyBoost;
        data[i] = (Math.random() * 2 - 1) * env * 0.6;
      }
    }
    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = impulse;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;
    this.reverbGain = this.ctx.createGain();
    this.reverbGain.gain.value = 0.24;

    this.reverbNode.connect(lp);
    lp.connect(this.reverbGain);
    this.reverbGain.connect(this.compressor);
  }

  private startAmbientBeds(): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.brownNoiseBuffer || !this.dryBus) return;

    const makeLoop = (
      buffer: AudioBuffer,
      type: BiquadFilterType,
      freq: number,
      q: number,
      initGain: number,
      targetNode: AudioNode = this.dryBus!,
      startOffset = 0,
      withPanner = false
    ) => {
      const src = this.ctx!.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = this.ctx!.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = this.ctx!.createGain();
      gain.gain.value = initGain;
      src.connect(filter);
      filter.connect(gain);
      let panner: StereoPannerNode | null = null;
      if (withPanner && typeof this.ctx!.createStereoPanner === 'function') {
        panner = this.ctx!.createStereoPanner();
        gain.connect(panner);
        panner.connect(targetNode);
      } else {
        gain.connect(targetNode);
      }
      src.start(0, startOffset % Math.max(0.1, buffer.duration - 0.05));
      return { filter, gain, panner };
    };

    const weatherDry = this.categoryBuses.weather?.dry ?? this.dryBus;
    const ambienceDry = this.categoryBuses.ambience?.dry ?? this.dryBus;
    const ambienceWet = this.categoryBuses.ambience?.wet ?? this.reverbNode;
    const animalsDry = this.categoryBuses.animals?.dry ?? this.dryBus;
    const musicDry = this.categoryBuses.music?.dry ?? this.dryBus;
    const musicWet = this.categoryBuses.music?.wet ?? this.reverbNode;

    const windLow = makeLoop(this.brownNoiseBuffer, 'bandpass', 200, 1.1, 0.02, weatherDry, 0.0);
    this.windLowFilter = windLow.filter;
    this.windLowGain = windLow.gain;

    const windWhistle = makeLoop(this.pinkNoiseBuffer, 'bandpass', 640, 3.8, 0.0, weatherDry, 0.37);
    this.windWhistleFilter = windWhistle.filter;
    this.windWhistleGain = windWhistle.gain;

    const rainBody = makeLoop(this.pinkNoiseBuffer, 'lowpass', 820, 0.7, 0.0, weatherDry, 0.71);
    this.rainBodyFilter = rainBody.filter;
    this.rainBodyGain = rainBody.gain;

    const rainPatter = makeLoop(this.noiseBuffer, 'bandpass', 2600, 0.9, 0.0, weatherDry, 0.19);
    this.rainPatterFilter = rainPatter.filter;
    this.rainPatterGain = rainPatter.gain;

    const waterSub = makeLoop(this.brownNoiseBuffer, 'lowpass', 150, 0.9, 0.0, ambienceDry, 0.93);
    this.waterSubFilter = waterSub.filter;
    this.waterSubGain = waterSub.gain;

    const waterFlow = makeLoop(this.pinkNoiseBuffer, 'bandpass', 320, 1.35, 0.0, ambienceDry, 1.29);
    this.waterFlowFilter = waterFlow.filter;
    this.waterFlowGain = waterFlow.gain;

    // Biome Ambience Master Bus (filtered underwater, muted cleanly on pause)
    this.biomeLowpass = this.ctx.createBiquadFilter();
    this.biomeLowpass.type = 'lowpass';
    this.biomeLowpass.frequency.value = 16000;
    this.biomeLowpass.Q.value = 0.7;

    this.biomeBus = this.ctx.createGain();
    this.biomeBus.gain.value = 0.0;

    this.biomeLowpass.connect(this.biomeBus);
    this.biomeBus.connect(ambienceDry);
    if (ambienceWet) {
      const biomeReverb = this.ctx.createGain();
      biomeReverb.gain.value = 0.14;
      this.biomeBus.connect(biomeReverb);
      biomeReverb.connect(ambienceWet);
    }

    // Ambient Wildlife Sub-Bus (birds, woodpeckers, gulls, crickets, owls, frogs -> animals volume)
    this.wildlifeLowpass = this.ctx.createBiquadFilter();
    this.wildlifeLowpass.type = 'lowpass';
    this.wildlifeLowpass.frequency.value = 16000;
    this.wildlifeLowpass.Q.value = 0.7;

    this.wildlifeBus = this.ctx.createGain();
    this.wildlifeBus.gain.value = 0.0;

    this.wildlifeLowpass.connect(this.wildlifeBus);
    this.wildlifeBus.connect(animalsDry);

    // 1. Ocean Surf: 3-layer wave engine (deep swell, breaking wash, shore foam fizz)
    const oceanSwell = makeLoop(this.brownNoiseBuffer, 'lowpass', 180, 0.85, 0.0, this.biomeLowpass, 0.43, true);
    this.oceanSwellFilter = oceanSwell.filter;
    this.oceanSwellGain = oceanSwell.gain;
    this.oceanSwellPanner = oceanSwell.panner;

    const oceanCrash = makeLoop(this.pinkNoiseBuffer, 'bandpass', 680, 0.85, 0.0, this.biomeLowpass, 1.07, true);
    this.oceanCrashFilter = oceanCrash.filter;
    this.oceanCrashGain = oceanCrash.gain;
    this.oceanCrashPanner = oceanCrash.panner;

    const oceanFoam = makeLoop(this.noiseBuffer, 'bandpass', 2800, 0.9, 0.0, this.biomeLowpass, 1.53, true);
    this.oceanFoamFilter = oceanFoam.filter;
    this.oceanFoamGain = oceanFoam.gain;
    this.oceanFoamPanner = oceanFoam.panner;

    // 2. Inland Lake / River Water Lapping
    const lakeLap = makeLoop(this.pinkNoiseBuffer, 'bandpass', 580, 1.35, 0.0, this.biomeLowpass, 0.61);
    this.lakeLapFilter = lakeLap.filter;
    this.lakeLapGain = lakeLap.gain;

    // 3. Forest Leaf Canopy Rustle (dual-band warm body + crisp upper leaf shimmer)
    const forestLow = makeLoop(this.pinkNoiseBuffer, 'bandpass', 1250, 0.9, 0.0, this.biomeLowpass, 0.89);
    this.forestCanopyLowFilter = forestLow.filter;
    this.forestCanopyLowGain = forestLow.gain;

    const forestHigh = makeLoop(this.noiseBuffer, 'bandpass', 3200, 1.25, 0.0, this.biomeLowpass, 1.41);
    this.forestCanopyHighFilter = forestHigh.filter;
    this.forestCanopyHighGain = forestHigh.gain;

    // 4. Plains / Tall Grass Meadow Breeze
    const plainsBreeze = makeLoop(this.pinkNoiseBuffer, 'bandpass', 640, 0.78, 0.0, this.biomeLowpass, 0.23);
    this.plainsBreezeFilter = plainsBreeze.filter;
    this.plainsBreezeGain = plainsBreeze.gain;

    // 5. Desert Dry Hollow Wind + Drifting Sand Grain Hiss
    const desertHollow = makeLoop(this.brownNoiseBuffer, 'bandpass', 340, 2.3, 0.0, this.biomeLowpass, 1.17);
    this.desertHollowFilter = desertHollow.filter;
    this.desertHollowGain = desertHollow.gain;

    const desertSand = makeLoop(this.noiseBuffer, 'bandpass', 4400, 1.5, 0.0, this.biomeLowpass, 0.77);
    this.desertSandFilter = desertSand.filter;
    this.desertSandGain = desertSand.gain;

    // Lush Procedural Background Music Bus (felt piano, pad, harp, cello & celesta into hall reverb)
    this.musicFilter = this.ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 5200;
    this.musicFilter.Q.value = 0.6;

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 0.0;

    this.musicFilter.connect(this.musicBus);
    this.musicBus.connect(musicDry);
    if (musicWet) {
      const musicRev = this.ctx.createGain();
      musicRev.gain.value = 0.62;
      this.musicBus.connect(musicRev);
      musicRev.connect(musicWet);
    }
  }

  private getSpatialParams(pos?: THREE.Vector3, maxDist = 28): { gain: number; pan: number } {
    if (!pos) return { gain: 1, pan: 0 };
    const dx = pos.x - this.listenerPos.x;
    const dy = pos.y - this.listenerPos.y;
    const dz = pos.z - this.listenerPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= maxDist) return { gain: 0, pan: 0 };
    const atten = Math.pow(1 - dist / maxDist, 1.55);
    const pan =
      dist > 0.2
        ? THREE.MathUtils.clamp((dx * this.listenerRight.x + dz * this.listenerRight.z) / dist, -0.9, 0.9)
        : 0;
    return { gain: atten, pan };
  }

  private routeSpatial(
    node: AudioNode,
    gainAmount: number,
    pan: number,
    reverbSend = 0.16,
    category: AudioCategory = 'player'
  ): void {
    if (!this.ctx || !this.dryBus) return;
    const bus = this.categoryBuses[category];
    const dryTarget = bus?.dry ?? this.dryBus;
    const wetTarget = bus?.wet ?? this.reverbNode;
    const g = this.ctx.createGain();
    g.gain.value = gainAmount;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(g);
      g.connect(p);
      p.connect(dryTarget);
      if (wetTarget && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        p.connect(rg);
        rg.connect(wetTarget);
      }
    } else {
      node.connect(g);
      g.connect(dryTarget);
      if (wetTarget && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        g.connect(rg);
        rg.connect(wetTarget);
      }
    }
  }

  public playUIClick(variant = 0): void {
    if (!this.ctx || !this.dryBus || !this.isCategoryAudible('ui')) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = variant === 1 ? 'sine' : 'triangle';
    const base = variant === 1 ? 740 : 540 + (Math.random() - 0.5) * 40;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(variant === 1 ? base * 1.35 : base * 0.62, now + 0.055);
    g.gain.setValueAtTime(0.13, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(g);
    g.connect(this.categoryBuses.ui?.dry ?? this.dryBus);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playCraftSuccess(): void {
    if (!this.ctx || !this.dryBus || !this.isCategoryAudible('ui')) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const t = now + i * 0.055;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      osc.connect(g);
      this.routeSpatial(g, 1.0, 0, 0.25, 'ui');
      osc.start(t);
      osc.stop(t + 0.21);
    });
  }

  public playSwing(weight = 1.0): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const startF = 440 / Math.max(0.7, weight * 0.85);
    filter.frequency.setValueAtTime(startF, now);
    filter.frequency.exponentialRampToValueAtTime(startF * 2.1, now + 0.07);
    filter.frequency.exponentialRampToValueAtTime(startF * 0.7, now + 0.15);
    filter.Q.value = 1.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.095, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(filter);
    filter.connect(g);
    this.routeSpatial(g, 1.0, 0.15, 0.08, 'player');
    src.start(now);
    src.stop(now + 0.16);
  }

  public playWaterSplash(
    intensity = 0.7,
    pos?: THREE.Vector3,
    isExit = false,
    category: AudioCategory = 'player'
  ): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.brownNoiseBuffer || !this.isCategoryAudible(category)) return;
    const sp = this.getSpatialParams(pos, 28);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.2, 1.35) * sp.gain;

    // Layer 1: Low displaced-water kerplunk body
    const kerplunk = this.ctx.createOscillator();
    const kg = this.ctx.createGain();
    kerplunk.type = 'sine';
    const baseK = isExit ? 145 : 110 + amp * 25;
    kerplunk.frequency.setValueAtTime(baseK, now);
    kerplunk.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    kg.gain.setValueAtTime(0.001, now);
    kg.gain.linearRampToValueAtTime((isExit ? 0.11 : 0.2) * amp, now + 0.015);
    kg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    kerplunk.connect(kg);
    this.routeSpatial(kg, 1.0, sp.pan, 0.2, category);
    kerplunk.start(now);
    kerplunk.stop(now + 0.2);

    // Layer 2: Wide splashing water wash (swept white + pink blend)
    const splash = this.ctx.createBufferSource();
    splash.buffer = this.noiseBuffer;
    const sf = this.ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.setValueAtTime((isExit ? 1750 : 1480) + Math.random() * 280, now);
    sf.frequency.exponentialRampToValueAtTime(360, now + 0.34);
    sf.Q.value = 0.95;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.24 * amp, now + 0.022);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    splash.connect(sf);
    sf.connect(sg);
    this.routeSpatial(sg, 1.0, sp.pan, 0.32, category);
    splash.start(now);
    splash.stop(now + 0.4);

    // Layer 3: Mid foam fizz tail
    const fizz = this.ctx.createBufferSource();
    fizz.buffer = this.pinkNoiseBuffer;
    const ff = this.ctx.createBiquadFilter();
    ff.type = 'highpass';
    ff.frequency.setValueAtTime(1250, now + 0.04);
    const fg = this.ctx.createGain();
    fg.gain.setValueAtTime(0.001, now + 0.04);
    fg.gain.linearRampToValueAtTime(0.095 * amp, now + 0.08);
    fg.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    fizz.connect(ff);
    ff.connect(fg);
    this.routeSpatial(fg, 1.0, sp.pan, 0.28, category);
    fizz.start(now + 0.04);
    fizz.stop(now + 0.48);

    // Layer 4: Scattered crystalline water droplets + upward bubble pops
    const dropCount = isExit ? 2 : 4;
    for (let i = 0; i < dropCount; i++) {
      const t = now + 0.035 + i * (0.042 + Math.random() * 0.03);
      const drop = this.ctx.createOscillator();
      const dg = this.ctx.createGain();
      drop.type = 'sine';
      const df = (i % 2 === 0 ? 310 : 620) + Math.random() * 440;
      drop.frequency.setValueAtTime(df, t);
      drop.frequency.exponentialRampToValueAtTime(df * (2.1 + Math.random() * 0.5), t + 0.075);
      dg.gain.setValueAtTime(0.001, t);
      dg.gain.linearRampToValueAtTime(0.075 * amp, t + 0.012);
      dg.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      drop.connect(dg);
      this.routeSpatial(dg, 1.0, THREE.MathUtils.clamp(sp.pan + (Math.random() - 0.5) * 0.45, -0.9, 0.9), 0.26, category);
      drop.start(t);
      drop.stop(t + 0.095);
    }
  }

  public playSwimStroke(eyesUnderwater: boolean, speedRatio = 1.0): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;
    this.swimParity = 1 - this.swimParity;
    const pan = this.swimParity === 0 ? -0.32 : 0.32;
    const amp = THREE.MathUtils.clamp(0.45 + speedRatio * 0.55, 0.45, 1.15);
    const jitter = 0.92 + Math.random() * 0.16;

    // Layer 1: Hydrodynamic paddle pull (swept pink noise curl)
    const pull = this.ctx.createBufferSource();
    pull.buffer = this.pinkNoiseBuffer;
    const pf = this.ctx.createBiquadFilter();
    pf.type = 'bandpass';
    if (eyesUnderwater) {
      pf.frequency.setValueAtTime(160 * jitter, now);
      pf.frequency.exponentialRampToValueAtTime(420 * jitter, now + 0.11);
      pf.frequency.exponentialRampToValueAtTime(185, now + 0.3);
      pf.Q.value = 1.65;
    } else {
      pf.frequency.setValueAtTime(340 * jitter, now);
      pf.frequency.exponentialRampToValueAtTime(1180 * jitter, now + 0.1);
      pf.frequency.exponentialRampToValueAtTime(460, now + 0.29);
      pf.Q.value = 1.15;
    }
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.001, now);
    pg.gain.linearRampToValueAtTime((eyesUnderwater ? 0.18 : 0.16) * amp, now + 0.045);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    pull.connect(pf);
    pf.connect(pg);
    this.routeSpatial(pg, 1.0, pan, eyesUnderwater ? 0.12 : 0.24);
    pull.start(now);
    pull.stop(now + 0.34);

    // Layer 2: Surface froth splash when swimming at top of water
    if (!eyesUnderwater) {
      const froth = this.ctx.createBufferSource();
      froth.buffer = this.noiseBuffer;
      const ff = this.ctx.createBiquadFilter();
      ff.type = 'bandpass';
      ff.frequency.setValueAtTime(1650 * jitter, now + 0.02);
      ff.frequency.exponentialRampToValueAtTime(680, now + 0.24);
      ff.Q.value = 1.3;
      const fg = this.ctx.createGain();
      fg.gain.setValueAtTime(0.001, now + 0.02);
      fg.gain.linearRampToValueAtTime(0.085 * amp, now + 0.055);
      fg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      froth.connect(ff);
      ff.connect(fg);
      this.routeSpatial(fg, 1.0, pan * 1.15, 0.22);
      froth.start(now + 0.02);
      froth.stop(now + 0.28);
    }

    // Layer 3: Trailing underwater bubble cluster (2-3 gentle pops)
    const bubbles = eyesUnderwater ? 3 : 2;
    for (let i = 0; i < bubbles; i++) {
      const bt = now + 0.05 + i * (0.055 + Math.random() * 0.035);
      const bOsc = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      bOsc.type = 'sine';
      const bf = (eyesUnderwater ? 195 : 270) + Math.random() * 190;
      bOsc.frequency.setValueAtTime(bf, bt);
      bOsc.frequency.exponentialRampToValueAtTime(bf * 2.35, bt + 0.068);
      bg.gain.setValueAtTime(0.001, bt);
      bg.gain.linearRampToValueAtTime((eyesUnderwater ? 0.055 : 0.042) * amp, bt + 0.01);
      bg.gain.exponentialRampToValueAtTime(0.001, bt + 0.075);
      bOsc.connect(bg);
      this.routeSpatial(bg, 1.0, THREE.MathUtils.clamp(pan + (Math.random() - 0.5) * 0.25, -0.8, 0.8), 0.14);
      bOsc.start(bt);
      bOsc.stop(bt + 0.085);
    }
  }

  public playUnderwaterBubble(): void {
    if (!this.ctx || !this.dryBus || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 0.6;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const base = 240 + Math.random() * 260;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * (2.1 + Math.random() * 0.6), now + 0.075);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(g);
    this.routeSpatial(g, 1.0, pan, 0.15, 'player');
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playDrownTick(): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;

    // Low chest thump / pressure pulse
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(125, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.22);
    tg.gain.setValueAtTime(0.001, now);
    tg.gain.linearRampToValueAtTime(0.32, now + 0.018);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    thud.connect(tg);
    this.routeSpatial(tg, 1.0, 0, 0.14);
    thud.start(now);
    thud.stop(now + 0.26);

    // Muffled underwater gasp / choking noise
    const gasp = this.ctx.createBufferSource();
    gasp.buffer = this.pinkNoiseBuffer;
    const gf = this.ctx.createBiquadFilter();
    gf.type = 'bandpass';
    gf.frequency.setValueAtTime(520, now);
    gf.frequency.exponentialRampToValueAtTime(220, now + 0.26);
    gf.Q.value = 2.4;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.001, now);
    gg.gain.linearRampToValueAtTime(0.24, now + 0.025);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    gasp.connect(gf);
    gf.connect(gg);
    this.routeSpatial(gg, 1.0, 0, 0.18);
    gasp.start(now);
    gasp.stop(now + 0.3);

    // Rapid escaping air bubbles
    for (let i = 0; i < 4; i++) {
      const bt = now + 0.03 + i * 0.045;
      const bOsc = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      bOsc.type = 'sine';
      const bf = 290 + Math.random() * 210;
      bOsc.frequency.setValueAtTime(bf, bt);
      bOsc.frequency.exponentialRampToValueAtTime(bf * 2.4, bt + 0.065);
      bg.gain.setValueAtTime(0.001, bt);
      bg.gain.linearRampToValueAtTime(0.075, bt + 0.01);
      bg.gain.exponentialRampToValueAtTime(0.001, bt + 0.072);
      bOsc.connect(bg);
      this.routeSpatial(bg, 1.0, (Math.random() - 0.5) * 0.5, 0.12);
      bOsc.start(bt);
      bOsc.stop(bt + 0.08);
    }
  }

  public playBlockHit(matClass: MaterialClass, progress: number, pos?: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.isCategoryAudible('blocks')) return;
    if (matClass === 'water') {
      this.playWaterSplash(progress >= 0.99 ? 0.7 : 0.45, pos, false, 'blocks');
      return;
    }
    const sp = this.getSpatialParams(pos, 26);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const isBreak = progress >= 0.99;
    const jitter = 0.9 + Math.random() * 0.2;
    const progPitch = 1.0 + Math.min(1, progress) * 0.35;

    // Layer 1: Sub/body punch tailored to block material
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    const bodyFreq =
      matClass === 'stone'
        ? 165 * progPitch
        : matClass === 'wood'
        ? 220 * progPitch
        : matClass === 'sand'
        ? 105
        : matClass === 'snow'
        ? 95
        : matClass === 'leaf' || matClass === 'plant'
        ? 290
        : 128 * progPitch;
    bodyOsc.type = matClass === 'wood' ? 'triangle' : 'sine';
    bodyOsc.frequency.setValueAtTime(bodyFreq * jitter, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(40, bodyFreq * 0.42), now + (isBreak ? 0.12 : 0.065));
    bodyGain.gain.setValueAtTime((isBreak ? 0.28 : 0.14) * sp.gain, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + (isBreak ? 0.13 : 0.07));
    bodyOsc.connect(bodyGain);
    this.routeSpatial(bodyGain, 1.0, sp.pan, isBreak ? 0.25 : 0.12, 'blocks');
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.14);

    // Layer 2: Surface texture burst (noise shaped per material)
    const src = this.ctx.createBufferSource();
    src.buffer =
      matClass === 'sand' || matClass === 'dirt' || matClass === 'grass' || matClass === 'snow'
        ? this.pinkNoiseBuffer
        : this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const baseFreq =
      matClass === 'stone'
        ? 1850
        : matClass === 'wood'
        ? 720
        : matClass === 'sand'
        ? 1250
        : matClass === 'snow'
        ? 2600
        : matClass === 'leaf' || matClass === 'plant'
        ? 2300
        : 540;
    filter.type = matClass === 'stone' ? 'highpass' : 'bandpass';
    filter.frequency.value = baseFreq * jitter * progPitch;
    filter.Q.value = matClass === 'wood' ? 3.5 : matClass === 'sand' || matClass === 'snow' ? 1.0 : 1.8;

    const dur = isBreak ? 0.17 : 0.075;
    g.gain.setValueAtTime((isBreak ? 0.34 : 0.17) * sp.gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    this.routeSpatial(g, 1.0, sp.pan, isBreak ? 0.26 : 0.12, 'blocks');
    src.start(now);
    src.stop(now + dur + 0.02);

    // Layer 3: Stone mineral clink or Wood hollow knock resonant partial
    if (matClass === 'stone' || matClass === 'wood') {
      const ping = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      ping.type = matClass === 'stone' ? 'sine' : 'triangle';
      const f = (matClass === 'stone' ? 1950 : 380) * jitter * progPitch;
      ping.frequency.setValueAtTime(f, now);
      ping.frequency.exponentialRampToValueAtTime(f * 0.78, now + 0.06);
      pg.gain.setValueAtTime((isBreak ? 0.16 : 0.085) * sp.gain, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      ping.connect(pg);
      this.routeSpatial(pg, 1.0, sp.pan, 0.22, 'blocks');
      ping.start(now);
      ping.stop(now + 0.07);
    }

    // Layer 4: Multi-stage rubble/debris echoes on full block shatter
    if (isBreak) {
      const delays = [0.038, 0.082];
      delays.forEach((dOff, idx) => {
        const t = now + dOff;
        const rSrc = this.ctx!.createBufferSource();
        rSrc.buffer = this.pinkNoiseBuffer!;
        const rf = this.ctx!.createBiquadFilter();
        rf.type = 'bandpass';
        rf.frequency.value = baseFreq * (0.8 + idx * 0.35) * jitter;
        rf.Q.value = 1.6;
        const rg = this.ctx!.createGain();
        rg.gain.setValueAtTime(0.14 * sp.gain * (1 - idx * 0.3), t);
        rg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
        rSrc.connect(rf);
        rf.connect(rg);
        this.routeSpatial(rg, 1.0, THREE.MathUtils.clamp(sp.pan + (idx === 0 ? -0.15 : 0.15), -0.9, 0.9), 0.28, 'blocks');
        rSrc.start(t);
        rSrc.stop(t + 0.09);
      });
    }
  }

  public playFootstep(matClass: MaterialClass, wetness: number): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.dryBus || !this.isCategoryAudible('player')) return;
    if (matClass === 'water') {
      // Crisp ankle-deep wading slosh + alternating droplet scatter
      const now = this.ctx.currentTime;
      this.stepParity = 1 - this.stepParity;
      const pan = this.stepParity === 0 ? -0.18 : 0.18;
      const slosh = this.ctx.createBufferSource();
      slosh.buffer = this.noiseBuffer;
      const sf = this.ctx.createBiquadFilter();
      sf.type = 'bandpass';
      sf.frequency.setValueAtTime(920 + Math.random() * 240, now);
      sf.frequency.exponentialRampToValueAtTime(420, now + 0.14);
      sf.Q.value = 1.25;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.linearRampToValueAtTime(0.12 + wetness * 0.05, now + 0.014);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      slosh.connect(sf);
      sf.connect(sg);
      this.routeSpatial(sg, 1.0, pan, 0.2);
      slosh.start(now);
      slosh.stop(now + 0.17);

      const drop = this.ctx.createOscillator();
      const dg = this.ctx.createGain();
      drop.type = 'sine';
      const df = 360 + Math.random() * 220;
      drop.frequency.setValueAtTime(df, now + 0.015);
      drop.frequency.exponentialRampToValueAtTime(df * 2.2, now + 0.07);
      dg.gain.setValueAtTime(0.045, now + 0.015);
      dg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      drop.connect(dg);
      this.routeSpatial(dg, 1.0, pan, 0.18);
      drop.start(now + 0.015);
      drop.stop(now + 0.085);
      return;
    }
    const now = this.ctx.currentTime;
    this.stepParity = 1 - this.stepParity;
    const stereoPan = this.stepParity === 0 ? -0.14 : 0.14;
    const jitter = (this.stepParity === 0 ? 0.94 : 1.04) * (0.94 + Math.random() * 0.12);

    // Heel strike + toe scuff
    for (let phase = 0; phase < 2; phase++) {
      const t = now + phase * 0.04;
      const src = this.ctx.createBufferSource();
      src.buffer = matClass === 'stone' ? this.noiseBuffer : this.pinkNoiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      if (matClass === 'stone') {
        filter.type = 'bandpass';
        filter.frequency.value = (phase === 0 ? 1280 : 1850) * jitter;
        filter.Q.value = 2.6;
        g.gain.setValueAtTime(phase === 0 ? 0.11 : 0.06, t);
      } else if (matClass === 'sand') {
        filter.type = 'bandpass';
        filter.frequency.value = (phase === 0 ? 780 : 1150) * jitter;
        filter.Q.value = 0.9;
        g.gain.setValueAtTime(phase === 0 ? 0.12 : 0.075, t);
      } else if (matClass === 'snow') {
        filter.type = 'bandpass';
        filter.frequency.value = (phase === 0 ? 1750 : 2550) * jitter;
        filter.Q.value = 0.85;
        g.gain.setValueAtTime(phase === 0 ? 0.13 : 0.085, t);
      } else if (matClass === 'wood') {
        filter.type = 'bandpass';
        filter.frequency.value = (phase === 0 ? 340 : 520) * jitter;
        filter.Q.value = 3.2;
        g.gain.setValueAtTime(phase === 0 ? 0.13 : 0.07, t);
      } else {
        filter.type = 'lowpass';
        filter.frequency.value = (phase === 0 ? 520 : 880) * jitter;
        g.gain.setValueAtTime(phase === 0 ? 0.11 : 0.065, t);
      }

      g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      src.connect(filter);
      filter.connect(g);
      this.routeSpatial(g, 1.0, stereoPan, 0.12);
      src.start(t);
      src.stop(t + 0.075);
    }

    // Wet puddle splash micro-layer in rain
    if (wetness > 0.35) {
      const splash = this.ctx.createBufferSource();
      splash.buffer = this.noiseBuffer;
      const sf = this.ctx.createBiquadFilter();
      sf.type = 'bandpass';
      sf.frequency.setValueAtTime(1600 * jitter, now + 0.015);
      sf.frequency.exponentialRampToValueAtTime(2900, now + 0.09);
      sf.Q.value = 2.2;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.08 * wetness, now + 0.015);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      splash.connect(sf);
      sf.connect(sg);
      this.routeSpatial(sg, 1.0, stereoPan, 0.2);
      splash.start(now + 0.015);
      splash.stop(now + 0.11);
    }
  }

  public playEat(): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.dryBus || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.115;
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 820 + Math.random() * 520;
      f.Q.value = 2.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      src.connect(f);
      f.connect(g);
      this.routeSpatial(g, 1.0, 0, 0.06, 'player');
      src.start(t);
      src.stop(t + 0.09);
    }
  }

  public playDamage(pos?: THREE.Vector3, category: AudioCategory = 'player'): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible(category)) return;
    const sp = this.getSpatialParams(pos, 26);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Punchy low thud + crunch transient
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175 + Math.random() * 35, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    g.gain.setValueAtTime(0.28 * sp.gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.18, category);
    osc.start(now);
    osc.stop(now + 0.2);

    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.pinkNoiseBuffer;
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 1100;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22 * sp.gain, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    nSrc.connect(nf);
    nf.connect(ng);
    this.routeSpatial(ng, 1, sp.pan, 0.15, category);
    nSrc.start(now);
    nSrc.stop(now + 0.09);
  }

  public playAnimalSound(species: AnimalSpecies, pos: THREE.Vector3, panic = false): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 32);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const pitchBoost = panic ? 1.32 : 0.94 + Math.random() * 0.12;

    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    formant.type = 'bandpass';

    let dur = 0.35;
    if (species === 'pig') {
      osc.type = 'sawtooth';
      sub.type = 'triangle';
      osc.frequency.setValueAtTime(150 * pitchBoost, now);
      osc.frequency.linearRampToValueAtTime(220 * pitchBoost, now + 0.09);
      osc.frequency.linearRampToValueAtTime(132 * pitchBoost, now + 0.24);
      sub.frequency.setValueAtTime(75 * pitchBoost, now);
      formant.frequency.value = 540;
      formant.Q.value = 3.0;
      dur = 0.25;
    } else if (species === 'cow') {
      osc.type = 'sawtooth';
      sub.type = 'sine';
      osc.frequency.setValueAtTime(90 * pitchBoost, now);
      osc.frequency.linearRampToValueAtTime(114 * pitchBoost, now + 0.2);
      osc.frequency.linearRampToValueAtTime(80 * pitchBoost, now + 0.62);
      sub.frequency.setValueAtTime(45 * pitchBoost, now);
      formant.frequency.value = 330;
      formant.Q.value = 2.4;
      dur = 0.64;
    } else if (species === 'sheep') {
      osc.type = 'triangle';
      sub.type = 'sine';
      const base = 235 * pitchBoost;
      osc.frequency.setValueAtTime(base, now);
      sub.frequency.setValueAtTime(base * 0.5, now);
      for (let i = 1; i <= 6; i++) {
        osc.frequency.linearRampToValueAtTime(base * (i % 2 === 0 ? 1.08 : 0.93), now + i * 0.06);
      }
      formant.frequency.value = 780;
      formant.Q.value = 2.2;
      dur = 0.38;
    } else {
      osc.type = 'square';
      sub.type = 'triangle';
      osc.frequency.setValueAtTime(490 * pitchBoost, now);
      osc.frequency.exponentialRampToValueAtTime(280 * pitchBoost, now + 0.085);
      sub.frequency.setValueAtTime(245 * pitchBoost, now);
      formant.frequency.value = 1150;
      formant.Q.value = 2.6;
      dur = 0.11;
    }

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.19 * sp.gain, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(formant);
    sub.connect(formant);
    formant.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.22, 'animals');
    osc.start(now);
    sub.start(now);
    osc.stop(now + dur + 0.02);
    sub.stop(now + dur + 0.02);
  }

  public playZombieGrowl(pos: THREE.Vector3): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 36);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Guttural dual-oscillator growl + breath rasp
    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sawtooth';
    sub.type = 'sawtooth';
    const base = 68 + Math.random() * 20;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.linearRampToValueAtTime(base * 0.72, now + 0.65);
    sub.frequency.setValueAtTime(base * 0.51, now);
    sub.frequency.linearRampToValueAtTime(base * 0.37, now + 0.65);

    lfo.frequency.value = 19;
    lfoGain.gain.value = 21;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(480, now);
    filter.frequency.linearRampToValueAtTime(290, now + 0.65);
    filter.Q.value = 2.6;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24 * sp.gain, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.28, 'hostiles');
    osc.start(now);
    sub.start(now);
    lfo.start(now);
    osc.stop(now + 0.72);
    sub.stop(now + 0.72);
    lfo.stop(now + 0.72);

    // Breathy rasp layer
    const rasp = this.ctx.createBufferSource();
    rasp.buffer = this.pinkNoiseBuffer;
    const rf = this.ctx.createBiquadFilter();
    rf.type = 'bandpass';
    rf.frequency.value = 920;
    rf.Q.value = 3.0;
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.001, now);
    rg.gain.linearRampToValueAtTime(0.11 * sp.gain, now + 0.09);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    rasp.connect(rf);
    rf.connect(rg);
    this.routeSpatial(rg, 1, sp.pan, 0.28, 'hostiles');
    rasp.start(now);
    rasp.stop(now + 0.6);
  }

  public playSkeletonRattle(pos: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 34);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const clacks = 3 + (Math.random() < 0.45 ? 1 : 0);

    for (let i = 0; i < clacks; i++) {
      const t = now + i * (0.048 + Math.random() * 0.032);
      const baseF = 1150 + Math.random() * 750;

      // Hollow ceramic/bone knock resonant partial
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseF, t);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.52, t + 0.036);
      og.gain.setValueAtTime(0.001, t);
      og.gain.linearRampToValueAtTime(0.15 * sp.gain * (1 - i * 0.14), t + 0.004);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      osc.connect(og);
      this.routeSpatial(og, 1, sp.pan, 0.24, 'hostiles');
      osc.start(t);
      osc.stop(t + 0.048);

      // Dry bony transient click
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bf = this.ctx.createBiquadFilter();
      bf.type = 'bandpass';
      bf.frequency.value = baseF * 1.45;
      bf.Q.value = 5.5;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18 * sp.gain, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
      src.connect(bf);
      bf.connect(ng);
      this.routeSpatial(ng, 1, sp.pan, 0.22, 'hostiles');
      src.start(t);
      src.stop(t + 0.035);
    }
  }

  public playBowDraw(pos?: THREE.Vector3, category: AudioCategory = 'player'): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible(category)) return;
    const sp = this.getSpatialParams(pos, 22);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Subtle taut wood creak & bowstring tension pull
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const bf = this.ctx.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.setValueAtTime(340, now);
    bf.frequency.exponentialRampToValueAtTime(760, now + 0.24);
    bf.Q.value = 4.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * sp.gain, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    src.connect(bf);
    bf.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.14, category);
    src.start(now);
    src.stop(now + 0.28);
  }

  public playBowShoot(power = 1.0, pos?: THREE.Vector3, category: AudioCategory = 'player'): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.isCategoryAudible(category)) return;
    const sp = this.getSpatialParams(pos, 32);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const p = THREE.MathUtils.clamp(power, 0.2, 1.0);

    // Layer 1: Crisp plucked bowstring twang
    const twang = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    twang.type = 'triangle';
    const baseF = 165 + p * 125;
    twang.frequency.setValueAtTime(baseF * 1.35, now);
    twang.frequency.exponentialRampToValueAtTime(baseF * 0.65, now + 0.14);
    tg.gain.setValueAtTime(0.001, now);
    tg.gain.linearRampToValueAtTime((0.18 + p * 0.12) * sp.gain, now + 0.008);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    twang.connect(tg);
    this.routeSpatial(tg, 1, sp.pan, 0.2, category);
    twang.start(now);
    twang.stop(now + 0.18);

    // Layer 2: High-speed arrow air whoosh
    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.noiseBuffer;
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.setValueAtTime(950 + p * 1100, now);
    wf.frequency.exponentialRampToValueAtTime(3200 + p * 1200, now + 0.05);
    wf.frequency.exponentialRampToValueAtTime(720, now + 0.16);
    wf.Q.value = 1.9;
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.001, now);
    wg.gain.linearRampToValueAtTime((0.16 + p * 0.14) * sp.gain, now + 0.018);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    whoosh.connect(wf);
    wf.connect(wg);
    this.routeSpatial(wg, 1, sp.pan, 0.22, category);
    whoosh.start(now);
    whoosh.stop(now + 0.2);
  }

  public playArrowHit(hitEntity: boolean, pos?: THREE.Vector3, category: AudioCategory = 'player'): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.isCategoryAudible(category)) return;
    const sp = this.getSpatialParams(pos, 32);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    if (hitEntity) {
      // Crisp hit confirmation ping + impact thwack
      const ping = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(880, now);
      ping.frequency.exponentialRampToValueAtTime(1180, now + 0.075);
      pg.gain.setValueAtTime(0.16 * sp.gain, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      ping.connect(pg);
      this.routeSpatial(pg, 1, sp.pan, 0.16, category);
      ping.start(now);
      ping.stop(now + 0.1);
    }

    // Impact thunk into wood/stone/target
    const thunk = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thunk.type = 'triangle';
    thunk.frequency.setValueAtTime(hitEntity ? 210 : 285, now);
    thunk.frequency.exponentialRampToValueAtTime(68, now + 0.09);
    tg.gain.setValueAtTime(0.24 * sp.gain, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    thunk.connect(tg);
    this.routeSpatial(tg, 1, sp.pan, 0.2, category);
    thunk.start(now);
    thunk.stop(now + 0.11);

    const snap = this.ctx.createBufferSource();
    snap.buffer = this.pinkNoiseBuffer;
    const sf = this.ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.value = hitEntity ? 1400 : 920;
    sf.Q.value = 2.4;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.18 * sp.gain, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    snap.connect(sf);
    sf.connect(sg);
    this.routeSpatial(sg, 1, sp.pan, 0.18, category);
    snap.start(now);
    snap.stop(now + 0.07);
  }

  public playThunder(distance: number, pos?: THREE.Vector3): void {
    if (!this.ctx || !this.brownNoiseBuffer || !this.noiseBuffer || !this.isCategoryAudible('weather')) return;
    const sp = pos
      ? this.getSpatialParams(pos, 200)
      : { gain: Math.max(0.25, 1 - distance / 200), pan: (Math.random() - 0.5) * 0.8 };
    const now = this.ctx.currentTime;
    const dur = 3.2 + Math.random() * 1.4;
    const peak = 0.72 * Math.max(0.32, sp.gain);

    // Stage 1: Sharp lightning snap when relatively close
    if (distance < 95) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const cf = this.ctx.createBiquadFilter();
      cf.type = 'bandpass';
      cf.frequency.setValueAtTime(1600, now);
      cf.frequency.exponentialRampToValueAtTime(320, now + 0.28);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(peak * 0.75, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      crack.connect(cf);
      cf.connect(cg);
      this.routeSpatial(cg, 1, sp.pan, 0.45, 'weather');
      crack.start(now);
      crack.stop(now + 0.35);
    }

    // Stage 2: Deep sub-bass boom sine drop
    const boom = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(64, now + 0.02);
    boom.frequency.exponentialRampToValueAtTime(26, now + 1.1);
    bg.gain.setValueAtTime(0.001, now);
    bg.gain.linearRampToValueAtTime(peak * 0.65, now + 0.06);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
    boom.connect(bg);
    this.routeSpatial(bg, 1, sp.pan, 0.35, 'weather');
    boom.start(now);
    boom.stop(now + 1.3);

    // Stage 3: Long modulated brown-noise rolling thunder tail
    const src = this.ctx.createBufferSource();
    src.buffer = this.brownNoiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(75, now + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.09);
    g.gain.linearRampToValueAtTime(peak * 0.55, now + 0.65);
    g.gain.linearRampToValueAtTime(peak * 0.72, now + 0.95); // secondary echo swell
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.55, 'weather');
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  public playFireCrackle(pos: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 20);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2400;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14 * sp.gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    src.connect(f);
    f.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.14, 'hostiles');
    src.start(now);
    src.stop(now + 0.07);
  }

  public playToolBreak(): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.dryBus || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;

    // Sharp snap + crunch + low thud
    const snap = this.ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const sf = this.ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.setValueAtTime(1950, now);
    sf.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    sf.Q.value = 1.6;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.38, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    snap.connect(sf);
    sf.connect(sg);
    this.routeSpatial(sg, 1.0, 0.15, 0.25, 'player');
    snap.start(now);
    snap.stop(now + 0.24);

    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(210, now);
    thud.frequency.exponentialRampToValueAtTime(55, now + 0.16);
    tg.gain.setValueAtTime(0.28, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thud.connect(tg);
    this.routeSpatial(tg, 1.0, 0.1, 0.18, 'player');
    thud.start(now);
    thud.stop(now + 0.2);
  }

  public playShieldBlock(isArrow = false): void {
    if (!this.ctx || !this.noiseBuffer || !this.dryBus || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;

    // Heavy wooden shield impact thump
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(isArrow ? 240 : 165, now);
    thud.frequency.exponentialRampToValueAtTime(58, now + 0.14);
    tg.gain.setValueAtTime(0.42, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(tg);
    this.routeSpatial(tg, 1.0, -0.1, 0.2, 'player');
    thud.start(now);
    thud.stop(now + 0.18);

    // Metallic iron-rim ring clang
    const clang = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clang.type = 'sine';
    clang.frequency.setValueAtTime(isArrow ? 1180 : 780, now);
    clang.frequency.exponentialRampToValueAtTime(isArrow ? 740 : 480, now + 0.22);
    cg.gain.setValueAtTime(0.24, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    clang.connect(cg);
    this.routeSpatial(cg, 1.0, -0.05, 0.28, 'player');
    clang.start(now);
    clang.stop(now + 0.26);

    // Crisp impact transient
    const burst = this.ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;
    const bf = this.ctx.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.setValueAtTime(isArrow ? 2600 : 1400, now);
    bf.Q.value = 1.4;
    const bg = this.ctx.createGain();
    bg.gain.setValueAtTime(0.32, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    burst.connect(bf);
    bf.connect(bg);
    this.routeSpatial(bg, 1.0, 0.0, 0.16, 'player');
    burst.start(now);
    burst.stop(now + 0.11);
  }

  public playDoorToggle(opening: boolean, pos?: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.dryBus || !this.isCategoryAudible('blocks')) return;
    const sp = this.getSpatialParams(pos, 22);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Wooden latch clack + gentle creak pitch sweep
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(opening ? 190 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(opening ? 310 : 145, now + 0.13);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 680;
    og.gain.setValueAtTime(0.18 * sp.gain, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(lpf);
    lpf.connect(og);
    this.routeSpatial(og, 1, sp.pan, 0.18, 'blocks');
    osc.start(now);
    osc.stop(now + 0.17);

    // Latch click
    const click = this.ctx.createBufferSource();
    click.buffer = this.noiseBuffer;
    const cf = this.ctx.createBiquadFilter();
    cf.type = 'bandpass';
    cf.frequency.value = opening ? 1200 : 900;
    cf.Q.value = 2.0;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.24 * sp.gain, now + (opening ? 0.01 : 0.08));
    cg.gain.exponentialRampToValueAtTime(0.001, now + (opening ? 0.06 : 0.14));
    click.connect(cf);
    cf.connect(cg);
    this.routeSpatial(cg, 1, sp.pan, 0.12, 'blocks');
    click.start(now + (opening ? 0.01 : 0.08));
    click.stop(now + 0.16);
  }

  public playDolphinCall(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.dryBus || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 38);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Signature joyful dolphin dual-chirp whistle + click burst
    const chirps = [
      { delay: 0, f0: 1120, f1: 2240, f2: 1680, dur: 0.18 },
      { delay: 0.14, f0: 1480, f1: 2680, f2: 1920, dur: 0.16 },
    ];
    for (const c of chirps) {
      const t = now + c.delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.f0, t);
      osc.frequency.exponentialRampToValueAtTime(c.f1, t + c.dur * 0.55);
      osc.frequency.exponentialRampToValueAtTime(c.f2, t + c.dur);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11 * sp.gain, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + c.dur);
      osc.connect(g);
      this.routeSpatial(g, 1.0, sp.pan, 0.28, 'animals');
      osc.start(t);
      osc.stop(t + c.dur + 0.02);
    }

    // Fast echolocation click train
    for (let i = 0; i < 4; i++) {
      const ct = now + 0.03 + i * 0.028;
      const click = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(2900 + i * 240, ct);
      click.frequency.exponentialRampToValueAtTime(900, ct + 0.014);
      cg.gain.setValueAtTime(0.045 * sp.gain, ct);
      cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.015);
      click.connect(cg);
      this.routeSpatial(cg, 1.0, sp.pan, 0.18, 'animals');
      click.start(ct);
      click.stop(ct + 0.02);
    }
  }

  public playTurtleSound(pos: THREE.Vector3, kind: 'chirp' | 'dig' | 'hatch' = 'chirp'): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 26);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    if (kind === 'dig') {
      // Soft sandy flipper-digging rustle
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.linearRampToValueAtTime(850, now + 0.16);
      bp.Q.value = 1.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.08 * sp.gain, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      src.connect(bp);
      bp.connect(g);
      this.routeSpatial(g, 1, sp.pan, 0.08, 'animals');
      src.start(now);
      src.stop(now + 0.18);
      return;
    }

    if (kind === 'hatch') {
      // Delicate eggshell tap + tiny hatchling peep
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.pinkNoiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2100;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.09 * sp.gain, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      nSrc.connect(hp);
      hp.connect(ng);
      this.routeSpatial(ng, 1, sp.pan, 0.12, 'animals');
      nSrc.start(now);
      nSrc.stop(now + 0.05);

      const peep = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      peep.type = 'sine';
      peep.frequency.setValueAtTime(860 + Math.random() * 160, now + 0.03);
      peep.frequency.exponentialRampToValueAtTime(520, now + 0.13);
      pg.gain.setValueAtTime(0.001, now + 0.03);
      pg.gain.linearRampToValueAtTime(0.065 * sp.gain, now + 0.045);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      peep.connect(pg);
      this.routeSpatial(pg, 1, sp.pan, 0.16, 'animals');
      peep.start(now + 0.03);
      peep.stop(now + 0.15);
      return;
    }

    // Gentle low turtle breath/chirp
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 + Math.random() * 35, now);
    osc.frequency.exponentialRampToValueAtTime(145, now + 0.18);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06 * sp.gain, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.14, 'animals');
    osc.start(now);
    osc.stop(now + 0.21);
  }

  public getLastAmbienceMix(): AmbienceMix | null {
    return this.lastAmbienceMix;
  }

  public updateBiomeAmbience(dt: number, mix: AmbienceMix): void {
    this.lastAmbienceMix = mix;
    if (
      !this.ctx ||
      !this.biomeBus ||
      !this.biomeLowpass ||
      !this.oceanSwellGain ||
      !this.oceanSwellFilter ||
      !this.oceanCrashGain ||
      !this.oceanCrashFilter ||
      !this.oceanFoamGain ||
      !this.oceanFoamFilter ||
      !this.lakeLapGain ||
      !this.lakeLapFilter ||
      !this.forestCanopyLowGain ||
      !this.forestCanopyLowFilter ||
      !this.forestCanopyHighGain ||
      !this.forestCanopyHighFilter ||
      !this.plainsBreezeGain ||
      !this.plainsBreezeFilter ||
      !this.desertHollowGain ||
      !this.desertHollowFilter ||
      !this.desertSandGain ||
      !this.desertSandFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);

    if (!mix.active || this.muted) {
      this.biomeBus.gain.setTargetAtTime(0.0, now, 0.08);
      if (this.wildlifeBus) {
        this.wildlifeBus.gain.setTargetAtTime(0.0, now, 0.08);
      }
      return;
    }

    const uw = mix.underwaterFactor > 0.5;
    this.biomeBus.gain.setTargetAtTime(uw ? 0.14 : 1.0, now, 0.16);
    this.biomeLowpass.frequency.setTargetAtTime(uw ? 235 : 16000, now, 0.16);
    if (this.wildlifeBus && this.wildlifeLowpass) {
      this.wildlifeBus.gain.setTargetAtTime(uw ? 0.14 : 1.0, now, 0.16);
      this.wildlifeLowpass.frequency.setTargetAtTime(uw ? 235 : 16000, now, 0.16);
    }

    // 1. Ocean Waves (Asymmetric breaking surf cycle)
    const wave = computeWaveEnvelope(now);
    const surf = mix.oceanSurf;
    this.oceanSwellGain.gain.setTargetAtTime(surf * (0.045 + 0.085 * wave.swell), now, 0.18);
    this.oceanSwellFilter.frequency.setTargetAtTime(115 + 195 * wave.swell, now, 0.18);
    if (this.oceanSwellPanner) {
      this.oceanSwellPanner.pan.setTargetAtTime(wave.pan * 0.55, now, 0.25);
    }

    this.oceanCrashGain.gain.setTargetAtTime(surf * (0.012 + 0.13 * wave.crash), now, 0.12);
    this.oceanCrashFilter.frequency.setTargetAtTime(360 + 960 * wave.crash, now, 0.14);
    if (this.oceanCrashPanner) {
      this.oceanCrashPanner.pan.setTargetAtTime(wave.pan, now, 0.2);
    }

    this.oceanFoamGain.gain.setTargetAtTime(surf * 0.058 * wave.fizz, now, 0.12);
    this.oceanFoamFilter.frequency.setTargetAtTime(2150 + 1450 * wave.fizz, now, 0.14);
    if (this.oceanFoamPanner) {
      this.oceanFoamPanner.pan.setTargetAtTime(-wave.pan * 0.45, now, 0.2);
    }

    // 2. Gentle Inland Lake / River Water Lapping
    const ripple = 0.58 + 0.25 * Math.sin(now * 1.95) + 0.17 * Math.sin(now * 3.1 + 1.2);
    this.lakeLapGain.gain.setTargetAtTime(mix.lakeLap * 0.048 * ripple, now, 0.16);
    this.lakeLapFilter.frequency.setTargetAtTime(420 + 340 * ripple, now, 0.18);

    // 3. Forest Leaf Canopy Rustle (multi-harmonic breeze swell)
    const canopyGust = clamp01Range(0.54 + 0.28 * Math.sin(now * 0.63) + 0.18 * Math.sin(now * 1.41 + 0.9));
    this.forestCanopyLowGain.gain.setTargetAtTime(mix.forestCanopy * 0.055 * canopyGust, now, 0.22);
    this.forestCanopyLowFilter.frequency.setTargetAtTime(980 + 620 * canopyGust, now, 0.22);
    this.forestCanopyHighGain.gain.setTargetAtTime(mix.forestCanopy * 0.026 * Math.pow(canopyGust, 1.3), now, 0.22);
    this.forestCanopyHighFilter.frequency.setTargetAtTime(2800 + 1300 * canopyGust, now, 0.22);

    // 4. Open Plains Tall-Grass Breeze
    const plainsWave = clamp01Range(0.62 + 0.24 * Math.sin(now * 0.48 + 2.1) + 0.14 * Math.sin(now * 1.12));
    this.plainsBreezeGain.gain.setTargetAtTime(mix.plainsBreeze * 0.036 * plainsWave, now, 0.25);
    this.plainsBreezeFilter.frequency.setTargetAtTime(520 + 280 * plainsWave, now, 0.25);

    // 5. Desert Hollow Canyon Wind & Drifting Sand Shimmer
    const desertGust = clamp01Range(0.52 + 0.30 * Math.sin(now * 0.51 + 0.5) + 0.18 * Math.sin(now * 1.23 + 1.7));
    this.desertHollowGain.gain.setTargetAtTime(mix.desertWind * 0.068 * desertGust, now, 0.22);
    this.desertHollowFilter.frequency.setTargetAtTime(260 + 185 * desertGust, now, 0.22);
    this.desertSandGain.gain.setTargetAtTime(mix.desertWind * 0.028 * Math.pow(desertGust, 1.6), now, 0.2);
    this.desertSandFilter.frequency.setTargetAtTime(3850 + 1350 * desertGust, now, 0.2);

    // 6. Bio-Acoustic Procedural Wildlife Events (suppressed when underwater or animals muted)
    if (uw || !this.isCategoryAudible('animals')) return;

    // Songbirds (Forests & Plains by Dawn/Day)
    if (mix.birdActivity > 0.05) {
      this.birdCooldown -= clampedDt * (0.4 + mix.birdActivity * 1.45);
      if (this.birdCooldown <= 0) {
        this.birdCooldown = 1.6 + Math.random() * 2.8;
        const pan = (Math.random() - 0.5) * 1.65;
        const distAtten = 0.45 + Math.random() * 0.55;
        const species = Math.floor(Math.random() * 4);
        this.playBirdChirp(pan, distAtten * (0.55 + mix.birdActivity * 0.45), species);
      }
    }

    // Forest Woodpecker Drumming
    if (mix.woodpeckerActivity > 0.12) {
      this.woodpeckerCooldown -= clampedDt * (0.4 + mix.woodpeckerActivity * 0.9);
      if (this.woodpeckerCooldown <= 0) {
        this.woodpeckerCooldown = 10.0 + Math.random() * 14.0;
        const pan = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.5);
        this.playWoodpeckerTap(pan, 0.45 + Math.random() * 0.4);
      }
    }

    // Coastal Seagulls
    if (mix.seagullActivity > 0.08) {
      this.seagullCooldown -= clampedDt * (0.45 + mix.seagullActivity * 1.15);
      if (this.seagullCooldown <= 0) {
        this.seagullCooldown = 5.0 + Math.random() * 8.0;
        const pan = (Math.random() - 0.5) * 1.7;
        this.playSeagullCall(pan, 0.4 + Math.random() * 0.5);
      }
    }

    // Night Crickets (two spatial overlapping colonies)
    if (mix.cricketActivity > 0.06) {
      const rate = 0.5 + mix.cricketActivity * 1.2;
      this.cricketCooldown -= clampedDt * rate;
      if (this.cricketCooldown <= 0) {
        this.cricketCooldown = 0.55 + Math.random() * 0.65;
        const pan = -0.85 + Math.random() * 0.9; // mostly left-center colony
        this.playCricketChirp(pan, (0.45 + Math.random() * 0.45) * mix.cricketActivity, 4280 + Math.random() * 260);
      }

      this.cricketFarCooldown -= clampedDt * rate;
      if (this.cricketFarCooldown <= 0) {
        this.cricketFarCooldown = 0.72 + Math.random() * 0.85;
        const pan = -0.15 + Math.random() * 1.0; // mostly right-center colony
        this.playCricketChirp(pan, (0.3 + Math.random() * 0.35) * mix.cricketActivity, 4560 + Math.random() * 260);
      }
    }

    // Night Owl in calm woods
    if (mix.owlActivity > 0.12) {
      this.owlCooldown -= clampedDt * (0.5 + mix.owlActivity * 0.7);
      if (this.owlCooldown <= 0) {
        this.owlCooldown = 11.0 + Math.random() * 14.0;
        const pan = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.45);
        this.playOwlHoot(pan, 0.45 + Math.random() * 0.4);
      }
    }

    // Dusk/Night Lakeside Frogs
    if (mix.frogActivity > 0.1) {
      this.frogCooldown -= clampedDt * (0.45 + mix.frogActivity * 1.0);
      if (this.frogCooldown <= 0) {
        this.frogCooldown = 3.2 + Math.random() * 5.2;
        const pan = (Math.random() - 0.5) * 1.5;
        this.playFrogCroak(pan, (0.4 + Math.random() * 0.45) * mix.frogActivity);
      }
    }
  }

  private routeBiomeSpatial(node: AudioNode, gainAmount: number, pan: number, reverbSend = 0.3): void {
    const dryTarget = this.wildlifeLowpass ?? this.biomeLowpass;
    if (!this.ctx || !dryTarget) return;
    const wetTarget = this.categoryBuses.animals?.wet ?? this.reverbNode;
    const g = this.ctx.createGain();
    g.gain.value = gainAmount;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = THREE.MathUtils.clamp(pan, -0.92, 0.92);
      node.connect(g);
      g.connect(p);
      p.connect(dryTarget);
      if (wetTarget && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        p.connect(rg);
        rg.connect(wetTarget);
      }
    } else {
      node.connect(g);
      g.connect(dryTarget);
      if (wetTarget && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        g.connect(rg);
        rg.connect(wetTarget);
      }
    }
  }

  /**
   * FM-synthesized syrinx bird vocalizations across 4 realistic songbird patterns:
   * 0 = Thrush/Robin whistled phrase, 1 = Finch double chirp,
   * 2 = Blackbird gliding warble, 3 = Wren cascading trill.
   */
  public playBirdChirp(pan = 0, distAtten = 0.75, speciesVariant = 0): void {
    if (!this.ctx || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.15, 1.0) * 0.085;
    const pitchScale = 0.92 + Math.random() * 0.16;

    const scheduleNote = (
      startOffset: number,
      dur: number,
      fStart: number,
      fMid: number,
      fEnd: number,
      vibRate: number,
      vibDepth: number,
      noteAmp: number,
      addHarmonic = true
    ) => {
      const t = now + startOffset;
      const carrier = this.ctx!.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(fStart * pitchScale, t);
      carrier.frequency.exponentialRampToValueAtTime(Math.max(400, fMid * pitchScale), t + dur * 0.45);
      carrier.frequency.exponentialRampToValueAtTime(Math.max(400, fEnd * pitchScale), t + dur);

      // Syrinx FM vibrato modulator
      const mod = this.ctx!.createOscillator();
      const modGain = this.ctx!.createGain();
      mod.type = 'sine';
      mod.frequency.value = vibRate;
      modGain.gain.value = vibDepth;
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const env = this.ctx!.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(noteAmp, t + Math.min(0.016, dur * 0.25));
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      carrier.connect(env);
      this.routeBiomeSpatial(env, 1.0, pan, 0.36);

      if (addHarmonic) {
        const harm = this.ctx!.createOscillator();
        const hEnv = this.ctx!.createGain();
        harm.type = 'sine';
        harm.frequency.setValueAtTime(fStart * 2 * pitchScale, t);
        harm.frequency.exponentialRampToValueAtTime(Math.max(800, fMid * 2 * pitchScale), t + dur * 0.45);
        harm.frequency.exponentialRampToValueAtTime(Math.max(800, fEnd * 2 * pitchScale), t + dur);
        hEnv.gain.setValueAtTime(0.0001, t);
        hEnv.gain.linearRampToValueAtTime(noteAmp * 0.16, t + Math.min(0.014, dur * 0.25));
        hEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.9);
        harm.connect(hEnv);
        this.routeBiomeSpatial(hEnv, 1.0, pan, 0.36);
        harm.start(t);
        harm.stop(t + dur + 0.02);
      }

      carrier.start(t);
      mod.start(t);
      carrier.stop(t + dur + 0.02);
      mod.stop(t + dur + 0.02);
    };

    if (speciesVariant === 0) {
      // Robin / Thrush 3-4 note clear whistled phrase
      const notes = [
        { off: 0, dur: 0.11, f0: 2450, f1: 3150, f2: 2850 },
        { off: 0.15, dur: 0.13, f0: 2700, f1: 3500, f2: 2950 },
        { off: 0.32, dur: 0.16, f0: 2200, f1: 2900, f2: 2050 },
      ];
      for (const n of notes) {
        scheduleNote(n.off, n.dur, n.f0, n.f1, n.f2, 34, 65, amp);
      }
      if (Math.random() < 0.55) {
        scheduleNote(0.54, 0.12, 2900, 3650, 3300, 38, 70, amp * 0.85);
      }
    } else if (speciesVariant === 1) {
      // Sparrow / Finch crisp double chirp-trill
      const count = 2 + (Math.random() < 0.45 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        scheduleNote(i * 0.14, 0.075, 3250, 4850, 3550, 62, 190, amp * 0.9, false);
      }
    } else if (speciesVariant === 2) {
      // Blackbird melodic forest warble
      scheduleNote(0.0, 0.18, 1750, 2650, 2250, 24, 48, amp * 1.05);
      scheduleNote(0.21, 0.14, 2300, 3050, 2650, 28, 55, amp * 0.95);
      scheduleNote(0.39, 0.22, 2600, 2150, 1820, 22, 42, amp * 0.9);
    } else {
      // Wren cascading staccato trill
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const fBase = 4450 - i * 240;
        scheduleNote(i * 0.055, 0.042, fBase, fBase * 1.12, fBase * 0.88, 48, 95, amp * 0.72, false);
      }
    }
  }

  public playWoodpeckerTap(pan = 0, distAtten = 0.65): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.15, 1.0) * 0.095;
    const taps = 6 + Math.floor(Math.random() * 4);
    const interval = 0.056 + Math.random() * 0.012;

    for (let i = 0; i < taps; i++) {
      const t = now + i * interval;
      // Hollow resonant wood knock
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const base = 540 + (Math.random() - 0.5) * 45;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(220, t + 0.032);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp * (i === 0 ? 0.75 : 1.0), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.036);
      osc.connect(g);
      this.routeBiomeSpatial(g, 1.0, pan, 0.42);
      osc.start(t);
      osc.stop(t + 0.045);

      // Woody bark transient burst
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 4.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.linearRampToValueAtTime(amp * 0.7, t + 0.003);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
      src.connect(bp);
      bp.connect(ng);
      this.routeBiomeSpatial(ng, 1.0, pan, 0.4);
      src.start(t);
      src.stop(t + 0.035);
    }
  }

  public playSeagullCall(pan = 0, distAtten = 0.65): void {
    if (!this.ctx || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.15, 1.0) * 0.085;
    const pitchJitter = 0.92 + Math.random() * 0.16;

    const cry = (offset: number, dur: number, f0: number, f1: number, f2: number, level: number) => {
      const t = now + offset;
      const osc = this.ctx!.createOscillator();
      const sub = this.ctx!.createOscillator();
      const formant = this.ctx!.createBiquadFilter();
      const g = this.ctx!.createGain();

      osc.type = 'sawtooth';
      sub.type = 'triangle';
      osc.frequency.setValueAtTime(f0 * pitchJitter, t);
      osc.frequency.exponentialRampToValueAtTime(f1 * pitchJitter, t + dur * 0.38);
      osc.frequency.exponentialRampToValueAtTime(f2 * pitchJitter, t + dur);

      sub.frequency.setValueAtTime(f0 * 0.5 * pitchJitter, t);
      sub.frequency.exponentialRampToValueAtTime(f2 * 0.5 * pitchJitter, t + dur);

      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(1450 * pitchJitter, t);
      formant.frequency.exponentialRampToValueAtTime(920 * pitchJitter, t + dur);
      formant.Q.value = 3.2;

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp * level, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(formant);
      sub.connect(formant);
      formant.connect(g);
      this.routeBiomeSpatial(g, 1.0, pan, 0.48);

      osc.start(t);
      sub.start(t);
      osc.stop(t + dur + 0.02);
      sub.stop(t + dur + 0.02);
    };

    // Classic 3-part coastal gull cry: "kee-ow... ka-ka"
    cry(0.0, 0.28, 720, 1080, 760, 1.0);
    cry(0.34, 0.13, 880, 1140, 840, 0.78);
    cry(0.51, 0.14, 860, 1090, 780, 0.65);
  }

  public playSpatialBirdCall(species: BirdSpecies, pos: THREE.Vector3, variant = 0): void {
    if (!this.ctx || !this.biomeLowpass || !this.isCategoryAudible('animals') || this.ctx.state !== 'running') return;
    const sp = this.getSpatialParams(pos, 58);
    if (sp.gain <= 0.04) return;
    if (species === 'seagull') {
      if (variant % 3 === 0) {
        // Single lingering gull soaring mew ("keee-aaah")
        const now = this.ctx.currentTime;
        const amp = THREE.MathUtils.clamp(sp.gain * 0.92, 0.08, 1.0) * 0.075;
        const pitchJitter = 0.92 + Math.random() * 0.16;
        const osc = this.ctx.createOscillator();
        const sub = this.ctx.createOscillator();
        const formant = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        sub.type = 'triangle';
        osc.frequency.setValueAtTime(760 * pitchJitter, now);
        osc.frequency.exponentialRampToValueAtTime(1060 * pitchJitter, now + 0.14);
        osc.frequency.exponentialRampToValueAtTime(640 * pitchJitter, now + 0.44);
        sub.frequency.setValueAtTime(380 * pitchJitter, now);
        sub.frequency.exponentialRampToValueAtTime(320 * pitchJitter, now + 0.44);
        formant.type = 'bandpass';
        formant.frequency.setValueAtTime(1380 * pitchJitter, now);
        formant.frequency.exponentialRampToValueAtTime(840 * pitchJitter, now + 0.44);
        formant.Q.value = 3.0;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(amp, now + 0.035);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
        osc.connect(formant);
        sub.connect(formant);
        formant.connect(g);
        this.routeBiomeSpatial(g, 1.0, sp.pan, 0.5);
        osc.start(now);
        sub.start(now);
        osc.stop(now + 0.47);
        sub.stop(now + 0.47);
      } else {
        this.playSeagullCall(sp.pan, Math.max(0.16, sp.gain * 0.92));
      }
      return;
    }
    this.playBirdChirp(sp.pan, Math.max(0.16, sp.gain * 0.95), ((variant % 4) + 4) % 4);
  }

  public playBirdWingFlap(pos: THREE.Vector3, isLarge = false): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('animals') || this.ctx.state !== 'running') return;
    const maxDist = isLarge ? 26 : 18;
    const sp = this.getSpatialParams(pos, maxDist);
    if (sp.gain <= 0.05) return;

    const now = this.ctx.currentTime;
    const strokes = isLarge ? 3 : 4;
    const interval = isLarge ? 0.145 : 0.072;
    const baseAmp = sp.gain * (isLarge ? 0.095 : 0.062);

    for (let i = 0; i < strokes; i++) {
      const t = now + i * interval;
      const dur = isLarge ? 0.12 : 0.058;
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const fStart = isLarge ? 460 : 1250;
      const fEnd = isLarge ? 210 : 680;
      bp.frequency.setValueAtTime(fStart + Math.random() * 90, t);
      bp.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
      bp.Q.value = isLarge ? 1.4 : 2.1;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(baseAmp * (1 - i * 0.14), t + dur * 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      src.connect(bp);
      bp.connect(g);
      this.routeSpatial(g, 1.0, sp.pan, 0.2, 'animals');
      src.start(t, (Math.random() * 1.8) % Math.max(0.2, this.pinkNoiseBuffer.duration - 0.3));
      src.stop(t + dur + 0.02);
    }
  }

  /**
   * Stridulating field cricket phrase: 3-4 crisp raised-envelope micro-pulses
   * around 4.2-4.8 kHz with subtle harmonic warmth and zero clicks.
   */
  public playCricketChirp(pan = 0, distAtten = 0.65, carrierHz = 4380): void {
    if (!this.ctx || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.08, 1.0) * 0.036;

    const chirpsInPhrase = 2 + Math.floor(Math.random() * 2);
    const osc = this.ctx.createOscillator();
    const harm = this.ctx.createOscillator();
    const hGain = this.ctx.createGain();
    const bp = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.value = carrierHz;
    harm.type = 'sine';
    harm.frequency.value = carrierHz * 2.0;
    hGain.gain.value = 0.12;

    bp.type = 'bandpass';
    bp.frequency.value = carrierHz;
    bp.Q.value = 3.5;

    env.gain.setValueAtTime(0.0001, now);

    let cursor = now;
    for (let c = 0; c < chirpsInPhrase; c++) {
      const pulses = 3 + (c % 2);
      for (let p = 0; p < pulses; p++) {
        // Each pulse is ~20ms with smooth 4ms ramps
        env.gain.setValueAtTime(0.0001, cursor);
        env.gain.linearRampToValueAtTime(amp, cursor + 0.004);
        env.gain.setValueAtTime(amp, cursor + 0.015);
        env.gain.linearRampToValueAtTime(0.0001, cursor + 0.021);
        cursor += 0.036;
      }
      cursor += 0.11 + Math.random() * 0.04;
    }

    osc.connect(bp);
    harm.connect(hGain);
    hGain.connect(bp);
    bp.connect(env);
    this.routeBiomeSpatial(env, 1.0, pan, 0.24);

    osc.start(now);
    harm.start(now);
    osc.stop(cursor + 0.03);
    harm.stop(cursor + 0.03);
  }

  public playOwlHoot(pan = 0, distAtten = 0.65): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.15, 1.0) * 0.08;
    const baseFreq = 355 + Math.random() * 45;

    const hoot = (offset: number, dur: number, f0: number, f1: number, level: number) => {
      const t = now + offset;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + dur);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp * level, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(g);
      this.routeBiomeSpatial(g, 1.0, pan, 0.52);
      osc.start(t);
      osc.stop(t + dur + 0.03);

      // Soft airy breath undertone
      const breath = this.ctx!.createBufferSource();
      breath.buffer = this.pinkNoiseBuffer!;
      const bf = this.ctx!.createBiquadFilter();
      bf.type = 'bandpass';
      bf.frequency.value = f0 * 1.15;
      bf.Q.value = 4.0;
      const bg = this.ctx!.createGain();
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(amp * level * 0.25, t + 0.06);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      breath.connect(bf);
      bf.connect(bg);
      this.routeBiomeSpatial(bg, 1.0, pan, 0.48);
      breath.start(t);
      breath.stop(t + dur + 0.03);
    };

    // Classic tawny/woodland owl cadence: "hoo... hoo-oo"
    hoot(0.0, 0.34, baseFreq, baseFreq * 0.94, 0.9);
    hoot(0.55, 0.18, baseFreq * 1.04, baseFreq * 1.0, 0.72);
    hoot(0.82, 0.56, baseFreq * 0.98, baseFreq * 0.87, 1.0);
  }

  public playFrogCroak(pan = 0, distAtten = 0.6): void {
    if (!this.ctx || !this.biomeLowpass || !this.isCategoryAudible('animals')) return;
    const now = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(distAtten, 0.12, 1.0) * 0.068;
    const count = 2 + (Math.random() < 0.45 ? 1 : 0);
    const basePitch = 118 + Math.random() * 34;

    for (let i = 0; i < count; i++) {
      const t = now + i * 0.26;
      const osc = this.ctx.createOscillator();
      const formant = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(basePitch, t);
      osc.frequency.linearRampToValueAtTime(basePitch * 1.18, t + 0.09);
      osc.frequency.linearRampToValueAtTime(basePitch * 0.85, t + 0.16);

      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(390, t);
      formant.frequency.exponentialRampToValueAtTime(640, t + 0.08);
      formant.frequency.exponentialRampToValueAtTime(340, t + 0.16);
      formant.Q.value = 4.2;

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);

      osc.connect(formant);
      formant.connect(g);
      this.routeBiomeSpatial(g, 1.0, pan, 0.34);

      osc.start(t);
      osc.stop(t + 0.19);
    }
  }

  /**
   * Drives extended, lyrical procedural compositions (felt piano, warm pad, harp, cello & celesta)
   * using progressive lookahead scheduling so long pieces pause and resume seamlessly.
   */
  public updateBackgroundMusic(dt: number, env: MusicEnvironmentInput): void {
    if (!this.ctx || !this.musicBus || !this.musicFilter) return;
    const now = this.ctx.currentTime;
    const active = env.active && this.isCategoryAudible('music') && this.ctx.state === 'running';
    const targetGain = active ? (env.eyesUnderwater ? 0.16 : 0.32) : 0.0;
    this.musicBus.gain.setTargetAtTime(targetGain, now, active ? 0.85 : 0.32);
    this.musicFilter.frequency.setTargetAtTime(env.eyesUnderwater ? 780 : 5200, now, 0.35);

    if (!active) return;

    const clampedDt = Math.min(Math.max(dt, 0), 0.25);
    const step = stepMusicScheduler(this.musicScheduler, clampedDt, env);
    this.musicScheduler = step.state;
    if (step.triggeredPhrase) {
      this.activeMusicPhrase = step.triggeredPhrase;
      this.musicPhraseElapsedSec = 0;
      this.musicEventCursor = 0;
    }

    if (this.activeMusicPhrase) {
      this.musicPhraseElapsedSec += clampedDt;
      const lookaheadSec = 0.45;
      const horizon = this.musicPhraseElapsedSec + lookaheadSec;
      const events = this.activeMusicPhrase.events;
      while (this.musicEventCursor < events.length && events[this.musicEventCursor].delaySec <= horizon) {
        const ev = events[this.musicEventCursor++];
        const offsetFromNow = Math.max(0.02, ev.delaySec - this.musicPhraseElapsedSec + 0.04);
        this.scheduleMusicNote(now + offsetFromNow, ev);
      }
      if (
        this.musicEventCursor >= events.length &&
        this.musicPhraseElapsedSec >= this.activeMusicPhrase.durationSec
      ) {
        this.activeMusicPhrase = null;
      }
    }
  }

  private connectToMusicBus(node: AudioNode, pan: number): void {
    if (!this.ctx || !this.musicFilter) return;
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = THREE.MathUtils.clamp(pan, -0.7, 0.7);
      node.connect(panner);
      panner.connect(this.musicFilter);
    } else {
      node.connect(this.musicFilter);
    }
  }

  private scheduleMusicNote(startTime: number, ev: MusicNoteEvent): void {
    switch (ev.voice) {
      case 'piano':
        this.scheduleFeltPianoNote(startTime, ev);
        break;
      case 'pad':
        this.scheduleAmbientPadNote(startTime, ev);
        break;
      case 'harp':
        this.scheduleHarpNote(startTime, ev);
        break;
      case 'cello':
        this.scheduleCelloNote(startTime, ev);
        break;
      case 'bell':
        this.scheduleCelestaBellNote(startTime, ev);
        break;
    }
  }

  private scheduleFeltPianoNote(startTime: number, ev: MusicNoteEvent): void {
    if (!this.ctx || !this.musicFilter) return;
    const freq = midiToHz(ev.midi);
    // Natural acoustic piano decay: lower strings sustain longer, higher strings sing crisply
    const registerScale = THREE.MathUtils.clamp(1.25 - (ev.midi - 48) * 0.014, 0.72, 1.35);
    const dur = Math.max(0.85, ev.durationSec * registerScale);
    const vel = THREE.MathUtils.clamp(ev.velocity, 0.05, 1.0);
    const peak = vel * 0.165;

    // Warm felt piano: slightly detuned unison fundamental pair + rich 2nd + delicate 3rd overtone
    const osc1a = this.ctx.createOscillator();
    osc1a.type = 'sine';
    osc1a.frequency.setValueAtTime(freq * 0.9994, startTime);

    const osc1b = this.ctx.createOscillator();
    osc1b.type = 'sine';
    osc1b.frequency.setValueAtTime(freq * 1.0006, startTime);
    const g1b = this.ctx.createGain();
    g1b.gain.value = 0.55;

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.0, startTime);
    const g2 = this.ctx.createGain();
    g2.gain.value = 0.22 + vel * 0.08;

    const osc3 = this.ctx.createOscillator();
    osc3.type = 'triangle';
    osc3.frequency.setValueAtTime(freq * 3.001, startTime);
    const g3 = this.ctx.createGain();
    g3.gain.value = 0.045 + vel * 0.035;

    // Velocity-sensitive warm lowpass filter modeling felt hammer damping
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const openCutoff = Math.min(5400, freq * (3.6 + vel * 2.8));
    lp.frequency.setValueAtTime(openCutoff, startTime);
    lp.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.35), startTime + dur * 0.88);
    lp.Q.value = 0.65;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.018);
    env.gain.exponentialRampToValueAtTime(peak * 0.38, startTime + dur * 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc1a.connect(lp);
    osc1b.connect(g1b);
    g1b.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);
    osc3.connect(g3);
    g3.connect(lp);
    lp.connect(env);

    // Subtle soft felt-hammer thump transient for tactile acoustic intimacy
    if (this.pinkNoiseBuffer && vel > 0.25) {
      const hammer = this.ctx.createBufferSource();
      hammer.buffer = this.pinkNoiseBuffer;
      const hBp = this.ctx.createBiquadFilter();
      hBp.type = 'bandpass';
      hBp.frequency.setValueAtTime(Math.min(1800, freq * 1.8), startTime);
      hBp.Q.value = 1.4;
      const hGain = this.ctx.createGain();
      hGain.gain.setValueAtTime(0.0001, startTime);
      hGain.gain.linearRampToValueAtTime(peak * 0.075, startTime + 0.004);
      hGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.026);
      hammer.connect(hBp);
      hBp.connect(hGain);
      hGain.connect(env);
      hammer.start(startTime);
      hammer.stop(startTime + 0.035);
    }

    this.connectToMusicBus(env, ev.pan);

    const stopAt = startTime + dur + 0.08;
    osc1a.start(startTime);
    osc1b.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);
    osc1a.stop(stopAt);
    osc1b.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);
  }

  private scheduleAmbientPadNote(startTime: number, ev: MusicNoteEvent): void {
    if (!this.ctx || !this.musicFilter) return;
    const freq = midiToHz(ev.midi);
    const dur = Math.max(2.4, ev.durationSec);
    const peak = THREE.MathUtils.clamp(ev.velocity, 0.05, 1.0) * 0.068;

    // Lush 3-oscillator slow-breathing choir/string pad with gentle filter bloom
    const oscA = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(freq * 0.997, startTime);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(freq * 1.003, startTime);
    const gB = this.ctx.createGain();
    gB.gain.value = 0.34;

    const oscC = this.ctx.createOscillator();
    oscC.type = 'sine';
    oscC.frequency.setValueAtTime(freq * 2.001, startTime);
    const gC = this.ctx.createGain();
    gC.gain.value = 0.11;

    const attack = Math.min(2.4, dur * 0.36);
    const holdEnd = Math.max(attack + 0.25, dur * 0.66);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(220, freq * 1.5), startTime);
    lp.frequency.linearRampToValueAtTime(Math.max(380, freq * 2.65), startTime + attack * 1.1);
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 1.35), startTime + dur);
    lp.Q.value = 0.55;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + attack);
    env.gain.setValueAtTime(peak * 0.88, startTime + holdEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    oscA.connect(lp);
    oscB.connect(gB);
    gB.connect(lp);
    oscC.connect(gC);
    gC.connect(lp);
    lp.connect(env);

    this.connectToMusicBus(env, ev.pan);

    const stopAt = startTime + dur + 0.12;
    oscA.start(startTime);
    oscB.start(startTime);
    oscC.start(startTime);
    oscA.stop(stopAt);
    oscB.stop(stopAt);
    oscC.stop(stopAt);
  }

  private scheduleHarpNote(startTime: number, ev: MusicNoteEvent): void {
    if (!this.ctx || !this.musicFilter) return;
    const freq = midiToHz(ev.midi);
    const dur = Math.max(1.2, ev.durationSec);
    const vel = THREE.MathUtils.clamp(ev.velocity, 0.05, 1.0);
    const peak = vel * 0.115;

    // Warm plucked acoustic harp: triangle fundamental + shimmering 2nd sine harmonic
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.0, startTime);
    const g2 = this.ctx.createGain();
    g2.gain.value = 0.28;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(4800, freq * 5.0), startTime);
    lp.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.4), startTime + dur * 0.78);
    lp.Q.value = 0.75;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.009);
    env.gain.exponentialRampToValueAtTime(peak * 0.26, startTime + dur * 0.36);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc1.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);
    lp.connect(env);

    this.connectToMusicBus(env, ev.pan);

    const stopAt = startTime + dur + 0.08;
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }

  private scheduleCelloNote(startTime: number, ev: MusicNoteEvent): void {
    if (!this.ctx || !this.musicFilter) return;
    const freq = midiToHz(ev.midi);
    const dur = Math.max(2.0, ev.durationSec);
    const peak = THREE.MathUtils.clamp(ev.velocity, 0.05, 1.0) * 0.092;

    // Warm bowed low cello/contrabass with gentle natural vibrato
    const oscSaw = this.ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.setValueAtTime(freq, startTime);

    const oscSub = this.ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.setValueAtTime(freq, startTime);
    const gSaw = this.ctx.createGain();
    gSaw.gain.value = 0.26;
    const gSub = this.ctx.createGain();
    gSub.gain.value = 0.78;

    // Subtle slow expressive vibrato fading in after bow attack
    const vibLfo = this.ctx.createOscillator();
    vibLfo.type = 'sine';
    vibLfo.frequency.setValueAtTime(4.6, startTime);
    const vibGain = this.ctx.createGain();
    vibGain.gain.setValueAtTime(0.0001, startTime);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0042, startTime + Math.min(1.4, dur * 0.4));
    vibLfo.connect(vibGain);
    vibGain.connect(oscSaw.frequency);
    vibGain.connect(oscSub.frequency);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(260, freq * 3.1), startTime);
    lp.Q.value = 0.75;

    const attack = Math.min(0.95, dur * 0.24);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + attack);
    env.gain.setValueAtTime(peak * 0.85, startTime + Math.max(attack + 0.15, dur * 0.7));
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    oscSaw.connect(gSaw);
    gSaw.connect(lp);
    oscSub.connect(gSub);
    gSub.connect(lp);
    lp.connect(env);

    this.connectToMusicBus(env, ev.pan);

    const stopAt = startTime + dur + 0.12;
    oscSaw.start(startTime);
    oscSub.start(startTime);
    vibLfo.start(startTime);
    oscSaw.stop(stopAt);
    oscSub.stop(stopAt);
    vibLfo.stop(stopAt);
  }

  private scheduleCelestaBellNote(startTime: number, ev: MusicNoteEvent): void {
    if (!this.ctx || !this.musicFilter) return;
    const freq = midiToHz(ev.midi);
    const dur = Math.max(1.8, ev.durationSec);
    const peak = THREE.MathUtils.clamp(ev.velocity, 0.05, 1.0) * 0.062;

    // Crystalline music-box / celesta shimmer: pure sine + delicate high bell partial
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.0, startTime);
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.24, startTime);
    g2.gain.exponentialRampToValueAtTime(0.001, startTime + dur * 0.45);

    const osc3 = this.ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3.99, startTime);
    const g3 = this.ctx.createGain();
    g3.gain.setValueAtTime(0.06, startTime);
    g3.gain.exponentialRampToValueAtTime(0.0005, startTime + dur * 0.22);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.012);
    env.gain.exponentialRampToValueAtTime(peak * 0.3, startTime + dur * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc1.connect(env);
    osc2.connect(g2);
    g2.connect(env);
    osc3.connect(g3);
    g3.connect(env);

    this.connectToMusicBus(env, ev.pan);

    const stopAt = startTime + dur + 0.1;
    osc1.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);
  }

  public playSpiderHiss(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 24);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Rapid chittering clicks + sharp high-pass arachnid hiss
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.048;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400 + i * 320 + Math.random() * 280, t);
      bp.Q.value = 4.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14 * sp.gain, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      src.connect(bp);
      bp.connect(g);
      this.routeSpatial(g, 1, sp.pan, 0.16, 'hostiles');
      src.start(t);
      src.stop(t + 0.05);
    }

    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3100, now + 0.03);
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.001, now + 0.03);
    hg.gain.linearRampToValueAtTime(0.095 * sp.gain, now + 0.09);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    hiss.connect(hp);
    hp.connect(hg);
    this.routeSpatial(hg, 1, sp.pan, 0.18, 'hostiles');
    hiss.start(now + 0.03);
    hiss.stop(now + 0.36);
  }

  public playCreeperFuse(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 26);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // Classic rising pressurized hiss-sizzle over 1.25s
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(4800, now + 1.25);
    bp.Q.value = 1.65;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24 * sp.gain, now + 0.18);
    g.gain.linearRampToValueAtTime(0.32 * sp.gain, now + 1.15);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.32);

    src.connect(bp);
    bp.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.22, 'hostiles');
    src.start(now);
    src.stop(now + 1.35);
  }

  public playExplosion(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.isCategoryAudible('hostiles')) return;
    const sp = this.getSpatialParams(pos, 48);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    // 1. Sub-bass concussive shockwave
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.65);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.45 * sp.gain, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(subG);
    this.routeSpatial(subG, 1, sp.pan, 0.35, 'hostiles');
    sub.start(now);
    sub.stop(now + 0.75);

    // 2. Low-pass roaring blast body
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.pinkNoiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 1.25);
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.46 * sp.gain, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
    roar.connect(lp);
    lp.connect(rg);
    this.routeSpatial(rg, 1, sp.pan, 0.45, 'hostiles');
    roar.start(now);
    roar.stop(now + 1.4);

    // 3. Sharp debris crackle bursts
    for (let i = 0; i < 4; i++) {
      const t = now + 0.04 + i * 0.095 + Math.random() * 0.04;
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(900 + Math.random() * 1400, t);
      bp.Q.value = 1.8;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.18 * sp.gain * (1 - i * 0.16), t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      crack.connect(bp);
      bp.connect(cg);
      this.routeSpatial(cg, 1, sp.pan, 0.32, 'hostiles');
      crack.start(t);
      crack.stop(t + 0.16);
    }
  }

  public playWolfBark(pos?: THREE.Vector3, angry = false): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 32);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = angry ? 'sawtooth' : 'triangle';
    const base = angry ? 135 + Math.random() * 25 : 230 + Math.random() * 45;
    osc.frequency.setValueAtTime(base * 0.9, now);
    osc.frequency.exponentialRampToValueAtTime(base * (angry ? 1.25 : 1.52), now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(base * 0.65, now + (angry ? 0.28 : 0.18));

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(angry ? 420 : 780, now);
    formant.Q.value = angry ? 2.8 : 2.1;

    const dur = angry ? 0.30 : 0.19;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22 * sp.gain, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(formant);
    formant.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.22, 'animals');
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  public playWolfWhine(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 26);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540 + Math.random() * 60, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.34);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * sp.gain, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(g);
    this.routeSpatial(g, 1, sp.pan, 0.2, 'animals');
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playHeartChime(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.isCategoryAudible('animals')) return;
    const sp = this.getSpatialParams(pos, 20);
    if (sp.gain <= 0.01) return;
    const now = this.ctx.currentTime;

    const notes = [587.33, 880.0]; // D5 -> A5 warm bell chime
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.09;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14 * sp.gain, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(g);
      this.routeSpatial(g, 1, sp.pan, 0.24, 'animals');
      osc.start(t);
      osc.stop(t + 0.35);
    }
  }

  public playBedSleep(): void {
    if (!this.ctx || !this.isCategoryAudible('player')) return;
    const now = this.ctx.currentTime;
    const freqs = [261.63, 329.63, 392.0]; // Soft C-major lullaby swell
    for (let i = 0; i < freqs.length; i++) {
      const t = now + i * 0.07;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[i], t);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(720, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.08, t + 0.24);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
      osc.connect(lp);
      lp.connect(g);
      this.routeSpatial(g, 1, 0, 0.3, 'player');
      osc.start(t);
      osc.stop(t + 1.2);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

function clamp01Range(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
