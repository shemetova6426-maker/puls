window.PulseStorage = (() => {
  const KEYS = {
    best: "pulse_best_meters",
    sfxMuted: "pulse_sfx_muted",
    musicMuted: "pulse_music_muted",
    mutedLegacy: "pulse_muted",
    tutorial: "pulse_tutorial_done",
  };

  function readNumber(key, fallback = 0) {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) ? v : fallback;
  }

  function readBool(key, fallback = false) {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1" || raw === "true";
  }

  function migrateSfxMute() {
    if (localStorage.getItem(KEYS.sfxMuted) !== null) {
      return readBool(KEYS.sfxMuted, false);
    }
    // Legacy single mute → sounds
    if (localStorage.getItem(KEYS.mutedLegacy) !== null) {
      return readBool(KEYS.mutedLegacy, false);
    }
    return false;
  }

  return {
    getBest() {
      return Math.max(0, Math.floor(readNumber(KEYS.best, 0)));
    },
    setBest(meters) {
      const value = Math.max(0, Math.floor(meters));
      localStorage.setItem(KEYS.best, String(value));
      return value;
    },
    isSfxMuted() {
      return migrateSfxMute();
    },
    setSfxMuted(muted) {
      localStorage.setItem(KEYS.sfxMuted, muted ? "1" : "0");
    },
    isMusicMuted() {
      return readBool(KEYS.musicMuted, false);
    },
    setMusicMuted(muted) {
      localStorage.setItem(KEYS.musicMuted, muted ? "1" : "0");
    },
    // Back-compat aliases
    isMuted() {
      return this.isSfxMuted();
    },
    setMuted(muted) {
      this.setSfxMuted(muted);
    },
    isTutorialDone() {
      return readBool(KEYS.tutorial, false);
    },
    setTutorialDone() {
      localStorage.setItem(KEYS.tutorial, "1");
    },
  };
})();
