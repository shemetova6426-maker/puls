window.PulseAudio = (() => {
  const cfg = window.PULSE_CONFIG;

  let ctx = null;
  let unlocked = false;
  let sfxMuted = false;
  let musicMuted = false;

  let heartTimer = null;
  let heartBpm = cfg.heartBaseBpm;

  // File BGM plays directly via HTMLAudioElement (reliable).
  // Light tension tick still uses Web Audio.
  let tensionGain = null;
  let tickAmp = null;
  let tensionStarted = false;

  let mediaEl = null;
  let fileReady = false;
  let fileTried = false;
  let fileLoading = false;

  let musicPlaying = false;
  let musicFadingOut = false;
  let currentMusicLevel = 0;
  let speedNormSmooth = 0;
  let tensionSmooth = 0;
  let musicRaf = 0;
  let lastMusicTs = 0;

  const BGM_SRC = "audio/bgm.mp3";
  const MUSIC_BASE = cfg.musicBaseGain ?? 0.28;
  const MUSIC_MAX = cfg.musicMaxGain ?? 0.42;

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    return ctx;
  }

  function bgmUrl() {
    try {
      return new URL(BGM_SRC, window.location.href).href;
    } catch (_) {
      return BGM_SRC;
    }
  }

  async function unlock() {
    const audio = ensureCtx();
    if (!audio) return;
    if (audio.state === "suspended") {
      try {
        await audio.resume();
      } catch (_) {
        /* ignore */
      }
    }
    unlocked = audio.state === "running";
    if (unlocked) startMusicLoop();
  }

  function ensureTensionLayer() {
    if (tensionStarted) return;
    const audio = ensureCtx();
    if (!audio) return;
    tensionStarted = true;

    tensionGain = audio.createGain();
    tensionGain.gain.value = 0.0001;
    tensionGain.connect(audio.destination);

    const tick = audio.createOscillator();
    tick.type = "triangle";
    tick.frequency.value = 220;
    tickAmp = audio.createGain();
    tickAmp.gain.value = 0.0001;
    tick.connect(tickAmp);
    tickAmp.connect(tensionGain);
    tick.start(audio.currentTime);
  }

  function applyMusicVolume() {
    if (!mediaEl) return;
    if (musicMuted || !musicPlaying) {
      mediaEl.volume = 0;
      return;
    }
    mediaEl.volume = Math.max(0, Math.min(1, currentMusicLevel));
  }

  function playBgmElement() {
    if (!mediaEl || musicMuted || !musicPlaying || !fileReady) return;
    if (musicFadingOut) return;

    const playPromise = mediaEl.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          console.log("BGM playback started");
          applyMusicVolume();
        })
        .catch((err) => {
          console.log("BGM error", err);
        });
    } else {
      console.log("BGM playback started");
      applyMusicVolume();
    }
  }

  function tryLoadBgm() {
    if (fileReady) return;
    if (fileLoading) return;

    fileLoading = true;
    fileTried = true;

    const src = bgmUrl();
    console.log("BGM file loading", src);

    if (!mediaEl) {
      mediaEl = new Audio();
      mediaEl.loop = true;
      mediaEl.preload = "auto";
      mediaEl.playsInline = true;
    }

    let settled = false;

    const onReady = () => {
      if (settled) return;
      settled = true;
      fileLoading = false;
      cleanupListeners();
      fileReady = true;
      console.log("BGM loaded successfully", src);
      if (musicPlaying && !musicMuted) {
        playBgmElement();
      }
    };

    const onFail = () => {
      if (settled) return;
      settled = true;
      fileLoading = false;
      cleanupListeners();
      fileReady = false;
      const mediaError = mediaEl && mediaEl.error;
      console.log("BGM error", mediaError || `failed to load ${src}`);
    };

    const cleanupListeners = () => {
      mediaEl.removeEventListener("canplay", onReady);
      mediaEl.removeEventListener("canplaythrough", onReady);
      mediaEl.removeEventListener("loadeddata", onReady);
      mediaEl.removeEventListener("error", onFail);
    };

    mediaEl.addEventListener("canplay", onReady, { once: true });
    mediaEl.addEventListener("canplaythrough", onReady, { once: true });
    mediaEl.addEventListener("loadeddata", onReady, { once: true });
    mediaEl.addEventListener("error", onFail, { once: true });

    // Force reload from known path
    mediaEl.src = src;
    mediaEl.load();

    // Cached files may already be ready before events fire
    if (mediaEl.readyState >= 2) {
      onReady();
    }
  }

  function startMusicLoop() {
    if (musicRaf) return;
    lastMusicTs = 0;
    const step = (ts) => {
      musicRaf = requestAnimationFrame(step);
      if (!lastMusicTs) lastMusicTs = ts;
      const dt = Math.min(0.05, (ts - lastMusicTs) / 1000);
      lastMusicTs = ts;
      tickMusic(dt);
    };
    musicRaf = requestAnimationFrame(step);
  }

  function tickMusic(dt) {
    const sn = speedNormSmooth;
    const tn = tensionSmooth;

    let desired = 0;
    if (musicPlaying && !musicMuted && !musicFadingOut) {
      desired = MUSIC_BASE + (MUSIC_MAX - MUSIC_BASE) * (0.35 + 0.65 * sn);
    }

    const rate = musicFadingOut ? 4.0 : 2.2;
    currentMusicLevel += (desired - currentMusicLevel) * (1 - Math.exp(-rate * dt));
    if (currentMusicLevel < 0.001) currentMusicLevel = 0;
    applyMusicVolume();

    if (mediaEl && fileReady && musicPlaying && !musicMuted && !musicFadingOut) {
      // Keep playback alive if browser paused it
      if (mediaEl.paused) {
        mediaEl.play().catch(() => {});
      }
      try {
        mediaEl.playbackRate = Math.min(1.08, Math.max(0.96, 0.98 + sn * 0.08));
      } catch (_) {
        /* ignore */
      }
    }

    if (ctx && unlocked) {
      ensureTensionLayer();
      if (tensionGain) {
        const tLevel =
          musicMuted || !musicPlaying || tn < 0.45 ? 0.0001 : ((tn - 0.45) / 0.55) * 0.06;
        tensionGain.gain.setTargetAtTime(tLevel, ctx.currentTime, 0.06);
      }
      if (tickAmp) {
        if (!musicMuted && musicPlaying && tn > 0.45) {
          const now = ctx.currentTime;
          const wave = 0.5 + 0.5 * Math.sin(now * (2.2 + tn * 3) * Math.PI * 2);
          tickAmp.gain.setTargetAtTime(0.012 + wave * 0.03 * tn, now, 0.02);
        } else {
          tickAmp.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
        }
      }
    }

    if (musicFadingOut && currentMusicLevel <= 0.002) {
      musicFadingOut = false;
      musicPlaying = false;
      currentMusicLevel = 0;
      applyMusicVolume();
      if (mediaEl && !mediaEl.paused) {
        try {
          mediaEl.pause();
        } catch (_) {
          /* ignore */
        }
      }
    }
  }

  function updateMusic(speedNorm, tension) {
    speedNormSmooth += ((speedNorm || 0) - speedNormSmooth) * 0.08;
    tensionSmooth += ((tension || 0) - tensionSmooth) * 0.12;
  }

  function startMusic() {
    musicFadingOut = false;
    musicPlaying = true;
    speedNormSmooth = 0;
    tensionSmooth = 0;
    currentMusicLevel = MUSIC_BASE;
    applyMusicVolume();
    tryLoadBgm();
    if (fileReady) {
      try {
        mediaEl.currentTime = 0;
      } catch (_) {
        /* ignore */
      }
      playBgmElement();
    }
    ensureTensionLayer();
    startMusicLoop();
  }

  function fadeOutMusic() {
    musicFadingOut = true;
  }

  function setMusicMuted(value) {
    musicMuted = !!value;
    if (musicMuted) {
      applyMusicVolume();
      if (mediaEl && !mediaEl.paused) {
        try {
          mediaEl.pause();
        } catch (_) {
          /* ignore */
        }
      }
    } else if (musicPlaying) {
      if (fileReady) playBgmElement();
      else tryLoadBgm();
    }
  }

  function isMusicMuted() {
    return musicMuted;
  }

  function setSfxMuted(value) {
    sfxMuted = !!value;
    if (sfxMuted) stopHeart();
    else if (unlocked) startHeart();
  }

  function isSfxMuted() {
    return sfxMuted;
  }

  function setMuted(value) {
    setSfxMuted(value);
  }

  function isMuted() {
    return sfxMuted;
  }

  function tone(freq, duration, type = "sine", gain = 0.08, when = 0) {
    if (sfxMuted || !unlocked) return;
    const audio = ensureCtx();
    if (!audio) return;
    const t0 = audio.currentTime + when;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function beat() {
    if (sfxMuted || !unlocked) return;
    tone(78, 0.09, "sine", 0.07);
    tone(110, 0.07, "triangle", 0.035);
    tone(62, 0.11, "sine", 0.055, 0.16);
    tone(90, 0.08, "triangle", 0.025, 0.16);
  }

  function scheduleHeart() {
    stopHeart();
    if (sfxMuted || !unlocked) return;
    const interval = 60000 / Math.max(40, heartBpm);
    beat();
    heartTimer = setInterval(beat, interval);
  }

  function startHeart() {
    if (sfxMuted) return;
    scheduleHeart();
  }

  function stopHeart() {
    if (heartTimer) {
      clearInterval(heartTimer);
      heartTimer = null;
    }
  }

  function updateHeart(speedNorm, tension) {
    const bpm =
      cfg.heartBaseBpm +
      (cfg.heartMaxBpm - cfg.heartBaseBpm) * (0.65 * speedNorm + 0.35 * tension);
    const next = Math.round(bpm);
    if (Math.abs(next - heartBpm) >= 3) {
      heartBpm = next;
      if (heartTimer) scheduleHeart();
    }
    updateMusic(speedNorm, tension);
  }

  function playIdeal() {
    if (sfxMuted || !unlocked) return;
    tone(660, 0.07, "sine", 0.05);
    tone(880, 0.09, "triangle", 0.04, 0.05);
    tone(1175, 0.12, "sine", 0.03, 0.1);
  }

  function playGameOver() {
    if (!sfxMuted && unlocked) {
      stopHeart();
      const audio = ensureCtx();
      if (audio) {
        const t0 = audio.currentTime;
        const osc = audio.createOscillator();
        const g = audio.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, t0);
        osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.55);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.7);
        osc.connect(g);
        g.connect(audio.destination);
        osc.start(t0);
        osc.stop(t0 + 0.72);
        tone(440, 0.08, "square", 0.02, 0.75);
        tone(440, 0.08, "square", 0.015, 1.05);
      }
    } else {
      stopHeart();
    }
    fadeOutMusic();
  }

  return {
    unlock,
    setMuted,
    isMuted,
    setSfxMuted,
    isSfxMuted,
    setMusicMuted,
    isMusicMuted,
    startHeart,
    stopHeart,
    updateHeart,
    updateMusic,
    startMusic,
    fadeOutMusic,
    playIdeal,
    playGameOver,
  };
})();
