window.PulseGame = (() => {
  const cfg = window.PULSE_CONFIG;
  const storage = window.PulseStorage;
  const audio = window.PulseAudio;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });

  const ui = {
    hud: document.getElementById("hud"),
    score: document.getElementById("score"),
    best: document.getElementById("best"),
    startBest: document.getElementById("start-best"),
    tensionFill: document.getElementById("tension-fill"),
    musicBtn: document.getElementById("music-btn"),
    sfxBtn: document.getElementById("sfx-btn"),
    startMusicBtn: document.getElementById("start-music-btn"),
    startSfxBtn: document.getElementById("start-sfx-btn"),
    goMusicBtn: document.getElementById("go-music-btn"),
    goSfxBtn: document.getElementById("go-sfx-btn"),
    startScreen: document.getElementById("start-screen"),
    gameoverScreen: document.getElementById("gameover-screen"),
    finalScore: document.getElementById("final-score"),
    newRecord: document.getElementById("new-record"),
    comboToast: document.getElementById("combo-toast"),
    tutorial: document.getElementById("tutorial"),
    tutorialText: document.getElementById("tutorial-text"),
  };

  let W = 360;
  let H = 640;
  let dpr = 1;

  const state = {
    mode: "start", // start | playing | dying | gameover
    holding: false,
    radius: 1,
    targetRadius: 1,
    tension: 0,
    distancePx: 0,
    scoreMeters: 0,
    bonusMeters: 0,
    bestMeters: 0,
    speed: cfg.baseSpeed,
    elapsed: 0,
    scroll: 0,
    pulseY: 0.5,
    obstacles: [],
    particles: [],
    cells: [],
    combo: 0,
    comboTimer: 0,
    flash: 0,
    slowmo: 0,
    dieReason: null,
    newRecord: false,
    tutorialPhase: null, // hold | release | null
    tutorialHoldSeen: false,
    raf: 0,
    lastTs: 0,
  };

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rand(a, b) {
    return a + Math.random() * (b - a);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function resize() {
    const app = document.getElementById("app");
    const rect = app.getBoundingClientRect();
    W = Math.max(280, Math.floor(rect.width));
    H = Math.max(420, Math.floor(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function vesselMetrics() {
    const pad = H * cfg.vesselPaddingY;
    const top = pad;
    const bottom = H - pad;
    const height = bottom - top;
    const center = (top + bottom) * 0.5;
    return { top, bottom, height, center };
  }

  function wallOffset(xWorld, side) {
    const wave =
      Math.sin(xWorld * cfg.wallWaveFreq + side * 1.7) * cfg.wallWaveAmp +
      Math.sin(xWorld * cfg.wallWaveFreq * 0.37 + side) * cfg.wallWaveAmp * 0.45;
    return wave * H;
  }

  function openChannelAt(xWorld) {
    const v = vesselMetrics();
    let top = v.top + wallOffset(xWorld, 1) + H * cfg.wallThickness * 0.35;
    let bottom = v.bottom + wallOffset(xWorld, -1) - H * cfg.wallThickness * 0.35;

    for (const o of state.obstacles) {
      if (xWorld < o.x || xWorld > o.x + o.width) continue;
      if (o.kind === "narrow") {
        top = Math.max(top, o.gapTop);
        bottom = Math.min(bottom, o.gapBottom);
      } else if (o.kind === "series") {
        for (const seg of o.segments) {
          if (xWorld < o.x + seg.x || xWorld > o.x + seg.x + seg.w) continue;
          top = Math.max(top, seg.gapTop);
          bottom = Math.min(bottom, seg.gapBottom);
        }
      } else if (o.kind === "plaque_top" || o.kind === "double" || o.kind === "plaque_bottom") {
        for (const block of o.blocks) {
          if (block.side === "top") top = Math.max(top, block.y + block.h);
          if (block.side === "bottom") bottom = Math.min(bottom, block.y);
        }
      } else if (o.kind === "thrombus" && o.thrombus) {
        if (o.thrombus.fromTop) top = Math.max(top, o.gapTop);
        else bottom = Math.min(bottom, o.gapBottom);
      }
    }

    return { top, bottom, center: (top + bottom) * 0.5, height: Math.max(8, bottom - top) };
  }

  function difficulty(elapsed) {
    const t = elapsed;
    // Smooth speed curve without hard jumps
    let speedNorm = 0;
    if (t <= cfg.earlyEaseSeconds) {
      speedNorm = 0.08 * easeOutCubic(t / cfg.earlyEaseSeconds);
    } else if (t <= cfg.midEaseAt) {
      const u = (t - cfg.earlyEaseSeconds) / (cfg.midEaseAt - cfg.earlyEaseSeconds);
      speedNorm = lerp(0.08, 0.32, easeOutCubic(u));
    } else if (t <= cfg.hardEaseAt) {
      const u = (t - cfg.midEaseAt) / (cfg.hardEaseAt - cfg.midEaseAt);
      speedNorm = lerp(0.32, 0.62, easeOutCubic(u));
    } else {
      const u = clamp((t - cfg.hardEaseAt) / (cfg.speedEaseSeconds - cfg.hardEaseAt), 0, 1);
      speedNorm = lerp(0.62, 1, easeOutCubic(u));
    }

    const minutes = t / 60;
    const gapSeconds = Math.max(
      cfg.minGapSeconds,
      cfg.firstGapSeconds - minutes * cfg.gapShrinkPerMinute
    );
    const passage = Math.max(
      cfg.passageMin,
      cfg.passageStart - minutes * cfg.passageShrinkPerMinute
    );
    const speed = lerp(cfg.baseSpeed, cfg.maxSpeed, speedNorm);
    return { speed, speedNorm, gapSeconds, passage };
  }

  function pulseRadiusPx() {
    const v = vesselMetrics();
    return v.height * lerp(cfg.pulseMinRadius, cfg.pulseNormalRadius, state.radius);
  }

  function pulsePos() {
    return {
      x: W * cfg.pulseXRatio,
      y: state.pulseY * H,
      r: pulseRadiusPx(),
    };
  }

  function createParticles() {
    state.particles = [];
    for (let i = 0; i < cfg.particleCount; i++) {
      state.particles.push({
        x: Math.random() * W * 1.4,
        y: Math.random(),
        z: rand(0.2, 1),
        s: rand(0.8, 2.4),
        a: rand(0.15, 0.55),
      });
    }
  }

  function createCells() {
    state.cells = [];
    for (let i = 0; i < cfg.cellCount; i++) {
      state.cells.push({
        x: Math.random() * W * 2,
        y: rand(0.18, 0.82),
        s: rand(10, 22),
        rot: Math.random() * Math.PI * 2,
        spin: rand(-0.4, 0.4),
        a: rand(0.08, 0.22),
      });
    }
  }

  function makeObstacle(x, passage, complexity) {
    const v = vesselMetrics();
    const types = ["narrow", "plaque_top", "plaque_bottom", "thrombus"];
    if (complexity > 0.25) types.push("double");
    if (complexity > 0.45) types.push("series");
    if (complexity > 0.65) types.push("narrow", "double", "series");

    const kind = types[Math.floor(Math.random() * types.length)];
    const width = H * rand(0.16, 0.28);
    const gapH = v.height * passage;
    // Keep gap centered with jitter but always passable for min pulse
    const minNeeded = v.height * cfg.pulseMinRadius * 2 * 1.35;
    const safeGap = Math.max(gapH, minNeeded);
    const jitter = (v.height - safeGap) * 0.35;
    const gapCenter = v.center + rand(-jitter, jitter);
    const gapTop = gapCenter - safeGap * 0.5;
    const gapBottom = gapCenter + safeGap * 0.5;

    const base = {
      x,
      width,
      kind,
      scored: false,
      idealGiven: false,
      gapTop,
      gapBottom,
      blocks: [],
      thrombus: null,
      segments: [],
    };

    if (kind === "narrow") {
      return base;
    }

    if (kind === "plaque_top") {
      base.blocks.push({
        side: "top",
        x: 0,
        y: v.top,
        w: width,
        h: gapTop - v.top,
      });
      return base;
    }

    if (kind === "plaque_bottom") {
      base.blocks.push({
        side: "bottom",
        x: 0,
        y: gapBottom,
        w: width,
        h: v.bottom - gapBottom,
      });
      return base;
    }

    if (kind === "double") {
      base.blocks.push(
        { side: "top", x: 0, y: v.top, w: width, h: gapTop - v.top },
        { side: "bottom", x: 0, y: gapBottom, w: width, h: v.bottom - gapBottom }
      );
      return base;
    }

    if (kind === "thrombus") {
      // Wall-attached clot: protrudes into the channel; pass by shrinking.
      const r = Math.min(v.height * 0.11, (v.height - safeGap) * 0.55 + v.height * cfg.pulseMinRadius);
      const fromTop = Math.random() < 0.5;
      const protrude = Math.min(v.height * 0.38, v.height - safeGap * 0.92);
      const ty = fromTop ? v.top + protrude : v.bottom - protrude;
      base.thrombus = { x: width * 0.5, y: ty, r, fromTop };
      // Keep a passable corridor opposite the clot
      if (fromTop) {
        base.gapTop = Math.max(gapTop, ty + r * 0.55);
        base.gapBottom = v.bottom - H * cfg.wallThickness * 0.5;
      } else {
        base.gapTop = v.top + H * cfg.wallThickness * 0.5;
        base.gapBottom = Math.min(gapBottom, ty - r * 0.55);
      }
      if (base.gapBottom - base.gapTop < minNeeded) {
        base.kind = "narrow";
        base.thrombus = null;
        base.gapTop = gapTop;
        base.gapBottom = gapBottom;
      }
      return base;
    }

    if (kind === "series") {
      const n = complexity > 0.7 ? 3 : 2;
      let sx = 0;
      for (let i = 0; i < n; i++) {
        const w = width * rand(0.45, 0.7);
        const localPassage = safeGap * rand(0.92, 1.05);
        const c = gapCenter + rand(-H * 0.03, H * 0.03);
        const gt = c - localPassage * 0.5;
        const gb = c + localPassage * 0.5;
        base.segments.push({
          x: sx,
          w,
          gapTop: gt,
          gapBottom: gb,
          blocks: [
            { side: "top", x: sx, y: v.top, w, h: gt - v.top },
            { side: "bottom", x: sx, y: gb, w, h: v.bottom - gb },
          ],
        });
        sx += w + H * rand(0.08, 0.14);
      }
      base.width = sx;
      return base;
    }

    return base;
  }

  function spawnObstaclesIfNeeded() {
    const diff = difficulty(state.elapsed);
    const complexity = diff.speedNorm;
    let farthest = W * 0.6;
    for (const o of state.obstacles) {
      farthest = Math.max(farthest, o.x + o.width);
    }

    const ahead = W * rand(cfg.spawnAheadMin, cfg.spawnAheadMax);
    while (farthest < state.scroll + ahead) {
      const gapPx = diff.speed * diff.gapSeconds * rand(0.85, 1.15);
      const x = farthest + gapPx;
      const obs = makeObstacle(x, diff.passage, complexity);
      state.obstacles.push(obs);
      farthest = obs.x + obs.width;
    }
  }

  function resetRun() {
    state.mode = "playing";
    state.holding = false;
    state.radius = 1;
    state.targetRadius = 1;
    state.tension = 0;
    state.distancePx = 0;
    state.scoreMeters = 0;
    state.bonusMeters = 0;
    state.speed = cfg.baseSpeed;
    state.elapsed = 0;
    state.scroll = 0;
    state.pulseY = 0.5;
    state.obstacles = [];
    state.combo = 0;
    state.comboTimer = 0;
    state.flash = 0;
    state.slowmo = 0;
    state.dieReason = null;
    state.newRecord = false;
    state.lastTs = 0;

    createParticles();
    createCells();

    // Easy intro stretch with distant simple obstacles
    const v = vesselMetrics();
    const firstX = state.scroll + W * 2.1;
    state.obstacles.push({
      x: firstX,
      width: H * 0.2,
      kind: "plaque_top",
      scored: false,
      idealGiven: false,
      gapTop: v.center - v.height * 0.32,
      gapBottom: v.bottom - H * cfg.wallThickness,
      blocks: [
        {
          side: "top",
          x: 0,
          y: v.top,
          w: H * 0.2,
          h: v.center - v.height * 0.32 - v.top,
        },
      ],
      thrombus: null,
      segments: [],
    });
    state.obstacles.push({
      x: firstX + W * 1.15,
      width: H * 0.22,
      kind: "plaque_bottom",
      scored: false,
      idealGiven: false,
      gapTop: v.top + H * cfg.wallThickness,
      gapBottom: v.center + v.height * 0.32,
      blocks: [
        {
          side: "bottom",
          x: 0,
          y: v.center + v.height * 0.32,
          w: H * 0.22,
          h: v.bottom - (v.center + v.height * 0.32),
        },
      ],
      thrombus: null,
      segments: [],
    });

    if (!storage.isTutorialDone()) {
      state.tutorialPhase = "hold";
      state.tutorialHoldSeen = false;
      ui.tutorial.classList.remove("hidden");
      ui.tutorialText.textContent = "ЗАЖМИ";
    } else {
      state.tutorialPhase = null;
      ui.tutorial.classList.add("hidden");
    }

    ui.startScreen.classList.add("hidden");
    ui.gameoverScreen.classList.add("hidden");
    ui.hud.classList.remove("hidden");
    ui.comboToast.classList.add("hidden");
    ui.newRecord.classList.add("hidden");
    updateHud();

    // Heartbeat after unlock; BGM is started from startGame() on user click.
    audio.unlock().then(() => {
      if (!audio.isSfxMuted()) audio.startHeart();
    });
  }

  function updateHud() {
    ui.score.textContent = String(state.scoreMeters);
    ui.best.textContent = String(state.bestMeters);
    ui.startBest.textContent = String(state.bestMeters);
    ui.tensionFill.style.width = `${Math.round(state.tension * 100)}%`;
    ui.tensionFill.parentElement.setAttribute("aria-valuenow", String(Math.round(state.tension * 100)));
  }

  function showComboToast(mult) {
    ui.comboToast.textContent = mult > 1 ? `ИДЕАЛЬНЫЙ ПУЛЬС ×${mult}` : "ИДЕАЛЬНЫЙ ПУЛЬС";
    ui.comboToast.classList.remove("hidden", "show");
    void ui.comboToast.offsetWidth;
    ui.comboToast.classList.add("show");
    audio.playIdeal();
  }

  function setHolding(down) {
    if (state.mode !== "playing") return;
    state.holding = down;
    state.targetRadius = down ? 0 : 1;

    if (state.tutorialPhase === "hold" && down) {
      state.tutorialHoldSeen = true;
      state.tutorialPhase = "release";
      ui.tutorialText.textContent = "ОТПУСТИ";
    } else if (state.tutorialPhase === "release" && !down && state.tutorialHoldSeen) {
      state.tutorialPhase = null;
      ui.tutorial.classList.add("hidden");
      storage.setTutorialDone();
    }
  }

  function circleRectHit(cx, cy, cr, rx, ry, rw, rh) {
    const nx = clamp(cx, rx, rx + rw);
    const ny = clamp(cy, ry, ry + rh);
    const dx = cx - nx;
    const dy = cy - ny;
    return dx * dx + dy * dy < cr * cr;
  }

  function checkCollisions(p) {
    const hitR = p.r * cfg.collisionScale;
    const worldX = state.scroll + p.x;
    const channel = openChannelAt(worldX);

    if (p.y - hitR < channel.top || p.y + hitR > channel.bottom) {
      return "wall";
    }

    for (const o of state.obstacles) {
      const ox = o.x - state.scroll;
      if (ox + o.width < p.x - hitR * 2 || ox > p.x + hitR * 2) continue;

      if (o.kind === "thrombus" && o.thrombus) {
        const tx = ox + o.thrombus.x;
        const ty = o.thrombus.y;
        const dx = p.x - tx;
        const dy = p.y - ty;
        const rr = hitR + o.thrombus.r * 0.92;
        if (dx * dx + dy * dy < rr * rr) return "thrombus";
      }

      const blocks = o.kind === "series"
        ? o.segments.flatMap((s) => s.blocks)
        : o.blocks;

      for (const b of blocks) {
        const bx = ox + (b.x || 0);
        if (circleRectHit(p.x, p.y, hitR, bx, b.y, b.w, b.h)) {
          return "plaque";
        }
      }

      // Narrow: walls already enforce gap, but also check solid caps
      if (o.kind === "narrow") {
        const v = vesselMetrics();
        if (circleRectHit(p.x, p.y, hitR, ox, v.top, o.width, o.gapTop - v.top)) return "narrow";
        if (circleRectHit(p.x, p.y, hitR, ox, o.gapBottom, o.width, v.bottom - o.gapBottom)) return "narrow";
      }
    }

    return null;
  }

  function scoreObstacles(p) {
    const worldX = state.scroll + p.x;
    for (const o of state.obstacles) {
      if (o.scored) continue;
      if (worldX > o.x + o.width) {
        o.scored = true;

        // Ideal pulse: passed close without colliding
        let clearance = Infinity;
        const hitR = p.r * cfg.collisionScale;
        if (o.kind === "thrombus" && o.thrombus) {
          const dx = (o.x + o.thrombus.x) - worldX;
          const dy = o.thrombus.y - p.y;
          clearance = Math.sqrt(dx * dx + dy * dy) - (hitR + o.thrombus.r);
        } else {
          const gapTop = o.kind === "series" ? Math.max(...o.segments.map((s) => s.gapTop)) : o.gapTop;
          const gapBottom = o.kind === "series" ? Math.min(...o.segments.map((s) => s.gapBottom)) : o.gapBottom;
          const clearTop = (p.y - hitR) - gapTop;
          const clearBottom = gapBottom - (p.y + hitR);
          clearance = Math.min(clearTop, clearBottom);
        }

        const idealPx = H * cfg.idealClearance;
        if (clearance >= 0 && clearance <= idealPx) {
          state.combo += 1;
          state.comboTimer = cfg.comboTimeout;
          const mult = Math.min(state.combo, 9);
          state.bonusMeters += mult;
          showComboToast(mult);
        }
      }
    }
  }

  function beginDeath(reason) {
    if (state.mode !== "playing") return;
    state.mode = "dying";
    state.dieReason = reason;
    state.holding = false;
    state.flash = 1;
    state.slowmo = 1;
    audio.playGameOver();
  }

  function finishDeath() {
    state.mode = "gameover";
    const score = state.scoreMeters;
    state.newRecord = score > state.bestMeters;
    if (state.newRecord) {
      state.bestMeters = storage.setBest(score);
    }
    ui.finalScore.textContent = String(score);
    ui.newRecord.classList.toggle("hidden", !state.newRecord);
    ui.gameoverScreen.classList.remove("hidden");
    updateHud();
  }

  function update(dt) {
    if (state.mode === "dying") {
      state.flash = Math.max(0, state.flash - dt / cfg.flashDuration);
      state.slowmo = Math.max(0, state.slowmo - dt / cfg.slowmoDuration);
      const scale = lerp(1, cfg.slowmoFactor, state.slowmo);
      state.scroll += state.speed * dt * scale * 0.35;
      if (state.slowmo <= 0 && state.flash <= 0) finishDeath();
      return;
    }

    if (state.mode !== "playing") return;

    const diff = difficulty(state.elapsed);
    state.speed = diff.speed;
    state.elapsed += dt;
    state.scroll += state.speed * dt;
    state.distancePx += state.speed * dt;
    state.scoreMeters = Math.floor(state.distancePx * cfg.metersPerPixel) + state.bonusMeters;

    // Pulse size
    const rate = state.holding ? cfg.pulseShrinkSpeed : cfg.pulseExpandSpeed;
    state.radius = lerp(state.radius, state.targetRadius, 1 - Math.exp(-rate * dt));

    // Tension
    if (state.holding) {
      state.tension = Math.min(1, state.tension + cfg.tensionRiseRate * dt);
      if (state.tension >= 1 - 1e-4) {
        // grace while already at max
        state.tension = Math.min(1, state.tension + dt * 0.01);
        if (state.tension >= 1) {
          // accumulate overkill
          state._overTension = (state._overTension || 0) + dt;
          if (state._overTension >= cfg.tensionKillGrace) {
            beginDeath("tension");
            return;
          }
        }
      }
    } else {
      state._overTension = 0;
      state.tension = Math.max(0, state.tension - cfg.tensionFallRate * dt);
    }

    // Soft auto-centering toward open channel for fairness/feel (very subtle)
    const p = pulsePos();
    const channel = openChannelAt(state.scroll + p.x + H * 0.15);
    const desiredY = channel.center / H;
    state.pulseY = lerp(state.pulseY, desiredY, 1 - Math.exp(-1.8 * dt));
    state.pulseY = clamp(state.pulseY, 0.18, 0.82);

    spawnObstaclesIfNeeded();

    // Cull old obstacles
    state.obstacles = state.obstacles.filter((o) => o.x + o.width > state.scroll - W * 0.3);

    const p2 = pulsePos();
    const hit = checkCollisions(p2);
    if (hit) {
      beginDeath(hit);
      return;
    }
    scoreObstacles(p2);

    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 0;
    }

    // Particles
    for (const pt of state.particles) {
      pt.x -= state.speed * dt * (0.25 + pt.z * 0.9);
      if (pt.x < -10) {
        pt.x = W + rand(0, 80);
        pt.y = Math.random();
      }
    }
    for (const c of state.cells) {
      c.x -= state.speed * dt * 0.35;
      c.rot += c.spin * dt;
      if (c.x < -40) {
        c.x = W + rand(20, 120);
        c.y = rand(0.18, 0.82);
      }
    }

    audio.updateHeart(diff.speedNorm, state.tension);
    updateHud();
  }

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#2a0710");
    g.addColorStop(0.45, "#4a0d1c");
    g.addColorStop(1, "#1a040a");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Depth vignette
    const vg = ctx.createRadialGradient(W * 0.35, H * 0.5, H * 0.1, W * 0.4, H * 0.5, H * 0.75);
    vg.addColorStop(0, "rgba(90, 15, 30, 0.15)");
    vg.addColorStop(1, "rgba(0, 0, 0, 0.55)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }

  function drawCells() {
    for (const c of state.cells) {
      const y = c.y * H;
      ctx.save();
      ctx.translate(c.x, y);
      ctx.rotate(c.rot);
      ctx.globalAlpha = c.a;
      ctx.fillStyle = "#b81f3a";
      ctx.beginPath();
      ctx.ellipse(0, 0, c.s, c.s * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 120, 140, 0.35)";
      ctx.beginPath();
      ctx.ellipse(-c.s * 0.15, -c.s * 0.1, c.s * 0.35, c.s * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawParticles(boost) {
    for (const pt of state.particles) {
      const y = pt.y * H;
      const len = (2 + pt.z * 10) * (1 + boost * 1.5);
      ctx.strokeStyle = `rgba(255, 170, 190, ${pt.a * (0.5 + boost)})`;
      ctx.lineWidth = pt.s * (0.4 + pt.z * 0.5);
      ctx.beginPath();
      ctx.moveTo(pt.x, y);
      ctx.lineTo(pt.x + len, y);
      ctx.stroke();
    }
  }

  function drawVesselWalls() {
    const v = vesselMetrics();
    const steps = 28;
    const topPts = [];
    const botPts = [];
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * W;
      const worldX = state.scroll + x;
      topPts.push([x, v.top + wallOffset(worldX, 1)]);
      botPts.push([x, v.bottom + wallOffset(worldX, -1)]);
    }

    // Outer tissue
    ctx.fillStyle = "#3d0a14";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (const p of topPts) ctx.lineTo(p[0], p[1]);
    ctx.lineTo(W, 0);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, H);
    for (const p of botPts) ctx.lineTo(p[0], p[1]);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Inner wall glow
    ctx.strokeStyle = "rgba(255, 90, 120, 0.35)";
    ctx.lineWidth = H * cfg.wallThickness;
    ctx.lineJoin = "round";
    ctx.beginPath();
    topPts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
    ctx.beginPath();
    botPts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 180, 200, 0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    topPts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
    ctx.beginPath();
    botPts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  }

  function drawBlock(x, y, w, h, hueShift = 0) {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, `rgba(${160 + hueShift}, 40, 70, 0.95)`);
    g.addColorStop(0.5, `rgba(${110 + hueShift}, 20, 45, 0.98)`);
    g.addColorStop(1, `rgba(${80 + hueShift}, 10, 30, 0.95)`);
    ctx.fillStyle = g;
    const r = Math.min(14, w * 0.2, h * 0.25);
    roundRect(x, y, w, h, r);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 140, 160, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawObstacles() {
    const v = vesselMetrics();
    for (const o of state.obstacles) {
      const ox = o.x - state.scroll;
      if (ox > W + 40 || ox + o.width < -40) continue;

      if (o.kind === "narrow") {
        drawBlock(ox, v.top, o.width, o.gapTop - v.top, 10);
        drawBlock(ox, o.gapBottom, o.width, v.bottom - o.gapBottom, 10);
      } else if (o.kind === "series") {
        for (const s of o.segments) {
          for (const b of s.blocks) {
            drawBlock(ox + b.x, b.y, b.w, b.h, 20);
          }
        }
      } else if (o.thrombus) {
        const tx = ox + o.thrombus.x;
        const ty = o.thrombus.y;
        const r = o.thrombus.r;
        const g = ctx.createRadialGradient(tx - r * 0.3, ty - r * 0.3, r * 0.1, tx, ty, r);
        g.addColorStop(0, "#e86a7a");
        g.addColorStop(0.55, "#9b2038");
        g.addColorStop(1, "#4a0a16");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 160, 180, 0.3)";
        ctx.stroke();
      } else {
        for (const b of o.blocks) {
          drawBlock(ox + (b.x || 0), b.y, b.w, b.h, 0);
        }
      }
    }
  }

  function drawPulse() {
    const p = pulsePos();
    const shrink = 1 - state.radius;
    const glow = 18 + shrink * 28;
    const core = p.r;

    // Outer glow
    const g = ctx.createRadialGradient(p.x, p.y, core * 0.15, p.x, p.y, core + glow);
    g.addColorStop(0, `rgba(255, 240, 245, ${0.95})`);
    g.addColorStop(0.25, `rgba(255, 120, 150, ${0.75 + shrink * 0.2})`);
    g.addColorStop(0.55, `rgba(255, 40, 90, ${0.35 + shrink * 0.25})`);
    g.addColorStop(1, "rgba(255, 0, 60, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, core + glow, 0, Math.PI * 2);
    ctx.fill();

    // Core
    const cg = ctx.createRadialGradient(p.x - core * 0.25, p.y - core * 0.25, core * 0.05, p.x, p.y, core);
    cg.addColorStop(0, "#ffffff");
    cg.addColorStop(0.35, shrink > 0.4 ? "#ffe0ea" : "#ff9bb0");
    cg.addColorStop(1, shrink > 0.4 ? "#ff3d6e" : "#ff6b8a");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(p.x, p.y, core, 0, Math.PI * 2);
    ctx.fill();

    // Ring
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.35 + shrink * 0.4})`;
    ctx.lineWidth = 2 + shrink * 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, core * 0.92, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawFlash() {
    if (state.flash <= 0) return;
    ctx.fillStyle = `rgba(255, 220, 230, ${state.flash * 0.55})`;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = `rgba(120, 0, 30, ${state.flash * 0.25})`;
    ctx.fillRect(0, 0, W, H);
  }

  function render() {
    const diff = difficulty(state.elapsed);
    drawBackground();
    drawCells();
    drawParticles(diff.speedNorm);
    drawVesselWalls();
    drawObstacles();
    if (state.mode === "playing" || state.mode === "dying" || state.mode === "gameover") {
      drawPulse();
    } else {
      // Idle pulse on start screen
      state.radius = 0.85 + Math.sin(performance.now() / 450) * 0.15;
      state.pulseY = 0.5;
      drawPulse();
    }
    drawFlash();
  }

  function frame(ts) {
    if (!state.lastTs) state.lastTs = ts;
    let dt = (ts - state.lastTs) / 1000;
    state.lastTs = ts;
    dt = Math.min(0.033, dt);

    if (state.mode === "start") {
      state.scroll += 40 * dt;
      // gentle ambient motion
    } else {
      update(dt);
    }
    render();
    state.raf = requestAnimationFrame(frame);
  }

  function syncAudioUi() {
    const musicOff = audio.isMusicMuted();
    const sfxOff = audio.isSfxMuted();

    if (ui.musicBtn) {
      ui.musicBtn.textContent = musicOff ? "🎵" : "🎵";
      ui.musicBtn.classList.toggle("off", musicOff);
      ui.musicBtn.style.opacity = musicOff ? "0.45" : "1";
      ui.musicBtn.setAttribute("aria-label", musicOff ? "Включить музыку" : "Выключить музыку");
      ui.musicBtn.title = musicOff ? "Музыка ВЫКЛ" : "Музыка ВКЛ";
    }
    if (ui.sfxBtn) {
      ui.sfxBtn.textContent = sfxOff ? "🔇" : "🔊";
      ui.sfxBtn.style.opacity = sfxOff ? "0.45" : "1";
      ui.sfxBtn.setAttribute("aria-label", sfxOff ? "Включить звуки" : "Выключить звуки");
      ui.sfxBtn.title = sfxOff ? "Звуки ВЫКЛ" : "Звуки ВКЛ";
    }

    const labelMusic = musicOff ? "🎵 Музыка ВЫКЛ" : "🎵 Музыка ВКЛ";
    const labelSfx = sfxOff ? "🔊 Звуки ВЫКЛ" : "🔊 Звуки ВКЛ";
    [ui.startMusicBtn, ui.goMusicBtn].forEach((btn) => {
      if (!btn) return;
      btn.textContent = labelMusic;
      btn.classList.toggle("off", musicOff);
    });
    [ui.startSfxBtn, ui.goSfxBtn].forEach((btn) => {
      if (!btn) return;
      btn.textContent = labelSfx;
      btn.classList.toggle("off", sfxOff);
    });
  }

  function toggleMusic() {
    const next = !audio.isMusicMuted();
    audio.setMusicMuted(next);
    storage.setMusicMuted(next);
    syncAudioUi();
    if (!next) {
      audio.unlock().then(() => {
        if (state.mode === "playing") audio.startMusic();
      });
    }
  }

  function toggleSfx() {
    const next = !audio.isSfxMuted();
    audio.setSfxMuted(next);
    storage.setSfxMuted(next);
    syncAudioUi();
    if (!next) {
      audio.unlock().then(() => {
        if (state.mode === "playing") audio.startHeart();
      });
    }
  }

  function bindInput() {
    const down = (e) => {
      if (e.target && e.target.closest && e.target.closest("button")) return;
      if (e.cancelable) e.preventDefault();
      setHolding(true);
    };
    const up = (e) => {
      if (e.target && e.target.closest && e.target.closest("button")) return;
      if (e.cancelable) e.preventDefault();
      setHolding(false);
    };

    canvas.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up);
    canvas.addEventListener("touchstart", down, { passive: false });
    window.addEventListener("touchend", up, { passive: false });
    window.addEventListener("touchcancel", up, { passive: false });

    window.addEventListener("keydown", (e) => {
      if (e.code === "Space") {
        e.preventDefault();
        if (state.mode === "start") {
          startGame();
          return;
        }
        if (state.mode === "gameover") {
          startGame();
          return;
        }
        if (!e.repeat) setHolding(true);
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        e.preventDefault();
        setHolding(false);
      }
    });

    // Prevent page scroll / zoom gestures
    document.addEventListener(
      "touchmove",
      (e) => {
        if (e.cancelable) e.preventDefault();
      },
      { passive: false }
    );
    document.addEventListener("gesturestart", (e) => e.preventDefault());
  }

  function startGame() {
    // Start music inside the user-gesture stack so autoplay policy allows play().
    audio.unlock();
    audio.startMusic();
    audio.unlock().then(() => {
      if (!audio.isSfxMuted() && state.mode === "playing") audio.startHeart();
    });
    resetRun();
  }

  function bindAudioButtons() {
    const pairs = [
      [ui.musicBtn, toggleMusic],
      [ui.sfxBtn, toggleSfx],
      [ui.startMusicBtn, toggleMusic],
      [ui.startSfxBtn, toggleSfx],
      [ui.goMusicBtn, toggleMusic],
      [ui.goSfxBtn, toggleSfx],
    ];
    for (const [btn, fn] of pairs) {
      if (!btn) continue;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        audio.unlock();
        fn();
      });
    }
  }

  function init() {
    state.bestMeters = storage.getBest();
    audio.setSfxMuted(storage.isSfxMuted());
    audio.setMusicMuted(storage.isMusicMuted());
    syncAudioUi();
    updateHud();

    bindAudioButtons();
    document.getElementById("start-btn").addEventListener("click", () => startGame());
    document.getElementById("retry-btn").addEventListener("click", () => startGame());

    bindInput();
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", () => setTimeout(resize, 80));

    createParticles();
    createCells();
    state.mode = "start";
    state.raf = requestAnimationFrame(frame);
  }

  return { init, startGame };
})();
