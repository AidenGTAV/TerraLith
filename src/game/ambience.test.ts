import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK_IDS, WATER_LEVEL } from './constants';
import {
  computeAmbienceMix,
  computeEffectiveOceanBlend,
  computeLocalEnvironmentMetrics,
  computeWaveEnvelope,
  type AmbienceEnvironment,
} from './ambience';

function makeBaseEnv(overrides: Partial<AmbienceEnvironment> = {}): AmbienceEnvironment {
  return {
    biomeBlend: 0,
    oceanBlend: 0,
    treeDensity: 0,
    waterProximity: 0,
    sunElev: 0.6,
    windSpeed: 1.0,
    precipType: 'none',
    precipIntensity: 0,
    eyesUnderwater: false,
    active: true,
    ...overrides,
  };
}

test('computeAmbienceMix silences all channels when inactive (paused/title/gameover)', () => {
  const mix = computeAmbienceMix(
    makeBaseEnv({
      active: false,
      oceanBlend: 0.9,
      treeDensity: 0.9,
      waterProximity: 1,
      sunElev: -0.5,
    })
  );
  assert.equal(mix.active, false);
  assert.equal(mix.oceanSurf, 0);
  assert.equal(mix.lakeLap, 0);
  assert.equal(mix.forestCanopy, 0);
  assert.equal(mix.plainsBreeze, 0);
  assert.equal(mix.desertWind, 0);
  assert.equal(mix.birdActivity, 0);
  assert.equal(mix.woodpeckerActivity, 0);
  assert.equal(mix.seagullActivity, 0);
  assert.equal(mix.cricketActivity, 0);
  assert.equal(mix.owlActivity, 0);
  assert.equal(mix.frogActivity, 0);
});

test('computeAmbienceMix produces forest birds, canopy rustle, and woodpeckers in daytime forest', () => {
  const forestDay = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.05,
      oceanBlend: 0.0,
      treeDensity: 0.85,
      sunElev: 0.5,
      windSpeed: 1.4,
    })
  );
  const openPlainsDay = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.05,
      oceanBlend: 0.0,
      treeDensity: 0.0,
      sunElev: 0.5,
      windSpeed: 1.4,
    })
  );

  assert.ok(forestDay.forestCanopy > 0.4, 'forest should have strong leaf canopy rustle');
  assert.ok(forestDay.birdActivity > openPlainsDay.birdActivity, 'forest should have more birds than treeless plains');
  assert.ok(forestDay.woodpeckerActivity > 0.3, 'woodpeckers should appear in dense forest');
  assert.equal(openPlainsDay.woodpeckerActivity, 0, 'no woodpeckers in treeless plains');
  assert.equal(forestDay.cricketActivity, 0, 'crickets should be silent at bright midday');
  assert.equal(forestDay.owlActivity, 0, 'owls should be silent at midday');
});

test('computeAmbienceMix swells ocean surf and coastal seagulls near Coast/Ocean biomes', () => {
  const coastDay = computeAmbienceMix(
    makeBaseEnv({
      oceanBlend: 0.48,
      waterProximity: 0.8,
      sunElev: 0.55,
      windSpeed: 1.6,
    })
  );
  const deepOceanDay = computeAmbienceMix(
    makeBaseEnv({
      oceanBlend: 0.9,
      waterProximity: 1.0,
      sunElev: 0.55,
      windSpeed: 1.6,
    })
  );

  assert.ok(coastDay.oceanSurf > 0.5, 'coast should have strong surf');
  assert.ok(deepOceanDay.oceanSurf > coastDay.oceanSurf, 'open ocean has full surf');
  assert.ok(coastDay.seagullActivity > 0.5, 'seagulls should call along the coast');
  assert.ok(coastDay.desertWind < 0.05, 'coastal ocean should not play desert wind');
});

test('computeAmbienceMix activates desert canyon wind in arid desert biome', () => {
  const desertDay = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.95,
      oceanBlend: 0.0,
      treeDensity: 0.0,
      sunElev: 0.7,
      windSpeed: 2.2,
    })
  );

  assert.ok(desertDay.desertWind > 0.55, 'desert should have prominent dry wind');
  assert.ok(desertDay.plainsBreeze < 0.1, 'desert should suppress lush plains breeze');
  assert.ok(desertDay.birdActivity < 0.1, 'arid desert should have minimal songbird activity');
});

test('computeAmbienceMix transitions from dawn chorus birds to night crickets, owls, and lakeside frogs', () => {
  const dawn = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.0,
      treeDensity: 0.6,
      sunElev: 0.10,
    })
  );
  const nightForest = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.0,
      treeDensity: 0.65,
      sunElev: -0.45,
    })
  );
  const nightLake = computeAmbienceMix(
    makeBaseEnv({
      biomeBlend: 0.0,
      treeDensity: 0.2,
      waterProximity: 0.85,
      oceanBlend: 0.0,
      sunElev: -0.35,
    })
  );

  assert.ok(dawn.birdActivity > 0.7, 'dawn chorus should peak near sunrise');
  assert.equal(nightForest.birdActivity, 0, 'songbirds sleep at night');
  assert.ok(nightForest.cricketActivity > 0.65, 'crickets should sing at night');
  assert.ok(nightForest.owlActivity > 0.5, 'owls should hoot in nighttime forests');
  assert.ok(nightLake.frogActivity > 0.5, 'frogs should croak near freshwater lakes at night');
  assert.ok(nightLake.lakeLap > 0.4, 'lakeside should have gentle water lapping');
});

test('computeAmbienceMix suppresses wildlife during heavy storms and underwater', () => {
  const storm = computeAmbienceMix(
    makeBaseEnv({
      treeDensity: 0.8,
      oceanBlend: 0.5,
      sunElev: -0.3,
      precipType: 'rain',
      precipIntensity: 0.95,
    })
  );
  assert.equal(storm.birdActivity, 0);
  assert.equal(storm.cricketActivity, 0);
  assert.equal(storm.seagullActivity, 0);
  assert.equal(storm.owlActivity, 0);

  const underwater = computeAmbienceMix(
    makeBaseEnv({
      treeDensity: 0.8,
      oceanBlend: 0.8,
      sunElev: 0.4,
      eyesUnderwater: true,
    })
  );
  assert.equal(underwater.underwaterFactor, 1);
  assert.equal(underwater.birdActivity, 0);
  assert.equal(underwater.seagullActivity, 0);
  assert.equal(underwater.cricketActivity, 0);
});

test('computeWaveEnvelope stays bounded in [0,1] and varies organically over time', () => {
  let minSwell = 1;
  let maxSwell = 0;
  let maxCrash = 0;
  let maxFizz = 0;
  for (let t = 0; t < 40; t += 0.25) {
    const env = computeWaveEnvelope(t);
    assert.ok(env.swell >= 0 && env.swell <= 1);
    assert.ok(env.crash >= 0 && env.crash <= 1);
    assert.ok(env.fizz >= 0 && env.fizz <= 1);
    assert.ok(env.pan >= -0.4 && env.pan <= 0.4);
    if (env.swell < minSwell) minSwell = env.swell;
    if (env.swell > maxSwell) maxSwell = env.swell;
    if (env.crash > maxCrash) maxCrash = env.crash;
    if (env.fizz > maxFizz) maxFizz = env.fizz;
  }
  assert.ok(maxSwell - minSwell > 0.4, 'wave swell should rise and fall substantially');
  assert.ok(maxCrash > 0.5, 'wave crash should peak during wave sets');
  assert.ok(maxFizz > 0.4, 'foam fizz should follow wave crests');
});

test('computeLocalEnvironmentMetrics detects forest trees and nearby water blocks accurately', () => {
  // Dense woods around (0,0), dry land
  const forestMetrics = computeLocalEnvironmentMetrics({
    playerX: 0.5,
    playerY: 27,
    playerZ: 0.5,
    inWater: false,
    sampleSurfaceY: () => 26,
    sampleBlock: (_x, y, _z) => (y === 30 ? BLOCK_IDS.LEAVES : y <= 26 ? BLOCK_IDS.GRASS_BLOCK : BLOCK_IDS.AIR),
  });
  assert.equal(forestMetrics.treeDensity, 1);
  assert.equal(forestMetrics.waterProximity, 0);

  // Lake shore right next to player (water at dx=4, dz=0)
  const lakeMetrics = computeLocalEnvironmentMetrics({
    playerX: 0.5,
    playerY: WATER_LEVEL + 2,
    playerZ: 0.5,
    inWater: false,
    sampleSurfaceY: (x) => (x >= 3 ? WATER_LEVEL : 25),
    sampleBlock: (x, y) => (x >= 3 && y <= WATER_LEVEL ? BLOCK_IDS.WATER : BLOCK_IDS.GRASS_BLOCK),
  });
  assert.equal(lakeMetrics.treeDensity, 0);
  assert.ok(lakeMetrics.waterProximity > 0.6, 'nearby lake within 4m should yield high waterProximity');
});

test('computeEffectiveOceanBlend projects nearby ocean surf onto coastal beaches', () => {
  assert.ok(Math.abs(computeEffectiveOceanBlend(0.05, [0.0, 0.1]) - 0.078) < 1e-9);
  assert.ok(computeEffectiveOceanBlend(0.1, [0.65, 0.2]) > 0.5);
  assert.equal(computeEffectiveOceanBlend(0.85, [0.4]), 0.85);
});
