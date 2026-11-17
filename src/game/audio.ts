// ============================================================================
// PROCEDURAL WEB AUDIO ENGINE: MULTI-LAYER SYNTHESIS, OUTDOOR REVERB, AMBIENCE
// ============================================================================

import * as THREE from 'three';
import { type MaterialClass } from './constants';
import { type AnimalSpecies } from './models';

export class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;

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

  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;
  private swimParity = 0;

  public muted = false;
  public masterVolume = 0.65;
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
      this.startAmbientBeds();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  public setMasterVolume(v: number): void {
    this.masterVolume = THREE.MathUtils.clamp(v, 0, 1);
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.04);
    }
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
    const len = sr * 2;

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
      initGain: number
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
      gain.connect(this.dryBus!);
      src.start();
      return { filter, gain };
    };

    const windLow = makeLoop(this.brownNoiseBuffer, 'bandpass', 200, 1.1, 0.02);
    this.windLowFilter = windLow.filter;
    this.windLowGain = windLow.gain;

    const windWhistle = makeLoop(this.pinkNoiseBuffer, 'bandpass', 640, 3.8, 0.0);
    this.windWhistleFilter = windWhistle.filter;
    this.windWhistleGain = windWhistle.gain;

    const rainBody = makeLoop(this.pinkNoiseBuffer, 'lowpass', 820, 0.7, 0.0);
    this.rainBodyFilter = rainBody.filter;
    this.rainBodyGain = rainBody.gain;

    const rainPatter = makeLoop(this.noiseBuffer, 'bandpass', 2600, 0.9, 0.0);
    this.rainPatterFilter = rainPatter.filter;
    this.rainPatterGain = rainPatter.gain;

    const waterSub = makeLoop(this.brownNoiseBuffer, 'lowpass', 150, 0.9, 0.0);
    this.waterSubFilter = waterSub.filter;
    this.waterSubGain = waterSub.gain;

    const waterFlow = makeLoop(this.pinkNoiseBuffer, 'bandpass', 320, 1.35, 0.0);
    this.waterFlowFilter = waterFlow.filter;
    this.waterFlowGain = waterFlow.gain;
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

  private routeSpatial(node: AudioNode, gainAmount: number, pan: number, reverbSend = 0.16): void {
    if (!this.ctx || !this.dryBus) return;
    const g = this.ctx.createGain();
    g.gain.value = gainAmount;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(g);
      g.connect(p);
      p.connect(this.dryBus);
      if (this.reverbNode && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        p.connect(rg);
        rg.connect(this.reverbNode);
      }
    } else {
      node.connect(g);
      g.connect(this.dryBus);
      if (this.reverbNode && reverbSend > 0) {
        const rg = this.ctx.createGain();
        rg.gain.value = reverbSend;
        g.connect(rg);
        rg.connect(this.reverbNode);
      }
    }
  }

  public playUIClick(variant = 0): void {
    if (!this.ctx || !this.dryBus || this.muted) return;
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
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playCraftSuccess(): void {
    if (!this.ctx || !this.dryBus || this.muted) return;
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
      this.routeSpatial(g, 1.0, 0, 0.25);
      osc.start(t);
      osc.stop(t + 0.21);
    });
  }

  public playSwing(weight = 1.0): void {
    if (!this.ctx || !this.pinkNoiseBuffer || this.muted) return;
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
    this.routeSpatial(g, 1.0, 0.15, 0.08);
    src.start(now);
    src.stop(now + 0.16);
  }

  public playWaterSplash(intensity = 0.7, pos?: THREE.Vector3, isExit = false): void {
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || !this.brownNoiseBuffer || this.muted) return;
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
    this.routeSpatial(kg, 1.0, sp.pan, 0.2);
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
    this.routeSpatial(sg, 1.0, sp.pan, 0.32);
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
    this.routeSpatial(fg, 1.0, sp.pan, 0.28);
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
      this.routeSpatial(dg, 1.0, THREE.MathUtils.clamp(sp.pan + (Math.random() - 0.5) * 0.45, -0.9, 0.9), 0.26);
      drop.start(t);
      drop.stop(t + 0.095);
    }
  }

  public playSwimStroke(eyesUnderwater: boolean, speedRatio = 1.0): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || this.muted) return;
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
    if (!this.ctx || !this.dryBus || this.muted) return;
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
    this.routeSpatial(g, 1.0, pan, 0.15);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playDrownTick(): void {
    if (!this.ctx || !this.pinkNoiseBuffer || this.muted) return;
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
    if (!this.ctx || !this.noiseBuffer || !this.pinkNoiseBuffer || this.muted) return;
    if (matClass === 'water') {
      this.playWaterSplash(progress >= 0.99 ? 0.7 : 0.45, pos);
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
        : matClass === 'leaf' || matClass === 'plant'
        ? 290
        : 128 * progPitch;
    bodyOsc.type = matClass === 'wood' ? 'triangle' : 'sine';
    bodyOsc.frequency.setValueAtTime(bodyFreq * jitter, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(40, bodyFreq * 0.42), now + (isBreak ? 0.12 : 0.065));
    bodyGain.gain.setValueAtTime((isBreak ? 0.28 : 0.14) * sp.gain, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + (isBreak ? 0.13 : 0.07));
    bodyOsc.connect(bodyGain);
    this.routeSpatial(bodyGain, 1.0, sp.pan, isBreak ? 0.25 : 0.12);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.14);

    // Layer 2: Surface texture burst (noise shaped per material)
    const src = this.ctx.createBufferSource();
    src.buffer = matClass === 'sand' || matClass === 'dirt' || matClass === 'grass' ? this.pinkNoiseBuffer : this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const baseFreq =
      matClass === 'stone'
        ? 1850
        : matClass === 'wood'
        ? 720
        : matClass === 'sand'
        ? 1250
        : matClass === 'leaf' || matClass === 'plant'
        ? 2300
        : 540;
    filter.type = matClass === 'stone' ? 'highpass' : 'bandpass';
    filter.frequency.value = baseFreq * jitter * progPitch;
    filter.Q.value = matClass === 'wood' ? 3.5 : matClass === 'sand' ? 1.1 : 1.8;

    const dur = isBreak ? 0.17 : 0.075;
    g.gain.setValueAtTime((isBreak ? 0.34 : 0.17) * sp.gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    this.routeSpatial(g, 1.0, sp.pan, isBreak ? 0.26 : 0.12);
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
      this.routeSpatial(pg, 1.0, sp.pan, 0.22);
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
        this.routeSpatial(rg, 1.0, THREE.MathUtils.clamp(sp.pan + (idx === 0 ? -0.15 : 0.15), -0.9, 0.9), 0.28);
        rSrc.start(t);
        rSrc.stop(t + 0.09);
      });
    }
  }

  public playFootstep(matClass: MaterialClass, wetness: number): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.dryBus || this.muted) return;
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
    if (!this.ctx || !this.pinkNoiseBuffer || !this.dryBus || this.muted) return;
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
      this.routeSpatial(g, 1.0, 0, 0.06);
      src.start(t);
      src.stop(t + 0.09);
    }
  }

  public playDamage(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.pinkNoiseBuffer || this.muted) return;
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
    this.routeSpatial(g, 1, sp.pan, 0.18);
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
    this.routeSpatial(ng, 1, sp.pan, 0.15);
    nSrc.start(now);
    nSrc.stop(now + 0.09);
  }

  public playAnimalSound(species: AnimalSpecies, pos: THREE.Vector3, panic = false): void {
    if (!this.ctx || !this.pinkNoiseBuffer || this.muted) return;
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
    this.routeSpatial(g, 1, sp.pan, 0.22);
    osc.start(now);
    sub.start(now);
    osc.stop(now + dur + 0.02);
    sub.stop(now + dur + 0.02);
  }

  public playZombieGrowl(pos: THREE.Vector3): void {
    if (!this.ctx || !this.pinkNoiseBuffer || this.muted) return;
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
    this.routeSpatial(g, 1, sp.pan, 0.28);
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
    this.routeSpatial(rg, 1, sp.pan, 0.28);
    rasp.start(now);
    rasp.stop(now + 0.6);
  }

  public playThunder(distance: number, pos?: THREE.Vector3): void {
    if (!this.ctx || !this.brownNoiseBuffer || !this.noiseBuffer || this.muted) return;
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
      this.routeSpatial(cg, 1, sp.pan, 0.45);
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
    this.routeSpatial(bg, 1, sp.pan, 0.35);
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
    this.routeSpatial(g, 1, sp.pan, 0.55);
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  public playFireCrackle(pos: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer || this.muted) return;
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
    this.routeSpatial(g, 1, sp.pan, 0.14);
    src.start(now);
    src.stop(now + 0.07);
  }

  public playToolBreak(): void {
    if (!this.ctx || !this.pinkNoiseBuffer || !this.noiseBuffer || !this.dryBus || this.muted) return;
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
    this.routeSpatial(sg, 1.0, 0.15, 0.25);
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
    this.routeSpatial(tg, 1.0, 0.1, 0.18);
    thud.start(now);
    thud.stop(now + 0.2);
  }

  public playDolphinCall(pos?: THREE.Vector3): void {
    if (!this.ctx || !this.dryBus || this.muted) return;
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
      this.routeSpatial(g, 1.0, sp.pan, 0.28);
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
      this.routeSpatial(cg, 1.0, sp.pan, 0.18);
      click.start(ct);
      click.stop(ct + 0.02);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
