window.PULSE_CONFIG = Object.freeze({
  // Player (relative to vessel height)
  pulseNormalRadius: 0.145,
  pulseMinRadius: 0.062,
  pulseShrinkSpeed: 4.2,
  pulseExpandSpeed: 3.4,
  pulseXRatio: 0.28,
  collisionScale: 0.82,

  // Tension 0..1
  tensionRiseRate: 0.38,
  tensionFallRate: 0.55,
  tensionKillGrace: 0.08,

  // Scroll / difficulty (units = vessel-heights per second conceptually via px)
  baseSpeed: 165,
  maxSpeed: 520,
  speedEaseSeconds: 90,
  earlyEaseSeconds: 12,
  midEaseAt: 30,
  hardEaseAt: 60,

  // Vessel
  vesselPaddingY: 0.08,
  wallThickness: 0.055,
  wallWaveAmp: 0.018,
  wallWaveFreq: 0.0045,

  // Obstacles
  firstGapSeconds: 2.4,
  minGapSeconds: 0.85,
  gapShrinkPerMinute: 0.55,
  passageStart: 0.42,
  passageMin: 0.195,
  passageShrinkPerMinute: 0.12,
  idealClearance: 0.028,
  spawnAheadMin: 1.15,
  spawnAheadMax: 1.85,

  // Scoring
  metersPerPixel: 0.045,
  comboTimeout: 2.2,

  // Visual
  particleCount: 42,
  cellCount: 16,
  flashDuration: 0.35,
  slowmoDuration: 0.45,
  slowmoFactor: 0.22,

  // Audio
  heartBaseBpm: 62,
  heartMaxBpm: 148,
  // Drop a loop here to replace the lightweight procedural bed:
  // audio/bgm.ogg or audio/bgm.mp3
  bgmFiles: ["audio/bgm.ogg", "audio/bgm.mp3"],
  musicBaseGain: 0.28,
  musicMaxGain: 0.42,
});
