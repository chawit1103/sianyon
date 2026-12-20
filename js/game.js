// Main Game Engine for "เซียนโยน — ขี้เกียจเดินไปทิ้ง"
// Rendering: PixiJS v8 (WebGL/WebGPU) with hand-drawn art baked into textures.
// Falls back to plain Canvas2D if Pixi/WebGL is unavailable (or with ?renderer=canvas).
(async () => {
  const WORLD_W = 1200;
  const WORLD_H = 650;
  const GROUND_Y = 555;
  const PROGRESS_KEY = 'zian_yon_progress_v2';
  const UNLOCK_ALL = /[?&]unlock=1/.test(location.search);

  let canvas = document.getElementById('gameCanvas');
  let ctx = null;
  let PX = null; // Pixi renderer state (null = Canvas2D fallback)
  let bakingStatic = false; // true while baking the static background into a texture

  if (window.PIXI && !/[?&]renderer=canvas/.test(location.search)) {
    try {
      const app = new PIXI.Application();
      await app.init({
        resizeTo: canvas.parentElement,
        backgroundColor: 0x1b1d24,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
        autoStart: false,
        preference: 'webgl',
      });
      app.ticker.stop();
      const pc = app.canvas;
      pc.id = 'gameCanvas';
      canvas.replaceWith(pc);
      canvas = pc;
      PX = { app };
    } catch (e) {
      console.warn('[เซียนโยน] PixiJS init failed, using Canvas2D fallback', e);
      PX = null;
    }
  }
  const mainCtx = PX ? null : canvas.getContext('2d');
  ctx = mainCtx;
  document.body.classList.toggle('renderer-pixi', !!PX);

  // DOM refs
  const angleSlider = document.getElementById('angleSlider');
  const powerSlider = document.getElementById('powerSlider');
  const angleVal = document.getElementById('angleVal');
  const powerVal = document.getElementById('powerVal');
  const btnGo = document.getElementById('btnGo');
  const levelBadge = document.getElementById('levelBadge');
  const levelTitle = document.getElementById('levelTitle');
  const energyLabel = document.getElementById('energyLabel');
  const energyFill = document.getElementById('energyFill');
  const energyText = document.getElementById('energyText');
  const projIcon = document.getElementById('projIcon');
  const projName = document.getElementById('projName');
  const hintChip = document.getElementById('hintChip');
  const toastBanner = document.getElementById('toastBanner');
  const titleOverlay = document.getElementById('titleOverlay');
  const levelsModal = document.getElementById('levelsModal');
  const levelsGrid = document.getElementById('levelsGrid');
  const resultModal = document.getElementById('resultModal');

  // Progress (stars per level id)
  let progress = loadProgress();
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch (_) { return {}; }
  }
  function saveProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch (_) {}
  }
  // A level opens when the previous main level (or its unlockAfter level) has at least 1 star
  function isUnlocked(i) {
    if (UNLOCK_ALL || i === 0) return true;
    const lv = LEVELS[i];
    if (lv.unlockAfter) return (progress[lv.unlockAfter] || 0) > 0;
    for (let k = i - 1; k >= 0; k--) {
      if (!LEVELS[k].unlockAfter) return (progress[LEVELS[k].id] || 0) > 0;
    }
    return true;
  }
  function firstUnfinishedIdx() {
    for (let i = 0; i < LEVELS.length; i++) {
      if (isUnlocked(i) && !progress[LEVELS[i].id] && !LEVELS[i].unlockAfter) return i;
    }
    return 0;
  }
  function nextMainIdx(i) {
    for (let k = i + 1; k < LEVELS.length; k++) if (!LEVELS[k].unlockAfter) return k;
    return -1;
  }

  // Transform state (world -> canvas css px)
  let viewScale = 1, viewOffsetX = 0, viewOffsetY = 0, hudTopWorld = 0;

  // Game state
  let currentLevelIdx = 0;
  let level = LEVELS[0];
  let time = 0;
  let angleDeg = 42;
  let powerPct = 64;
  let showLongAim = false;
  let playingStarted = false;
  let phase = 'aim'; // 'aim' | 'flying' | 'streaming' | 'scold' | 'ended'
  let energyLeft = 4;
  let throwsUsed = 0;
  let coinsCollected = 0;
  let nearMissAwarded = false;
  let playerEmotion = 'normal';
  let momEmotion = 'normal';
  let slowMoTimer = 0;
  let shakeMag = 0;
  let toastTimer = 0;

  // Entities
  let projectile = null;
  let ghostTrail = [];
  let currentTrail = [];
  let coins = [];
  let particles = [];
  let confetti = [];
  let windLeaves = [];
  let streamParticles = [];
  let streamHits = 0;
  let streamTimer = 0;
  let targetX = 900;
  let targetDir = 1;
  let sleeperAwake = false;
  // Undress-then-throw sequence levels
  let seqIdx = 0, seqLanded = 0;
  let outfit = null; // {shirt, pants, socks, undies, towel}
  let undress = null; // {item, t, dur}
  let floorPile = []; // clothes that missed
  let basketPile = []; // clothes that landed
  // Pee levels
  let messCount = 0, puddles = [], walkerState = null, streamEnded = false, zipped = false, walkerHitToast = 0;
  let tutorialSeen = false;
  let releaseKick = 0; // player squash after release
  let throwPoseT = 0, shockPoseT = 0, catSwipeT = 0, heroRunT = 0;
  // art pack v3 mechanics state
  let levelLoadTime = 0, liftFrame = 'open', ghostSide = 0, tunnelDark = 0, turbState = 'calm', turbT = 0, hiccupT = 0, hiccupKick = 0, walkerGrab = 0;
  let closeCallT = 0; // camera focus timer

  // Obstacles runtime
  let currentWindX = 0;
  let fanAngle = -90;
  let catState = { y: 515, jumping: false, alertTimer: 0, swatted: false, lastPhase: 0 };
  let birdState = { x: -80, y: 240, dir: 1, hit: false, poopY: null, poopX: 0 };
  let momState = { x: 1320, state: 'hidden', timer: 0, slipper: null, lastStepTime: 0, caught: false };

  // Drag aiming
  let isDragging = false;

  // Character Studio
  const studio = CharacterStudio.initStudioUI(() => {
    showToast('บันทึกหน้าตัวละครแล้ว! 😎', 'good', 1.6);
  });

  // Resize canvas with DPR
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    if (PX) {
      PX.app.renderer.resize(Math.max(1, rect.width), Math.max(1, rect.height));
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    const sx = rect.width / WORLD_W;
    const sy = rect.height / WORLD_H;
    viewScale = Math.min(sx, sy);
    viewOffsetX = (rect.width - WORLD_W * viewScale) / 2;
    viewOffsetY = (rect.height - WORLD_H * viewScale) / 2;
    // on phones the top bar floats over the stage: world-8 gauges start below it
    const hdr = document.querySelector('.hud-top');
    if (hdr) {
      const hb = hdr.getBoundingClientRect();
      hudTopWorld = Math.max(0, (hb.bottom - rect.top - viewOffsetY) / viewScale);
    }
  }
  // iPhone: after rotating, 'resize' can fire before the new layout exists, leaving the stage at the
  // old (portrait) size. Watch the stage box itself and re-measure a few times after rotation.
  let resizeQueued = false;
  function queueResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; resizeCanvas(); });
  }
  window.addEventListener('resize', queueResize);
  window.addEventListener('orientationchange', () => { for (const t of [50, 250, 600, 1200]) setTimeout(resizeCanvas, t); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', queueResize);
  if (window.ResizeObserver) new ResizeObserver(queueResize).observe(canvas.parentElement);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(resizeCanvas, 100); });
  resizeCanvas();

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - viewOffsetX) / viewScale,
      y: (clientY - rect.top - viewOffsetY) / viewScale,
    };
  }

  function showToast(text, kind = '', dur = 1.8) {
    toastBanner.textContent = text;
    toastBanner.className = 'toast-banner' + (kind ? ' ' + kind : '');
    toastTimer = dur;
  }

  function playerBaseY() { return level.playerGround || GROUND_Y; }
  // Item picture (art pack) or emoji fallback, centered at the current origin. Returns true if art was used.
  function drawItemIcon(g, type, size, halo = false) {
    const id = Art.ITEMS[type];
    const im = id ? Art.get(id) : null;
    if (im) {
      const k = size / Math.max(im.naturalWidth, im.naturalHeight);
      g.drawImage(im, -im.naturalWidth * k / 2, -im.naturalHeight * k / 2, im.naturalWidth * k, im.naturalHeight * k);
      return true;
    }
    const pType = PROJECTILE_TYPES[type] || {};
    if (halo) {
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.beginPath(); g.arc(0, 0, size * 0.5 + 4, 0, Math.PI * 2); g.fill();
    }
    g.font = `${Math.round(size * 0.86)}px serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(pType.icon || '', 0, 2);
    return false;
  }
  function curProjType() {
    if (specialArmed && level.special) return level.special.item;
    return level.sequence ? level.sequence[Math.min(seqIdx, level.sequence.length - 1)] : level.projectile;
  }
  function momDisplayName() {
    return (level.mom && level.mom.name) || CharacterStudio.get('mom').name;
  }
  function getHandPos() {
    if (level.mode === 'stream') return { x: level.playerX + 22, y: playerBaseY() - 62 };
    return { x: level.playerX + 28, y: playerBaseY() - 102 };
  }

  function loadLevel(idx, keepGhost = false) {
    currentLevelIdx = Math.max(0, Math.min(LEVELS.length - 1, idx));
    level = LEVELS[currentLevelIdx];
    phase = 'aim';
    energyLeft = level.energy;
    throwsUsed = 0;
    coinsCollected = 0;
    nearMissAwarded = false;
    playerEmotion = 'normal';
    momEmotion = 'normal';
    slowMoTimer = 0;
    shakeMag = 0;

    angleDeg = level.defaultAngle;
    powerPct = level.defaultPower;
    angleSlider.value = angleDeg;
    powerSlider.value = powerPct;
    syncSliderLabels();

    projectile = null;
    if (!keepGhost) ghostTrail = [];
    currentTrail = [];
    streamParticles = [];
    streamHits = 0;
    streamTimer = 0;
    particles = [];
    confetti = [];

    targetX = level.target.x;
    sleeperAwake = false;
    seqIdx = 0; seqLanded = 0; floorPile = []; basketPile = []; undress = null;
    outfit = level.sequence && !level.noUndress ? {
      shirt: level.sequence.includes('shirt'),
      pants: level.sequence.includes('pants'),
      socks: Math.max(level.sequence.filter(x => x === 'sock').length, level.sequence.includes('shirt') ? 2 : 0),
      undies: level.sequence.includes('undies') || level.sequence.includes('pants'),
      towel: false,
    } : null;
    messCount = 0; puddles = []; streamEnded = false; zipped = false; walkerHitToast = 0;
    walkerState = level.walker ? { x: level.walker.minX, dir: 1 } : null;
    targetDir = 1;
    // art pack v3 level mechanics
    if (level.target._w0 == null) level.target._w0 = level.target.w;
    level.target.w = level.target._w0;
    if (level.target.slots) { targetX = level.target.slots[0]; level.target.filled = []; }
    liftFrame = 'open'; ghostSide = 0; tunnelDark = 0; turbState = 'calm'; turbT = 0; hiccupT = 0; hiccupKick = 0;
    walkerGrab = 0;
    levelLoadTime = time;
    initGhosts();
    initFart();
    initCity();
    coins = (level.coins || []).map(c => ({ x: c.x, y: c.y, taken: false }));

    // Reset obstacles
    catState = { y: level.cat ? level.cat.baseY : GROUND_Y - 40, jumping: false, swatted: false, warned: false };
    birdState = { x: -70, y: level.bird ? level.bird.y : 220, dir: 1, hit: false, poopY: null, poopX: 0 };
    momState = { x: WORLD_W + 110, state: 'hidden', timer: 0, slipper: null, lastStepTime: 0, caught: false };

    // Init wind leaves
    windLeaves = Array.from({ length: 12 }, () => ({
      x: Math.random() * WORLD_W,
      y: 70 + Math.random() * (GROUND_Y - 140),
      size: 6 + Math.random() * 6,
      speedMul: 0.7 + Math.random() * 0.7,
      rot: Math.random() * Math.PI * 2,
    }));

    // Update UI
    const w = (typeof WORLDS !== 'undefined' && WORLDS.find(x => x.id === level.world)) || null;
    levelBadge.textContent = `ด่าน ${currentLevelIdx + 1} / ${LEVELS.length}`;
    const wi = document.getElementById('worldIco');
    if (wi) wi.src = WORLD_ICONS[level.world] || WORLD_ICONS[1];
    levelTitle.textContent = level.title;
    const pType = PROJECTILE_TYPES[curProjType()];
    setItemIcon(projIcon, curProjType());
    projName.textContent = pType.name;
    hintChip.textContent = level.hint;
    canvas.style.cursor = level.mode === 'stream' ? 'crosshair' : level.mode === 'fart' ? 'grab' : '';
    btnGo.textContent = 'GO';
    btnGo.classList.remove('stop');
    btnGo.disabled = false;
    resultModal.classList.add('hidden');
    updateEnergyUI();
    updateProjChip();
    Art.loadMany(Art.levelIds(level));
    const nxt = LEVELS[currentLevelIdx + 1];
    if (nxt) setTimeout(() => Art.loadMany(Art.levelIds(nxt)), 1500);
    if (level.sequence) startUndress();
    if (playingStarted) {
      showToast('💡 ' + level.hint, '', 3.4);
      SoundFX.startMusic(songForLevel(level));
    }
    closeCallT = 0;
    if (PX) pixiOnLevelLoad();
  }

  const WORLD_ICONS = {
    1: 'assets/Art/web/ui-home.png', 2: 'assets/Art/web/ui-storm.png',
    3: 'assets/Art/web/ui-scooter.png', 4: 'assets/Art/web/ui-bonus.png',
    5: 'assets/Art/web/ui-world-office.png', 6: 'assets/Art/web/ui-world-travel.png',
    7: 'assets/Art/web/ui-world-chaos.png', 8: 'assets/Art/web/ui-world-pee2.png',
    9: 'assets/Art/web/ui-world-ghost.png', 10: 'assets/Art/web/ui-world-silent.png',
    11: 'assets/Art/web/ui-world-city.png',
  };
  const STAR_IMG = '<img class="star-ico" src="assets/Art/web/ui-star.png" alt="★" />';
  const EMPTY_IMG = '<img class="star-ico" src="assets/Art/web/ui-empty.png" alt="☆" />';
  function starsHtml(n) { return STAR_IMG.repeat(n) + EMPTY_IMG.repeat(3 - n); }

  function songForLevel(lv) {
    return { 1: 'home', 2: 'chaos', 3: 'outside', 4: 'bonus', 5: 'home', 6: 'outside', 7: 'chaos', 8: 'bonus', 9: 'bonus', 10: 'home', 11: 'outside' }[lv.world] || 'home';
  }

  function syncSliderLabels() {
    angleVal.textContent = `${Math.round(angleDeg)}°`;
    powerVal.textContent = `${Math.round(powerPct)}%`;
  }

  function updateEnergyUI() {
    if (level.mode === 'fart' && F) {
      const q = level.fart.quota;
      energyLabel.textContent = 'ส่งกลิ่นออก';
      energyFill.style.width = `${Math.min(100, (F.exported / q) * 100)}%`;
      energyText.textContent = level.fart.burp ? `${F.exported}/${q} • เรอ ${F.burps}/${level.fart.burp.quota}` : `${F.exported}/${q}`;
      return;
    }
    if (level.mode === 'stream') {
      energyLabel.textContent = 'กระเพาะปัสสาวะ';
      const pct = Math.max(0, Math.min(100, energyLeft));
      energyFill.style.width = `${pct}%`;
      energyText.textContent = `${Math.round(pct)}%`;
    } else {
      energyLabel.textContent = level.sequence ? 'เสื้อผ้าในมือ' : 'พลังขี้เกียจ';
      const pct = (energyLeft / level.energy) * 100;
      energyFill.style.width = `${Math.max(0, pct)}%`;
      energyText.textContent = `${energyLeft}/${level.energy}`;
    }
  }

  // Drunk: the aim drifts by itself (stream levels)
  function drunkAngleOffset() {
    const d = level.drunk;
    if (!d) return 0;
    return d.amp * (Math.sin(time * d.speed * 2.1) * 0.7 + Math.sin(time * d.speed * 3.3 + 1.3) * 0.3);
  }
  // Art pack v3 per-level mechanics: lift doors, double vision, tunnel, turbulence, hiccups
  function updateV3Mechanics(dt) {
    const t = level.target;
    if (t.cycle) {
      const c = t.cycle, k = time % c.period;
      liftFrame = k < c.open ? 'open' : k < c.open + c.half ? 'half' : 'closed';
      t.w = liftFrame === 'open' ? t._w0 : liftFrame === 'half' ? t._w0 * 0.38 : 0;
    }
    if (t.ghost && phase !== 'ended') {
      const side = Math.floor(time / t.ghost.swap) % 2;
      if (side !== ghostSide) {
        ghostSide = side;
        if (playingStarted && phase !== 'ended') showToast('😵‍💫 ตาลาย! โถสลับที่', '', 1.0);
      }
      targetX = ghostSide ? t.ghost.x : t.x;
    }
    if (level.tunnel) {
      const k = time % level.tunnel.period;
      const want = k > level.tunnel.period - level.tunnel.dark ? 1 : 0;
      tunnelDark += (want - tunnelDark) * Math.min(1, dt * 5);
    }
    if (level.turbulence) {
      const tb = level.turbulence, k = time % tb.period;
      const prev = turbState;
      turbState = k < tb.period - tb.warn - tb.dur ? 'calm' : k < tb.period - tb.dur ? 'warn' : 'shake';
      if (turbState !== prev && playingStarted && phase !== 'ended') {
        if (turbState === 'warn') { showToast('🔔 ไฟรัดเข็มขัดติด! หยุดฉี่ก่อน', 'danger', 1.1); SoundFX.rim(); }
        if (turbState === 'shake') SoundFX.thud();
      }
      if (turbState === 'shake') {
        shakeMag = Math.max(shakeMag, 9);
        for (const sp of streamParticles) {
          sp.vx += (Math.random() - 0.5) * tb.kick * dt * 6;
          sp.vy += (Math.random() - 0.5) * tb.kick * dt * 6;
        }
      }
    }
    if (level.hiccup) {
      hiccupT += dt;
      if (hiccupKick > 0) hiccupKick -= dt;
      if (hiccupT >= level.hiccup.period) {
        hiccupT = 0; hiccupKick = 0.55;
        if (playingStarted && phase !== 'ended') {
          SoundFX.bounce();
          for (const sp of streamParticles) if (sp.life > 2.6) { sp.vy -= 260; sp.vx += 120; }
        }
      }
    }
    if (walkerGrab > 0) walkerGrab -= dt;
  }

  function launchVelocity() {
    const pType = PROJECTILE_TYPES[curProjType()];
    const rad = ((angleDeg + (level.mode === 'stream' ? drunkAngleOffset() : 0)) * Math.PI) / 180;
    const speed = (powerPct / 100) * pType.maxSpeed;
    return {
      vx: Math.cos(rad) * speed,
      vy: -Math.sin(rad) * speed,
    };
  }

  function startAction() {
    if (phase === 'ended' || phase === 'scold') return;
    if (level.mode === 'fart') { fartFan(angleDeg, Math.max(0, Math.min(1, (powerPct - 15) / 85))); return; }

    if (level.mode === 'stream') {
      if (phase === 'streaming') stopStream();
      else startStream();
      return;
    }

    if (phase !== 'aim' || energyLeft <= 0) return;

    SoundFX.throw();
    const hand = getHandPos();
    const v = launchVelocity();
    const pType = PROJECTILE_TYPES[curProjType()];
    projectile = {
      type: curProjType(),
      x: hand.x,
      y: hand.y,
      vx: v.vx,
      vy: v.vy,
      rot: 0,
      vrot: pType.spin * (Math.random() > 0.5 ? 1 : -1),
      bounces: 0,
      life: 0,
    };
    currentTrail = [{ x: hand.x, y: hand.y }];
    if (projectile.type === 'talisman' && level.special) { specialLeft--; updateSpecialBtn(); }
    else energyLeft--;
    throwsUsed++;
    throwPoseT = 0.38;
    updateEnergyUI();
    phase = 'flying';
    btnGo.disabled = true;
    playerEmotion = 'normal';
  }

  function addPuddle(x, y) {
    const yy = y >= GROUND_Y - 1 ? GROUND_Y + 4 : y;
    for (const p of puddles) {
      if (Math.abs(p.x - x) < 26 && Math.abs(p.y - yy) < 8) { p.r = Math.min(46, p.r + 1.2); return; }
    }
    if (puddles.length < 60) puddles.push({ x, y: yy, r: 8 });
  }

  function fxEvent(kind, x, y) {
    if (PX && PX.onFx) PX.onFx(kind, x, y);
  }

  // ---------- Undress → throw sequence ----------
  const UNDRESS_INFO = {
    shirt: { dur: 0.95, toast: '👕 ถอดเสื้อ... (ดึงข้ามหัว)' },
    pants: { dur: 1.1, toast: '👖 ถอดกางเกง... (กระโดดขาเดียว)' },
    sock: { dur: 0.8, toast: '🧦 ก้มถอดถุงเท้า...' },
    undies: { dur: 1.4, toast: '🩲 นุ่งผ้าเช็ดตัวก่อน แล้วค่อยถอด...' },
  };
  function updateProjChip() {
    const pType = PROJECTILE_TYPES[curProjType()];
    setItemIcon(projIcon, curProjType());
    projName.textContent = level.sequence
      ? `${pType.name} (${Math.min(seqIdx + 1, level.sequence.length)}/${level.sequence.length})`
      : pType.name;
  }
  // Item icon in the HUD chip: the art icon when there is one (img), else the emoji
  function setItemIcon(el, type) {
    const id = Art.enabled() ? (Art.UI_ITEMS[type] || Art.ITEMS[type]) : null;
    if (id && Art.get(id)) {
      el.innerHTML = `<img class="chip-ico" src="${Art.url(id)}" alt="" />`;
    } else {
      el.textContent = PROJECTILE_TYPES[type].icon;
      if (id) Art.load(id).then(ok => { if (ok && Art.enabled() && curProjType() === type) setItemIcon(el, type); });
    }
  }
  function startUndress() {
    if (level.noUndress) {
      // next coin (no clothes to take off): straight back to aiming
      if (phase !== 'ended') { phase = 'aim'; btnGo.disabled = false; }
      updateProjChip();
      return;
    }
    const item = curProjType();
    const info = UNDRESS_INFO[item] || { dur: 0.7, toast: '' };
    undress = { item, t: 0, dur: info.dur };
    phase = 'undress';
    btnGo.disabled = true;
    // the garment leaves the body as soon as the animation starts
    if (item === 'shirt') outfit.shirt = false;
    if (item === 'pants') outfit.pants = false;
    if (item === 'sock') outfit.socks = Math.max(0, outfit.socks - 1);
    if (playingStarted && info.toast && seqIdx > 0) showToast(info.toast, '', 1.1);
    SoundFX.rustle(item);
    updateProjChip();
  }
  function updateUndress(dt) {
    if (!undress) return;
    undress.t += dt / undress.dur;
    if (undress.item === 'undies') {
      if (undress.t > 0.05) outfit.towel = true;
      if (undress.t > 0.4) outfit.undies = false;
    }
    if (undress.t >= 1) {
      undress = null;
      if (phase === 'undress') {
        phase = 'aim';
        btnGo.disabled = false;
      }
    }
  }
  function nextSeqItem() {
    seqIdx++;
    // alms bowls: one coin per bowl, left to right, hit or miss
    if (level.target.slots && seqIdx < level.target.slots.length) targetX = level.target.slots[seqIdx];
    updateEnergyUI();
    if (seqIdx >= level.sequence.length) { finishSequence(); return; }
    startUndress();
  }
  function finishSequence() {
    const len = level.sequence.length;
    const need = level.need || len;
    if (seqLanded >= need) {
      triggerWin(seqLanded === len ? 'ลงครบทุกชิ้น! ขี้เกียจระดับเทพ' : `ลง ${seqLanded}/${len} ชิ้น ผ่านฉลุย!`);
    } else {
      triggerFail('🧺', 'เสื้อผ้ากองเต็มพื้น!', `ลงตะกร้าแค่ ${seqLanded}/${len} ชิ้น ต้องได้อย่างน้อย ${need} ชิ้น`);
    }
  }
  function onTargetHit(msg) {
    if (!level.sequence) { triggerWin(msg); return; }
    seqLanded++;
    if (level.target.slots) {
      if (!level.target.filled) level.target.filled = [];
      level.target.filled.push(seqIdx);
    }
    basketPile.push(curProjType());
    SoundFX.coin();
    fxEvent('basket', targetX, level.target.y);
    showToast(`✅ ลงตะกร้า! (${seqLanded}/${level.sequence.length})`, 'good', 1.0);
    nextSeqItem();
  }

  function missShot(msg, quiet) {
    // the talisman is a side throw: it never costs lazy-energy and never fails the level by itself
    if (projectile && projectile.type === 'talisman' && level.special) {
      ghostTrail = [...currentTrail];
      projectile = null;
      specialArmed = false;
      updateSpecialBtn(); updateProjChip();
      if (phase !== 'ended') { phase = 'aim'; btnGo.disabled = false; }
      if (!quiet) showToast(msg || 'ยันต์ปลิวไปไหนแล้ว', '', 1.2);
      return;
    }
    shockPoseT = 0.9;
    if (level.sequence) {
      const lx = projectile ? Math.max(40, Math.min(WORLD_W - 40, projectile.x)) : level.playerX + 80;
      floorPile.push({ type: projectile ? projectile.type : curProjType(), x: lx, rot: (Math.random() - 0.5) * 1.2 });
      ghostTrail = [...currentTrail];
      projectile = null;
      playerEmotion = 'shock';
      showToast('หล่นพื้น! (เดี๋ยวค่อยเก็บ... ไม่เก็บหรอก)', '', 1.2);
      btnGo.disabled = false;
      nextSeqItem();
      return;
    }
    ghostTrail = [...currentTrail];
    projectile = null;
    if (energyLeft > 0) {
      phase = 'aim';
      btnGo.disabled = false;
      playerEmotion = 'shock';
      showToast(msg, '', 1.6);
    } else {
      triggerFail('😅', 'พลังขี้เกียจหมดแล้ว!', 'ลองปรับองศาหรือจังหวะใหม่อีกนิด');
    }
  }

  function breakProjectile(msg) {
    if (!projectile) return;
    if (projectile.type === 'egg') { SoundFX.eggCrack(); fxEvent('egg', projectile.x, projectile.y); }
    else SoundFX.splat();
    spawnBurst(projectile.x, projectile.y, '#fde047', 14);
    spawnBurst(projectile.x, projectile.y, '#fff', 10);
    shakeMag = 8;
    missShot('💥 ' + msg);
  }

  function triggerWin(customMsg = '') {
    if (phase === 'ended') return;
    phase = 'ended';
    playerEmotion = 'win';
    btnGo.disabled = true;
    SoundFX.win();
    spawnConfetti(targetX, level.target.y - 40, 55);
    fxEvent('win', targetX, level.target.y);

    let stars = 1;
    if (level.sequence) {
      const len = level.sequence.length, need = level.need || len;
      stars = seqLanded >= len ? 3 : seqLanded > need ? 2 : 1;
      if (coinsCollected >= 1 && stars < 3) stars++;
    } else if (level.mode === 'fart' && F) {
      // 3 stars: nobody turned round or caught a whiff; 2: suspicion stayed under half
      stars = F.clean ? 3 : F.maxSusp < 50 ? 2 : 1;
    } else if (level.mode === 'stream') {
      const tidy = level.maxMess ? messCount <= level.maxMess * 0.35 : true;
      stars = energyLeft >= 30 && tidy ? 3 : energyLeft >= 10 || tidy ? 2 : 1;
      if (coinsCollected >= 1 && stars < 3) stars++;
    } else {
      if (throwsUsed <= 1) stars = 3;
      else if (throwsUsed <= 2) stars = 2;
      if (coinsCollected >= 1 && stars < 3) stars = Math.min(3, stars + 1);
    }

    const prev = progress[level.id] || 0;
    if (stars > prev) {
      progress[level.id] = stars;
      saveProgress();
    }

    const playerName = CharacterStudio.get('player').name;
    const msgs = level.mode === 'fart' ? [
      `${playerName} ปล่อยได้เนียนกริบ ไม่มีใครจับได้!`,
      'กลิ่นออกไปหมดแล้ว ทำหน้าไม่รู้ไม่ชี้ต่อได้เลย',
      'นินจาสายลม! ระดับตำนานแห่งความเงียบ',
    ] : [
      `${playerName} โยนโคตรแม่น ขี้เกียจอย่างมีระดับ!`,
      `ลงเป๊ะ! ไม่ต้องลุกเดินให้เมื่อยขา`,
      `ระดับตำนาน! ต่อไปไม่ต้องเดินไปทิ้งแล้ว`,
    ];

    setTimeout(() => {
      document.getElementById('resultEmoji').textContent = '🎉';
      document.getElementById('resultTitle').textContent = customMsg || 'ลงเป้าสวยงาม!';
      document.getElementById('resultMessage').textContent = msgs[Math.floor(Math.random() * msgs.length)];
      document.getElementById('resultStars').innerHTML = starsHtml(stars);
      document.getElementById('resultRibbon').className = 'result-ribbon good';
      document.getElementById('resultStats').textContent =
        level.mode === 'fart' && F
          ? `ส่งกลิ่นออก ${F.exported}/${level.fart.quota}${level.fart.burp ? ` • เรอ ${F.burps}` : ''} • คนหันมอง ${F.turned} • ได้กลิ่น ${F.sniffed} • สงสัยสูงสุด ${Math.round(F.maxSusp)}%${F.blames ? ` • โยนความผิดให้หมา ${F.blames}` : ''}`
          : level.mode === 'stream'
          ? `ฉี่เหลือ ${Math.round(Math.max(0, energyLeft))}% • เลอะพื้น ${messCount} หยด • เหรียญ ${coinsCollected}/${coins.length}`
          : level.sequence
          ? `ลงตะกร้า ${seqLanded}/${level.sequence.length} ชิ้น • เหรียญ ${coinsCollected}/${coins.length}`
          : `ใช้ไป ${throwsUsed} ครั้ง • เหรียญ ${coinsCollected}/${coins.length}`;
      const nextBtn = document.getElementById('btnResultNext');
      const chainIdx = LEVELS.findIndex(l => l.unlockAfter === level.id && l.world === level.world);
      const nIdx = level.unlockAfter ? (chainIdx >= 0 ? chainIdx : firstUnfinishedIdx()) : nextMainIdx(currentLevelIdx);
      nextBtn.dataset.target = nIdx;
      nextBtn.style.display = nIdx >= 0 && nIdx !== currentLevelIdx ? 'inline-flex' : 'none';
      const bonusIdx = LEVELS.findIndex(l => l.unlockAfter === level.id);
      if (bonusIdx >= 0 && prev === 0 && !level.unlockAfter) { showToast('🚽 ปลดล็อกโลกพิเศษ "ยืนฉี่ทั่วไทย" แล้ว! ดูในเมนูด่าน', 'good', 3); SoundFX.unlock2(); }
      resultModal.classList.remove('hidden');
    }, PX ? 1350 : 550); // let the celebration play first
  }

  function triggerFail(emoji, title, msg) {
    if (phase === 'ended') return;
    phase = 'ended';
    playerEmotion = 'shock';
    btnGo.disabled = true;
    SoundFX.fail();
    fxEvent('fail', 0, 0);
    setTimeout(() => {
      document.getElementById('resultEmoji').textContent = emoji;
      document.getElementById('resultTitle').textContent = title;
      document.getElementById('resultMessage').textContent = msg;
      document.getElementById('resultStars').innerHTML = starsHtml(0);
      document.getElementById('resultRibbon').className = 'result-ribbon danger';
      document.getElementById('resultStats').textContent = `ลองใหม่อีกครั้ง! รอบหน้าลงแน่นอน`;
      document.getElementById('btnResultNext').style.display = 'none';
      resultModal.classList.remove('hidden');
    }, 620);
  }

  function triggerMomCaught() {
    if (momState.caught || phase === 'ended') return;
    momState.caught = true;
    phase = 'scold';
    momEmotion = 'angry';
    playerEmotion = 'shock';
    slowMoTimer = 0.65;
    shakeMag = 14;
    SoundFX.momScold();

    const momName = momDisplayName();
    if (level.mom.kind === 'momsit') {
      // Mother's Day: no slipper, the surprise is just ruined
      showToast(`😮 ${momName}หันมาเห็นก่อน!`, 'danger', 2.0);
      ghostTrail = [...currentTrail];
      projectile = null;
      setTimeout(() => triggerFail('💐', level.mom.caughtTitle, level.mom.caughtMsg), 500);
      return;
    }
    showToast(level.mode === 'stream' ? `⚠️ ${momName}เห็นแล้ว!! อายจัง!` : level.mom.caughtTitle ? `⚠️ ${level.mom.caughtTitle}` : `⚠️ ${momName}เห็นแล้ว!! เตรียมรับรองเท้าแตะ!`, 'danger', 2.2);

    // Launch flying slipper from Mom straight to Player!
    momState.slipper = {
      x: momState.x - 40,
      y: GROUND_Y - 115,
      tx: level.playerX + 6,
      ty: GROUND_Y - 132,
      t: 0,
    };
  }

  function spawnConfetti(x, y, count) {
    const colors = ['#facc15', '#ef4444', '#22c55e', '#38bdf8', '#a855f7', '#fb923c'];
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
      const spd = 220 + Math.random() * 380;
      confetti.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        color: colors[i % colors.length],
        size: 6 + Math.random() * 7,
        rot: Math.random() * 6,
        vrot: (Math.random() - 0.5) * 12,
        life: 1.6 + Math.random() * 0.8,
      });
    }
  }

  function spawnBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 60 + Math.random() * 190;
      particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 40,
        color,
        r: 4 + Math.random() * 5,
        life: 0.45 + Math.random() * 0.25,
      });
    }
  }

  function getFanForceAt(x, y) {
    if (!level.fan) return { fx: 0, fy: 0 };
    const f = level.fan;
    const dx = x - f.x;
    const dy = y - (f.y - 68);
    const dist = Math.hypot(dx, dy);
    if (dist > f.range || dist < 10) return { fx: 0, fy: 0 };
    const rad = (fanAngle * Math.PI) / 180;
    const fxDir = Math.cos(rad), fyDir = Math.sin(rad);
    const dot = (dx * fxDir + dy * fyDir) / dist;
    if (dot < 0.76) return { fx: 0, fy: 0 }; // cone check
    const strength = (1 - dist / f.range) * f.power;
    return { fx: fxDir * strength, fy: fyDir * strength };
  }

  function update(rawDt) {
    const dt = Math.min(rawDt, 0.05) * (slowMoTimer > 0 ? 0.35 : 1);
    if (slowMoTimer > 0) slowMoTimer -= rawDt;
    if (shakeMag > 0) shakeMag = Math.max(0, shakeMag - rawDt * 35);
    if (toastTimer > 0) {
      toastTimer -= rawDt;
      if (toastTimer <= 0) toastBanner.classList.add('hidden');
    }
    time += dt;
    if (closeCallT > 0) closeCallT -= rawDt;
    if (rimFlashT > 0) rimFlashT -= rawDt;
    if (canopySagT > 0) canopySagT -= rawDt;
    if (throwPoseT > 0) throwPoseT -= rawDt;
    heroRunT = phase === 'ended' && momState.caught ? heroRunT + rawDt : 0;
    if (shockPoseT > 0) shockPoseT -= rawDt;
    if (catSwipeT > 0) catSwipeT -= rawDt;
    if (releaseKick > 0) releaseKick = Math.max(0, releaseKick - rawDt * 4);

    // Ambient sounds & music tension
    if (playingStarted && phase !== 'ended') {
      if (level.sleeper && (level.sleeper.kind || 'dad') === 'dad' && !sleeperAwake) SoundFX.snore();
      if (level.target.moving && level.target.y > GROUND_Y - 80) SoundFX.roombaBeep();
    }
    {
      let tension = 0;
      if (level.mom && phase !== 'ended') tension = momState.state === 'watching' ? 1 : momState.state === 'warning' ? 0.6 : 0;
      if (closeCallT > 0) tension = Math.max(tension, 0.5);
      SoundFX.setTension(tension);
    }

    // Wind calculation
    if (level.wind) {
      const gust = level.wind.gust ? Math.sin(time * (level.wind.freq || 1)) * level.wind.gust : 0;
      currentWindX = (level.wind.base || 0) + gust;
    } else {
      currentWindX = 0;
    }

    // Wind leaves
    for (const leaf of windLeaves) {
      const vx = (currentWindX * 0.9 || 20) * leaf.speedMul;
      leaf.x += vx * dt;
      leaf.y += Math.sin(time * 2 + leaf.rot) * 18 * dt;
      leaf.rot += dt * (currentWindX * 0.02 || 0.8);
      if (leaf.x > WORLD_W + 30) leaf.x = -25;
      if (leaf.x < -30) leaf.x = WORLD_W + 25;
    }

    // Moving target (Roomba)
    if (level.target.moving && phase !== 'ended') {
      const m = level.target.moving;
      targetX += targetDir * m.speed * 65 * dt;
      if (targetX > m.maxX) { targetX = m.maxX; targetDir = -1; }
      if (targetX < m.minX) { targetX = m.minX; targetDir = 1; }
    }

    updateV3Mechanics(dt);
    updateGhosts(dt);
    updateFart(dt);
    if (F && pull.active) updateFanPreview();
    updateCity(dt);

    // Fan oscillation
    if (level.fan) {
      const f = level.fan;
      const t = (Math.sin(time * f.speed) + 1) / 2;
      fanAngle = f.minAngle + (f.maxAngle - f.minAngle) * t;
    }

    // Jumping Cat
    if (level.cat) {
      const c = level.cat;
      const cycle = ((time + (c.phase || 0)) % c.period) / c.period;
      if (cycle < 0.25) {
        // Crouch telegraph
        catState.y = c.baseY;
        catState.jumping = false;
        if (!catState.warned && playingStarted) {
          catState.warned = true;
        }
      } else if (cycle < 0.72) {
        // Jump arc
        if (!catState.jumping && playingStarted && phase !== 'ended') {
          SoundFX.meow();
        }
        catState.jumping = true;
        const p = (cycle - 0.25) / 0.47;
        catState.y = c.baseY - Math.sin(p * Math.PI) * c.jumpHeight;
      } else {
        catState.y = c.baseY;
        catState.jumping = false;
        catState.warned = false;
      }
    }

    // Flying Bird
    if (level.bird) {
      const b = level.bird;
      birdState.x += birdState.dir * b.speed * dt;
      birdState.y = b.y + Math.sin(time * b.freq) * b.amp;
      if (birdState.x > WORLD_W + 90) {
        birdState.dir = -1;
        birdState.hit = false;
      } else if (birdState.x < -90) {
        birdState.dir = 1;
        birdState.hit = false;
      }
      if (birdState.poopY !== null) {
        birdState.poopY += 380 * dt;
        if (birdState.poopY > GROUND_Y - 110) {
          spawnBurst(birdState.poopX, GROUND_Y - 110, '#f8fafc', 8);
          birdState.poopY = null;
        }
      }
    }

    // Mom walking & watching cycle
    if (level.mom) {
      const m = level.mom;
      if (phase !== 'scold' && phase !== 'ended') {
        const cyc = time % m.cycleSec;
        if (cyc < m.warnStart) {
          momState.state = 'hidden';
          momState.x = m.fixedX || WORLD_W + 120;
          momEmotion = 'normal';
        } else if (cyc < m.watchStart) {
          momState.state = 'warning';
          const p = (cyc - m.warnStart) / (m.watchStart - m.warnStart);
          momState.x = m.fixedX || WORLD_W + 110 - p * 180;
          if (!m.fixedX && playingStarted && time - momState.lastStepTime > 0.36) {
            momState.lastStepTime = time;
            SoundFX.momStep();
          }
        } else if (cyc < m.watchEnd) {
          momState.state = 'watching';
          momState.x = m.fixedX || WORLD_W - 75;
          momEmotion = 'angry';
        } else {
          momState.state = 'leaving';
          const p = (cyc - m.watchEnd) / (m.cycleSec - m.watchEnd);
          momState.x = m.fixedX || WORLD_W - 75 + p * 200;
          momEmotion = 'normal';
        }

        // If Mom sees airborne projectile!
        if (momState.state === 'watching' && ((phase === 'flying' && projectile) || phase === 'streaming')) {
          if (phase === 'streaming') stopStream();
          triggerMomCaught();
        }
      }

      // Slipper animation
      if (momState.slipper) {
        const s = momState.slipper;
        s.t += rawDt * 2.2;
        if (s.t >= 1) {
          momState.slipper = null;
          shakeMag = 20;
          SoundFX.slap();
          fxEvent('slap', level.playerX + 6, GROUND_Y - 132);
          spawnBurst(level.playerX + 6, GROUND_Y - 132, '#ef4444', 18);
          const momName = momDisplayName();
          if (level.mode === 'stream') triggerFail('🧹', `${momName}จับได้!`, `ฉี่ไม่ยอมหยุดตอน${momName}เดินเข้ามา โดนไม้ถูพื้นฟาดเลย!`);
          else if (level.mom.caughtMsg) triggerFail('😱', level.mom.caughtTitle, level.mom.caughtMsg);
          else triggerFail('🩴', `${momName}จับได้แล้ว!`, `โดนรองเท้าแตะของ${momName}บินใส่หน้าเต็มๆ!`);
        }
      }
    }

    // Undress animation
    updateUndress(dt);

    // Walking obstacle (e.g. buffalo)
    if (level.walker && walkerState && phase !== 'ended') {
      const wk = level.walker;
      walkerState.x += walkerState.dir * wk.speed * dt;
      if (walkerState.x > wk.maxX) { walkerState.x = wk.maxX; walkerState.dir = -1; }
      if (walkerState.x < wk.minX) { walkerState.x = wk.minX; walkerState.dir = 1; }
    }
    if (walkerHitToast > 0) walkerHitToast -= dt;

    // Pee stream
    if (level.mode === 'stream' && phase === 'streaming') {
      if (energyLeft > 0) {
        energyLeft -= (level.drain || 22) * dt;
        streamTimer += dt;
        SoundFX.trickle();
        if (streamTimer >= 0.032) {
          streamTimer = 0;
          const hand = getHandPos();
          const v = launchVelocity();
          streamParticles.push({
            x: hand.x + 6,
            y: hand.y,
            vx: v.vx * 0.92 + (Math.random() - 0.5) * 16,
            vy: v.vy * 0.92 + (Math.random() - 0.5) * 16,
            life: 3,
          });
        }
        updateEnergyUI();
      } else {
        energyLeft = 0;
        stopStream();
      }
    }
    // Bladder empty: judge once the last drops have landed
    if (level.mode === 'stream' && energyLeft <= 0 && phase === 'aim' && !streamEnded && streamParticles.length === 0) {
      streamEnded = true;
      if (streamHits < level.streamGoal) {
        triggerFail('😖', 'ฉี่หมดก่อนเต็ม!', `ลงไป ${streamHits}/${level.streamGoal} หยด ลองเล็งใหม่ อย่าให้กระเด็นนะ`);
      }
    }

    // Update stream particles
    if (streamParticles.length > 0) {
      const t = level.target;
      for (let i = streamParticles.length - 1; i >= 0; i--) {
        const sp = streamParticles[i];
        const fanF = getFanForceAt(sp.x, sp.y);
        sp.vx += (currentWindX * 0.7 + fanF.fx) * dt;
        sp.vy += (920 + fanF.fy) * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.life -= dt;

        // Coin collect
        for (const c of coins) {
          if (!c.taken && Math.hypot(sp.x - c.x, sp.y - c.y) < 34) {
            c.taken = true;
            coinsCollected++;
            SoundFX.coin();
            spawnBurst(c.x, c.y, '#facc15', 10);
            fxEvent('coin', c.x, c.y);
          }
        }
        // World 9: sign, guard, dog (and the target while the dog is using it)
        if (C && cityDrop(sp)) { streamParticles.splice(i, 1); continue; }

        // Hit target
        if (sp.x > targetX - t.w / 2 + 8 && sp.x < targetX + t.w / 2 - 8 && sp.y > t.y - 14 && sp.y < t.y + 42) {
          streamHits++;
          if (Math.random() < 0.3) SoundFX.splash();
          spawnBurst(sp.x, t.y - 4, '#fde047', 2);
          if (Math.random() < 0.18) fxEvent('peeSplash', sp.x, t.y + (Art.GOAL_RIM_DY[t.type] != null ? Art.GOAL_RIM_DY[t.type] : -10) + 6);
          streamParticles.splice(i, 1);
          if (streamHits >= level.streamGoal && phase !== 'ended') {
            stopStream();
            triggerWin(t.type === 'bush' ? 'รดน้ำต้นไม้เสร็จพอดี!' : t.type === 'bucket' ? 'ลงถังจากยอดดอย! ตำนานชัดๆ' : 'เติมเต็มเป๊ะ! โล่งสบาย~');
          }
          continue;
        }

        // Splats: walker, obstacles, floor → mess
        let splat = false;
        if (ghosts.length && ghostsHitDrop(sp)) splat = true;
        if (level.walker && walkerState) {
          const wk = level.walker;
          if (sp.x > walkerState.x - wk.w / 2 && sp.x < walkerState.x + wk.w / 2 && sp.y > wk.y && sp.y < wk.y + wk.h) {
            splat = true;
            if (walkerHitToast <= 0) {
              walkerHitToast = 1.6;
              showToast(`🐃 ฉี่โดน${wk.name}! ${wk.name}หันมามองแรง`, 'danger', 1.4);
              SoundFX.moo();
            }
          }
        }
        if (!splat) {
          for (const o of level.obstacles) {
            if (sp.x > o.x && sp.x < o.x + o.w && sp.y > o.y && sp.y < o.y + o.h) { splat = true; break; }
          }
        }
        if (!splat && sp.y > GROUND_Y) splat = true;
        if (splat) {
          messCount++;
          addPuddle(sp.x, Math.min(GROUND_Y, sp.y));
          if (Math.random() < 0.35) fxEvent('peeSplash', sp.x, Math.min(GROUND_Y, sp.y) + 2);
          streamParticles.splice(i, 1);
          if (level.maxMess && messCount > level.maxMess && phase !== 'ended') {
            stopStream();
            triggerFail('💦', 'เลอะเต็มพื้นเลย!', 'ฉี่กระเด็นไปทั่ว เดี๋ยวโดนด่ายาวแน่ ลองเล็งให้นิ่งกว่านี้');
          }
          continue;
        }
        if (sp.life <= 0 || sp.x > WORLD_W + 40 || sp.x < -40) streamParticles.splice(i, 1);
      }
    }

    // Single Projectile Physics
    if (phase === 'flying' && projectile) {
      const pType = PROJECTILE_TYPES[projectile.type];
      const fanF = getFanForceAt(projectile.x, projectile.y);
      const prevY = projectile.y;
      if (projectile.rimCd > 0) projectile.rimCd -= dt;
      if (projectile.catCd > 0) projectile.catCd -= dt;
      projectile.vx += (currentWindX * pType.windScale + fanF.fx / pType.mass) * dt;
      projectile.vy += (pType.gravity + fanF.fy / pType.mass) * dt;
      projectile.x += projectile.vx * dt;
      projectile.y += projectile.vy * dt;
      projectile.rot += projectile.vrot * dt;
      projectile.life += dt;

      if (currentTrail.length === 0 || Math.hypot(projectile.x - currentTrail[currentTrail.length - 1].x, projectile.y - currentTrail[currentTrail.length - 1].y) > 14) {
        currentTrail.push({ x: projectile.x, y: projectile.y });
      }

      // Coins
      for (const c of coins) {
        if (!c.taken && Math.hypot(projectile.x - c.x, projectile.y - c.y) < 36) {
          c.taken = true;
          coinsCollected++;
          SoundFX.coin();
          spawnBurst(c.x, c.y, '#facc15', 14);
          fxEvent('coin', c.x, c.y);
        }
      }

      // Near miss bonus with Mom warning
      if (level.mom && momState.state === 'warning' && !nearMissAwarded && projectile.x > 650) {
        nearMissAwarded = true;
        SoundFX.nearMiss();
        showToast('😱 เฉียดแม่หวุดหวิด!', 'good', 1.5);
      }

      // Obstacles collision
      for (const obs of level.obstacles) {
        if (
          projectile.x + pType.radius > obs.x &&
          projectile.x - pType.radius < obs.x + obs.w &&
          projectile.y + pType.radius > obs.y &&
          projectile.y - pType.radius < obs.y + obs.h
        ) {
          if (pType.fragile) { breakProjectile(`${pType.name}แตกกระจาย! ชน${obs.label || 'ของ'}`); break; }
          const fromTop = projectile.y - projectile.vy * dt <= obs.y;
          if (fromTop) {
            projectile.y = obs.y - pType.radius;
            if (obs.bouncy) {
              // Trampoline awning: springy launch!
              projectile.vy = -Math.max(520, Math.abs(projectile.vy) * obs.bouncy);
              showToast('🎪 ผ้าใบเด้งดึ๋ง!', 'good', 1.0);
              SoundFX.boing();
              canopySagT = 0.35;
              fxEvent('boing', projectile.x, obs.y);
            } else {
              projectile.vy = -Math.abs(projectile.vy) * Math.max(0.4, pType.bounce);
            }
          } else {
            projectile.vx = -projectile.vx * Math.max(0.45, pType.bounce);
            projectile.x = projectile.vx < 0 ? obs.x - pType.radius : obs.x + obs.w + pType.radius;
          }
          projectile.bounces++;
          SoundFX.bounce();
          spawnBurst(projectile.x, projectile.y, '#fde047', 6);
        }
      }
      if (!projectile) return;

      // Sleeping Dad / Boss: hitting them = instant fail!
      if (level.sleeper) {
        const sl = level.sleeper;
        if (projectile.x + pType.radius * 0.7 > sl.x && projectile.x - pType.radius * 0.7 < sl.x + sl.w &&
            projectile.y + pType.radius * 0.7 > sl.y && projectile.y - pType.radius * 0.7 < GROUND_Y) {
          sleeperAwake = true;
          shakeMag = 16;
          if ((sl.kind || 'dad') === 'boss') SoundFX.bossHey(); else SoundFX.dadAwake();
          fxEvent('angry', projectile.x, projectile.y);
          spawnBurst(projectile.x, projectile.y, '#ef4444', 16);
          ghostTrail = [...currentTrail];
          projectile = null;
          const dn = sl.name || (CharacterStudio.get(sl.kind || 'dad') || { name: 'คน' }).name;
          showToast(`😡 ${dn}ตื่นแล้ว!!`, 'danger', 2);
          triggerFail('😡', `${dn}ตื่นแล้ว!`, sl.failMsg || `ปาโดน${dn}เต็มๆ ซวยแล้วงานนี้`);
          return;
        }
      }

      // Cat swat collision!
      if (level.cat && !(projectile.catCd > 0) && Math.hypot(projectile.x - level.cat.x, projectile.y - catState.y) < 50) {
        projectile.catCd = 0.6;
        SoundFX.catSwat();
        catSwipeT = 0.5;
        shakeMag = 10;
        projectile.vx = -Math.abs(projectile.vx) * 0.65 - 120;
        projectile.vy = -280;
        projectile.vrot = 16;
        const catName = CharacterStudio.get('cat').name;
        showToast(`🐾 ${catName}ตะปบปลิวเลย!!`, 'danger', 1.8);
        spawnBurst(level.cat.x, catState.y, '#fb923c', 16);
      }

      // Bird collision!
      if (level.bird && !birdState.hit && Math.hypot(projectile.x - birdState.x, projectile.y - birdState.y) < 42) {
        birdState.hit = true;
        birdState.poopX = level.playerX + 10;
        birdState.poopY = birdState.y + 15;
        SoundFX.birdSquawk();
        shakeMag = 9;
        projectile.vx *= -0.4;
        projectile.vy = 180;
        fxEvent('feathers', birdState.x, birdState.y);
        const birdName = CharacterStudio.get('bird').name;
        showToast(`💩 ชน${birdName}เต็มๆ โดนทิ้งบอมบ์!`, 'danger', 1.9);
        spawnBurst(birdState.x, birdState.y, '#fff', 14);
      }

      // Walker in throw levels (office worker, monkey, grandma): touching them ends this throw
      if (level.walker && walkerState && level.mode !== 'stream') {
        const wk = level.walker;
        if (projectile.x + pType.radius * 0.6 > walkerState.x - wk.w / 2 && projectile.x - pType.radius * 0.6 < walkerState.x + wk.w / 2 &&
            projectile.y + pType.radius * 0.6 > wk.y && projectile.y < wk.y + wk.h) {
          walkerHitToast = 1.6; walkerGrab = 1.2;
          shakeMag = 12;
          SoundFX.thud();
          spawnBurst(projectile.x, projectile.y, wk.kind === 'grandma' ? '#60a5fa' : '#fde047', 16);
          ghostTrail = [...currentTrail];
          projectile = null;
          if (wk.failOnHit) { triggerFail('😱', wk.hitMsg || `โดน${wk.name}!`, `ต้องหลบ${wk.name}ให้ได้นะ ลองจับจังหวะใหม่`); return; }
          showToast('😵 ' + (wk.hitMsg || `โดน${wk.name}!`), 'danger', 1.6);
          missShot(wk.hitMsg || `โดน${wk.name}!`);
          return;
        }
      }
      // World 9: swinging bucket, runners, the wobbly half bottle
      if (C && cityProjectile(pType)) return;
      if (!projectile) return;
      // World 7 ghosts
      if (ghosts.length && ghostsHitProjectile(pType)) return;
      if (!projectile) return;
      // Person targets (water balloon, cake) and side-opening targets (window): any touch on the box counts
      if (level.target.hitBox && projectile.type !== 'talisman') {
        const tb = level.target, hb = tb.hit || tb;
        if (Math.abs(projectile.x - targetX) < hb.w / 2 + pType.radius * 0.5 && projectile.y + pType.radius * 0.5 > hb.y && projectile.y < hb.y + hb.h) {
          ghostTrail = [...currentTrail];
          spawnBurst(projectile.x, projectile.y, pType.fragile ? '#60a5fa' : '#fbcfe8', 22);
          projectile = null;
          shakeMag = 10;
          onTargetHit(tb.winMsg || 'โดนเต็มๆ! เป๊ะมาก');
          return;
        }
      }

      // Right wall bounce (for fun trick shots!)
      if (projectile.x + pType.radius > WORLD_W - 14) {
        projectile.x = WORLD_W - 14 - pType.radius;
        projectile.vx = -Math.abs(projectile.vx) * Math.max(0.55, pType.bounce);
        SoundFX.bounce();
      }

      // Close call! Slow-mo + camera zoom when the item is about to drop in
      {
        const tt = level.target;
        if (!projectile.closeCall && projectile.vy > 0 && Math.abs(projectile.x - targetX) < tt.w * 1.1 &&
            projectile.y < tt.y - 10 && projectile.y > tt.y - 150) {
          projectile.closeCall = true;
          slowMoTimer = Math.max(slowMoTimer, 0.5);
          closeCallT = 1.1;
          SoundFX.closeCall();
          fxEvent('closecall', targetX, tt.y);
        }
      }
      if ((fanF.fx || fanF.fy) && level.fan) SoundFX.whoosh();

      // Target check: must drop INTO the opening from above (no more flat side-entries)
      const t = level.target;
      const halfW = t.w / 2;
      const rimY = t.y - 10;
      const inner = halfW - 9;
      const dxT = projectile.x - targetX;
      if (!t.hitBox && projectile.type !== 'talisman' && prevY <= rimY && projectile.y > rimY && projectile.vy > 0 && Math.abs(dxT) < inner) {
        const impact = Math.hypot(projectile.vx, projectile.vy);
        if (level.quiet && impact > level.quiet && level.sleeper) {
          sleeperAwake = true;
          shakeMag = 14;
          SoundFX.thud();
          ghostTrail = [...currentTrail];
          projectile = null;
          showToast('📢 ตุ้บ! เสียงดังไป', 'danger', 1.6);
          triggerFail('📢', 'เสียงดังไป! คนตื่นแล้ว', 'หนังสือตกลงรถเข็นแรงเกิน โยนโค้งสูงให้ค่อยๆ ตกลงไป');
          return;
        }
        if (pType.fragile && impact > pType.fragile) {
          breakProjectile(`แรงไป! ${pType.name}แตกคา${t.label || 'เป้า'}`);
          return;
        }
        const hadBounce = projectile.bounces > 0;
        const rimHit = projectile.rimHit;
        if (C) cityLanded(projectile);
        ghostTrail = [...currentTrail];
        projectile = null;
        onTargetHit(rimHit ? 'ติดขอบแล้วลง! ใจหายใจคว่ำ' : hadBounce ? 'ชิ่งเทพลงเป้า!' : 'ลงเป้าสวยงาม!');
        return;
      }
      // Rim edges: round bumpers (dramatic "ติดขอบ" bounces)
      if (!t.hitBox && !(projectile.rimCd > 0)) {
        for (const ex of [targetX - halfW, targetX + halfW]) {
          const ddx = projectile.x - ex, ddy = projectile.y - rimY;
          const d = Math.hypot(ddx, ddy);
          if (d < pType.radius * 0.45 + 4 && d > 0.01) {
            const nx = ddx / d, ny = ddy / d;
            const vn = projectile.vx * nx + projectile.vy * ny;
            if (vn < 0) {
              projectile.vx -= 1.55 * vn * nx;
              projectile.vy -= 1.55 * vn * ny;
              projectile.vx *= 0.8; projectile.vy *= 0.8;
            }
            projectile.rimCd = 0.12;
            projectile.rimHit = true;
            rimFlashT = 0.6;
            SoundFX.rim();
            fxEvent('rim', ex, rimY);
            showToast('😬 ติดขอบ!', '', 0.9);
            spawnBurst(ex, rimY, '#fff', 6);
            break;
          }
        }
      }
      // Basket body sides are solid
      if (!t.hitBox && projectile.y > rimY + 6 && projectile.y < GROUND_Y && Math.abs(dxT) < halfW + pType.radius * 0.5) {
        const side = Math.sign(dxT) || 1;
        projectile.x = targetX + side * (halfW + pType.radius * 0.5 + 1);
        projectile.vx = side * Math.abs(projectile.vx) * 0.45;
        if (pType.fragile) { breakProjectile(`${pType.name}ชนข้าง${t.label || 'เป้า'}แตก!`); return; }
      }

      if (projectile.y + pType.radius > GROUND_Y) {
        if (!pType.fragile && projectile.bounces < 2 && pType.bounce >= 0.6 && Math.abs(projectile.vy) > 180) {
          projectile.y = GROUND_Y - pType.radius;
          projectile.vy = -Math.abs(projectile.vy) * pType.bounce;
          projectile.vx *= 0.82;
          projectile.bounces++;
          SoundFX.bounce();
        } else if (pType.fragile) {
          breakProjectile(`${pType.name}ตกพื้นแตกเละ!`);
          return;
        } else {
          spawnBurst(projectile.x, GROUND_Y - 6, '#cbd5e1', 10);
          SoundFX.thud();
          missShot('พลาดนิดเดียว! ดูเส้นประรอบที่แล้วแล้วแก้เลย');
          return;
        }
      } else if (projectile.x < -80 || projectile.life > 7) {
        missShot('ปลิวออกนอกฉาก! ลองปรับมุมใหม่');
      }
    }

    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.vy += 480 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    // Confetti
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.vy += 520 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vrot * dt;
      c.life -= dt;
      if (c.life <= 0) confetti.splice(i, 1);
    }
  }

  // ---- Drawing ----
  // ---- Drawing Helpers ----
  function drawShadow(x, y, rx, ry, alpha = 0.2) {
    ctx.save();
    ctx.fillStyle = `rgba(27,29,36,${alpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(4, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCuteFace(x, y, scale = 1, style = 'happy', color = '#1b1d24') {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Rosy cheeks
    ctx.fillStyle = 'rgba(251,113,133,0.48)';
    ctx.beginPath();
    ctx.ellipse(-18, 4, 6.5, 3.8, 0, 0, Math.PI * 2);
    ctx.ellipse(18, 4, 6.5, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (style === 'wink') {
      ctx.beginPath();
      ctx.arc(-11, -3, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(-12.2, -4.4, 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(11, -2, 4, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else if (style === 'excited') {
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(-11, -2, 4.2, Math.PI * 1.1, Math.PI * 1.9);
      ctx.moveTo(6.8, -2);
      ctx.arc(11, -2, 4.2, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else {
      for (const ex of [-11, 11]) {
        ctx.beginPath();
        ctx.arc(ex, -3, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(ex - 1.2, -4.3, 1.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = color;
      }
    }

    // Smile
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    if (style === 'excited') {
      ctx.arc(0, 2, 7.5, 0, Math.PI);
      ctx.closePath();
      ctx.fillStyle = '#fb7185';
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.moveTo(-7, 2);
      ctx.quadraticCurveTo(0, 10, 7, 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCuteCloud(cx, cy, sc = 1) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    // Soft underside shadow
    ctx.fillStyle = 'rgba(148,163,184,0.22)';
    ctx.beginPath();
    ctx.ellipse(30, 20, 44, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    // Fluffy white cloud
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(0, 6, 22, 0, Math.PI * 2);
    ctx.arc(24, -4, 30, 0, Math.PI * 2);
    ctx.arc(52, 6, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSmilingSun(sx, sy, r = 46) {
    ctx.save();
    ctx.translate(sx, sy);
    // Rotating gentle rays
    ctx.save();
    ctx.rotate(time * 0.25);
    ctx.fillStyle = 'rgba(253,224,71,0.45)';
    for (let i = 0; i < 12; i++) {
      ctx.rotate((Math.PI * 2) / 12);
      ctx.beginPath();
      ctx.moveTo(-8, -r - 4);
      ctx.lineTo(0, -r - 24);
      ctx.lineTo(8, -r - 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    const sg = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
    sg.addColorStop(0, '#fef9c3');
    sg.addColorStop(0.65, '#facc15');
    sg.addColorStop(1, '#f59e0b');
    ctx.fillStyle = sg;
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    drawCuteFace(0, 4, r / 38, 'happy', '#78350f');
    ctx.restore();
  }

  function drawPottedPlant(px, py) {
    ctx.save();
    ctx.translate(px, py);
    drawShadow(0, 2, 26, 7, 0.16);
    // Leaves
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 3;
    const sway = Math.sin(time * 1.8 + px) * 0.06;
    for (const [ang, col] of [[-0.6 + sway, '#22c55e'], [-0.18 + sway, '#4ade80'], [0.22 + sway, '#16a34a'], [0.6 + sway, '#4ade80']]) {
      ctx.save();
      ctx.translate(0, -34);
      ctx.rotate(ang);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(0, -24, 10, 24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // Pot with highlight
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.moveTo(-20, -34);
    ctx.lineTo(20, -34);
    ctx.lineTo(14, 0);
    ctx.lineTo(-14, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.roundRect(-23, -42, 46, 10, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Animated sky pieces: drawn live in Canvas2D, or registered as separate Pixi sprites when baking
  let skyItems = { suns: [], clouds: [], glows: [] };
  function addSun(x, y, r) {
    if (bakingStatic) { skyItems.suns.push({ x, y, r }); return; }
    drawSmilingSun(x, y, r);
  }
  function addCloud(cx, cy, sc) {
    if (bakingStatic) { skyItems.clouds.push({ cx, cy, sc }); return; }
    drawCuteCloud(((cx + time * 14) % (WORLD_W + 220)) - 110, cy, sc);
  }

  // Cliff: the painted lower ledge on the right sits ~50 units below the bucket's base (collision stays put),
  // so that part of the floor layer is lifted under the bucket and its rock face is extended downwards.
  function drawCliffLayers(layers) {
    const [far, mid, floor] = layers;
    const sx = floor.naturalWidth / WORLD_W, sy = floor.naturalHeight / WORLD_H;
    ctx.drawImage(far, 0, 0, WORLD_W, WORLD_H);
    ctx.drawImage(mid, 0, 0, WORLD_W, WORLD_H);
    const cut = 880, lift = 50;
    ctx.drawImage(floor, 0, 0, cut * sx, floor.naturalHeight, 0, 0, cut, WORLD_H);
    // rock texture under the lifted ledge (bottom slice repeated), then the lifted ledge itself
    ctx.drawImage(floor, cut * sx, 615 * sy, (WORLD_W - cut) * sx, 35 * sy, cut, WORLD_H - lift - 4, WORLD_W - cut, lift + 4);
    ctx.drawImage(floor, cut * sx, 0, (WORLD_W - cut) * sx, floor.naturalHeight, cut, -lift, WORLD_W - cut, WORLD_H);
  }
  function drawBackground() {
    // Painted scene (far → mid → floor) from the art pack; old drawing stays as fallback
    const layers = Art.sceneLayers(level.scene);
    if (layers) {
      if (level.scene === 'cliff') { drawCliffLayers(layers); return; }
      for (const im of layers) ctx.drawImage(im, 0, 0, WORLD_W, WORLD_H);
      return;
    }
    const palettes = {
      bedroom: { wall: '#fffbeb', wall2: '#fde68a', floor: '#d97706', floorLight: '#f59e0b', stripe: 'rgba(251,191,36,0.14)' },
      living: { wall: '#ecfeff', wall2: '#bae6fd', floor: '#b45309', floorLight: '#d97706', stripe: 'rgba(14,165,233,0.08)' },
      balcony: { wall: '#7dd3fc', wall2: '#e0f2fe', floor: '#94a3b8', floorLight: '#cbd5e1', stripe: null },
      yard: { wall: '#7dd3fc', wall2: '#fef9c3', floor: '#4d7c0f', floorLight: '#84cc16', stripe: null },
      kitchen: { wall: '#fff7ed', wall2: '#fed7aa', floor: '#cbd5e1', floorLight: '#f1f5f9', stripe: null },
      bathroom: { wall: '#f0f9ff', wall2: '#bae6fd', floor: '#cbd5e1', floorLight: '#e2e8f0', stripe: null },
      market: { wall: '#fb923c', wall2: '#fde68a', floor: '#57534e', floorLight: '#78716c', stripe: null },
      office: { wall: '#e0e7ff', wall2: '#c7d2fe', floor: '#475569', floorLight: '#64748b', stripe: null },
      mookata: { wall: '#1e1b4b', wall2: '#7c3aed', floor: '#44403c', floorLight: '#57534e', stripe: null },
      restroom: { wall: '#ecfccb', wall2: '#bef264', floor: '#94a3b8', floorLight: '#cbd5e1', stripe: null },
      field: { wall: '#7dd3fc', wall2: '#fef9c3', floor: '#65a30d', floorLight: '#84cc16', stripe: null },
      cliff: { wall: '#1e1b4b', wall2: '#4338ca', floor: '#14532d', floorLight: '#166534', stripe: null },
      bus: { wall: '#f5f5f4', wall2: '#d6d3d1', floor: '#78716c', floorLight: '#a8a29e', stripe: null },
    };
    const pal = palettes[level.scene] || palettes.bedroom;

    // Sky / wall gradient
    const g = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    g.addColorStop(0, pal.wall);
    g.addColorStop(1, pal.wall2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WORLD_W, GROUND_Y);

    if (level.scene === 'cliff') {
      drawCliffBackdrop();
    } else if (level.scene === 'field') {
      drawFieldBackdrop();
    } else if (level.scene === 'bus') {
      drawBusBackdrop();
    } else if (level.scene === 'market' || level.scene === 'mookata') {
      drawNightMarketBackdrop(level.scene === 'mookata');
    } else if (level.scene === 'office') {
      drawOfficeBackdrop();
    } else if (level.scene === 'bedroom' || level.scene === 'living') {
      // Cozy vertical pastel stripes
      ctx.fillStyle = pal.stripe;
      for (let x = 0; x < WORLD_W; x += 64) {
        ctx.fillRect(x, 0, 28, GROUND_Y);
      }

      // Baseboard molding
      ctx.fillStyle = '#fffdf5';
      ctx.fillRect(0, GROUND_Y - 26, WORLD_W, 26);
      ctx.strokeStyle = 'rgba(27,29,36,0.18)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, GROUND_Y - 26);
      ctx.lineTo(WORLD_W, GROUND_Y - 26);
      ctx.stroke();

      // Sunlit Window with sky & curtains
      const wx = 330, wy = 98, ww = 230, wh = 160;
      ctx.save();
      // Diagonal soft sunbeam shaft across room
      const beamG = ctx.createLinearGradient(wx, wy, wx + 220, GROUND_Y);
      beamG.addColorStop(0, 'rgba(255,255,220,0.34)');
      beamG.addColorStop(1, 'rgba(255,255,220,0)');
      ctx.fillStyle = beamG;
      ctx.beginPath();
      ctx.moveTo(wx, wy + wh);
      ctx.lineTo(wx + ww, wy);
      ctx.lineTo(wx + ww + 230, GROUND_Y);
      ctx.lineTo(wx + 90, GROUND_Y);
      ctx.closePath();
      ctx.fill();

      // Window sky
      const wg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      wg.addColorStop(0, '#38bdf8');
      wg.addColorStop(1, '#bae6fd');
      ctx.fillStyle = wg;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(wx, wy, ww, wh, 12);
      ctx.fill();
      ctx.stroke();
      // Cloud inside window
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.beginPath();
      ctx.arc(wx + 75, wy + 55, 18, 0, Math.PI * 2);
      ctx.arc(wx + 98, wy + 48, 22, 0, Math.PI * 2);
      ctx.arc(wx + 122, wy + 57, 16, 0, Math.PI * 2);
      ctx.fill();
      // Window muntins
      ctx.beginPath();
      ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh);
      ctx.moveTo(wx, wy + wh / 2); ctx.lineTo(wx + ww, wy + wh / 2);
      ctx.stroke();
      // Curtains
      ctx.fillStyle = level.scene === 'bedroom' ? '#fda4af' : '#5eead4';
      ctx.beginPath();
      ctx.roundRect(wx - 26, wy - 6, 36, wh + 20, 12);
      ctx.roundRect(wx + ww - 10, wy - 6, 36, wh + 20, 12);
      ctx.fill();
      ctx.stroke();
      // Sill
      ctx.fillStyle = '#fffdf5';
      ctx.beginPath();
      ctx.roundRect(wx - 18, wy + wh - 4, ww + 36, 16, 6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Cute framed smiling poster
      ctx.save();
      ctx.translate(760, 125);
      ctx.fillStyle = 'rgba(27,29,36,0.12)';
      ctx.beginPath();
      ctx.roundRect(6, 6, 118, 128, 10);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(0, 0, 118, 128, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.roundRect(12, 12, 94, 104, 6);
      ctx.fill();
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(59, 64, 30, 0, Math.PI * 2);
      ctx.fill();
      drawCuteFace(59, 66, 0.9, 'wink', '#fff');
      ctx.restore();

      // Cozy potted plant
      drawPottedPlant(280, GROUND_Y);
    } else if (level.scene === 'bathroom' || level.scene === 'kitchen' || level.scene === 'restroom') {
      // Glossy pastel tiles
      const tileW = 90, tileH = 75;
      for (let x = 0; x < WORLD_W; x += tileW) {
        for (let y = 0; y < GROUND_Y; y += tileH) {
          const alt = ((x / tileW) + (y / tileH)) % 2 === 0;
          ctx.fillStyle = alt ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.12)';
          ctx.fillRect(x, y, tileW, tileH);
        }
      }
      ctx.strokeStyle = 'rgba(27,29,36,0.09)';
      ctx.lineWidth = 2;
      for (let x = 0; x <= WORLD_W; x += tileW) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, GROUND_Y); ctx.stroke();
      }
      for (let y = 0; y <= GROUND_Y; y += tileH) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD_W, y); ctx.stroke();
      }
      // Subtle diagonal sheen
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(220, 0); ctx.lineTo(420, 0);
      ctx.lineTo(140, GROUND_Y); ctx.lineTo(-40, GROUND_Y);
      ctx.closePath();
      ctx.fill();

      // Cute wall shelf with smiling rubber duck / jar
      ctx.save();
      if (level.scene === 'restroom') ctx.globalAlpha = 0;
      ctx.fillStyle = '#fffdf5';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(360, 210, 190, 16, 6);
      ctx.fill(); ctx.stroke();
      ctx.font = '32px serif';
      ctx.fillText(level.scene === 'bathroom' ? '🦆' : '🍯', 385, 206);
      ctx.fillText(level.scene === 'bathroom' ? '🧴' : '🫖', 445, 206);
      ctx.fillText(level.scene === 'bathroom' ? '🫧' : '🍪', 502, 206);
      ctx.restore();
      if (level.scene === 'restroom') {
        // Gas-station restroom: sign, partitions, a mop bucket
        ctx.save();
        ctx.fillStyle = '#1d4ed8'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.roundRect(560, 60, 170, 56, 10); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = '800 24px Kanit, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('🚹 ห้องน้ำชาย', 645, 97);
        ctx.fillStyle = 'rgba(100,116,139,0.55)';
        for (const px of [620, 900]) { ctx.beginPath(); ctx.roundRect(px, 300, 16, 220, 6); ctx.fill(); ctx.stroke(); }
        ctx.font = '46px serif';
        ctx.fillText('🪣', 1080, 540);
        ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.roundRect(980, 150, 120, 40, 8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1b1d24'; ctx.font = '800 16px Kanit, sans-serif';
        ctx.fillText('⚠️ พื้นเปียก', 1040, 177);
        ctx.restore();
      }
    } else {
      // Balcony / Yard cheerful outdoor sky!
      addSun(1030, 108, 46);
      for (const [cx, cy, sc] of [[180, 105, 0.95], [560, 88, 1.15], [880, 145, 0.8]]) addCloud(cx, cy, sc);

      if (level.scene === 'yard') {
        // Parallax rolling pastel hills
        ctx.fillStyle = '#86efac';
        ctx.beginPath();
        ctx.moveTo(0, GROUND_Y);
        ctx.quadraticCurveTo(280, 390, 580, 480);
        ctx.quadraticCurveTo(900, 370, WORLD_W, 470);
        ctx.lineTo(WORLD_W, GROUND_Y);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.moveTo(0, GROUND_Y);
        ctx.quadraticCurveTo(360, 470, 740, 505);
        ctx.quadraticCurveTo(1020, 460, WORLD_W, 520);
        ctx.lineTo(WORLD_W, GROUND_Y);
        ctx.closePath();
        ctx.fill();

        // Cute flowers along the grass edge
        for (const fx of [280, 360, 710, 840, 1110]) {
          ctx.fillStyle = fx % 2 === 0 ? '#f472b6' : '#fde047';
          ctx.beginPath();
          ctx.arc(fx, GROUND_Y - 6, 6, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Pastel distant city skyline
        ctx.fillStyle = 'rgba(148,163,184,0.3)';
        for (const [bx, bw, bh] of [[80, 70, 150], [160, 90, 210], [320, 80, 170], [430, 110, 230], [670, 95, 190], [820, 85, 220], [980, 100, 160]]) {
          ctx.beginPath();
          ctx.roundRect(bx, GROUND_Y - bh - 50, bw, bh + 50, [8, 8, 0, 0]);
          ctx.fill();
        }
        // Cute balcony railing
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(0, GROUND_Y - 76);
        ctx.lineTo(WORLD_W, GROUND_Y - 76);
        ctx.stroke();
        ctx.lineWidth = 3;
        for (let rx = 30; rx < WORLD_W; rx += 56) {
          ctx.beginPath();
          ctx.moveTo(rx, GROUND_Y - 76);
          ctx.lineTo(rx, GROUND_Y);
          ctx.stroke();
        }
      }
    }

    // Dimensional Floor with top highlight gradient & plank/tile lines
    const fg = ctx.createLinearGradient(0, GROUND_Y, 0, WORLD_H);
    fg.addColorStop(0, pal.floorLight);
    fg.addColorStop(1, pal.floor);
    ctx.fillStyle = fg;
    ctx.fillRect(0, GROUND_Y, WORLD_W, WORLD_H - GROUND_Y);

    ctx.strokeStyle = 'rgba(27,29,36,0.12)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= WORLD_W; x += 120) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y);
      ctx.lineTo(x - 36, WORLD_H);
      ctx.stroke();
    }

    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(WORLD_W, GROUND_Y);
    ctx.stroke();
  }


  // ---- New scenes: Thai night market / mookata / office ----
  function drawStringLights(y0, sag, count, colors) {
    ctx.save();
    ctx.strokeStyle = 'rgba(27,29,36,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-10, y0);
    ctx.quadraticCurveTo(WORLD_W / 2, y0 + sag * 2, WORLD_W + 10, y0);
    ctx.stroke();
    for (let i = 1; i < count; i++) {
      const u = i / count;
      const bx = -10 + u * (WORLD_W + 20);
      const by = (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * (y0 + sag * 2) + u * u * y0;
      const col = colors[i % colors.length];
      const tw = 0.55 + 0.45 * Math.sin(time * 3 + i * 1.7);
      ctx.fillStyle = col;
      if (bakingStatic) {
        skyItems.glows.push({ x: bx, y: by + 10, color: col, phase: i * 1.7 });
      } else {
        ctx.globalAlpha = 0.25 * tw;
        ctx.beginPath(); ctx.arc(bx, by + 10, 16, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.ellipse(bx, by + 10, 6, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.restore();
  }

  function drawNightMarketBackdrop(isMookata) {
    // Stars / dusk sun
    if (isMookata) {
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (let i = 0; i < 40; i++) {
        const sx = (i * 137) % WORLD_W, sy = (i * 71) % 260;
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(time * 1.3 + i));
        ctx.globalAlpha = tw;
        ctx.fillRect(sx, sy, 2.5, 2.5);
      }
      ctx.globalAlpha = 1;
      // Smiling moon
      ctx.fillStyle = '#fef9c3';
      ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(1050, 95, 40, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      drawCuteFace(1050, 98, 0.7, 'happy');
    } else {
      addSun(1060, 120, 44);
    }
    // Back row of stall silhouettes with striped roofs
    const roofCols = isMookata ? ['#be123c', '#7c2d12'] : ['#dc2626', '#2563eb', '#16a34a', '#9333ea'];
    for (let i = 0; i < 7; i++) {
      const bx = 20 + i * 172, by = GROUND_Y - 175;
      ctx.fillStyle = isMookata ? 'rgba(30,27,75,0.55)' : 'rgba(120,53,15,0.28)';
      ctx.fillRect(bx + 10, by + 30, 150, 145);
      const col = roofCols[i % roofCols.length];
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = k % 2 ? 'rgba(255,255,255,0.75)' : col;
        ctx.globalAlpha = isMookata ? 0.55 : 0.7;
        ctx.beginPath();
        ctx.moveTo(bx + k * 28, by);
        ctx.lineTo(bx + (k + 1) * 28, by);
        ctx.lineTo(bx + (k + 1) * 28 + 4, by + 32);
        ctx.lineTo(bx + k * 28 - 4, by + 32);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    drawStringLights(60, 40, 22, isMookata ? ['#fde047', '#fb7185', '#fdba74'] : ['#fde047', '#f472b6', '#4ade80', '#60a5fa']);
    if (!isMookata) {
      // Hanging sign
      ctx.save();
      ctx.fillStyle = '#fffdf5'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.roundRect(130, 118, 220, 48, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#dc2626'; ctx.font = '800 26px Kanit, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('ตลาดนัดคลองถม', 240, 152);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = '#fde047'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.roundRect(440, 150, 250, 50, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#b91c1c'; ctx.font = '800 26px Kanit, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('หมูกระทะ 199 ไม่อั้น', 565, 185);
      ctx.restore();
    }
  }

  function drawCliffBackdrop() {
    // starry night, moon, layered mountains (pee-off-a-cliff level)
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 60; i++) {
      const sx = (i * 197) % WORLD_W, sy = (i * 83) % 330;
      ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7 + (bakingStatic ? 0 : time)));
      ctx.fillRect(sx, sy, 2.5, 2.5);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fef9c3'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(980, 110, 42, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    drawCuteFace(980, 114, 0.7, 'happy');
    for (const [col, base, amp, ph] of [['#3730a3', 380, 90, 0.3], ['#312e81', 440, 70, 1.4], ['#1e1b4b', 500, 50, 2.2]]) {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(0, GROUND_Y);
      for (let x = 0; x <= WORLD_W; x += 40) ctx.lineTo(x, base - Math.abs(Math.sin(x * 0.006 + ph)) * amp);
      ctx.lineTo(WORLD_W, GROUND_Y); ctx.closePath(); ctx.fill();
    }
    // a few trees in the valley
    ctx.font = '44px serif'; ctx.textAlign = 'center';
    for (const tx of [560, 700, 1120]) ctx.fillText('🌲', tx, GROUND_Y - 4);
  }

  function drawFieldBackdrop() {
    addSun(1040, 100, 44);
    for (const [cx, cy, sc] of [[160, 110, 0.9], [620, 80, 1.1]]) addCloud(cx, cy, sc);
    // distant mountains
    ctx.fillStyle = '#93c5fd';
    ctx.beginPath(); ctx.moveTo(0, 400);
    for (let x = 0; x <= WORLD_W; x += 60) ctx.lineTo(x, 330 + Math.sin(x * 0.01) * 40);
    ctx.lineTo(WORLD_W, 420); ctx.lineTo(0, 420); ctx.closePath(); ctx.fill();
    // rice paddies in rows
    for (let r = 0; r < 6; r++) {
      const y = 400 + r * 26;
      ctx.fillStyle = r % 2 ? '#84cc16' : '#a3e635';
      ctx.fillRect(0, y, WORLD_W, 26);
      ctx.strokeStyle = 'rgba(77,124,15,0.5)'; ctx.lineWidth = 2;
      for (let x = (r * 17) % 30; x < WORLD_W; x += 30) {
        ctx.beginPath(); ctx.moveTo(x, y + 20); ctx.lineTo(x + 3, y + 6); ctx.stroke();
      }
    }
    // little rest hut + parked car
    ctx.font = '70px serif'; ctx.textAlign = 'center';
    ctx.fillText('🛖', 1110, 420);
    ctx.font = '58px serif';
    ctx.fillText('🚗', 60, 545);
  }

  function drawBusBackdrop() {
    // cramped tour-bus toilet: plastic walls, a round window with the highway
    ctx.fillStyle = 'rgba(120,113,108,0.18)';
    for (let x = 0; x < WORLD_W; x += 70) ctx.fillRect(x, 0, 4, GROUND_Y);
    ctx.save();
    ctx.translate(560, 200);
    ctx.fillStyle = '#7dd3fc'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.ellipse(0, 0, 120, 80, 0, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = '#4ade80'; ctx.fillRect(-130, 20, 260, 70);
    ctx.fillStyle = '#475569'; ctx.fillRect(-130, 40, 260, 30);
    ctx.font = '34px serif'; ctx.textAlign = 'center';
    ctx.fillText('🌴', -70, 25); ctx.fillText('🌴', 60, 25);
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(0, 0, 120, 80, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.fillStyle = '#ef4444'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(820, 90, 230, 50, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '800 18px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('ห้ามทิ้งกระดาษลงโถ 🚫🧻', 935, 122);
    ctx.font = '40px serif';
    ctx.fillText('🧻', 1120, 330);
    ctx.restore();
  }

  function drawOfficeBackdrop() {
    // Big windows with city view
    for (const wx of [80, 470, 860]) {
      const wy = 70, ww = 270, wh = 230;
      const g = ctx.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, '#7dd3fc'); g.addColorStop(1, '#e0f2fe');
      ctx.fillStyle = g; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(wx, wy, ww, wh, 10); ctx.fill(); ctx.stroke();
      ctx.save();
      ctx.beginPath(); ctx.roundRect(wx, wy, ww, wh, 10); ctx.clip();
      ctx.fillStyle = 'rgba(100,116,139,0.45)';
      for (let k = 0; k < 6; k++) {
        const bh = 60 + ((k * 53 + wx) % 110);
        ctx.fillRect(wx + k * 46, wy + wh - bh, 38, bh);
      }
      ctx.restore();
      ctx.beginPath(); ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh); ctx.stroke();
    }
    // Cubicle partitions in the back
    ctx.fillStyle = 'rgba(148,163,184,0.55)';
    ctx.strokeStyle = 'rgba(27,29,36,0.35)'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath(); ctx.roundRect(30 + i * 200, GROUND_Y - 130, 180, 130, [8, 8, 0, 0]); ctx.fill(); ctx.stroke();
    }
    // Wall clock
    ctx.save();
    ctx.translate(410, 120);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(time * 0.4) * 16, Math.sin(time * 0.4) * 16);
    ctx.moveTo(0, 0); ctx.lineTo(0, -12); ctx.stroke();
    ctx.restore();
    // AC unit blowing
    ctx.save();
    ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.roundRect(1010, 20, 160, 42, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1b1d24'; ctx.font = '700 12px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('แอร์ 18°C', 1090, 46);
    ctx.restore();
  }

  function drawSleeper() {
    const sl = level.sleeper;
    if (!sl) return;
    const kind = sl.kind || 'dad';
    const breathe = Math.sin(time * 2.2) * 3;
    const artDone = drawSleeperArt();
    ctx.save();
    if (!artDone) {
    ctx.strokeStyle = '#1b1d24';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (kind === 'dad') {
      const x0 = sl.x, w = sl.w;
      drawShadow(x0 + w / 2, GROUND_Y + 2, w * 0.55, 10, 0.24);
      // Sofa
      ctx.fillStyle = '#0d9488'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(x0 - 10, GROUND_Y - 95, w + 20, 60, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#14b8a6';
      ctx.beginPath(); ctx.roundRect(x0 - 10, GROUND_Y - 50, w + 20, 44, 12); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(x0 - 26, GROUND_Y - 78, 30, 72, 12); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(x0 + w - 4, GROUND_Y - 78, 30, 72, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(x0 + 2, GROUND_Y - 8, 10, 8); ctx.fillRect(x0 + w - 12, GROUND_Y - 8, 10, 8);
      // Dad lying: legs + belly that breathes
      ctx.fillStyle = '#1e3a8a'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(x0 + w * 0.55, GROUND_Y - 72, w * 0.42, 24, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.ellipse(x0 + w * 0.38, GROUND_Y - 72 - breathe * 0.5, w * 0.24, 26 + breathe, 0, Math.PI, 0);
      ctx.lineTo(x0 + w * 0.62, GROUND_Y - 50);
      ctx.lineTo(x0 + w * 0.14, GROUND_Y - 50);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Socks
      ctx.font = '26px serif'; ctx.textAlign = 'center';
      ctx.fillText('🧦', x0 + w * 0.98, GROUND_Y - 52);
      // Head on the armrest
      ctx.save();
      ctx.translate(x0 + 10, GROUND_Y - 92);
      ctx.rotate(-0.35);
      CharacterStudio.drawHead(ctx, 'dad', 28, sleeperAwake ? 'angry' : 'sleep');
      ctx.restore();
    } else {
      // Boss at a desk
      const cx = sl.x + sl.w / 2;
      drawShadow(cx, GROUND_Y + 2, sl.w * 0.6, 10, 0.24);
      // Chair back + body
      ctx.fillStyle = '#334155'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(cx - 42, GROUND_Y - 175, 84, 100, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath(); ctx.roundRect(cx - 30, GROUND_Y - 140 + breathe * 0.3, 60, 70, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath(); ctx.moveTo(cx, GROUND_Y - 136); ctx.lineTo(cx - 7, GROUND_Y - 110); ctx.lineTo(cx, GROUND_Y - 96); ctx.lineTo(cx + 7, GROUND_Y - 110); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.save();
      ctx.translate(cx, GROUND_Y - 168 + breathe * 0.3);
      CharacterStudio.drawHead(ctx, 'boss', 28, sleeperAwake ? 'angry' : 'normal');
      ctx.restore();
      // Desk
      const dg = ctx.createLinearGradient(0, GROUND_Y - 95, 0, GROUND_Y);
      dg.addColorStop(0, '#a16207'); dg.addColorStop(1, '#713f12');
      ctx.fillStyle = dg;
      ctx.beginPath(); ctx.roundRect(sl.x, GROUND_Y - 95, sl.w, 95, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fffdf5';
      ctx.beginPath(); ctx.roundRect(sl.x + 14, GROUND_Y - 80, sl.w - 28, 22, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1b1d24'; ctx.font = '800 13px Kanit, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('ผู้จัดการฝ่าย', cx, GROUND_Y - 64);
      // Mug + laptop
      ctx.font = '26px serif';
      ctx.fillText('☕', sl.x + 24, GROUND_Y - 100);
      ctx.fillText('💻', sl.x + sl.w - 26, GROUND_Y - 100);
    }
    }
    // Zzz or warning label
    const name = sl.name || (CharacterStudio.get(kind) || { name: 'คน' }).name;
    if (kind === 'dad' && !sleeperAwake) {
      ctx.fillStyle = '#1e3a8a';
      ctx.font = '800 22px Kanit, sans-serif';
      ctx.textAlign = 'left';
      for (let i = 0; i < 3; i++) {
        const u = ((time * 0.5 + i / 3) % 1);
        ctx.globalAlpha = 1 - u;
        ctx.fillText('Z', sl.x + 30 + u * 40, GROUND_Y - 130 - u * 70 - i * 2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(254,226,226,0.95)';
    ctx.strokeStyle = '#b91c1c'; ctx.lineWidth = 2.5;
    const lx = sl.x + sl.w / 2;
    ctx.beginPath(); ctx.roundRect(lx - 70, GROUND_Y + 9, 140, 24, 999); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#b91c1c'; ctx.font = '800 13px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`🚫 ห้ามโดน${name}`, lx, GROUND_Y + 26);
    ctx.restore();
  }

  function drawWindIndicator(withLeaves = true, withPill = true) {
    // Leaves
    ctx.save();
    if (withLeaves && !level.sway) for (const l of windLeaves) {
      if (Math.abs(currentWindX) < 12) continue;
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.rot);
      ctx.fillStyle = '#4ade80';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, l.size, l.size * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (withPill && Math.abs(currentWindX) > 15) {
      const dir = currentWindX >= 0 ? 1 : -1;
      const strength = Math.min(3, Math.ceil(Math.abs(currentWindX) / 90));
      ctx.fillStyle = 'rgba(255,253,245,0.92)';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(WORLD_W / 2 - 96, 16, 192, 36, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1b1d24';
      ctx.font = '800 15px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        level.sway ? `🚌 รถเลี้ยว${dir > 0 ? 'ขวา →' : 'ซ้าย ←'}` : `${dir > 0 ? 'ลมส่ง →' : '← ลมต้าน'} ${'💨'.repeat(strength)}`,
        WORLD_W / 2,
        40
      );
    }
    ctx.restore();
  }

  function drawSmokeColumn(f) {
    // Neighbour's grill smoke rising (acts like an upward fan)
    ctx.save();
    const ox = f.x, oy = f.y - 68;
    for (let i = 0; i < 14; i++) {
      const u = ((time * 0.45 + i / 14) % 1);
      const rad = ((fanAngle + Math.sin(time * 2 + i) * 6) * Math.PI) / 180;
      const d = u * f.range;
      const px = ox + Math.cos(rad) * d + Math.sin(time * 3 + i) * 10;
      const py = oy + Math.sin(rad) * d;
      ctx.fillStyle = `rgba(226,232,240,${0.55 * (1 - u)})`;
      ctx.beginPath(); ctx.arc(px, py, 14 + u * 34, 0, Math.PI * 2); ctx.fill();
    }
    // Little grill on the neighbour table
    ctx.fillStyle = '#94a3b8'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.ellipse(ox, oy - 2, 34, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1b1d24'; ctx.font = '800 12px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('ควันโต๊ะข้างๆ ⇡', ox, oy - 22);
    ctx.restore();
  }

  function drawFan() {
    if (!level.fan) return;
    const f = level.fan;
    if (f.style === 'smoke') { drawSmokeColumn(f); return; }
    const rad = (fanAngle * Math.PI) / 180;

    // Wind cone
    ctx.save();
    ctx.translate(f.x, f.y - 68);
    ctx.rotate(rad);
    const coneG = ctx.createLinearGradient(0, 0, f.range, 0);
    coneG.addColorStop(0, 'rgba(56,189,248,0.28)');
    coneG.addColorStop(1, 'rgba(56,189,248,0)');
    ctx.fillStyle = coneG;
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(f.range, -110);
    ctx.lineTo(f.range, 110);
    ctx.lineTo(0, 18);
    ctx.closePath();
    ctx.fill();

    // Moving air streaks inside cone
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      const p = ((time * 1.9 + i * 0.25) % 1);
      const sx = 24 + p * (f.range - 50);
      const sy = (i - 1.5) * (16 + p * 38);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + 38, sy);
      ctx.stroke();
    }
    ctx.restore();

    // Fan stand & spinning head (art: fan body + spinning rotor, head turns with the sweep)
    const fanImg = Art.get('fx/fan');
    if (fanImg) {
      const H = 168, W = H * (fanImg.naturalWidth / fanImg.naturalHeight);
      drawShadow(f.x, GROUND_Y + 2, 40, 9, 0.22);
      const turn = Math.cos(rad + Math.PI / 2); // -1..1 as the head sweeps
      ctx.save();
      ctx.translate(f.x, GROUND_Y + 2);
      ctx.drawImage(fanImg, -W / 2, -H, W, H);
      const rotor = Art.get('fx/rotor');
      if (rotor) {
        ctx.translate(0, -H + H * 0.36);
        ctx.scale(0.55 + 0.45 * Math.abs(Math.cos(turn * 0.9)), 1);
        ctx.rotate(time * 22);
        const rw = W * 0.74;
        ctx.globalAlpha = 0.92;
        ctx.drawImage(rotor, -rw / 2, -rw / 2 * (rotor.naturalHeight / rotor.naturalWidth), rw, rw * (rotor.naturalHeight / rotor.naturalWidth));
      }
      ctx.restore();
      return;
    }
    ctx.save();
    drawShadow(f.x, GROUND_Y + 2, 36, 9, 0.22);
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.roundRect(f.x - 32, GROUND_Y - 14, 64, 16, 8);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.fillRect(f.x - 6, f.y - 68, 12, GROUND_Y - f.y + 56);
    ctx.strokeRect(f.x - 6, f.y - 68, 12, GROUND_Y - f.y + 56);

    ctx.translate(f.x, f.y - 68);
    ctx.rotate(rad + Math.PI / 2);
    const fanG = ctx.createRadialGradient(-10, -8, 4, 0, 0, 34);
    fanG.addColorStop(0, '#ffffff');
    fanG.addColorStop(1, '#bae6fd');
    ctx.fillStyle = fanG;
    ctx.beginPath();
    ctx.ellipse(0, 0, 36, 24, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#0ea5e9';
    const bladeW = 14 + Math.sin(time * 28) * 14;
    ctx.beginPath();
    ctx.roundRect(-bladeW, -6, bladeW * 2, 12, 6);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawObstacles() {
    for (const obs of level.obstacles) {
      if (obs.style === 'none') continue; // collision only: the furniture is painted into the scene
      if (drawObstacleArt(obs)) continue;
      if (obs.style === 'awning') { drawAwning(obs); continue; }
      if (obs.style === 'table') { drawTable(obs); continue; }
      if (obs.style === 'crates') { drawCrates(obs); continue; }
      if (obs.style === 'cliff') { if (!Art.sceneLayers('cliff')) drawCliff(obs); continue; }
      ctx.save();
      // Drop shadow
      ctx.fillStyle = 'rgba(27,29,36,0.18)';
      ctx.beginPath();
      ctx.roundRect(obs.x + 8, obs.y + 8, obs.w, obs.h, 10);
      ctx.fill();

      // 2.5D shaded body
      const og = ctx.createLinearGradient(obs.x, obs.y, obs.x + obs.w, obs.y + obs.h);
      og.addColorStop(0, obs.color || '#b45309');
      og.addColorStop(1, '#451a03');
      if ((obs.color || '').toLowerCase() === '#64748b') {
        og.addColorStop(0, '#94a3b8');
        og.addColorStop(1, '#475569');
      }
      ctx.fillStyle = og;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 10);
      ctx.fill();
      ctx.stroke();

      // Top highlight bevel
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.roundRect(obs.x + 6, obs.y + 6, obs.w - 12, 14, 6);
      ctx.fill();

      // Panel / door detail
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(obs.x + 12, obs.y + 28, obs.w - 24, obs.h - 42, 6);
      ctx.stroke();

      ctx.fillStyle = '#fff';
      ctx.font = '700 14px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(obs.label || '', obs.x + obs.w / 2, obs.y + obs.h / 2 + 5);
      ctx.restore();
    }
  }

  function drawCliff(o) {
    ctx.save();
    const g = ctx.createLinearGradient(o.x, o.y, o.x + o.w, o.y + o.h);
    g.addColorStop(0, '#a16207'); g.addColorStop(1, '#713f12');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(o.x - 10, o.y + o.h);
    ctx.lineTo(o.x - 10, o.y + 8);
    ctx.lineTo(o.x + o.w - 6, o.y + 8);
    ctx.lineTo(o.x + o.w + 14, o.y + 60);
    ctx.lineTo(o.x + o.w - 4, o.y + 120);
    ctx.lineTo(o.x + o.w + 22, o.y + 190);
    ctx.lineTo(o.x + o.w + 6, o.y + o.h);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(27,29,36,0.25)'; ctx.lineWidth = 2.5;
    for (const [x1, y1, x2, y2] of [[40, 70, 140, 90], [180, 130, 290, 150], [60, 190, 200, 210]]) {
      ctx.beginPath(); ctx.moveTo(o.x + x1, o.y + y1); ctx.lineTo(o.x + x2, o.y + y2); ctx.stroke();
    }
    // grassy top
    ctx.fillStyle = '#22c55e'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.roundRect(o.x - 12, o.y - 6, o.w + 10, 20, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#16a34a';
    for (let k = 0; k < o.w; k += 22) {
      ctx.beginPath(); ctx.moveTo(o.x + k, o.y - 4); ctx.lineTo(o.x + k + 6, o.y - 16); ctx.lineTo(o.x + k + 12, o.y - 4); ctx.fill();
    }
    ctx.restore();
  }

  function drawAwning(o) {
    ctx.save();
    ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
    // Poles
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(o.x + 10, o.y + o.h, 8, GROUND_Y - o.y - o.h);
    ctx.fillRect(o.x + o.w - 18, o.y + o.h, 8, GROUND_Y - o.y - o.h);
    ctx.strokeRect(o.x + 10, o.y + o.h, 8, GROUND_Y - o.y - o.h);
    ctx.strokeRect(o.x + o.w - 18, o.y + o.h, 8, GROUND_Y - o.y - o.h);
    // Small stall table under the awning
    ctx.fillStyle = '#fde68a';
    ctx.beginPath(); ctx.roundRect(o.x + 6, GROUND_Y - 70, o.w - 12, 20, 6); ctx.fill(); ctx.stroke();
    ctx.font = '24px serif'; ctx.textAlign = 'center';
    ctx.fillText('🍢🍡🥭', o.x + o.w / 2, GROUND_Y - 76);
    // Striped springy canopy (squish animation)
    const squish = Math.sin(time * 6) * 1.5;
    const stripes = 6, sw = o.w / stripes;
    for (let k = 0; k < stripes; k++) {
      ctx.fillStyle = k % 2 ? '#fff' : '#ef4444';
      ctx.beginPath();
      ctx.moveTo(o.x + k * sw, o.y + squish);
      ctx.lineTo(o.x + (k + 1) * sw, o.y + squish);
      ctx.lineTo(o.x + (k + 1) * sw, o.y + o.h);
      ctx.quadraticCurveTo(o.x + (k + 0.5) * sw, o.y + o.h + 12, o.x + k * sw, o.y + o.h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath(); ctx.roundRect(o.x, o.y + squish, o.w, o.h - squish, 6); ctx.stroke();
    ctx.fillStyle = '#1b1d24'; ctx.font = '800 12px Kanit, sans-serif';
    ctx.fillText('เด้ง! ⤴', o.x + o.w / 2, o.y - 6);
    ctx.restore();
  }

  function drawTable(o) {
    ctx.save();
    drawShadow(o.x + o.w / 2, GROUND_Y + 2, o.w * 0.55, 9, 0.22);
    ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 4;
    const top = 18;
    const tg = ctx.createLinearGradient(0, o.y, 0, o.y + top);
    tg.addColorStop(0, '#fef3c7'); tg.addColorStop(1, o.color || '#b45309');
    // Legs
    ctx.fillStyle = o.color || '#b45309';
    ctx.beginPath(); ctx.roundRect(o.x + 12, o.y + top - 2, 16, o.h - top + 2, 4); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(o.x + o.w - 28, o.y + top - 2, 16, o.h - top + 2, 4); ctx.fill(); ctx.stroke();
    // Tablecloth / skirt
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(o.x + 28, o.y + top, o.w - 56, 26);
    ctx.fillStyle = tg;
    ctx.beginPath(); ctx.roundRect(o.x, o.y, o.w, top, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '700 12px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(o.label || '', o.x + o.w / 2, o.y + top + 40);
    ctx.restore();
  }

  function drawCrates(o) {
    ctx.save();
    drawShadow(o.x + o.w / 2, GROUND_Y + 2, o.w * 0.6, 9, 0.22);
    ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
    const fruits = ['🍉', '🍍', '🥭', '🍊', '🥥', '🍌'];
    const ch = 64;
    let k = 0;
    for (let y = o.y + o.h - ch; y >= o.y - 1; y -= ch) {
      const g = ctx.createLinearGradient(o.x, y, o.x + o.w, y + ch);
      g.addColorStop(0, '#fdba74'); g.addColorStop(1, o.color || '#c2410c');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.roundRect(o.x, y, o.w, ch, 6); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(27,29,36,0.35)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(o.x + 8, y + ch / 2); ctx.lineTo(o.x + o.w - 8, y + ch / 2); ctx.stroke();
      ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3.5;
      ctx.font = '26px serif'; ctx.textAlign = 'center';
      ctx.fillText(fruits[k % fruits.length], o.x + o.w / 2, y + ch / 2 + 9);
      k++;
    }
    ctx.restore();
  }


  // ---------- Art: targets ----------
  // Goal image placed so its rim anchor sits on the physics rim (targetX, t.y - 10) and its
  // drawn opening matches the level's opening width (t.w / rimRatio).
  function placeGoalSprite(t, x, img, sp) {
    const w = (t._w0 != null ? t._w0 : t.w) / (sp.rimRatio || 0.8);
    const px = sp.pixels || [img.naturalWidth, img.naturalHeight];
    const h = w * (px[1] / px[0]);
    const ra = sp.rimAnchor || [0.5, 0.2];
    const rimY = t.y + (Art.GOAL_RIM_DY[t.type] != null ? Art.GOAL_RIM_DY[t.type] : -10);
    return { img, x: x - w * ra[0], y: rimY - h * ra[1], w, h, rimY };
  }
  function goalPlacement(t, x, state) {
    const base = Art.GOALS[t.type];
    if (!base) return null;
    let id = `${base}-${state}`;
    // the toilet fills up with pee: switch to the full bowl once it is mostly full
    if (t.type === 'toilet' && level.mode === 'stream' && state !== 'rim' &&
        streamHits / level.streamGoal >= 0.6 && Art.get('goals2/toilet-full')) id = 'goals2/toilet-full';
    const img = Art.get(id) || Art.get(`${base}-idle`);
    const sp = Art.sprite(id) || Art.sprite(`${base}-idle`);
    if (!img || !sp) return null;
    const g = placeGoalSprite(t, x, img, sp);
    g.id = id;
    return g;
  }
  let rimFlashT = 0;
  // Draw a sprite by its bottom-centre at a given width
  function drawSpriteBC(id, cx, bottom, w, flip) {
    const img = Art.get(id);
    if (!img) return null;
    const h = w * (img.naturalHeight / img.naturalWidth);
    ctx.save();
    ctx.translate(cx, bottom);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -h, w, h);
    ctx.restore();
    return { x: cx - w / 2, y: bottom - h, w, h };
  }
  // Art pack v3 targets that are people, vehicles, rows of bowls etc.
  function drawTargetArtV3(t, x, state) {
    const won = state === 'win';
    if (t.type === 'window2') {
      // the friend stuck upstairs waits inside the window frame; the front lip covers his waist
      const g = goalPlacement(t, x, state);
      if (!g) return false;
      ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
      const bob = won ? Math.abs(Math.sin(time * 8)) * -4 : Math.sin(time * 3) * 1.5;
      drawSpriteBC(won ? 'npc/friend-window-happy' : 'npc/friend-window', x + 4, g.y + g.h * 0.86 + bob, 86, false);
      return true;
    }
    if (t.type === 'pinto') {
      // the old temple caretaker sits beside his tiffin box on the sala
      drawSpriteBC(won ? 'npc/caretaker-happy' : 'npc/caretaker', x + 100, 442, 124, false);
      return false;
    }
    if (t.type === 'momlap' && momUnderTarget()) drawMom(true);
    if (t.type === 'friend') {
      // body sits right of centre in the 300px sprite; the hit box covers the body
      drawShadow(x, GROUND_Y + 2, 40, 8, 0.22);
      drawSpriteBC(won ? 'npc/friend-wet' : 'npc/friend-splash', x - 15, GROUND_Y + 4, 150, false);
      return true;
    }
    if (t.type === 'bdayFriend') {
      // face (hit box) = head of the sprite at (180,110) of 360x300
      const w = 198, h = 165, cy = t.y + t.h / 2;
      const top = cy - 110 / 300 * h;
      drawSpriteBC(won ? 'npc/bday-friend-cake' : 'npc/bday-friend', x, top + h, w, false);
      return true;
    }
    if (t.carrier) {
      const c = t.carrier;
      const cx = x + c.dx;
      const bob = t.type === 'boatbasket' ? Math.sin(time * 2.4) * 2 : 0;
      if (t.type === 'boatbasket') {
        // wake ripples on the water
        ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
        for (let i = 0; i < 3; i++) { const k = (time * 0.8 + i / 3) % 1; ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.ellipse(cx, c.bottom - 6, c.w * (0.42 + k * 0.25), 7 + k * 6, 0, 0, Math.PI * 2); ctx.stroke(); }
        ctx.restore();
      } else drawShadow(cx, GROUND_Y + 2, c.w * 0.45, 9, 0.26);
      const r = drawSpriteBC(won && c.win ? c.win : c.id, cx, c.bottom + bob, c.w, targetDir < 0 && t.type !== 'boatbasket' ? false : false);
      if (r && c.wheels) {
        const sc = c.w / 600;
        const spin = (targetX * 0.04) % (Math.PI * 2);
        for (const [wx, wy] of c.wheels) {
          const wimg = Art.get(Math.floor(time * 8) % 2 ? 'npc/car-wheel2' : 'npc/car-wheel1');
          if (!wimg) continue;
          ctx.save(); ctx.translate(r.x + wx * sc, r.y + wy * sc); ctx.rotate(spin);
          ctx.drawImage(wimg, -24, -24, 48, 48); ctx.restore();
        }
      }
      return true;
    }
    if (t.slots) {
      const filled = t.filled || [];
      t.slots.forEach((sx, i) => {
        const st = filled.includes(i) ? 'win' : sx === x ? state : 'idle';
        const g = goalPlacement(t, sx, st === 'win' ? 'win' : st);
        if (g) ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
        if (sx === x && phase !== 'ended') {
          ctx.save(); ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 2;
          const by = g ? g.y - 16 + Math.sin(time * 5) * 3 : t.y - 30;
          ctx.beginPath(); ctx.moveTo(sx - 8, by - 10); ctx.lineTo(sx + 8, by - 10); ctx.lineTo(sx, by); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.restore();
        }
      });
      return true;
    }
    if (t.type === 'lift') {
      const id = won ? 'goals/lift-win' : state === 'rim' ? 'goals/lift-rim' : `goals/lift-${liftFrame}`;
      const img = Art.get(id) || Art.get('goals/lift-idle');
      const sp = Art.sprite('goals/lift-idle');
      if (!img || !sp) return false;
      const g = placeGoalSprite(t, x, img, sp);
      ctx.drawImage(img, g.x, g.y, g.w, g.h);
      // little light above the door
      ctx.save(); ctx.fillStyle = liftFrame === 'open' ? '#4ade80' : liftFrame === 'half' ? '#facc15' : '#ef4444';
      ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, g.y - 8, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
      return true;
    }
    if (t.singer) {
      const g = goalPlacement(t, x, state);
      if (!g) return false;
      const sing = Math.sin(time * 6);
      drawSpriteBC(won ? 'npc/molam-singer-happy' : 'npc/molam-singer', x + 10, g.rimY + 6 + Math.abs(sing) * -3, 124, sing > 0.8);
      ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
      return true;
    }
    if (t.type === 'stallgap') {
      const g = goalPlacement(t, x, state);
      if (!g) return false;
      // a hand waves up from behind the door, begging for tissue
      const wave = Math.sin(time * 5) * 0.18;
      ctx.save(); ctx.translate(x + 8, g.rimY + 40); ctx.rotate(wave);
      const hand = Art.get(won ? 'npc/stall-hand-happy' : 'npc/stall-hand');
      if (hand) ctx.drawImage(hand, -40, -64, 80, 64);
      ctx.restore();
      ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
      return true;
    }
    if (t.ghost) {
      const gx = ghostSide ? t.x : t.ghost.x;
      const gi = Art.get('goals2/urinal-ghost'), gs = Art.sprite('goals2/urinal-ghost');
      if (gi && gs) {
        const g = placeGoalSprite(t, gx + Math.sin(time * 3) * 4, gi, gs);
        ctx.save(); ctx.globalAlpha = 0.55 + Math.sin(time * 4) * 0.15; ctx.drawImage(gi, g.x, g.y, g.w, g.h); ctx.restore();
      }
      return false; // the real urinal is drawn by the normal path
    }
    return false;
  }
  function targetBox() {
    const t = level.target;
    const top = t.y - 140;
    if (t.slots) return { fixed: true, x0: t.slots[0] - 80, w: t.slots[t.slots.length - 1] - t.slots[0] + 160, top };
    if (t.ghost) return { fixed: true, x0: Math.min(t.x, t.ghost.x) - 130, w: Math.abs(t.ghost.x - t.x) + 260, top };
    if (t.carrier) return { off: -200, w: 400, top: t.y - 160 };
    if (t.singer) return { off: -170, w: 340, top: t.y - 230 };
    if (t.type === 'bdayFriend') return { off: -120, w: 240, top: t.y - 60 };
    if (t.type === 'lift') return { off: -130, w: 260, top: t.y - 175 };
    if (t.type === 'momlap') return { off: -170, w: 340, top: t.y - 140 };
    if (t.type === 'pinto') return { off: -120, w: 300, top: t.y - 140 };
    const base = Art.GOALS[t.type], sp = base && Art.sprite(`${base}-idle`);
    const half = sp ? Math.max(120, Math.ceil(((t._w0 || t.w) / (sp.rimRatio || 0.8)) / 2 + 14)) : 120;
    return { off: -half, w: half * 2, top };
  }

  function drawTargetArt(t, x, y, elevated) {
    if (!Art.enabled()) return false;
    const state = phase === 'ended' && playerEmotion === 'win' ? 'win' : rimFlashT > 0 ? 'rim' : 'idle';
    if (drawTargetArtV3(t, x, state)) return true;
    const g = goalPlacement(t, x, state);
    if (!g) return false;
    // contact shadow
    drawShadow(x, g.y + g.h - 2, g.w * 0.42, 7, 0.22);
    // Robot vacuum carrying the basket (moving floor target)
    if (t.moving && !elevated) {
      const vac = Art.get('obstacles/vacuum');
      if (vac) {
        const vw = Math.max(110, g.w * 0.85), vh = vw * (vac.naturalHeight / vac.naturalWidth);
        Art.drawAt(ctx, vac, x, GROUND_Y + 2, vw, vh, 0.5, 1);
      }
    }
    // Market vendor stands behind her tray
    if (t.type === 'tray') {
      const won = phase === 'ended' && playerEmotion === 'win';
      const bodyId = won ? 'npc/cheer' : 'npc/seller';
      const body = Art.get(bodyId);
      if (body) {
        const bw = 124, bh = bw * (body.naturalHeight / body.naturalWidth);
        const bob = Math.sin(time * (t.moving ? 9 : 2.5)) * (t.moving ? 3 : 1.5);
        const bx = x + 6, by = g.rimY + 26 + bob;
        Art.drawAt(ctx, body, bx, by, bw, bh, 0.5, 1);
        const nk = Art.neck(bodyId);
        const nx = bx - bw / 2 + nk[0] * bw, ny = by - bh + nk[1] * bh;
        const head = Art.get(won ? 'adults/seller2' : 'adults/seller1');
        // head in proportion to the shoulders, chin resting on the neck (head art: chin at ~83% height)
        if (head) {
          const hw = bw * 0.58, hh = hw * (head.naturalHeight / head.naturalWidth);
          ctx.drawImage(head, nx - hw * 0.47, ny + bh * 0.13 - hh * 0.83, hw, hh);
        }
      }
    }
    // Toilet / bucket: pee level rises in the bowl
    ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
    if (level.mode === 'stream' && g.id !== 'goals2/toilet-full' && t.type !== 'bush') {
      const ratio = Math.min(1, streamHits / level.streamGoal);
      if (ratio > 0.02) {
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.ellipse(x, g.rimY + 4, (t.w / 2 - 12) * Math.max(0.25, ratio), 5 + 5 * ratio, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    return true;
  }

  // ---------- Art: obstacles ----------
  function obstacleArtId(o) {
    if (o.style === 'cliff') return null;
    if (o.style === 'crates') return 'obstacles/crates';
    if (o.style === 'awning') return 'obstacles/stall';
    if (o.style === 'table') {
      if (level.scene === 'market') return 'obstacles/stand';
      if (level.scene === 'mookata') return 'obstacles/steel';
      return 'obstacles/table';
    }
    const l = o.label || '';
    if (l.includes('ตู้')) return 'obstacles/wardrobe';
    if (l.includes('รั้ว')) return 'obstacles/fence';
    if (l.includes('เคาน์เตอร์')) return 'obstacles/counter';
    return null;
  }
  function drawObstacleArt(o) {
    if (!Art.enabled()) return false;
    const id = obstacleArtId(o);
    const img = id ? Art.get(id) : null;
    if (!img) return false;
    if (o.style === 'awning') {
      // meatball cart under the bouncy canopy; the canopy itself is drawn live (it sags when hit)
      const sw = o.w + 6, sh = sw * (img.naturalHeight / img.naturalWidth);
      drawShadow(o.x + o.w / 2, GROUND_Y + 2, o.w * 0.5, 8, 0.22);
      ctx.save();
      // hide the cart's own roof under our canopy line
      ctx.beginPath(); ctx.rect(o.x - 20, o.y + o.h - 4, o.w + 40, GROUND_Y - o.y + 10); ctx.clip();
      Art.drawAt(ctx, img, o.x + o.w / 2, GROUND_Y + 2, sw, Math.max(sh, GROUND_Y - o.y + 6), 0.5, 1);
      ctx.restore();
      return true;
    }
    drawShadow(o.x + o.w / 2, GROUND_Y + 2, o.w * 0.55, 9, 0.22);
    ctx.drawImage(img, o.x, o.y, o.w, o.h + 2);
    return true;
  }
  // Canopy that sags for a moment after a bounce
  let canopySagT = 0;
  function drawCanopies() {
    for (const o of level.obstacles) {
      if (o.style !== 'awning') continue;
      const img = canopySagT > 0 ? (Art.get('obstacles/canopy-sag') || Art.get('obstacles/sag')) : Art.get('obstacles/canopy');
      if (!img) continue;
      const w = o.w + 16, h = w * (img.naturalHeight / img.naturalWidth);
      const squash = canopySagT > 0 ? 1 + Math.sin(canopySagT * 30) * 0.06 : 1;
      ctx.drawImage(img, o.x - 8, o.y - 6, w, h * squash);
    }
  }

  function drawTarget() {
    const t = level.target;
    const x = targetX;
    const y = t.y;
    ctx.save();

    const elevated = t.y < GROUND_Y - 80;
    const artDone = drawTargetArt(t, x, y, elevated);
    if (!artDone) {
    // Contact shadow (on table top if elevated)
    if (elevated) drawShadow(x, t.y + (t.type === 'bowl' ? 38 : 14), t.w * 0.5, 6, 0.22);
    else drawShadow(x, GROUND_Y + 3, t.w * 0.56, 11, 0.24);

    // Roomba base if moving on the floor!
    if (t.moving && !elevated) {
      const rg = ctx.createLinearGradient(x - 58, GROUND_Y - 26, x + 58, GROUND_Y);
      rg.addColorStop(0, '#475569');
      rg.addColorStop(1, '#0f172a');
      ctx.fillStyle = rg;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(x - 62, GROUND_Y - 26, 124, 26, 13);
      ctx.fill(); ctx.stroke();
      // Cute glowing eyes on Roomba!
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(x - 16, GROUND_Y - 13, 4.5, 0, Math.PI * 2);
      ctx.arc(x + 16, GROUND_Y - 13, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - 6, GROUND_Y - 11);
      ctx.quadraticCurveTo(x, GROUND_Y - 6, x + 6, GROUND_Y - 11);
      ctx.stroke();
    }

    if (t.type === 'toilet') {
      // Cute glossy smiling cartoon toilet
      const tg = ctx.createLinearGradient(x - 45, y - 55, x + 55, y + 40);
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(1, '#e2e8f0');
      ctx.fillStyle = tg;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(x + 28, y - 62, 36, 92, 10);
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(x - 36, y + 8, 56, 32, 10);
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x - 8, y + 6, 48, 22, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // Fill water meter inside bowl
      const ratio = Math.min(1, streamHits / level.streamGoal);
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.ellipse(x - 8, y + 6, 36 * Math.max(0.2, ratio), 13 * Math.max(0.25, ratio), 0, 0, Math.PI * 2);
      ctx.fill();
      // Cute smile on tank!
      drawCuteFace(x + 46, y - 24, 0.52, ratio > 0.6 ? 'excited' : 'happy', '#1b1d24');

      // Progress bar above toilet
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(x - 45, y - 86, 90, 14, 999);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.roundRect(x - 43, y - 84, 86 * ratio, 10, 999);
      ctx.fill();
    } else if (['bowl', 'tray', 'grill', 'urinal', 'bush', 'bucket'].includes(t.type)) {
      drawSpecialTarget(t, x, y);
    } else {
      const colorMap = {
        toybox: ['#c084fc', '#7e22ce'],
        basket: ['#fb923c', '#ea580c'],
        trashBin: ['#34d399', '#059669'],
        broomBin: ['#818cf8', '#4f46e5'],
      };
      const [cLight, cDark] = colorMap[t.type] || colorMap.basket;
      const bg = ctx.createLinearGradient(x - t.w / 2, y, x + t.w / 2, y + 40);
      bg.addColorStop(0, cLight);
      bg.addColorStop(1, cDark);
      ctx.fillStyle = bg;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x - t.w / 2, y - 10);
      ctx.lineTo(x + t.w / 2, y - 10);
      ctx.lineTo(x + t.w / 2 - 14, y + 38);
      ctx.lineTo(x - t.w / 2 + 14, y + 38);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Specular vertical highlight
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(x - t.w / 2 + 10, y - 6);
      ctx.lineTo(x - t.w / 2 + 24, y - 6);
      ctx.lineTo(x - t.w / 2 + 30, y + 34);
      ctx.lineTo(x - t.w / 2 + 18, y + 34);
      ctx.closePath();
      ctx.fill();

      // Cute smiling face on basket/bin!
      drawCuteFace(x, y + 18, 0.85, phase === 'ended' && playerEmotion === 'win' ? 'excited' : 'happy', '#1b1d24');

      // Rim
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(x, y - 10, t.w / 2 + 3, 12, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(27,29,36,0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y - 10, t.w / 2 - 8, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    }

    // Clothes already in the basket peek out over the rim
    if (basketPile.length) {
      ctx.save();
      ctx.font = '26px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      basketPile.forEach((it, i) => {
        const ox = ((i % 4) - 1.5) * Math.min(26, t.w / 5);
        ctx.save();
        ctx.translate(x + ox, y - 18 - Math.floor(i / 4) * 10);
        ctx.rotate(((i * 37) % 7 - 3) * 0.12);
        drawItemIcon(ctx, it, 30);
        ctx.restore();
      });
      ctx.restore();
    }
    // Fill meter for pee targets (toilet draws its own)
    if (level.mode === 'stream' && t.type !== 'toilet') {
      const ratio = Math.min(1, streamHits / level.streamGoal);
      ctx.save();
      ctx.fillStyle = '#e2e8f0'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(x - 45, y - 96, 90, 14, 999); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.beginPath(); ctx.roundRect(x - 43, y - 94, 86 * ratio, 10, 999); ctx.fill();
      ctx.restore();
    }

    // Label pill (above elevated targets, below floor ones)
    if (elevated) {
      ctx.save();
      ctx.translate(0, y - 58 - (GROUND_Y + 9));
    }
    ctx.fillStyle = 'rgba(255,253,245,0.92)';
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(x - 68, GROUND_Y + 9, 136, 24, 999);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1b1d24';
    ctx.font = '800 13px Kanit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🎯 ' + (t.label || ''), x, GROUND_Y + 26);
    if (elevated) ctx.restore();
    ctx.restore();
  }

  function drawSpecialTarget(t, x, y) {
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 4;
    const hw = t.w / 2;
    if (t.type === 'bowl') {
      const bg = ctx.createLinearGradient(x - hw, y, x + hw, y + 38);
      bg.addColorStop(0, '#e0f2fe'); bg.addColorStop(1, '#38bdf8');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(x - hw, y - 10);
      ctx.bezierCurveTo(x - hw, y + 30, x - hw * 0.4, y + 38, x, y + 38);
      ctx.bezierCurveTo(x + hw * 0.4, y + 38, x + hw, y + 30, x + hw, y - 10);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      drawCuteFace(x, y + 14, 0.75, phase === 'ended' && playerEmotion === 'win' ? 'excited' : 'happy');
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.ellipse(x, y - 10, hw + 2, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath(); ctx.ellipse(x, y - 9, hw - 8, 5.5, 0, 0, Math.PI * 2); ctx.fill();
      // Whisk sticking out
      ctx.font = '30px serif'; ctx.textAlign = 'center';
      ctx.save(); ctx.translate(x + hw - 10, y - 22); ctx.rotate(0.5); ctx.fillText('🥄', 0, 0); ctx.restore();
    } else if (t.type === 'tray') {
      ctx.fillStyle = '#e5e7eb';
      ctx.beginPath();
      ctx.moveTo(x - hw, y - 10); ctx.lineTo(x + hw, y - 10);
      ctx.lineTo(x + hw - 10, y + 12); ctx.lineTo(x - hw + 10, y + 12);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.ellipse(x, y - 10, hw + 2, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = '20px serif'; ctx.textAlign = 'center';
      ctx.fillText('🪙💵', x, y - 6);
      // Vendor behind the tray
      ctx.save();
      ctx.translate(x + hw * 0.2, y - 82);
      CharacterStudio.drawHead(ctx, 'mom', 22, phase === 'ended' && playerEmotion === 'win' ? 'win' : 'normal');
      ctx.restore();
    } else if (t.type === 'urinal') {
      // Wall-mounted men's urinal with flush pipe
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(x + hw * 0.1, y - 110, 8, 70);
      ctx.strokeRect(x + hw * 0.1, y - 110, 8, 70);
      const ug = ctx.createLinearGradient(x - hw, y - 40, x + hw, y + 50);
      ug.addColorStop(0, '#ffffff'); ug.addColorStop(1, '#cbd5e1');
      ctx.fillStyle = ug;
      ctx.beginPath();
      ctx.moveTo(x - hw, y - 40);
      ctx.quadraticCurveTo(x, y - 56, x + hw, y - 40);
      ctx.lineTo(x + hw, y + 30);
      ctx.quadraticCurveTo(x, y + 62, x - hw, y + 30);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath(); ctx.ellipse(x - 4, y + 6, hw * 0.62, 26, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const ratio = Math.min(1, streamHits / level.streamGoal);
      ctx.fillStyle = 'rgba(250,204,21,0.8)';
      ctx.beginPath(); ctx.ellipse(x - 4, y + 22, hw * 0.5 * Math.max(0.15, ratio), 8 * Math.max(0.2, ratio), 0, 0, Math.PI * 2); ctx.fill();
      drawCuteFace(x + 4, y - 22, 0.6, phase === 'ended' && playerEmotion === 'win' ? 'excited' : 'happy');
      ctx.fillStyle = '#93c5fd';
      ctx.beginPath(); ctx.arc(x - 4, y + 26, 4, 0, Math.PI * 2); ctx.fill(); // deodorizer ball
    } else if (t.type === 'bush') {
      const sway = Math.sin(time * 2) * 3;
      for (const [ox, oy, r, col] of [[-hw * 0.6, 10, hw * 0.5, '#15803d'], [hw * 0.55, 12, hw * 0.48, '#15803d'], [0, -10, hw * 0.62, '#22c55e'], [-hw * 0.3, 0, hw * 0.45, '#16a34a'], [hw * 0.28, -2, hw * 0.45, '#16a34a']]) {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x + ox + sway * (oy < 0 ? 1 : 0.4), y + oy + 12, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      for (const [ox, oy] of [[-30, -8], [22, -20], [38, 14], [-8, 18]]) {
        ctx.fillStyle = '#f472b6';
        ctx.beginPath(); ctx.arc(x + ox, y + oy + 6, 5, 0, Math.PI * 2); ctx.fill();
      }
      drawCuteFace(x, y + 14, 0.75, phase === 'ended' && playerEmotion === 'win' ? 'excited' : 'happy');
    } else if (t.type === 'bucket') {
      const bg = ctx.createLinearGradient(x - hw, y, x + hw, y + 30);
      bg.addColorStop(0, '#e2e8f0'); bg.addColorStop(1, '#64748b');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(x - hw, y - 10); ctx.lineTo(x + hw, y - 10);
      ctx.lineTo(x + hw - 12, y + 40); ctx.lineTo(x - hw + 12, y + 40);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y - 10, hw * 0.95, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke(); // handle
      ctx.lineWidth = 4;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath(); ctx.ellipse(x, y - 10, hw + 2, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const ratio = Math.min(1, streamHits / level.streamGoal);
      ctx.fillStyle = 'rgba(250,204,21,0.85)';
      ctx.beginPath(); ctx.ellipse(x, y - 9, (hw - 6) * Math.max(0.2, ratio), 6 * Math.max(0.3, ratio), 0, 0, Math.PI * 2); ctx.fill();
      drawCuteFace(x, y + 16, 0.75, phase === 'ended' && playerEmotion === 'win' ? 'excited' : 'happy');
    } else if (t.type === 'grill') {
      // Clay charcoal stove + domed grill
      ctx.fillStyle = '#9a3412';
      ctx.beginPath(); ctx.roundRect(x - hw * 0.7, y - 2, hw * 1.4, 16, 6); ctx.fill(); ctx.stroke();
      const glow = 0.5 + 0.5 * Math.sin(time * 5);
      ctx.fillStyle = `rgba(249,115,22,${0.5 + glow * 0.4})`;
      ctx.fillRect(x - hw * 0.5, y + 2, hw, 6);
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath(); ctx.ellipse(x, y - 10, hw + 2, 12, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.beginPath(); ctx.ellipse(x, y - 13, hw * 0.45, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(27,29,36,0.5)'; ctx.lineWidth = 1.5;
      for (let k = -3; k <= 3; k++) { ctx.beginPath(); ctx.moveTo(x + k * 9, y - 20); ctx.lineTo(x + k * 12, y - 2); ctx.stroke(); }
      // Soup moat
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(x, y - 8, hw - 4, 9, 0, 0, Math.PI); ctx.stroke();
      ctx.font = '22px serif'; ctx.textAlign = 'center';
      ctx.fillText('🥬', x - hw + 8, y - 12);
    }
  }

  function drawCoins() {
    for (const c of coins) {
      if (c.taken) continue;
      const bob = Math.sin(time * 4 + c.x * 0.05) * 6;
      const spin = Math.cos(time * 3.5 + c.x * 0.04);
      const scaleX = Math.max(0.28, Math.abs(spin));
      ctx.save();
      ctx.translate(c.x, c.y + bob);
      // Soft halo glow
      ctx.fillStyle = 'rgba(250,204,21,0.26)';
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.scale(scaleX, 1);
      const cg = ctx.createRadialGradient(-5, -5, 2, 0, 0, 16);
      cg.addColorStop(0, '#fef9c3');
      cg.addColorStop(0.65, '#facc15');
      cg.addColorStop(1, '#d97706');
      ctx.fillStyle = cg;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.font = '800 16px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('฿', 0, 6);
      ctx.restore();
    }
  }

  function drawPlayer() {
    if (C && Art.enabled() && drawCityHero()) return;
    if (Art.enabled() && drawHeroArt()) return;
    // Hand-drawn body in the same style as the hero art (used while undressing, and as fallback)
    const px = level.playerX;
    const py = playerBaseY();
    const peeing = level.mode === 'stream';
    const bob = Math.sin(time * 3.4) * 2;
    const INK = '#1b1d24', SKIN = '#f8c79b', SKIN_D = '#e9a877', TEAL = '#16a394', NAVY = '#2b2d6e';
    const ud = undress;
    const ut = ud ? Math.min(1, ud.t) : 0;
    const shirtOn = !outfit || outfit.shirt;
    const pantsOn = !outfit || outfit.pants || peeing;
    ctx.save();
    drawShadow(px, py + 2, 36, 9, 0.24);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let lean = phase === 'aim' && !peeing ? -((angleDeg - 20) * 0.004) : 0;
    let hop = 0;
    if (ud && ud.item === 'pants') hop = -Math.abs(Math.sin(ut * Math.PI * 3)) * 14;
    if (ud && ud.item === 'sock') lean = Math.sin(ut * Math.PI) * 0.4;
    if (phase === 'ended' && playerEmotion === 'win') hop = -Math.abs(Math.sin(time * 6)) * 10;
    ctx.translate(px, py + hop);
    ctx.rotate(lean);

    const limb = (x1, y1, x2, y2, w, col) => {
      ctx.strokeStyle = INK; ctx.lineWidth = w + 5;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    const hipY = -56 + bob;
    const liftL = ud && ud.item === 'pants' ? -14 : 0; // hopping on one leg
    const footL = { x: -14, y: -6 + liftL }, footR = { x: 14, y: -6 };

    // Legs
    limb(-10, hipY, footL.x, footL.y - 6, 12, SKIN);
    limb(10, hipY, footR.x, footR.y - 6, 12, SKIN);
    // Feet: striped socks / bare / sneakers
    const foot = (f, kind) => {
      ctx.lineWidth = 3.5; ctx.strokeStyle = INK;
      if (kind === 'sock') {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.roundRect(f.x - 9, f.y - 16, 22, 20, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = TEAL; ctx.fillRect(f.x - 7, f.y - 12, 17, 3); ctx.fillRect(f.x - 7, f.y - 7, 17, 3);
      } else if (kind === 'bare') {
        ctx.fillStyle = SKIN;
        ctx.beginPath(); ctx.ellipse(f.x + 2, f.y - 3, 12, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else {
        ctx.fillStyle = '#f28c28';
        ctx.beginPath(); ctx.roundRect(f.x - 10, f.y - 10, 26, 14, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff3d6'; ctx.fillRect(f.x - 8, f.y, 22, 3);
      }
    };
    if (outfit) {
      foot(footL, outfit.socks >= 2 ? 'sock' : 'bare');
      foot(footR, outfit.socks >= 1 ? 'sock' : 'bare');
    } else { foot(footL, 'shoe'); foot(footR, 'shoe'); }

    // Underwear
    if (outfit && outfit.undies) {
      ctx.fillStyle = '#38bdf8'; ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-20, hipY - 6); ctx.lineTo(20, hipY - 6); ctx.lineTo(16, hipY + 10); ctx.lineTo(4, hipY + 14);
      ctx.lineTo(-4, hipY + 14); ctx.lineTo(-16, hipY + 10); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-18, hipY - 2); ctx.lineTo(18, hipY - 2); ctx.stroke();
    }
    // Shorts (navy with white side stripes, matching the hero art)
    if (pantsOn) {
      ctx.fillStyle = NAVY; ctx.strokeStyle = INK; ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-23, hipY - 10); ctx.lineTo(23, hipY - 10); ctx.lineTo(25, hipY + 24); ctx.lineTo(3, hipY + 24);
      ctx.lineTo(0, hipY + 10); ctx.lineTo(-3, hipY + 24); ctx.lineTo(-25, hipY + 24); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-20, hipY - 6); ctx.lineTo(-21, hipY + 21); ctx.moveTo(20, hipY - 6); ctx.lineTo(21, hipY + 21); ctx.stroke();
    }
    // Towel wrap
    if (outfit && outfit.towel) {
      const k = ud && ud.item === 'undies' ? Math.min(1, ut / 0.3) : 1;
      ctx.save();
      ctx.translate(0, hipY + 4);
      ctx.scale(k, 1);
      ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.roundRect(-27, -16, 54, 40, 9); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3;
      for (const yy of [-5, 9]) { ctx.beginPath(); ctx.moveTo(-24, yy); ctx.lineTo(24, yy); ctx.stroke(); }
      ctx.strokeStyle = INK; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(12, -14); ctx.lineTo(18, 20); ctx.stroke();
      ctx.restore();
    }

    // Torso
    const tTop = -116 + bob;
    ctx.strokeStyle = INK; ctx.lineWidth = 4.5;
    ctx.fillStyle = shirtOn ? TEAL : SKIN;
    ctx.beginPath(); ctx.roundRect(-25, tTop, 50, 62, 16); ctx.fill(); ctx.stroke();
    if (shirtOn) {
      // sleeves + lightning bolt
      ctx.fillStyle = TEAL;
      ctx.beginPath(); ctx.roundRect(-33, tTop + 2, 16, 20, 7); ctx.roundRect(17, tTop + 2, 16, 20, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#facc15'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(4, tTop + 12); ctx.lineTo(-8, tTop + 34); ctx.lineTo(0, tTop + 34); ctx.lineTo(-5, tTop + 52);
      ctx.lineTo(10, tTop + 27); ctx.lineTo(2, tTop + 27); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      ctx.strokeStyle = SKIN_D; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(-8, tTop + 22, 6, 0.2, Math.PI - 0.2); ctx.arc(8, tTop + 22, 6, 0.2, Math.PI - 0.2); ctx.stroke();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(0, tTop + 44, 2, 0, Math.PI * 2); ctx.fill();
    }

    // Arms
    const rad = (angleDeg * Math.PI) / 180;
    let handX, handY;
    const shL = { x: -22, y: tTop + 10 }, shR = { x: 22, y: tTop + 10 };
    const hand = (x, y) => { ctx.fillStyle = SKIN; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); };
    if (peeing) {
      handX = 10; handY = hipY + 4;
      limb(shL.x, shL.y, -2, hipY + 2, 10, SKIN); limb(shR.x, shR.y, 12, hipY + 4, 10, SKIN);
      hand(-2, hipY + 2); hand(12, hipY + 4);
    } else if (ud && ud.item === 'shirt' && ut < 0.55) {
      limb(shL.x, shL.y, -16, tTop - 64, 10, SKIN); limb(shR.x, shR.y, 16, tTop - 64, 10, SKIN);
      hand(-16, tTop - 64); hand(16, tTop - 64);
      handX = 16; handY = tTop - 64;
    } else {
      handX = 9 + Math.cos(rad) * 40;
      handY = -88 + bob - Math.sin(rad) * 40;
      const down = ud && (ud.item === 'pants' || ud.item === 'sock' || ud.item === 'undies');
      limb(shL.x, shL.y, down ? -18 : -30, down ? hipY + 8 : tTop + 50, 10, SKIN);
      hand(down ? -18 : -30, down ? hipY + 8 : tTop + 50);
      limb(shR.x, shR.y, handX, handY, 10, SKIN);
      hand(handX, handY);
    }

    // Head (custom photo or preset)
    ctx.save();
    ctx.translate(0, tTop - 24 + bob * 0.3);
    const emo = peeing && phase === 'streaming' ? 'win' : playerEmotion;
    CharacterStudio.drawHead(ctx, 'player', 30, emo);
    ctx.restore();

    // Garment flying off the body during the undress animation
    if (ud) {
      let sx = 0, sy = -84, ex = handX, ey = handY, mx = 0, my = -190;
      if (ud.item === 'pants') { sy = -40; my = -8; }
      if (ud.item === 'sock') { sx = 14; sy = -10; mx = 26; my = -34; }
      if (ud.item === 'undies') { sy = -50; my = -8; }
      const a0 = ud.item === 'undies' ? 0.35 : 0;
      if (ut >= a0) {
        const u = (ut - a0) / (1 - a0);
        let ix, iy;
        if (u < 0.5) { const k = u / 0.5; ix = sx + (mx - sx) * k; iy = sy + (my - sy) * k; }
        else { const k = (u - 0.5) / 0.5; ix = mx + (ex - mx) * k; iy = my + (ey - my) * k; }
        ctx.save();
        ctx.translate(ix, iy);
        ctx.rotate(Math.sin(ut * 10) * 0.3);
        drawItemIcon(ctx, ud.item, (PROJECTILE_TYPES[ud.item].radius || 18) * 2.2);
        ctx.restore();
      }
    }
    ctx.restore();

    // Name tag pill
    const pname = CharacterStudio.get('player').name;
    ctx.save();
    ctx.fillStyle = 'rgba(255,253,245,0.92)';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(px - 36, py + 10, 72, 22, 999); ctx.fill(); ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = '700 12px Kanit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(pname, px, py + 25);
    ctx.restore();
  }

  // ---------- Art: characters ----------
  // Body image anchored bottom-centre at the origin, head placed on its neck point.
  function drawBodyWithHead(bodyId, w, slot, headR, emotion, opts = {}) {
    const img = Art.get(bodyId);
    if (!img) return false;
    const h = w * (img.naturalHeight / img.naturalWidth);
    const flip = !!opts.flip;
    ctx.save();
    if (opts.rot) ctx.rotate(opts.rot);
    ctx.save();
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -h, w, h);
    ctx.restore();
    const nk = Art.neck(bodyId);
    if (nk && slot) {
      let nx = -w / 2 + nk[0] * w;
      if (flip) nx = -nx;
      const ny = -h + nk[1] * h;
      ctx.save();
      ctx.translate(nx + (opts.headDx || 0), ny - headR * (opts.chin != null ? opts.chin : 0.8) + (opts.headDy || 0));
      if (opts.headRot) ctx.rotate(opts.headRot);
      CharacterStudio.drawHead(ctx, slot, headR, emotion);
      ctx.restore();
    }
    ctx.restore();
    return true;
  }

  // Undress levels: which strip body matches the clothes still on
  function stripPose() {
    if (!outfit) return null;
    if (undress && undress.item === 'shirt' && undress.t < 0.75) return 'strip-pull';
    if (outfit.towel) return 'strip-towel';
    if (!outfit.pants) return 'strip-underwear';
    if (!outfit.shirt) return 'strip-shirtless';
    return null; // fully dressed (socks-only level) → normal poses
  }
  // The garment that just came off flies from the body to the hand (art mode)
  function drawUndressGarmentArt(px, py) {
    const ud = undress;
    const ut = Math.min(1, ud.t);
    const a0 = ud.item === 'undies' ? 0.35 : ud.item === 'shirt' ? 0.55 : 0;
    if (ut < a0) return;
    const hand = getHandPos();
    let sx = 0, sy = -84, mx = 0, my = -190;
    if (ud.item === 'shirt') { sy = -120; my = -170; }
    if (ud.item === 'pants') { sy = -40; my = -8; }
    if (ud.item === 'sock') { sx = 14; sy = -10; mx = 26; my = -34; }
    if (ud.item === 'undies') { sy = -50; my = -8; }
    const u = (ut - a0) / (1 - a0);
    let ix, iy;
    if (u < 0.5) { const k = u / 0.5; ix = px + sx + (mx - sx) * k; iy = py + sy + (my - sy) * k; }
    else { const k = (u - 0.5) / 0.5; ix = px + mx + (hand.x - px - mx) * k; iy = py + my + (hand.y - py - my) * k; }
    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(Math.sin(ut * 10) * 0.3);
    drawItemIcon(ctx, ud.item, (PROJECTILE_TYPES[ud.item].radius || 18) * 2.2);
    ctx.restore();
  }
  function heroRunOffset() {
    if (!(heroRunT > 0.35) || !Art.enabled() || !Art.get('hero/walk1')) return 0;
    return -Math.min(110, (heroRunT - 0.35) * 260);
  }
  function heroPose() {
    if (level.drunk && Art.get('hero/drunk-idle')) {
      if (phase === 'ended') return playerEmotion === 'win' ? 'drunk-win' : 'drunk-fall';
      if (phase === 'scold') return 'drunk-fall';
      if (hiccupKick > 0) return 'drunk-hiccup';
      return phase === 'streaming' ? 'drunk-pee' : 'drunk-idle';
    }
    if (level.mode === 'stream' && phase !== 'ended' && Art.get('hero/pee')) return 'pee';
    const strip = stripPose();
    if (strip && Art.get('hero/' + strip)) return strip;
    if (phase === 'ended') return playerEmotion === 'win' ? 'win' : (momState.caught ? 'hit' : 'shock');
    if (phase === 'scold') return 'shock';
    if (level.mode === 'stream') return 'idle';
    if (throwPoseT > 0) return 'throw';
    if (pull.active && pull.valid) return 'aim';
    if (shockPoseT > 0) return 'shock';
    return 'idle';
  }
  function drawHeroArt() {
    const pose = heroPose();
    // Caught: run away in panic (4-frame walk cycle, faster), body only — the game is already over
    let runDx = 0, runFlip = false;
    let id = 'hero/' + pose;
    if (pose === 'hit' && heroRunOffset() < 0) {
      id = 'hero/walk' + (1 + Math.floor(heroRunT * 14) % 4);
      runFlip = true;
      runDx = heroRunOffset();
    }
    const img = Art.get(id);
    const sp = Art.sprite(id);
    if (!img || !sp) return false;
    const [w, h] = Art.unitSize(id, img);
    const px = level.playerX + runDx, py = playerBaseY();
    drawShadow(px + (pose === 'hit' && !runFlip ? -20 : 0), py + 2, pose === 'aim' || pose === 'throw' ? 50 : 34, 9, 0.24);
    let sy = 1, sx = 1, rot = 0, hop = 0;
    if (pose === 'idle') { sy = 1 + Math.sin(time * 3.4) * 0.015; }
    if (pose === 'aim') { rot = -(angleDeg - 35) * 0.003 - pull.power * 0.06; sx = 1 - pull.power * 0.04; }
    if (pose === 'win') hop = -Math.abs(Math.sin(time * 6)) * 10;
    if (pose === 'shock') sx = 1 + Math.sin(time * 40) * 0.01;
    if (pose === 'hit') { rot = runFlip ? 0 : -0.15; hop = runFlip ? -Math.abs(Math.sin(heroRunT * 14)) * 5 : -8; }
    if (pose.startsWith('strip')) {
      // the strip bodies have one pose each: lean them for aim / throw / win so the throw still reads
      sy = 1 + Math.sin(time * 3.4) * 0.015;
      if (pose === 'strip-pull') { sx = 1 + Math.sin(time * 18) * 0.02; }
      else if (phase === 'ended' && playerEmotion === 'win') hop = -Math.abs(Math.sin(time * 6)) * 10;
      else if (throwPoseT > 0) rot = 0.1 * (throwPoseT / 0.38);
      else if (pull.active && pull.valid) { rot = -0.05 - pull.power * 0.07; sx = 1 - pull.power * 0.04; }
      else if (shockPoseT > 0 || (phase === 'ended' && playerEmotion !== 'win')) sx = 1 + Math.sin(time * 40) * 0.012;
    }
    if (pose === 'pee') sy = 1 + Math.sin(time * 2.2) * 0.008;
    const drunk = pose.startsWith('drunk');
    if (drunk && pose !== 'drunk-fall') rot = Math.sin(time * 1.6) * 0.04 + (pose === 'drunk-hiccup' ? -0.05 : 0);
    ctx.save();
    ctx.translate(px, py + hop);
    if (runFlip) ctx.scale(-1, 1);
    ctx.rotate(rot);
    ctx.scale(sx, sy);
    ctx.drawImage(img, -w / 2, -h, w, h);
    // Pee stream leaves the shorts (cartoon, nothing explicit) — only for the front-facing fallback pose
    if (pose !== 'pee' && !drunk && level.mode === 'stream' && phase === 'streaming') {
      const hand = getHandPos();
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(4, -46); ctx.quadraticCurveTo(16, -60, hand.x + 6 - px, hand.y - py); ctx.stroke();
    }
    const nk = Art.neck(id) || [0.5, 0];
    const ended = phase === 'ended';
    const emo = pose === 'win' || (ended && playerEmotion === 'win') ? 'win'
      : pose === 'shock' || pose === 'hit' || (ended && pose.startsWith('strip')) ? 'shock'
      : level.mode === 'stream' && phase === 'streaming' ? 'win'
      : playerEmotion === 'shock' ? 'shock' : 'normal';
    ctx.save();
    // pull pose: the head pops out of the shirt collar a little later
    const pullDy = pose === 'strip-pull' ? Math.max(0, 0.45 - (undress ? undress.t : 1)) * 30 : 0;
    ctx.translate(-w / 2 + nk[0] * w, -h + nk[1] * h - 24 + pullDy);
    ctx.rotate(pose === 'aim' ? -0.08 : pose === 'hit' ? -0.5 : pose === 'throw' ? 0.12 : pose === 'pee' ? -0.12 + Math.sin(time * 1.3) * 0.04
      : pose === 'drunk-fall' ? -0.4 : drunk ? Math.sin(time * 1.9) * 0.1 : Math.sin(time * 1.7) * 0.03);
    const pcfg = CharacterStudio.get('player');
    const drunkFace = drunk && !(pcfg.mode === 'photo' && pcfg.dataUrl) && Art.get(pose === 'drunk-hiccup' ? 'faces/player-drunk-hiccup' : 'faces/player-drunk');
    if (drunk && drunkFace && pose !== 'drunk-win') {
      const fw = 64, fh = fw * (drunkFace.naturalHeight / drunkFace.naturalWidth);
      ctx.drawImage(drunkFace, -fw / 2, -fh + 30, fw, fh);
    } else CharacterStudio.drawHead(ctx, 'player', 30, emo);
    if (drunk) {
      const st = Art.get('fx/dizzy-stars');
      if (st) { ctx.save(); ctx.rotate(Math.sin(time * 3) * 0.3); ctx.drawImage(st, -36, -64, 72, 36); ctx.restore(); }
    }
    ctx.restore();
    if (pose === 'drunk-hiccup') {
      const hic = Art.get('fx/hic');
      if (hic) { ctx.save(); ctx.globalAlpha = Math.min(1, hiccupKick * 3); ctx.drawImage(hic, 10, -h - 30 - (0.55 - hiccupKick) * 40, 60, 40); ctx.restore(); }
    }
    ctx.restore();
    if (undress) drawUndressGarmentArt(px, py);
    // Name tag pill
    const pname = CharacterStudio.get('player').name;
    ctx.save();
    ctx.fillStyle = 'rgba(255,253,245,0.92)';
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(px - 36, py + 10, 72, 22, 999); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1b1d24';
    ctx.font = '700 12px Kanit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(pname, px, py + 25);
    ctx.restore();
    return true;
  }

  // Restroom auntie (pee-2): her own body + face art, mop instead of a slipper
  function isJanitor() { return !!(level.mom && (level.mom.kind === 'janitor' || level.mom.name === 'ป้าแม่บ้าน')); }
  function drawJanitorArt(stepBob) {
    const st = momState.state;
    let body = 'npc/janitor-walk', face = 'adults/janitor-face', flip = false, rot = 0;
    if (momState.slipper || (phase === 'ended' && momState.caught) || phase === 'scold') { body = 'npc/janitor-angry'; face = 'adults/janitor-face-furious'; }
    else if (st === 'watching') { body = 'npc/janitor-watch'; face = 'adults/janitor-face-suspicious'; }
    else if (st === 'leaving') { flip = true; rot = Math.sin(time * 12) * 0.04; }
    else rot = Math.sin(time * 12) * 0.04;
    const img = Art.get(body), fimg = Art.get(face);
    if (!img || !fimg) return false;
    const H = 132, w = H * (img.naturalWidth / img.naturalHeight);
    drawShadow(0, 2, 40, 10, 0.24);
    ctx.save();
    ctx.translate(0, -stepBob * 0.6);
    ctx.rotate(rot);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -H, w, H);
    const nk = Art.neck(body) || [0.5, 0];
    const fw = 60, fh = fw * (fimg.naturalHeight / fimg.naturalWidth);
    const nx = -w / 2 + nk[0] * w, ny = -H + nk[1] * H;
    const tilt = st === 'watching' ? -0.12 + Math.sin(time * 2) * 0.05 : Math.sin(time * 6) * 0.04;
    ctx.translate(nx, ny + 8);
    ctx.rotate(tilt);
    ctx.drawImage(fimg, -fw / 2, -fh, fw, fh);
    ctx.restore();
    return true;
  }
  // Fixed watchers of art pack v3: teacher at the board, presenter, mom on the bench
  function drawWatcherArt() {
    const k = level.mom.kind, st = momState.state;
    const caught = momState.caught || phase === 'scold' || (phase === 'ended' && momState.caught);
    const won = phase === 'ended' && playerEmotion === 'win';
    drawShadow(0, 2, 44, 10, 0.24);
    if (k === 'teacher') {
      const body = caught ? 'npc/teacher-angry' : st === 'hidden' ? 'npc/teacher-write' : 'npc/teacher-turn';
      const face = caught ? 'adults/teacher-face-furious' : st === 'hidden' ? 'adults/teacher-face' : 'adults/teacher-face-suspicious';
      ctx.save();
      if (st === 'hidden' && !caught) ctx.translate(Math.sin(time * 9) * 1.5, 0);
      const ok = drawBodyFace(body, face, 150, { faceW: 54 });
      ctx.restore();
      return ok;
    }
    if (k === 'presenter') {
      const body = st === 'hidden' && !caught ? 'npc/presenter' : 'npc/presenter-look';
      const img = Art.get(body);
      if (!img) return false;
      const H = 150, w = H * (img.naturalWidth / img.naturalHeight);
      return drawBodyWithHead(body, w, 'boss', 27, caught ? 'angry' : st === 'hidden' ? 'normal' : 'watch', { chin: 0.75 });
    }
    if (k === 'momsit') {
      const body = won ? 'mom/sit-happy' : st === 'hidden' ? 'mom/sit' : 'mom/sit-surprised';
      const img = Art.get(body);
      if (!img) return false;
      const H = 150, w = H * (img.naturalWidth / img.naturalHeight);
      return drawBodyWithHead(body, w, 'mom', 27, won ? 'win' : st === 'hidden' ? 'normal' : 'watch', { chin: 0.75 });
    }
    return false;
  }
  function drawMomArt(stepBob) {
    if (!Art.enabled()) return false;
    if (level.mom.fixedX) return drawWatcherArt();
    if (isJanitor()) return drawJanitorArt(stepBob);
    const st = momState.state;
    let body = 'mom/walk', emo = 'normal', flip = false, rot = 0;
    if (momState.slipper || (phase === 'ended' && momState.caught)) { body = momState.slipper ? 'mom/throw' : 'mom/angry'; emo = 'yell'; flip = true; }
    else if (phase === 'scold') { body = 'mom/angry'; emo = 'yell'; }
    else if (st === 'watching') { body = 'mom/watch'; emo = 'watch'; }
    else if (st === 'leaving') { body = 'mom/walk'; flip = true; rot = Math.sin(time * 12) * 0.02; }
    else { rot = Math.sin(time * 12) * 0.02; }
    // walking: 4-frame cycle (falls back to the single walk pose until the frames load)
    if (body === 'mom/walk') {
      const f = 'mom/walk' + (1 + Math.floor(time * 8) % 4);
      if (Art.get(f)) body = f;
    }
    const img = Art.get(body);
    if (!img) return false;
    drawShadow(0, 2, 40, 10, 0.24);
    const w = 120 * (img.naturalWidth / 357);
    ctx.save();
    ctx.translate(0, -stepBob * 0.6);
    const ok = drawBodyWithHead(body, w, 'mom', 28, emo, { flip, rot, chin: 0.72 });
    ctx.restore();
    return ok;
  }

  // Headless body + a separate art face placed on the body's neck (origin = feet centre)
  function drawBodyFace(bodyId, faceId, H, opts = {}) {
    const img = Art.get(bodyId), fimg = Art.get(faceId);
    if (!img || !fimg) return false;
    const w = H * (img.naturalWidth / img.naturalHeight);
    ctx.save();
    if (opts.rot) ctx.rotate(opts.rot);
    if (opts.flip) ctx.scale(-1, 1);
    ctx.drawImage(img, -w / 2, -H, w, H);
    const nk = Art.neck(bodyId) || [0.5, 0];
    const fw = opts.faceW || 56, fh = fw * (fimg.naturalHeight / fimg.naturalWidth);
    ctx.translate(-w / 2 + nk[0] * w, -H + nk[1] * H + (opts.chinDy != null ? opts.chinDy : 8));
    if (opts.headRot) ctx.rotate(opts.headRot);
    if (opts.flip) ctx.scale(-1, 1);
    ctx.drawImage(fimg, -fw / 2, -fh, fw, fh);
    ctx.restore();
    return true;
  }

  function drawSleeperArt() {
    const sl = level.sleeper;
    if (!Art.enabled() || !sl) return false;
    const kind = sl.kind || 'dad';
    const breathe = Math.sin(time * 2.2);
    if (kind === 'librarian') {
      const cx = sl.x + sl.w / 2;
      drawShadow(cx, GROUND_Y + 2, 70, 10, 0.24);
      ctx.save();
      ctx.translate(cx, GROUND_Y + 2);
      if (sleeperAwake) ctx.translate(Math.sin(time * 40) * 2, 0); else ctx.scale(1, 1 + breathe * 0.012);
      const ok = drawBodyFace(sleeperAwake ? 'npc/librarian-wake' : 'npc/librarian-sleep',
        sleeperAwake ? 'adults/librarian-face-shock' : 'adults/librarian-face', 122,
        sleeperAwake ? { faceW: 50 } : { faceW: 50, headRot: -0.35, chinDy: 14 });
      ctx.restore();
      if (ok && !sleeperAwake) {
        ctx.save(); ctx.fillStyle = '#1b1d24'; ctx.font = '800 18px Kanit, sans-serif';
        const zz = (time * 0.8) % 1;
        ctx.globalAlpha = 1 - zz; ctx.fillText('z', cx + 30 + zz * 20, GROUND_Y - 130 - zz * 40);
        ctx.restore();
      }
      return ok;
    }
    if (kind === 'dad') {
      const body = sleeperAwake ? 'npc/wake' : 'npc/sleep';
      const img = Art.get(body);
      if (!img) return false;
      const w = sl.artW || sl.w;
      const cx = sl.x + sl.w / 2;
      drawShadow(cx, GROUND_Y + 2, w * 0.45, 10, 0.24);
      ctx.save();
      ctx.translate(cx, GROUND_Y + 4);
      if (sleeperAwake) ctx.translate(Math.sin(time * 40) * 2, 0);
      else ctx.scale(1, 1 + breathe * 0.012);
      drawBodyWithHead(body, w, 'dad', 26, sleeperAwake ? 'angry' : 'sleep',
        sleeperAwake ? { chin: 0.7 } : { headRot: -0.9, chin: 0.45, headDx: -12, headDy: 4 });
      ctx.restore();
      return true;
    }
    // Boss at his desk: types, sips coffee now and then, jumps up when hit
    const cyc = (time % 6) / 6;
    const body = sleeperAwake ? 'npc/stand' : cyc > 0.72 ? 'npc/coffee' : 'npc/typing';
    const img = Art.get(body);
    if (!img) return false;
    const w = sl.artW || sl.w + 30;
    const cx = sl.x + sl.w / 2;
    drawShadow(cx, GROUND_Y + 2, w * 0.5, 10, 0.24);
    ctx.save();
    ctx.translate(cx, GROUND_Y + 4);
    if (!sleeperAwake && body === 'npc/typing') ctx.translate(0, Math.abs(Math.sin(time * 14)) * -1);
    drawBodyWithHead(body, w, 'boss', 26, sleeperAwake ? 'angry' : 'normal', { chin: 0.75 });
    ctx.restore();
    return true;
  }

  function drawCatArt() {
    if (!Art.enabled() || !level.cat) return false;
    const cx = level.cat.x, cy = catState.y;
    const cfg = CharacterStudio.get('cat');
    const fullBody = cfg.mode !== 'photo' && cfg.preset === 'orange';
    const c = level.cat;
    const cyc = ((time + (c.phase || 0)) % c.period) / c.period;
    let pose = 'pets/idle';
    if (catSwipeT > 0) pose = 'pets/swipe';
    else if (catState.jumping) pose = 'pets/jump';
    else if (cyc < 0.25) pose = 'pets/crouch';
    const hRatio = Math.max(0.28, 1 - (c.baseY - cy) / 300);
    drawShadow(cx, GROUND_Y + 2, 36 * hRatio, 9 * hRatio, 0.24 * hRatio);
    ctx.save();
    ctx.translate(cx, cy + 42);
    if (fullBody) {
      const img = Art.get(pose);
      if (!img) { ctx.restore(); return false; }
      const hgt = pose === 'pets/jump' ? 96 : pose === 'pets/crouch' ? 66 : 84;
      const w = hgt * (img.naturalWidth / img.naturalHeight);
      ctx.scale(-1, 1); // art faces right, the cat watches the player on the left
      ctx.drawImage(img, -w / 2, -hgt, w, hgt);
    } else {
      // headless cat body + the chosen face / uploaded photo
      const squash = cyc < 0.25 && !catState.jumping ? 0.88 : 1;
      ctx.scale(1, squash);
      if (!drawBodyWithHead('pets/cat-body', 86, 'cat', 23, catState.jumping ? 'shock' : 'normal', { flip: true, chin: 0.2, headDx: -6 })) { ctx.restore(); return false; }
    }
    ctx.restore();
    if (!catState.jumping && cyc < 0.25) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,253,245,0.95)'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(cx - 34, cy - 74, 68, 22, 999); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1b1d24'; ctx.font = '800 12px Kanit, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('ย่อตัว!', cx, cy - 58);
      ctx.restore();
    }
    return true;
  }

  function drawBirdArt() {
    if (!Art.enabled() || !level.bird) return false;
    const cfg = CharacterStudio.get('bird');
    const fullBody = cfg.mode !== 'photo' && cfg.preset === 'pigeon';
    const fly = 'pets/bird-fly' + (1 + Math.floor(time * 10) % 4);
    const useFly = !birdState.hit && Art.get(fly);
    const frames = ['pets/up', 'pets/level', 'pets/down', 'pets/level'];
    const pose = birdState.hit ? 'pets/stunned' : useFly ? fly : frames[Math.floor(time * 10) % 4];
    ctx.save();
    ctx.translate(birdState.x, birdState.y + 30);
    if (birdState.dir < 0) ctx.scale(-1, 1);
    let ok = false;
    if (fullBody) {
      const img = Art.get(pose);
      if (img) {
        const w = useFly ? 118 : 92, h = w * (img.naturalHeight / img.naturalWidth);
        ctx.drawImage(img, -w / 2, -h + 10, w, h);
        ok = true;
      }
    } else {
      ok = drawBodyWithHead('pets/bird-body', 74, 'bird', 20, birdState.hit ? 'shock' : 'normal', { chin: 0.3 });
    }
    ctx.restore();
    return ok;
  }

  // Clothes that missed lie on the floor; puddles from the pee levels
  function drawFloorStuff() {
    for (const p of puddles) {
      ctx.save();
      ctx.fillStyle = 'rgba(250,204,21,0.55)';
      ctx.strokeStyle = 'rgba(202,138,4,0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, Math.max(3, p.r * 0.28), 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    for (const c of floorPile) {
      ctx.save();
      ctx.translate(c.x, GROUND_Y - 10);
      ctx.rotate(c.rot);
      drawItemIcon(ctx, c.type, (PROJECTILE_TYPES[c.type].radius || 18) * 2);
      ctx.restore();
    }
  }


  // ===================== World 7: comedy ghosts =====================
  // Every frame id is written out here so the web build finds them.
  const GHOST_ART = {
    krasue: { fly1: 'ghosts/krasue-fly1', fly2: 'ghosts/krasue-fly2', chomp: 'ghosts/krasue-chomp', hit: 'ghosts/krasue-hit', happy: 'ghosts/krasue-happy' },
    krahang: { fly1: 'ghosts/krahang-fly1', fly2: 'ghosts/krahang-fly2', bounce: 'ghosts/krahang-bounce', hit: 'ghosts/krahang-hit' },
    jiangshi: { stand: 'ghosts/jiangshi-stand', hop: 'ghosts/jiangshi-hop', frozen: 'ghosts/jiangshi-frozen', fall: 'ghosts/jiangshi-fall' },
    tanee: { hide: 'ghosts/tanee-hide', peek: 'ghosts/tanee-peek', angry: 'ghosts/tanee-angry', eat: 'ghosts/tanee-eat' },
    nak: { window: 'ghosts/nak-window', reach: 'ghosts/nak-reach', shy: 'ghosts/nak-shy', seg: 'ghosts/nak-arm-segment', hand: 'ghosts/nak-arm-hand' },
  };
  const GHOST_NAMES = { krasue: 'กระสือ', krahang: 'กระหัง', jiangshi: 'ผีดิบจีน', tanee: 'นางตานี', nak: 'แม่นาค' };
  // art faces LEFT; sizes in game units (art is 2x)
  const GHOST_SIZE = { krasue: [110, 130], krahang: [180, 140], jiangshi: [100, 160], tanee: [130, 170], nak: [180, 150] };
  let ghosts = [], ghostTurn = -1, specialLeft = 0, specialArmed = false, taneeSeenT = 0;

  function initGhosts() {
    ghosts = (level.ghosts || []).map((d, i) => ({
      d, i, kind: d.kind, x: d.x != null ? d.x : d.minX, y: d.y != null ? d.y : GROUND_Y,
      dir: -1, t: 0, pose: null, poseT: 0, stunT: 0, arm: 0, armPhase: 'in', lift: 0, alpha: 1,
      hopCycle: 0, warn: false,
    }));
    ghostTurn = -1;
    specialLeft = level.special ? level.special.count : 0;
    specialArmed = false;
    taneeSeenT = 0;
    updateSpecialBtn();
  }
  function ghostActive(g) {
    if (!level.ghostTurns) return true;
    return g.i === ghostTurn;
  }
  function ghostPhaseTime() { return time - levelLoadTime; }

  function updateGhosts(dt) {
    if (!ghosts.length) return;
    const lt = ghostPhaseTime();
    if (level.ghostTurns) {
      const n = ghosts.length, k = Math.floor(lt / level.ghostTurns.period) % n;
      if (k !== ghostTurn) {
        ghostTurn = k;
        if (playingStarted && phase !== 'ended') showToast(`👻 ตาของ${GHOST_NAMES[ghosts[k].kind]}!`, '', 1.1);
      }
    }
    for (const g of ghosts) {
      const d = g.d;
      g.t += dt;
      const target = ghostActive(g) ? 1 : 0;
      g.alpha += (target - g.alpha) * Math.min(1, dt * 6);
      if (g.poseT > 0) { g.poseT -= dt; if (g.poseT <= 0) g.pose = null; }
      if (g.stunT > 0) g.stunT -= dt;
      const stunned = g.stunT > 0;
      if (g.kind === 'krasue') {
        if (!stunned && g.pose !== 'happy') {
          g.x += g.dir * d.speed * dt;
          if (g.x < d.minX) { g.x = d.minX; g.dir = 1; }
          if (g.x > d.maxX) { g.x = d.maxX; g.dir = -1; }
        }
        g.y = d.y + Math.sin(g.t * 2.2) * (d.amp || 30);
        // she lunges at anything flying close by
        if (!stunned && !g.pose && projectile && Math.hypot(projectile.x - g.x, projectile.y - g.y) < 120) { g.pose = 'chomp'; g.poseT = 0.35; }
      } else if (g.kind === 'krahang') {
        if (!stunned) {
          g.x += g.dir * d.speed * dt;
          if (g.x < d.minX) { g.x = d.minX; g.dir = 1; }
          if (g.x > d.maxX) { g.x = d.maxX; g.dir = -1; }
        }
        g.y = d.y + Math.sin(g.t * 3) * 10 + (stunned ? Math.min(60, (4 - g.stunT) * 40) : 0);
      } else if (g.kind === 'jiangshi') {
        const P = d.period || 1.2, k = (g.t % P) / P;
        if (!stunned) {
          // a hop takes the first 55% of each beat, then he stands still
          if (k < 0.55) {
            g.lift = Math.sin((k / 0.55) * Math.PI) * (d.hop || 90);
            g.x += g.dir * (d.step || 70) / (0.55 * P) * dt;
            if (g.x < d.minX) { g.x = d.minX; g.dir = 1; }
            if (g.x > d.maxX) { g.x = d.maxX; g.dir = -1; }
          } else g.lift = 0;
        } else g.lift = Math.max(0, g.lift - dt * 400);
      } else if (g.kind === 'nak') {
        const c = d.cycle, k = g.t % c.period;
        const tOut = c.wait, tHold = tOut + c.out, tBack = tHold + c.hold, tEnd = tBack + c.back;
        if (stunned) { g.arm = Math.max(0, g.arm - dt * 600); g.armPhase = 'in'; }
        else if (k < tOut) { g.arm = 0; g.armPhase = 'in'; g.warn = k > tOut - 0.6; }
        else if (k < tHold) { g.arm = d.armMax * ((k - tOut) / c.out); g.armPhase = 'out'; g.warn = false; }
        else if (k < tBack) { g.arm = d.armMax; g.armPhase = 'hold'; }
        else if (k < tEnd) { g.arm = d.armMax * (1 - (k - tBack) / c.back); g.armPhase = 'back'; }
        else { g.arm = 0; g.armPhase = 'in'; }
      } else if (g.kind === 'tanee') {
        if (g.pose === 'eat' || stunned) { g.state = 'hide'; }
        else {
          const c = d.cycle, k = g.t % c.period;
          g.state = k < c.hide ? 'hide' : 'peek';
          g.warn = k > c.hide - 0.7 && k < c.hide;
        }
        // stream levels: peeing while she peeks out = caught
        if (level.mode === 'stream' && ghostActive(g) && g.state === 'peek' && !g.pose && phase === 'streaming') {
          taneeSeenT += dt;
          if (taneeSeenT > 0.35) {
            g.pose = 'angry'; g.poseT = 3;
            stopStream();
            shakeMag = 14;
            SoundFX.thud();
            triggerFail('🍌', 'นางตานีเห็นแล้ว!', 'ฉี่ใต้ต้นกล้วยตอนนางโผล่มา โดนใบตองฟาดก้นเลย! รอให้นางหลบหลังใบตองก่อน หรือโยนกล้วยล่อ');
          }
        } else taneeSeenT = 0;
      }
    }
  }

  // Sprite box (top-left + size) of a ghost frame, and its hit rects in world units
  function ghostFrame(g) {
    const A = GHOST_ART[g.kind];
    const st = g.stunT > 0;
    if (g.kind === 'krasue') return st ? A.hit : g.pose === 'happy' ? A.happy : g.pose === 'chomp' ? A.chomp : (Math.floor(g.t * 6) % 2 ? A.fly2 : A.fly1);
    if (g.kind === 'krahang') return st || g.pose === 'hit' ? A.hit : g.pose === 'bounce' ? A.bounce : (Math.floor(g.t * 7) % 2 ? A.fly2 : A.fly1);
    if (g.kind === 'jiangshi') return st ? (g.stunT > (level.special ? 3.2 : 0) ? A.frozen : A.fall) : g.lift > 4 ? A.hop : A.stand;
    if (g.kind === 'tanee') return g.pose === 'eat' ? A.eat : g.pose === 'angry' ? A.angry : g.state === 'peek' ? A.peek : A.hide;
    if (g.kind === 'nak') return g.pose === 'shy' || st ? A.shy : g.arm > 2 ? A.reach : A.window;
    return null;
  }
  function ghostBox(g) {
    const [w, h] = GHOST_SIZE[g.kind];
    // krasue and krahang hang from their centre; the others stand on their base
    if (g.kind === 'krasue' || g.kind === 'krahang') return { x: g.x - w / 2, y: g.y - h / 2, w, h };
    return { x: g.x - w / 2, y: g.y - h - (g.lift || 0), w, h };
  }
  function ghostFlip(g) {
    if (g.kind === 'nak') return !!g.d.faceLeft; // nak-reach art reaches right; flipped she reaches toward the player
    if (g.kind === 'tanee') return false;
    return g.dir > 0; // art faces left
  }
  function ghostRects(g) {
    const id = ghostFrame(g);
    const sp = Art.sprite(id) || {};
    const b = ghostBox(g), flip = ghostFlip(g);
    const out = [];
    if (sp.hitbox) {
      const [hx, hy, hw, hh] = sp.hitbox;
      out.push({ part: 'body', x: b.x + (flip ? 1 - hx - hw : hx) * b.w, y: b.y + hy * b.h, w: hw * b.w, h: hh * b.h });
    }
    if (g.kind === 'nak' && g.arm > 2 && !(g.stunT > 0) && g.pose !== 'shy') {
      // arm from the right edge of the reach art: segment top-left (180, 67.5), hand top-left (180 + arm, 52.5)
      const seg = { x: b.x + 180, y: b.y + 67.5 + 30 * 0.23, w: g.arm, h: 30 * 0.45 };
      const hand = { x: b.x + 180 + g.arm + 60 * 0.22, y: b.y + 52.5 + 50 * 0.29, w: 60 * 0.69, h: 50 * 0.52 };
      for (const [part, r] of [['arm', seg], ['hand', hand]]) {
        const rx = flip ? 2 * (b.x + b.w / 2) - r.x - r.w : r.x;
        out.push({ part, x: rx, y: r.y, w: r.w, h: r.h });
      }
    }
    return out;
  }
  const circleRect = (cx, cy, r, R) => {
    const nx = Math.max(R.x, Math.min(cx, R.x + R.w)), ny = Math.max(R.y, Math.min(cy, R.y + R.h));
    return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
  };

  // Projectile vs ghosts. Returns true when the throw is over.
  function ghostsHitProjectile(pType) {
    if (!projectile) return false;
    for (const g of ghosts) {
      if (!ghostActive(g) || g.alpha < 0.5 || g.hitCd > time) continue;
      if (g.stunT > 0 && g.kind !== 'jiangshi') continue;
      const rects = ghostRects(g);
      const hit = rects.find(R => circleRect(projectile.x, projectile.y, pType.radius * 0.7, R));
      if (!hit) continue;
      g.hitCd = time + 0.25;
      const isTalisman = projectile.type === 'talisman';
      if (isTalisman) {
        g.stunT = g.kind === 'jiangshi' ? 4.2 : 4.0;
        g.pose = g.kind === 'nak' ? 'shy' : g.kind === 'tanee' ? null : null; g.poseT = 4;
        shakeMag = 8;
        SoundFX.rim();
        spawnBurst(projectile.x, projectile.y, '#facc15', 18);
        showToast(`📜 แปะยันต์${GHOST_NAMES[g.kind]}! หยุดไป 4 วินาที`, 'good', 1.6);
        missShot('ยันต์ติดแล้ว รีบโยนเลย!', true);
        return true;
      }
      if (g.kind === 'krasue') {
        g.pose = 'happy'; g.poseT = 1.8;
        SoundFX.thud();
        spawnBurst(projectile.x, projectile.y, '#9ff0d8', 14);
        missShot('กระสือคาบไปกินซะแล้ว! เล็งหลบปากเธอนะ');
        return true;
      }
      if (g.kind === 'krahang') {
        if (projectile.vy > 0 && projectile.y < hit.y + hit.h * 0.6) {
          // bounced off a winnowing tray: free trick shot
          projectile.vy = -Math.max(420, Math.abs(projectile.vy) * 0.92);
          projectile.vx = Math.max(projectile.vx, 160) * 1.05;
          g.pose = 'bounce'; g.poseT = 0.45;
          SoundFX.bounce();
          spawnBurst(projectile.x, projectile.y, '#fde68a', 10);
          showToast('🪃 ชิ่งกระด้งกระหัง!', 'good', 0.9);
          return false;
        }
        g.pose = 'hit'; g.poseT = 0.8;
        projectile.vx = -Math.abs(projectile.vx) * 0.3; projectile.vy = Math.max(projectile.vy, 60);
        SoundFX.thud();
        showToast('ชนกระหังกลางอากาศ!', 'danger', 0.9);
        return false;
      }
      if (g.kind === 'jiangshi') {
        if (g.stunT > 0) continue;
        projectile.vx = -Math.abs(projectile.vx) * 0.35; projectile.vy = Math.min(projectile.vy, -120);
        SoundFX.bounce();
        spawnBurst(projectile.x, projectile.y, '#9ff0d8', 8);
        showToast('ผีดิบจีนกระโดดรับ... แล้วปัดทิ้ง!', 'danger', 1.0);
        return false;
      }
      if (g.kind === 'nak') {
        if (hit.part === 'body') { g.pose = 'shy'; g.poseT = 1.4; showToast('แม่นาคเขินเลย ปาใส่ทำไม!', '', 1.2); }
        else showToast('✋ แม่นาคยื่นมือมาปัด!', 'danger', 1.0);
        projectile.vx = -Math.abs(projectile.vx) * 0.2; projectile.vy = 160;
        SoundFX.thud();
        return false;
      }
      if (g.kind === 'tanee') {
        g.pose = 'angry'; g.poseT = 1.4;
        projectile.vx = -Math.abs(projectile.vx) * 0.25; projectile.vy = 120;
        SoundFX.thud();
        showToast('นางตานีเอาใบตองปัด!', 'danger', 1.0);
        return false;
      }
    }
    return false;
  }
  // Pee drops landing on Tanee make her cross (counts as mess)
  function ghostsHitDrop(sp) {
    for (const g of ghosts) {
      if (!ghostActive(g) || g.kind !== 'tanee') continue;
      const R = ghostRects(g)[0];
      if (R && sp.x > R.x && sp.x < R.x + R.w && sp.y > R.y && sp.y < R.y + R.h) {
        if (g.pose !== 'angry' && g.pose !== 'eat') { g.pose = 'angry'; g.poseT = 1.2; showToast('อุ๊ย! โดนนางตานี', 'danger', 1.0); }
        return true;
      }
    }
    return false;
  }

  function useSpecial() {
    if (!level.special || specialLeft <= 0 || phase === 'ended' || phase === 'scold') return;
    SoundFX.click();
    if (level.special.item === 'bananabunch') {
      // toss bananas to Tanee: she eats and stops peeking for a while
      const tn = ghosts.find(g => g.kind === 'tanee');
      if (!tn) return;
      specialLeft--;
      tn.pose = 'eat'; tn.poseT = level.special.eatFor || 6;
      spawnBurst(tn.x, tn.y - 120, '#fde047', 14);
      showToast('🍌 โยนกล้วยให้นางตานี ได้เวลาทองแล้ว!', 'good', 1.4);
      updateSpecialBtn();
      return;
    }
    if (phase !== 'aim') return;
    specialArmed = !specialArmed;
    updateSpecialBtn();
    updateProjChip();
  }
  function updateSpecialBtn() {
    const b = document.getElementById('btnSpecial');
    if (!b) return;
    const sp = level && level.special;
    b.classList.toggle('hidden', !sp);
    if (!sp) return;
    const id = Art.ITEMS[sp.item];
    b.innerHTML = `<img class="chip-ico" src="${Art.url(id)}" alt="" /><span>${sp.item === 'talisman' ? (specialArmed ? 'ใช้ยันต์อยู่' : 'ยันต์') : 'โยนกล้วย'} ×${specialLeft}</span>`;
    b.classList.toggle('armed', specialArmed);
    b.disabled = specialLeft <= 0;
  }

  // Drawing (world coordinates)
  function drawGhost(g) {
    if (g.alpha < 0.03) return;
    const id = ghostFrame(g);
    const img = Art.get(id);
    const b = ghostBox(g), flip = ghostFlip(g);
    ctx.save();
    ctx.globalAlpha = g.alpha * (g.stunT > 0 && g.kind !== 'jiangshi' ? 0.75 : 1);
    if (g.kind === 'jiangshi' || g.kind === 'tanee') drawShadow(g.x, (g.kind === 'jiangshi' ? GROUND_Y : g.y) + 2, 34 - (g.lift || 0) * 0.12, 7, 0.22);
    // warning bubble just before Mae Nak reaches out / Tanee peeks
    if (g.warn) {
      ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1b1d24'; ctx.lineWidth = 3;
      const bx = g.x + (g.kind === 'nak' ? -60 : 0), by = b.y - 12 + Math.sin(time * 20) * 2;
      ctx.beginPath(); ctx.arc(bx, by, 14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ef4444'; ctx.font = '900 20px Kanit, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('!', bx, by + 7);
      ctx.restore();
    }
    if (g.kind === 'nak' && g.arm > 2 && id === GHOST_ART.nak.reach) {
      ctx.save();
      if (flip) { ctx.translate(2 * (b.x + b.w / 2), 0); ctx.scale(-1, 1); }
      const seg = Art.get(GHOST_ART.nak.seg), hand = Art.get(GHOST_ART.nak.hand);
      if (seg) {
        let done = 0;
        while (done < g.arm) {
          const wpart = Math.min(100, g.arm - done);
          ctx.drawImage(seg, 0, 0, seg.naturalWidth * (wpart / 100), seg.naturalHeight, b.x + 180 + done, b.y + 67.5, wpart, 30);
          done += wpart;
        }
      }
      if (hand) ctx.drawImage(hand, b.x + 180 + g.arm, b.y + 52.5, 60, 50);
      if (img) ctx.drawImage(img, b.x, b.y, b.w, b.h);
      ctx.restore();
    } else if (img) {
      ctx.save();
      if (flip) { ctx.translate(2 * (b.x + b.w / 2), 0); ctx.scale(-1, 1); }
      ctx.drawImage(img, b.x, b.y, b.w, b.h);
      ctx.restore();
    }
    if (window.__zyDebugBoxes) {
      ctx.strokeStyle = '#f0f'; ctx.lineWidth = 1.5;
      for (const R of ghostRects(g)) ctx.strokeRect(R.x, R.y, R.w, R.h);
    }
    ctx.restore();
  }
  // Area a ghost may cover in this level (for the Pixi bake canvas)
  function ghostArea(g) {
    const d = g.d, [w, h] = GHOST_SIZE[g.kind];
    if (g.kind === 'krasue' || g.kind === 'krahang') return { x: d.minX - w, y: d.y - (d.amp || 30) - h / 2 - 30, w: d.maxX - d.minX + w * 2, h: h + (d.amp || 30) * 2 + 100 };
    if (g.kind === 'jiangshi') return { x: d.minX - w, y: GROUND_Y - h - (d.hop || 90) - 40, w: d.maxX - d.minX + w * 2, h: h + (d.hop || 90) + 60 };
    if (g.kind === 'nak') { const reach = d.armMax + 80; return d.faceLeft ? { x: g.x - w / 2 - reach, y: g.y - h - 40, w: w + reach + 10, h: h + 50 } : { x: g.x - w / 2 - 10, y: g.y - h - 40, w: w + reach + 10, h: h + 50 }; }
    return { x: g.x - w / 2 - 20, y: g.y - h - 40, w: w + 40, h: h + 50 };
  }

  // =====================================================================
  // ====  World 8 "ภารกิจเงียบกริบ": mode 'fart' (art pack v5)  ====
  // =====================================================================
  // Pressure builds by itself. Hold the release button to let it out: a tap is silent but leaves a strong
  // smell, a longer hold is louder (short / long) and must happen while a noise covers it. Each release makes
  // one smell puff that drifts with the room air; drag back like the slingshot to fan the puffs near the hero,
  // and get them into the exhaust (door / window / fan / grille) without reaching anyone's nose.
  const FART_EX = (window.ART_MANIFEST && window.ART_MANIFEST.exhausts) || {};
  const COVER_TEXT = {
    ding: 'ลิฟต์ดังติ๊ง!', laugh: 'ทุกคนหัวเราะ!', whoosh: 'เสียงฟู่!', boom: 'ตูม! ระเบิด',
    music: 'เพลงดัง!', brass: 'แตรวงมา!', cough: 'แค่กๆ',
  };
  const FART_TAP = 0.3, FART_LONG = 0.9; // hold seconds: < tap = silent, < long = short sound, else long sound
  let F = null;
  const isFart = () => !!(level && level.mode === 'fart' && level.fart);

  function fSpr(id) { return (window.ART_MANIFEST && window.ART_MANIFEST.sprites[id]) || null; }
  function fSize(id) { const s = fSpr(id); return s && s.pixels ? [s.pixels[0] / 2, s.pixels[1] / 2] : [100, 100]; }
  function fPoint(id, key, x, base, flip) {
    // a manifest point ([u, v] of the image) for a sprite anchored bottom-centre at (x, base)
    const s = fSpr(id), p = s && s[key];
    const [w, h] = fSize(id);
    if (!p) return { x, y: base - h * 0.5 };
    return { x: x - w / 2 + (flip ? 1 - p[0] : p[0]) * w, y: base - h + p[1] * h };
  }

  function initFart() {
    F = null;
    const fb = document.getElementById('fartControls');
    if (!isFart()) {
      if (fb) fb.classList.add('hidden');
      document.body.classList.remove('fart-mode');
      return;
    }
    const c = level.fart;
    const ex = FART_EX[level.id] || { id: 'goals5/window-prop', rect2x: [1980, 260, 320, 500], intake: [0.4, 0.7, 0.2], hasClosed: false, states: ['idle', 'rim', 'win'] };
    const [L, T, W, H] = ex.rect2x.map(v => v / 2);
    F = {
      c, tl: 0,
      pressure: c.startPressure != null ? c.startPressure : 30,
      burp: c.burp ? c.burp.start : 0,
      susp: 0, maxSusp: 0, clean: true, turned: 0, sniffed: 0,
      released: 0, exported: 0, burps: 0, lost: 0,
      puffs: [], rel: null, fanT: 0, poseT: 0, pose: null, caught: false,
      ex: {
        id: ex.id, x: L, y: T, w: W, h: H, states: ex.states || [],
        ix: L + ex.intake[0] * W, iy: T + ex.intake[1] * H, ir: ex.intake[2] * Math.min(W, H),
        hasClosed: !!ex.hasClosed, rimT: 0, spin: 0,
      },
      npcs: c.npcs.map((n, i) => ({
        ...n, i, react: null, reactT: 0, smellCd: 0, lineT: 0, present: true, x: n.x, dir: 1, scoot: 0,
      })),
      coughsLeft: c.cough || 0, coughAt: [], extraCovers: [], blameT: 0, blames: 0,
      warned: '', lastCoverKey: '', brakeDone: -1, toastCd: 0, wasOpen: false, enteredStop: -1,
      shineCaught: false, fanPreview: null,
    };
    if (fb) {
      fb.classList.remove('hidden');
      document.getElementById('btnBurp').classList.toggle('hidden', !c.burp);
      document.getElementById('btnCough').classList.toggle('hidden', !c.cough);
    }
    document.body.classList.add('fart-mode');
    updateFartButtons();
  }

  // ---------- schedules (pure functions of level time, so the aim preview and tests can look ahead) ----------
  function cyc(tl, d) { // [inside window?, seconds into window, window index]
    if (tl < d.at) return [false, 0, -1];
    const k = Math.floor((tl - d.at) / d.period);
    const u = tl - d.at - k * d.period;
    return [u < d.dur, u, k];
  }
  function fartPoseScript(tl) { // yoga class pose at this time
    const p = F.c.poses;
    if (!p) return null;
    const u = tl % p.period;
    let cur = p.seq[0][1];
    for (const [t0, name] of p.seq) if (u >= t0) cur = name;
    return cur;
  }
  function movieState(tl) { // cinema: what is on screen
    const m = F.c.movie;
    if (!m) return null;
    const u = tl % m.period;
    for (const b of m.booms) if (u >= b && u < b + m.boomDur) return 'boom';
    for (const [a, b] of m.popcorn) if (u >= a && u < b) return 'popcorn';
    for (const [a, b] of m.cry) if (u >= a && u < b) return 'cry';
    return 'calm';
  }
  function usherState(tl) { // cinema usher: {x, mode: off|in|shine|out}
    const u = F.c.ushers;
    if (!u) return null;
    if (tl < u.at) return { x: 1260, mode: 'off' };
    const k = (tl - u.at) % u.period;
    const sx = 1260, stop = u.stopX;
    if (k < u.walkIn) return { x: sx + (stop - sx) * (k / u.walkIn), mode: 'in' };
    if (k < u.walkIn + u.shine) return { x: stop, mode: 'shine' };
    if (k < u.walkIn + u.shine + u.walkOut) return { x: stop + (sx - stop) * ((k - u.walkIn - u.shine) / u.walkOut), mode: 'out' };
    return { x: sx, mode: 'off' };
  }
  // all noise windows active at tl (periodic ones, the movie, coughs)
  function coversAt(tl) {
    const out = [];
    for (const cv of F.c.covers || []) {
      const [on, u] = cyc(tl, cv);
      if (on) out.push({ kind: cv.kind, level: cv.level, left: cv.dur - u });
    }
    const m = F.c.movie;
    if (m) {
      const u = tl % m.period;
      for (const b of m.booms) if (u >= b && u < b + m.boomDur) out.push({ kind: 'boom', level: 'full', left: b + m.boomDur - u });
      for (const [a, b] of m.popcorn) if (u >= a && u < b) out.push({ kind: 'laugh', level: 'short', left: b - u, popcorn: true });
    }
    for (const e of F.extraCovers) if (tl >= e.t0 && tl < e.t1) out.push({ kind: e.kind, level: 'full', left: e.t1 - tl });
    return out;
  }
  // upcoming noise windows within `ahead` seconds: [{kind, start, end, level}]
  function coversAhead(tl, ahead) {
    const out = [];
    for (const cv of F.c.covers || []) {
      let k = Math.max(0, Math.floor((tl - cv.at) / cv.period));
      for (; ; k++) {
        const s = cv.at + k * cv.period;
        if (s > tl + ahead) break;
        if (s + cv.dur > tl) out.push({ kind: cv.kind, start: s, end: s + cv.dur, level: cv.level });
      }
    }
    const m = F.c.movie;
    if (m) {
      const base = Math.floor(tl / m.period) * m.period;
      for (const off of [base - m.period, base, base + m.period]) {
        for (const b of m.booms) { const s = off + b; if (s < tl + ahead && s + m.boomDur > tl) out.push({ kind: 'boom', start: s, end: s + m.boomDur, level: 'full' }); }
        for (const [a, b] of m.popcorn) { const s = off + a; if (s < tl + ahead && off + b > tl) out.push({ kind: 'laugh', start: s, end: off + b, level: 'short', popcorn: true }); }
        for (const [a, b] of m.cry) { const s = off + a; if (s < tl + ahead && off + b > tl) out.push({ kind: 'cry', start: s, end: off + b, level: 'none' }); }
      }
    }
    for (const e of F.extraCovers) if (e.t1 > tl) out.push({ kind: e.kind, start: e.t0, end: e.t1, level: 'full' });
    return out.sort((a, b) => a.start - b.start);
  }
  function exOpenAt(tl) {
    if (!F.ex.hasClosed) return true;
    const d = F.c.door;
    if (!d) return true;
    return cyc(tl, d)[0];
  }
  function flowAt(x, y, tl) {
    const fl = F.c.flow || {};
    let vx = fl.vx || 0, vy = fl.vy || 0;
    for (const r of fl.rects || []) if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) { vx += r[4]; vy += r[5]; }
    return { vx, vy };
  }
  // one physics step for a smell puff (shared by the game, the aim preview and tests)
  function puffStep(p, tl, dt) {
    const fl = flowAt(p.x, p.y, tl);
    const rise = p.burp ? 46 : (F.c.rise != null ? F.c.rise : 9);
    const k = 0.75;
    p.vx += (fl.vx - p.vx) * k * dt;
    p.vy += (fl.vy - rise - p.vy) * k * dt;
    if (exOpenAt(tl) && !p.burp) {
      const dx = F.ex.ix - p.x, dy = F.ex.iy - p.y, d = Math.hypot(dx, dy) || 1;
      const R = F.c.suckRange || 180;
      if (d < R) { const a = (F.c.suck || 250) * (1 - d / R) + 40; p.vx += (dx / d) * a * dt; p.vy += (dy / d) * a * dt; }
    }
    p.x += p.vx * dt; p.y += p.vy * dt;
    const top = (F.c.ceil || 60) + p.r * 0.5, bot = (F.c.floor || GROUND_Y) - p.r * 0.35;
    if (p.y < top) { p.y = top; p.vy = Math.abs(p.vy) * 0.3; }
    if (p.y > bot) { p.y = bot; p.vy = -Math.abs(p.vy) * 0.3; }
    if (p.x < 14 + p.r * 0.4) { p.x = 14 + p.r * 0.4; p.vx = Math.abs(p.vx) * 0.3; }
    if (p.x > WORLD_W - 10 - p.r * 0.4) { p.x = WORLD_W - 10 - p.r * 0.4; p.vx = -Math.abs(p.vx) * 0.3; }
    p.age += dt;
    p.r = Math.min(p.rMax, p.r + 1.2 * dt);
    p.conc -= (p.burp ? 0.09 : 0.032) * dt;
  }
  function puffCaught(p, tl) {
    if (p.burp || !exOpenAt(tl)) return false;
    return Math.hypot(p.x - F.ex.ix, p.y - F.ex.iy) < F.ex.ir + p.r * 0.55;
  }

  // ---------- people ----------
  function npcPose(n, tl) {
    if (n.react && n.reactT > 0) return n.react;
    const sc = F.c.script;
    if (n.rider && !n.present) return null;
    if (sc === 'boardroom') {
      const j = F.c.joke && cyc(tl, F.c.joke)[0];
      if (n.boss) return j ? 'joke' : 'idle';
      return j ? 'laugh' : 'idle';
    }
    if (sc === 'yoga') {
      const p = fartPoseScript(tl);
      if (n.teacher) return p === 'exhale' ? 'exhale' : Math.floor(tl * 2.4) % 2 ? 'walk1' : 'walk2';
      return p === 'dog' ? 'dog' : p === 'lie' ? 'lie' : p === 'exhale' ? 'exhale' : 'idle';
    }
    if (sc === 'cinema') {
      if (n.usher) { const u = usherState(tl); return u.mode === 'shine' ? 'shine' : u.mode === 'off' ? null : Math.floor(tl * 3) % 2 ? 'walk1' : 'walk2'; }
      const m = movieState(tl);
      return m === 'popcorn' ? 'popcorn' : m === 'cry' ? 'cry' : 'idle';
    }
    if (sc === 'van') {
      if (n.asleep) return 'sleep';
      if (n.driver) return cyc(tl, F.c.covers[0])[0] ? 'sing' : 'idle';
      return 'idle';
    }
    if (sc === 'wedding') {
      if (n.chairman) return F.c.pause && cyc(tl, F.c.pause)[0] ? 'pause' : 'speak';
      if (n.scoot > 0) return 'scoot';
      const br = (F.c.covers || []).find(c => c.kind === 'brass');
      return br && cyc(tl, br)[0] ? 'clap' : 'idle';
    }
    return 'idle';
  }
  function npcX(n, tl) {
    if (n.walk) { // patrol back and forth
      const span = n.walk[1] - n.walk[0], per = (span * 2) / n.speed;
      const u = ((tl * n.speed) % (span * 2) + span * 2) % (span * 2);
      void per;
      return u < span ? n.walk[0] + u : n.walk[1] - (u - span);
    }
    if (n.usher) return usherState(tl).x;
    return n.x;
  }
  function npcFlip(n, tl) {
    if (n.walk) { const span = n.walk[1] - n.walk[0]; const u = ((tl * n.speed) % (span * 2) + span * 2) % (span * 2); return u >= span; }
    if (n.usher) return usherState(tl).mode === 'in'; // walk frames face right; the torch pose already faces left
    return false;
  }
  function npcId(n, pose) { return 'npc5/' + n.kind + '-' + pose; }
  function npcNose(n, tl, pose) {
    pose = pose || npcPose(n, tl);
    if (!pose) return null;
    const flip = npcFlip(n, tl);
    return fPoint(npcId(n, pose), 'nose', npcX(n, tl), n.base, flip);
  }
  function npcHears(n) { return n.present && !n.asleep && !n.dog; }

  // ---------- hero ----------
  function heroSet() { return F.c.hero.set; }
  function heroPoseId() {
    const set = heroSet();
    const tl = F.tl;
    if (set === 'yoga') {
      const p = fartPoseScript(tl);
      if (F.pose !== 'caught' && (p === 'dog' || p === 'lie')) return 'hero/yoga-' + p;
    }
    const pre = set === 'sit' ? 'hero/sit-' : 'hero/fart-';
    if (F.pose === 'caught' || F.caught) return pre + 'caught';
    if (F.rel && F.rel.burp) return set === 'sit' ? 'hero/sit-hold' : 'hero/burp';
    if (F.pose === 'fan' && F.poseT > 0) return pre + 'fan';
    if (F.rel) return pre + 'release';
    if (F.pressure >= 50 || (F.c.burp && F.burp >= 60)) return pre + 'hold';
    return pre + 'release';
  }
  function heroButt() {
    const id = heroPoseId();
    return fPoint(id, 'butt', F.c.hero.x, F.c.hero.base, false);
  }
  function heroMouth() { return fPoint('hero/burp', 'mouth', F.c.hero.x, F.c.hero.base, false); }
  function heroHand() { // where the fanning starts
    const set = heroSet();
    if (set === 'sit') return { x: F.c.hero.x + 36, y: F.c.hero.base - 70 };
    if (set === 'yoga') { const b = heroButt(); return { x: b.x + 30, y: b.y - 10 }; }
    return { x: F.c.hero.x + 40, y: F.c.hero.base - 120 };
  }

  // ---------- player actions ----------
  function fartPress(burp = false) {
    if (!isFart() || !F || phase === 'ended' || F.rel || fartPaused()) return;
    SoundFX.unlock();
    tutorialSeen = true;
    if (burp) {
      if (!F.c.burp || F.burp < 4) { showToast('ยังไม่มีลมจะเรอ', '', 0.8); return; }
    } else if (F.pressure < 4) { showToast('ยังไม่ปวด... รอก่อน', '', 0.8); return; }
    const at = burp ? heroMouth() : heroButt();
    const p = { x: at.x, y: at.y, vx: 0, vy: 0, r: 12, rMax: burp ? 40 : 64, amount: 0, conc: 1, age: 0, burp, attached: true, id: Math.random() };
    F.puffs.push(p);
    F.rel = { t: 0, burp, puff: p, tier: burp ? 'short' : 'silent', heard: false, soundT: 0 };
    // a press always lets a little out at once (a tap is never empty)
    fartFlow(burp ? 6 : 7);
    if (burp) SoundFX.burp(); else SoundFX.fartTap();
    updateFartButtons();
  }
  function fartFlow(amt) {
    const r = F.rel;
    if (!r) return;
    const src = r.burp ? 'burp' : 'pressure';
    const a = Math.min(F[src], amt);
    F[src] -= a;
    r.puff.amount += a;
    const p = r.puff;
    p.r = Math.min(p.rMax, 12 + p.amount * (r.burp ? 0.9 : 0.8));
    p.conc = r.burp ? 0.35 : Math.max(0.42, Math.min(1, 1.15 - p.amount / 70));
  }
  function fartRelease() {
    const r = F && F.rel;
    if (!r) return;
    const p = r.puff;
    p.attached = false;
    p.vx = r.burp ? 10 : 22;
    p.vy = r.burp ? -40 : -6;
    if (r.burp) F.burps++;
    else F.released++;
    F.rel = null;
    F.pose = null;
    updateEnergyUI();
    updateFartButtons();
  }
  function fartFan(angle, power) {
    if (!isFart() || !F || phase === 'ended' || fartPaused()) return false;
    if (F.fanT > 0) return false;
    const h = heroHand();
    const rad = (angle * Math.PI) / 180;
    const sp = 140 + power * 560;
    let n = 0;
    for (const p of F.puffs) {
      if (p.attached || p.gone || p.sucked) continue;
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d > 300) continue;
      const k = d < 160 ? 1 : 1 - (d - 160) / 220;
      p.vx = p.vx * (1 - k) + Math.cos(rad) * sp * k;
      p.vy = p.vy * (1 - k) - Math.sin(rad) * sp * k;
      n++;
    }
    F.fanT = 0.35;
    F.pose = 'fan'; F.poseT = 0.5;
    SoundFX.whoosh();
    if (!n && F.toastCd <= 0) { showToast('🖐️ โบกได้เฉพาะกลิ่นที่อยู่ใกล้ตัว', '', 1.0); F.toastCd = 2; }
    return n > 0;
  }
  function fartCough() {
    if (!isFart() || !F || phase === 'ended' || F.coughsLeft <= 0 || fartPaused()) return;
    F.coughsLeft--;
    F.extraCovers.push({ kind: 'cough', t0: F.tl, t1: F.tl + 1.3 });
    SoundFX.cough();
    F.coughAt.push(F.tl);
    const recent = F.coughAt.filter(t => F.tl - t < 6).length;
    addSusp(recent >= 2 ? 10 : 4, null);
    if (recent >= 2) {
      for (const n of F.npcs) if (!n.chairman) n.scoot = 2.6;
      showToast('😷 ไอบ่อยไป แขกเขยิบหนีแล้ว', 'danger', 1.4);
    } else showToast('😷 แค่กๆ (ไอกลบ)', '', 1.0);
    updateFartButtons();
  }
  function updateFartButtons() {
    const rb = document.getElementById('btnRelease'), bb = document.getElementById('btnBurp'), cb = document.getElementById('btnCough');
    if (!rb) return;
    const hold = F && F.rel;
    rb.classList.toggle('holding', !!(hold && !hold.burp));
    if (bb) bb.classList.toggle('holding', !!(hold && hold.burp));
    if (cb) {
      const sp = cb.querySelector('span');
      if (sp) sp.textContent = `ไอ ×${F ? F.coughsLeft : 0}`;
      cb.disabled = !F || F.coughsLeft <= 0;
    }
  }

  function addSusp(v, who) {
    if (v <= 0) return;
    F.susp = Math.min(100, F.susp + v);
    F.maxSusp = Math.max(F.maxSusp, F.susp);
    void who;
  }
  function npcReact(n, pose, dur) {
    if (!n.present) return;
    const id = npcId(n, pose);
    if (!fSpr(id)) pose = n.dog ? 'blamed' : n.asleep ? 'sniff' : 'turn';
    n.react = pose; n.reactT = dur;
  }
  function fartHeard(tier) {
    // everyone awake turns to look; the louder, the worse
    const loud = tier === 'long' ? 34 : 22;
    let mul = 1;
    if (F.c.pause && cyc(F.tl, F.c.pause)[0]) mul = 1.6;
    if (movieState(F.tl) === 'cry') mul = 1.4;
    let any = false;
    for (const n of F.npcs) if (npcHears(n) && npcPose(n, F.tl)) { npcReact(n, 'turn', 2.4); any = true; }
    if (!any) return;
    F.clean = false; F.turned++;
    addSusp(loud * mul, null);
    F.pose = 'caught'; F.poseT = 0.9;
    shakeMag = 6;
    SoundFX.gasp();
    showToast(tier === 'long' ? '💨 ปู้ดดด! ทุกคนหันมามอง' : '💨 ปู้ด! มีคนได้ยิน', 'danger', 1.3);
  }
  function fartFail(emoji, title, msg) {
    if (phase === 'ended') return;
    F.caught = true; F.failWhy = title;
    if (F.rel) { F.rel.puff.attached = false; F.rel = null; }
    for (const n of F.npcs) if (n.present && !n.dog && !(n.reactT > 50)) npcReact(n, 'turn', 99);
    updateFartButtons();
    triggerFail(emoji, title, msg);
  }

  function fartPaused() {
    if (!playingStarted || document.hidden) return true;
    if (!titleOverlay.classList.contains('hidden') || !levelsModal.classList.contains('hidden')) return true;
    const cm = document.getElementById('characterModal');
    return !!(cm && !cm.classList.contains('hidden'));
  }

  function updateFart(dt) {
    if (!isFart() || !F) return;
    if (phase === 'ended') { // keep puffs drifting after the end
      for (const p of F.puffs) if (!p.attached && !p.sucked) puffStep(p, F.tl, dt);
      for (const n of F.npcs) if (n.reactT > 0 && n.reactT < 90) n.reactT -= dt;
      F.ex.rimT = Math.max(0, F.ex.rimT - dt);
      return;
    }
    if (fartPaused()) return;
    F.tl += dt;
    const tl = F.tl, c = F.c;
    if (F.toastCd > 0) F.toastCd -= dt;
    if (F.fanT > 0) F.fanT -= dt;
    if (F.poseT > 0) { F.poseT -= dt; if (F.poseT <= 0) F.pose = null; }
    F.ex.rimT = Math.max(0, F.ex.rimT - dt);
    F.ex.spin += dt;
    if (F.blameT > 0) F.blameT -= dt;
    F.extraCovers = F.extraCovers.filter(e => e.t1 > tl - 1);

    // pressure
    let mul = 1;
    if (c.script === 'yoga') { const p = fartPoseScript(tl); mul = p === 'dog' ? 2 : p === 'lie' ? 0.5 : 1; }
    if (!F.rel || F.rel.burp) F.pressure += c.rate * mul * dt;
    // the burps only build up until the level's burps are done
    if (c.burp && !(F.rel && F.rel.burp) && F.burps < c.burp.quota) F.burp += c.burp.rate * dt;
    if (F.pressure >= 100) {
      F.pressure = 100;
      SoundFX.fartLoud(1.4);
      fartFail('💨', 'ปู้ดดดดลั่น!', 'กลั้นไม่ไหวแล้ว... ทุกคนหันมามองเป็นตาเดียว ลองปล่อยทีละนิดตอนมีเสียงกลบ');
      return;
    }
    if (c.burp && F.burp >= 100) {
      F.burp = 100;
      SoundFX.burp(true);
      fartFail('🫧', 'เอิ๊ก! เรอลั่นงาน', 'อั้นเรอนานเกินไป ปล่อยเรอตอนแตรวงหรือพลุดังนะ');
      return;
    }

    // holding the release button
    const covers = coversAt(tl);
    if (F.rel) {
      const r = F.rel;
      r.t += dt;
      fartFlow((r.burp ? 30 : 36) * dt);
      const at = r.burp ? heroMouth() : heroButt();
      r.puff.x = at.x + (r.burp ? 6 : -4); r.puff.y = at.y - r.puff.r * 0.2;
      if (!r.burp) r.tier = r.t < FART_TAP ? 'silent' : r.t < FART_LONG ? 'short' : 'long';
      if (r.tier !== 'silent') {
        r.soundT -= dt;
        if (r.soundT <= 0) { r.soundT = 0.16; if (r.burp) SoundFX.burp(); else SoundFX.fartLoud(r.tier === 'long' ? 0.3 : 0.2); }
        const covered = covers.some(cv => cv.level === 'full' || (cv.level === 'short' && r.tier === 'short'));
        if (!covered && r.heard !== r.tier) {
          const first = !r.heard;
          r.heard = r.tier;
          if (first) fartHeard(r.tier);
          else { addSusp(14, null); showToast('💨 ปู้ดดยาวเกินไป!', 'danger', 1.0); }
        }
      }
      // cinema: the usher's torch catches you letting it out
      if (c.script === 'cinema' && usherState(tl).mode === 'shine') {
        F.pose = 'caught';
        fartFail('🔦', 'โดนไฟฉายส่องคาเก้าอี้!', 'พนักงานส่องไฟมาเจอตอนกำลังปล่อยพอดี รอให้ไฟฉายไปก่อนค่อยปล่อย');
        return;
      }
      if ((r.burp ? F.burp : F.pressure) <= 0.5) fartRelease();
    }

    // cinema warning: torch coming
    if (c.script === 'cinema') {
      const u = usherState(tl);
      const k = Math.floor((tl - c.ushers.at) / c.ushers.period);
      if (u.mode === 'in' && F.warnT !== k) { F.warnT = k; showToast('🔦 พนักงานถือไฟฉายมาแล้ว! อย่าเพิ่งปล่อย', 'danger', 1.6); }
    }
    // van: brakes throw the smell forward (warned one second before)
    if (c.brake) {
      const b = c.brake;
      const kNext = tl < b.at ? 0 : Math.floor((tl - b.at) / b.period) + 1;
      if (b.at + kNext * b.period - tl <= 1 && F.warnB !== kNext) {
        F.warnB = kNext; showToast('⚠️ รถจะเบรก! กลิ่นจะพุ่งไปข้างหน้า', 'danger', 1.2);
      }
      if (tl >= b.at) {
        const k = Math.floor((tl - b.at) / b.period);
        if (F.brakeDone !== k) {
          F.brakeDone = k;
          for (const p of F.puffs) if (!p.attached && !p.sucked) p.vx -= b.kick;
          shakeMag = 9; SoundFX.brake();
        }
      }
    }
    // lift: the rider gets off at the 2nd stop, back on at the 3rd, and so on
    if (c.script === 'lift') {
      const d = c.door;
      const k = tl < d.at + 0.8 ? -1 : Math.floor((tl - d.at - 0.8) / d.period);
      const want = k < 1 || k % 2 === 0;
      const rider = F.npcs.find(n => n.rider);
      if (rider && rider.present !== want) {
        rider.present = want;
        rider.react = null; rider.reactT = 0;
        if (want) { // a fresh nose steps in and takes a deep breath
          const ns = npcNose(rider, tl);
          for (const p of F.puffs) if (!p.attached && !p.sucked && p.conc > 0.12 && ns && Math.hypot(p.x - ns.x, p.y - ns.y) < 260) { smellBy(rider, p, 1.4); break; }
        }
      }
    }
    // exhaust open / close sounds
    const open = exOpenAt(tl);
    if (open !== F.wasOpen) { F.wasOpen = open; if (F.ex.hasClosed) SoundFX.door(open); }

    // covers: sound + one-second warning
    const ahead = coversAhead(tl, 1.05).filter(cv => cv.level !== 'none');
    const next = ahead.find(cv => cv.start > tl);
    const key = next ? next.kind + Math.round(next.start * 10) : '';
    if (next && key !== F.lastCoverKey && next.start - tl <= 1.0) { F.lastCoverKey = key; SoundFX.coverWarn(); }
    for (const cv of covers) {
      const k2 = 'on' + cv.kind + Math.round((tl + cv.left) * 10);
      if (F['snd' + cv.kind] !== k2) { F['snd' + cv.kind] = k2; SoundFX.cover(cv.popcorn ? 'popcorn' : cv.kind); }
    }

    // puffs
    for (const p of F.puffs) {
      if (p.gone) continue;
      if (p.sucked) { p.suckT += dt; if (p.suckT > 0.55) p.gone = true; continue; }
      if (p.attached) continue;
      puffStep(p, tl, dt);
      if (puffCaught(p, tl)) {
        p.sucked = true; p.suckT = 0; p.sx = p.x; p.sy = p.y;
        F.exported++; F.ex.rimT = 0.6;
        SoundFX.slurp();
        fxEvent('basket', F.ex.ix, F.ex.iy);
        updateEnergyUI();
        if (F.exported < c.quota) showToast(`🌬️ กลิ่นออกไปแล้ว ${F.exported}/${c.quota}`, 'good', 1.0);
        continue;
      }
      if (p.conc <= 0.06) { p.gone = true; if (!p.burp) F.lost++; continue; }
      // noses
      for (const n of F.npcs) {
        if (!n.present || n.smellCd > 0) continue;
        const ns = npcNose(n, tl);
        if (!ns) continue;
        if (Math.hypot(p.x - ns.x, p.y - ns.y) < p.r * 0.55 + 12 && p.conc > 0.1) smellBy(n, p, 1);
        if (phase === 'ended') return;
      }
    }
    F.puffs = F.puffs.filter(p => !p.gone);
    for (const n of F.npcs) {
      if (n.smellCd > 0) n.smellCd -= dt;
      if (n.reactT > 0) { n.reactT -= dt; if (n.reactT <= 0) n.react = null; }
      if (n.lineT > 0) n.lineT -= dt;
      if (n.scoot > 0) n.scoot -= dt;
    }
    if (F.susp > 0) F.susp = Math.max(0, F.susp - 1.3 * dt);
    if (F.susp >= 100) {
      fartFail('👀', 'ใครตด!?', 'ทุกคนสงสัยจนหันมามองพร้อมกัน... ลองปล่อยตอนมีเสียงกลบและโบกกลิ่นออกให้ไวขึ้น');
      return;
    }
    // win: every puff out (and the burps done)
    if (F.exported >= c.quota && (!c.burp || F.burps >= c.burp.quota) && !F.rel) {
      F.ex.rimT = 0;
      triggerWin(F.clean ? 'ภารกิจเงียบกริบ! ไม่มีใครรู้เลย' : 'รอดไปได้... แบบเฉียดฉิว');
    }
  }
  function smellBy(n, p, mul) {
    const tl = F.tl;
    n.smellCd = 2.2; n.lineT = 1.4;
    const conc = p.conc;
    p.conc *= 0.65;
    SoundFX.sniff();
    if (n.dog) { // the dog sniffs... and everyone blames the dog
      npcReact(n, 'sniff', 1.0);
      setTimeout(() => { if (F && F.npcs.includes(n) && phase !== 'ended') npcReact(n, 'blamed', 3.2); }, 900);
      if (F.blameT <= 0) {
        F.blameT = 4.2; F.blames++; coinsCollected++;
        showToast('🐶 ทุกคนหันไปมองหมาแทน! โบนัสโยนความผิด', 'good', 1.8);
        SoundFX.coin();
      }
      return;
    }
    if (F.blameT > 0) { npcReact(n, 'sniff', 1.4); return; } // it was the dog, surely
    npcReact(n, 'sniff', 1.4);
    setTimeout(() => { if (F && F.npcs.includes(n) && phase !== 'ended' && n.react === 'sniff') npcReact(n, 'turn', 1.6); }, 1400);
    F.clean = false; F.sniffed++;
    if (n.boss) {
      npcReact(n, 'stop', 99);
      fartFail('😤', 'หัวหน้าได้กลิ่น!', 'หัวหน้าหยุดพรีเซนต์แล้วหันมามองคุณ... ต้องโบกกลิ่นข้ามหัวหน้าไปที่หน้าต่างนะ');
      return;
    }
    const sens = (n.asleep ? 0.5 : 1) * (F.c.movie && movieState(tl) === 'cry' ? 1.3 : 1);
    addSusp(16 * conc * sens * mul, n);
    if (F.toastCd <= 0) { showToast('👃 มีคนได้กลิ่นแล้ว!', 'danger', 1.1); F.toastCd = 1.5; }
  }

  // ---------- drawing: one list for both renderers ----------
  // items: {L: layer 0 world | 1 puffs | 2 fx | 3 ui, t: 'img'|'poly'|'rect'|'circle'|'dots', ...}
  function fartDrawList() {
    const out = [];
    if (!F) return out;
    const tl = F.tl, c = F.c;
    const img = (L, id, x, y, w, h, o = {}) => out.push({ L, t: 'img', id, x, y, w, h, ax: o.ax ?? 0.5, ay: o.ay ?? 1, flip: !!o.flip, alpha: o.alpha ?? 1, rot: o.rot || 0, crop: o.crop });
    // exhaust
    const ex = F.ex;
    let st = 'idle';
    if (phase === 'ended' && playerEmotion === 'win') st = 'win';
    else if (ex.hasClosed && !exOpenAt(tl)) st = 'closed';
    else if (ex.rimT > 0) st = 'rim';
    else if (ex.states.includes('idle2') && Math.floor(ex.spin * 8) % 2) st = 'idle2';
    img(0, ex.id + '-' + st, ex.x, ex.y, ex.w, ex.h, { ax: 0, ay: 0 });
    // people (back to front), then the hero
    const actors = F.npcs.filter(n => n.present).map(n => ({ n, base: n.base, pose: npcPose(n, tl) })).filter(a => a.pose);
    actors.sort((a, b) => a.base - b.base || (a.n.dog ? 1 : 0) - (b.n.dog ? 1 : 0));
    const heroId = heroPoseId();
    const [hw, hh] = fSize(heroId);
    let heroDrawn = false;
    const drawHero = () => {
      heroDrawn = true;
      const squash = F.rel && !F.rel.burp ? 1 + Math.sin(tl * 30) * 0.015 : 1;
      img(0, heroId, c.hero.x, c.hero.base, hw * (2 - squash), hh * squash);
    };
    for (const a of actors) {
      if (!heroDrawn && a.base > c.hero.base + (c.hero.set === 'sit' ? 0 : 1)) drawHero();
      const n = a.n, id = npcId(n, a.pose), [w, h] = fSize(id), flip = npcFlip(n, tl);
      const x = npcX(n, tl) + (a.pose === 'scoot' ? 10 : 0);
      img(0, id, x, n.base, w, h, { flip });
      if (n.lineT > 0) {
        const ns = npcNose(n, tl, a.pose);
        if (ns) img(2, 'fx/stink-lines', ns.x + (flip ? 14 : -14) + Math.sin(tl * 9) * 2, ns.y - 18, 22, 33, { ay: 0.5, alpha: Math.min(1, n.lineT * 1.5) });
      }
      if (n.react === 'turn' && !n.dog) img(3, 'ui/suspect-eye', x, n.base - h - 8 + Math.sin(tl * 6) * 2, 34, 34, { ay: 1 });
    }
    if (!heroDrawn) drawHero();
    // torch beam (cinema)
    if (c.script === 'cinema') {
      const u = usherState(tl);
      if (u.mode === 'shine') {
        // the beam starts at the torch lens (left edge of usher-shine, 42% down)
        const hx = u.x - 50, hy = 445, a = u.mode === 'shine' ? 0.32 + Math.sin(tl * 20) * 0.04 : 0.1;
        out.push({ L: 2, t: 'poly', pts: [hx, hy - 7, 40, 300, 40, 520, hx, hy + 7], color: 0xfff3b0, alpha: a });
      }
    }
    // smell puffs
    for (const p of F.puffs) {
      let x = p.x, y = p.y, s = 1, alpha = Math.min(1, 0.3 + p.conc * 1.1);
      if (p.sucked) { const k = Math.min(1, p.suckT / 0.5); x = p.sx + (ex.ix - p.sx) * k; y = p.sy + (ex.iy - p.sy) * k; s = 1 - k * 0.85; alpha *= 1 - k * 0.6; }
      const id = p.burp ? 'fx/burp-bubble' : p.r < 26 ? 'fx/gas-puff1' : p.r < 42 ? 'fx/gas-puff2' : 'fx/gas-puff3';
      const [w0, h0] = fSize(id);
      const w = p.r * 2.25 * s, h = w * (h0 / w0);
      img(1, id, x, y, w, h, { ay: 0.5, alpha, rot: Math.sin(tl * 2 + p.id * 10) * 0.08 });
      if (!p.burp && !p.attached && !p.sucked && Math.hypot(p.vx, p.vy) > 160) img(1, 'fx/gas-wisp', x - Math.sign(p.vx) * w * 0.55, y, w * 0.7, w * 0.26, { ay: 0.5, alpha: alpha * 0.7, flip: p.vx > 0, rot: Math.atan2(p.vy, Math.abs(p.vx)) * (p.vx > 0 ? 1 : -1) });
    }
    // fan aim preview: where the nearest puff would drift
    if (F.fanPreview) out.push({ L: 2, t: 'dots', pts: F.fanPreview, color: 0x7cc95a });
    // debug: noses and intake
    if (window.__zyDebugBoxes) {
      out.push({ L: 2, t: 'circle', x: ex.ix, y: ex.iy, r: ex.ir, color: 0x22c55e, alpha: 0.5 });
      out.push({ L: 2, t: 'circle', x: ex.ix, y: ex.iy, r: c.suckRange || 180, color: 0x22c55e, alpha: 0.12 });
      for (const a of actors) { const ns = npcNose(a.n, tl, a.pose); if (ns) out.push({ L: 2, t: 'circle', x: ns.x, y: ns.y, r: 6, color: 0xef4444, alpha: 0.9 }); }
      const b = heroButt(); out.push({ L: 2, t: 'circle', x: b.x, y: b.y, r: 5, color: 0x3b82f6, alpha: 0.9 });
    }
    // ---- HUD (world units, top-left) ----
    const top = Math.max(0, hudTopWorld);
    const gx = 18, gy = top + 14;
    const bar = (y, val, icon, tint) => {
      img(3, 'ui/pressure-frame', gx + 105, y + 16, 210, 32, { ay: 0.5 });
      img(3, 'ui/pressure-fill', gx + 5, y + 16, 200 * Math.max(0.02, val / 100), 22, { ax: 0, ay: 0.5, crop: Math.max(0.02, val / 100) });
      if (icon) img(3, icon, gx - 2, y + 16, 30, 30, { ay: 0.5, alpha: tint });
    };
    bar(gy, F.pressure, 'fx/gas-puff1', 1);
    if (F.pressure > 80) out.push({ L: 3, t: 'rect', x: gx, y: gy, w: 214, h: 32, color: 0xef4444, alpha: 0.18 + Math.sin(tl * 14) * 0.12, r: 14 });
    let y2 = gy + 38;
    if (c.burp) {
      bar(y2, F.burp, 'fx/burp-bubble', 1);
      if (F.burp > 80) out.push({ L: 3, t: 'rect', x: gx, y: y2, w: 214, h: 32, color: 0xef4444, alpha: 0.18 + Math.sin(tl * 14) * 0.12, r: 14 });
      y2 += 38;
    }
    // suspicion: eye + small bar
    img(3, 'ui/suspect-eye', gx + 16, y2 + 18, 36, 36, { ay: 0.5, alpha: 0.6 + Math.min(0.4, F.susp / 100) });
    out.push({ L: 3, t: 'rect', x: gx + 38, y: y2 + 10, w: 130, h: 16, color: 0xffffff, alpha: 0.85, r: 8, stroke: 0x1b1d24 });
    out.push({ L: 3, t: 'rect', x: gx + 40, y: y2 + 12, w: 126 * (F.susp / 100), h: 12, color: F.susp > 70 ? 0xef4444 : F.susp > 40 ? 0xf59e0b : 0xfacc15, alpha: 1, r: 6 });
    // noise cover: now / coming in 1 s
    const covers = coversAt(tl).filter(cv => cv.level !== 'none');
    const cx = WORLD_W / 2, cy = top + 46;
    if (covers.length) {
      const cv = covers.sort((a, b) => (a.level === 'full' ? -1 : 1) - (b.level === 'full' ? -1 : 1))[0];
      const pulse = 1 + Math.sin(tl * 12) * 0.06;
      out.push({ L: 3, t: 'circle', x: cx, y: cy, r: 36, color: cv.level === 'full' ? 0x22c55e : 0xfacc15, alpha: 0.35 });
      img(3, 'ui/cover-' + cv.kind, cx, cy, 60 * pulse, 60 * pulse, { ay: 0.5 });
      out.push({ L: 3, t: 'tag', x: cx, y: cy + 44, text: cv.popcorn ? 'ป็อปคอร์นกรอบ! ปล่อยสั้นได้' : cv.level === 'full' ? 'ปล่อยยาวได้!' : 'ปล่อยสั้นได้', color: cv.level === 'full' ? 0x16a34a : 0xca8a04 });
    } else {
      const nx = coversAhead(tl, 1.0).find(cv => cv.start > tl && cv.level !== 'none');
      if (nx) {
        const blink = Math.floor(tl * 8) % 2 ? 0.55 : 1;
        img(3, 'ui/cover-' + nx.kind, cx, cy, 46, 46, { ay: 0.5, alpha: blink });
        out.push({ L: 3, t: 'tag', x: cx, y: cy + 38, text: 'เตรียม! ' + (nx.start - tl).toFixed(1) + ' วิ', color: 0x1b1d24 });
      }
    }
    // cinema: the film strip shows what is coming up
    if (c.movie) {
      const X0 = 430, X1 = 770, Y = top + 104, span = 10;
      out.push({ L: 3, t: 'rect', x: X0 - 6, y: Y - 14, w: X1 - X0 + 12, h: 28, color: 0x1b1d24, alpha: 0.7, r: 8 });
      for (const cv of coversAhead(tl, span)) {
        const a = X0 + Math.max(0, (cv.start - tl) / span) * (X1 - X0), b = X0 + Math.min(1, (cv.end - tl) / span) * (X1 - X0);
        if (b <= X0) continue;
        const col = cv.kind === 'boom' ? 0x22c55e : cv.kind === 'cry' ? 0x60a5fa : 0xfacc15;
        out.push({ L: 3, t: 'rect', x: a, y: Y - 9, w: Math.max(4, b - a), h: 18, color: col, alpha: 0.85, r: 5 });
        if (cv.kind !== 'cry' && a < X1 - 10) img(3, 'ui/cover-' + (cv.kind === 'laugh' ? 'laugh' : cv.kind), Math.max(X0 + 10, a + 10), Y, 22, 22, { ay: 0.5 });
      }
      const u = usherState(tl), uu = c.ushers;
      // torch window on the strip
      const tStart = tl < uu.at ? uu.at + uu.walkIn : uu.at + Math.floor((tl - uu.at) / uu.period) * uu.period + uu.walkIn;
      for (const s0 of [tStart, tStart + uu.period]) {
        const a = X0 + ((s0 - tl) / span) * (X1 - X0), b = X0 + ((s0 + uu.shine - tl) / span) * (X1 - X0);
        if (b > X0 && a < X1) out.push({ L: 3, t: 'rect', x: Math.max(X0, a), y: Y + 6, w: Math.min(X1, b) - Math.max(X0, a), h: 5, color: 0xef4444, alpha: 0.95, r: 2 });
      }
      void u;
      out.push({ L: 3, t: 'rect', x: X0 - 2, y: Y - 16, w: 4, h: 32, color: 0xffffff, alpha: 1, r: 2 });
    }
    return out;
  }

  // Canvas2D: draw the list straight away
  function drawFartCanvas(layers) {
    if (!F) return;
    const list = fartDrawList();
    for (const L of layers) for (const it of list) {
      if (it.L !== L) continue;
      const g = ctx;
      if (it.t === 'img') {
        const im = Art.get(it.id);
        if (!im) continue;
        g.save();
        g.globalAlpha = it.alpha;
        g.translate(it.x, it.y);
        if (it.rot) g.rotate(it.rot);
        if (it.flip) g.scale(-1, 1);
        if (it.crop != null) {
          g.drawImage(im, 0, 0, im.naturalWidth * it.crop, im.naturalHeight, -it.w * it.ax, -it.h * it.ay, it.w, it.h);
        } else g.drawImage(im, -it.w * it.ax, -it.h * it.ay, it.w, it.h);
        g.restore();
      } else {
        const col = '#' + it.color.toString(16).padStart(6, '0');
        g.save();
        g.globalAlpha = it.alpha ?? 1;
        if (it.t === 'poly') {
          g.fillStyle = col; g.beginPath(); g.moveTo(it.pts[0], it.pts[1]);
          for (let i = 2; i < it.pts.length; i += 2) g.lineTo(it.pts[i], it.pts[i + 1]);
          g.closePath(); g.fill();
        } else if (it.t === 'rect') {
          g.fillStyle = col; g.beginPath();
          if (g.roundRect) g.roundRect(it.x, it.y, it.w, it.h, it.r || 0); else g.rect(it.x, it.y, it.w, it.h);
          g.fill();
          if (it.stroke != null) { g.strokeStyle = '#1b1d24'; g.lineWidth = 2; g.stroke(); }
        } else if (it.t === 'circle') {
          g.fillStyle = col; g.beginPath(); g.arc(it.x, it.y, it.r, 0, Math.PI * 2); g.fill();
        } else if (it.t === 'dots') {
          g.fillStyle = col;
          for (let i = 0; i < it.pts.length; i += 2) { g.globalAlpha = 0.9 * (1 - i / it.pts.length); g.beginPath(); g.arc(it.pts[i], it.pts[i + 1], 5, 0, Math.PI * 2); g.fill(); }
        } else if (it.t === 'tag') {
          g.font = '800 17px Kanit, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.lineWidth = 5; g.strokeStyle = '#fff'; g.strokeText(it.text, it.x, it.y);
          g.fillStyle = col; g.fillText(it.text, it.x, it.y);
        }
        g.restore();
      }
    }
  }

  // Pixi: pooled sprites per layer + one Graphics per layer for shapes, text tags pooled too
  function setupFartPixi() {
    if (PX.fart) { for (const k of ['c0', 'c1', 'c2', 'c3']) PX.fart[k].destroy({ children: true }); }
    PX.fart = null;
    if (!isFart()) return;
    const mkL = (parent) => { const c = new PIXI.Container(); parent.addChild(c); const g = new PIXI.Graphics(); c.addChild(g); c.g = g; c.pool = []; c.tags = []; return c; };
    PX.fart = { c0: mkL(PX.actorLayer), c1: mkL(PX.fxLayer), c2: mkL(PX.fxLayer), c3: mkL(PX.uiLayer), crops: {} };
  }
  function cropTex(id, f) {
    const k = id + ':' + Math.round(f * 100);
    if (PX.fart.crops[k]) return PX.fart.crops[k];
    const base = artTex(id);
    if (!base) return null;
    const w = Math.max(1, Math.round(base.source.width * Math.round(f * 100) / 100));
    const t = new PIXI.Texture({ source: base.source, frame: new PIXI.Rectangle(0, 0, w, base.source.height) });
    PX.fart.crops[k] = t;
    return t;
  }
  function renderFartPixi() {
    if (!PX.fart) return;
    const list = fartDrawList();
    for (let L = 0; L < 4; L++) {
      const c = PX.fart['c' + L];
      const g = c.g;
      g.clear();
      let si = 0, ti = 0;
      // shapes first for HUD backgrounds (layer 3 rect behind its images), images after
      for (const it of list) {
        if (it.L !== L || it.t === 'img' || it.t === 'tag') continue;
        if (it.t === 'poly') g.poly(it.pts).fill({ color: it.color, alpha: it.alpha });
        else if (it.t === 'rect') { g.roundRect(it.x, it.y, it.w, it.h, it.r || 0).fill({ color: it.color, alpha: it.alpha }); if (it.stroke != null) g.stroke({ width: 2, color: 0x1b1d24 }); }
        else if (it.t === 'circle') g.circle(it.x, it.y, it.r).fill({ color: it.color, alpha: it.alpha });
        else if (it.t === 'dots') for (let i = 0; i < it.pts.length; i += 2) g.circle(it.pts[i], it.pts[i + 1], 5).fill({ color: it.color, alpha: 0.9 * (1 - i / it.pts.length) });
      }
      for (const it of list) {
        if (it.L !== L) continue;
        if (it.t === 'img') {
          const tex = it.crop != null ? cropTex(it.id, it.crop) : artTex(it.id);
          if (!tex) continue;
          let sp = c.pool[si];
          if (!sp) { sp = new PIXI.Sprite(tex); c.addChild(sp); c.pool[si] = sp; }
          si++;
          sp.visible = true;
          if (sp.texture !== tex) sp.texture = tex;
          sp.anchor.set(it.ax, it.ay);
          sp.position.set(it.x, it.y);
          sp.scale.set((it.flip ? -1 : 1) * it.w / tex.width, it.h / tex.height);
          sp.rotation = it.rot;
          sp.alpha = it.alpha;
        } else if (it.t === 'tag') {
          let tx = c.tags[ti];
          if (!tx) {
            tx = new PIXI.Text({ text: '', style: { fontFamily: 'Kanit, sans-serif', fontSize: 17, fontWeight: '800', fill: 0x1b1d24, stroke: { color: 0xffffff, width: 5 } } });
            tx.anchor.set(0.5); c.addChild(tx); c.tags[ti] = tx;
          }
          ti++;
          tx.visible = true;
          if (tx.text !== it.text) tx.text = it.text;
          if (tx._fill !== it.color) { tx._fill = it.color; tx.style.fill = it.color; }
          tx.position.set(it.x, it.y);
        }
      }
      for (let i = si; i < c.pool.length; i++) c.pool[i].visible = false;
      for (let i = ti; i < c.tags.length; i++) c.tags[i].visible = false;
    }
  }

  // aim preview while dragging: follow the nearest puff for 2.5 s with the fan applied
  function updateFanPreview() {
    if (!F) return;
    if (!pull.active || !pull.valid || !isFart()) { F.fanPreview = null; return; }
    const h = heroHand();
    let best = null, bd = 1e9;
    for (const p of F.puffs) {
      if (p.attached || p.sucked) continue;
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d < 300 && d < bd) { bd = d; best = p; }
    }
    const src = best || (F.rel ? F.rel.puff : null) || { x: h.x, y: h.y, vx: 0, vy: 0, r: 24, rMax: 40, conc: 1, age: 0 };
    const q = { ...src, attached: false };
    const rad = (angleDeg * Math.PI) / 180, sp = 140 + pull.power * 560;
    const d = Math.hypot(q.x - h.x, q.y - h.y), k = d < 160 ? 1 : Math.max(0, 1 - (d - 160) / 220);
    q.vx = q.vx * (1 - k) + Math.cos(rad) * sp * k; q.vy = q.vy * (1 - k) - Math.sin(rad) * sp * k;
    const pts = [];
    let t = F.tl;
    for (let i = 0; i < 150; i++) {
      puffStep(q, t, 1 / 60); t += 1 / 60;
      if (i % 6 === 0) pts.push(q.x, q.y);
      if (puffCaught(q, t)) { pts.push(q.x, q.y); break; }
    }
    F.fanPreview = pts;
  }


  // =====================================================================
  // ====  World 9 "กลางเมืองไม่มีห้องน้ำ" (art pack v6, level.city)  ====
  // =====================================================================
  // Watchers that catch you while you pee: a sweeping CCTV camera, a drone, a guard with a flashlight and
  // a family van; a stray dog that takes the target first; a no-pee sign in the way; a swinging cement bucket,
  // a half-full bottle (wobbly spin, upright bonus) and a bin carried by a walking volunteer between runners.
  let C = null;
  const GUARD_DIR = Math.PI - 0.05, GUARD_HALF = 0.36; // the flashlight beam: to the left, a little down
  const isCity = () => !!(level && level.city);
  function cSpr(id) { return (window.ART_MANIFEST && window.ART_MANIFEST.sprites[id]) || null; }
  function cSize(id) { const s = cSpr(id); return s && s.pixels ? [s.pixels[0] / 2, s.pixels[1] / 2] : [100, 100]; }
  // top-left of a sprite drawn with its manifest anchor at (x, y)
  function cBox(id, x, y) {
    const s = cSpr(id), [w, h] = cSize(id), a = (s && s.anchor) || [0.5, 1];
    return { x: x - w * a[0], y: y - h * a[1], w, h };
  }
  function cPoint(id, key, x, y, flip) {
    const s = cSpr(id), b = cBox(id, x, y), p = s && s[key];
    if (!p) return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    return { x: b.x + (flip ? 1 - p[0] : p[0]) * b.w, y: b.y + p[1] * b.h };
  }
  function cHit(id, x, y, flip) { // hitbox in world units, mirrored when flipped
    const s = cSpr(id), b = cBox(id, x, y), hb = (s && s.hitbox) || [0, 0, 1, 1];
    const hx = flip ? 1 - hb[0] - hb[2] : hb[0];
    return { x: b.x + hx * b.w, y: b.y + hb[1] * b.h, w: hb[2] * b.w, h: hb[3] * b.h };
  }
  const inBox = (px, py, r, bx) => px + r > bx.x && px - r < bx.x + bx.w && py + r > bx.y && py - r < bx.y + bx.h;

  function initCity() {
    C = null;
    if (!isCity()) return;
    const c = level.city;
    C = {
      c, tl: 0, caught: null, caughtT: 0, heroPose: null, dogWet: 0, barkT: 0, guardCalled: -1, flashT: 0,
      dogDrops: [], uprightT: 0, warned: {}, splashT: 0, hand: null, cheer: false,
    };
  }
  // level time for the city schedules (stops while a menu is open, like world 8)
  function cityPaused() {
    if (!playingStarted || document.hidden) return true;
    return !titleOverlay.classList.contains('hidden') || !levelsModal.classList.contains('hidden');
  }

  // ---------- schedules (pure functions of level time) ----------
  function cctvAngle(tl) { // degrees: 0 = looking straight left, negative = looking down
    const k = C.c.cctv, u = (tl % k.period) / k.period;
    return k.to + (k.from - k.to) * (0.5 - 0.5 * Math.cos(u * Math.PI * 2));
  }
  function cctvGeom(tl, pose) {
    const k = C.c.cctv, id = 'npc6/cctv-' + (pose || 'idle');
    const b = cBox(id, k.x, k.y), s = cSpr(id) || {};
    const pv = s.pivot || [0.89, 0.74], ln = s.lens || [0.34, 0.61];
    const px = b.x + pv[0] * b.w, py = b.y + pv[1] * b.h;
    const a = (cctvAngle(tl) * Math.PI) / 180; // the body turns with the view (lens on the left)
    const rot = a; // canvas rotation of a lens that points left: a < 0 turns it to look down-left
    const lx0 = b.x + ln[0] * b.w - px, ly0 = b.y + ln[1] * b.h - py;
    const lx = px + lx0 * Math.cos(rot) - ly0 * Math.sin(rot), ly = py + lx0 * Math.sin(rot) + ly0 * Math.cos(rot);
    return { id, px, py, rot, lx, ly, dir: Math.PI + a }; // view direction (screen angle, y down)
  }
  function droneState(tl) {
    const d = C.c.drone;
    const span = d.maxX - d.minX;
    const u = ((tl * d.speed + (d.start || 0)) % (span * 2) + span * 2) % (span * 2);
    const x = u < span ? d.minX + u : d.maxX - (u - span);
    const photo = tl >= d.photo.at && ((tl - d.photo.at) % d.photo.period) < d.photo.dur;
    return { x, y: d.y + Math.sin(tl * 2.2) * 6, photo, flip: u < span }; // the art faces left
  }
  function guardState(tl) {
    const g = C.c.guard;
    if (!g) return null;
    // the dog's bark calls the guard straight away
    if (C.guardCalled >= 0 && tl >= C.guardCalled) {
      const k = tl - C.guardCalled;
      if (k < g.walkIn) return { x: g.startX + (g.stopX - g.startX) * (k / g.walkIn), mode: 'in', called: true };
      if (k < g.walkIn + g.shine) return { x: g.stopX, mode: 'shine', called: true };
      if (k < g.walkIn + g.shine + g.walkOut) return { x: g.stopX + (g.startX - g.stopX) * ((k - g.walkIn - g.shine) / g.walkOut), mode: 'out', called: true };
    }
    if (tl < g.at) return { x: g.startX + 300, mode: 'off' };
    const k = (tl - g.at) % g.period;
    if (k < g.walkIn) return { x: g.startX + (g.stopX - g.startX) * (k / g.walkIn), mode: 'in' };
    if (k < g.walkIn + g.shine) return { x: g.stopX, mode: 'shine' };
    if (k < g.walkIn + g.shine + g.walkOut) return { x: g.stopX + (g.startX - g.stopX) * ((k - g.walkIn - g.shine) / g.walkOut), mode: 'out' };
    return { x: g.startX + 300, mode: 'off' };
  }
  function dogState(tl) {
    const d = C.c.dog;
    if (!d) return null;
    if (tl < d.at) return { x: d.homeX, mode: 'off' };
    const k = (tl - d.at) % d.period;
    if (k < d.walk) return { x: d.homeX + (d.markX - d.homeX) * (k / d.walk), mode: 'in' };
    if (k < d.walk + d.mark) return { x: d.markX, mode: 'mark' };
    if (k < d.walk * 2 + d.mark) return { x: d.markX + (d.homeX - d.markX) * ((k - d.walk - d.mark) / d.walk), mode: 'out' };
    return { x: d.homeX, mode: 'off' };
  }
  function carsAt(tl) { // vehicles on the road: [{kind, x, look}]
    const out = [];
    for (const v of C.c.cars || []) {
      if (tl < v.at) continue;
      const k = (tl - v.at) % v.period;
      const x = v.fromX - k * v.speed;
      if (x < -320) continue;
      out.push({ v, kind: v.kind, x, look: v.kind === 'van' && x < v.lookFrom && x > v.lookTo });
    }
    return out;
  }
  function bucketAngle(tl) { const b = C.c.bucket; return b.amp * Math.sin((tl / b.period) * Math.PI * 2); }
  function volunteerX(tl) {
    const v = C.c.volunteer, span = v.maxX - v.minX;
    const u = ((tl * v.speed) % (span * 2) + span * 2) % (span * 2);
    return { x: u < span ? v.maxX - u : v.minX + (u - span), flip: u >= span };
  }
  function runnersAt(tl) {
    const out = [];
    const r = C.c.runners;
    if (!r) return out;
    for (const rr of r.list) {
      const t0 = r.at + rr.delay;
      if (tl < t0) continue;
      const k = (tl - t0) % r.period;
      const x = r.fromX - k * rr.speed;
      if (x < -120) continue;
      out.push({ kind: rr.kind, x, frame: Math.floor(tl * 7 + rr.delay * 3) % 2 ? 'run1' : 'run2' });
    }
    return out;
  }

  // ---------- who can see the hero right now ----------
  function heroPoints() {
    const x = level.playerX, b = playerBaseY();
    return [[x, b - 12], [x, b - 90], [x, b - 165]];
  }
  function inCone(ox, oy, dir, half, len, px, py) {
    const dx = px - ox, dy = py - oy, d = Math.hypot(dx, dy);
    if (d > len || d < 1) return false;
    let da = Math.atan2(dy, dx) - dir;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    return Math.abs(da) < half;
  }
  // [{who, kind}] watchers whose view covers the hero at level time tl
  function cityWatchersAt(tl) {
    const out = [], c = C.c, pts = heroPoints();
    if (c.cctv) {
      const g = cctvGeom(tl);
      const half = (c.cctv.half * Math.PI) / 180;
      if (pts.some(p => inCone(g.lx, g.ly, g.dir, half, 1500, p[0], p[1]))) out.push('cctv');
    }
    if (c.drone) {
      const d = droneState(tl);
      if (!d.photo) {
        const ln = cPoint('npc6/drone-fly1', 'lens', d.x, d.y, d.flip);
        const half = (c.drone.half * Math.PI) / 180;
        if (pts.some(p => inCone(ln.x, ln.y, Math.PI / 2, half, 700, p[0], p[1]))) out.push('drone');
      }
    }
    const gs = guardState(tl);
    if (gs && gs.mode === 'shine') {
      const ln = cPoint('npc6/guard-shine', 'lens', gs.x, GROUND_Y, false);
      if (pts.some(p => p[0] < ln.x && inCone(ln.x, ln.y, GUARD_DIR, GUARD_HALF, 1300, p[0], p[1]))) out.push('guard');
    }
    for (const car of carsAt(tl)) if (car.look) out.push('van');
    return out;
  }
  function cityWarnAt(tl) { // anything that will see the hero within the next second
    for (let k = 0.1; k <= 1.0; k += 0.15) { const w = cityWatchersAt(tl + k); if (w.length) return w[0]; }
    return null;
  }
  function citySafeNow() { return !cityWatchersAt(C.tl).length; }

  function cityCaught(kind) {
    if (phase === 'ended' || C.caught) return;
    C.caught = kind; C.caughtT = 0;
    if (phase === 'streaming') stopStream();
    shakeMag = 12;
    C.flashT = 0.5;
    SoundFX.cameraFlash();
    const msgs = {
      cctv: ['📸', 'กล้องถ่ายไว้หมดแล้ว!', 'ภาพชัดแจ๋ว เดี๋ยวขึ้นกลุ่มไลน์หมู่บ้าน... ฉี่ตอนกล้องส่ายไปอีกทางนะ'],
      drone: ['🚁', 'โดรนถ่ายติดเต็มๆ!', 'ภาพจากโดรนขึ้นจอใหญ่หน้าเวที! รอตอนโดรนหันไปถ่ายพลุ หรือบินไปไกลๆ'],
      guard: ['🔦', 'ยามส่องไฟเจอ!', 'ยามเป่านกหวีดปรี๊ดๆ หยุดฉี่ตอนเห็นยามเดินมานะ'],
      van: ['🚐', 'ญาติในรถตู้เห็นคาตา!', 'ทั้งคันหันมามอง ยายปิดตาหลานไม่ทัน รอให้รถตู้ผ่านไปก่อน'],
      sign: ['🪧', 'ฉี่โดนป้ายห้ามฉี่!', 'โดนปรับ 2,000 บาท! ต้องฉี่โค้งข้ามป้ายลงพุ่มไม้'],
      guardwet: ['💦', 'ฉี่โดนยาม!', 'ยามเปียกทั้งตัว... วิ่งหนีไม่ทันแล้ว'],
      runner: ['🏃', 'ปาโดนนักวิ่ง!', 'ขวดกระแทกหัวนักวิ่งเต็มๆ รอให้นักวิ่งผ่านไปก่อนค่อยโยน'],
    };
    const m = msgs[kind] || ['😱', 'โดนจับได้!', ''];
    showToast(m[0] + ' ' + m[1], 'danger', 2);
    triggerFail(m[0], m[1], m[2]);
  }

  function updateCity(dt) {
    if (!isCity() || !C) return;
    if (C.flashT > 0) C.flashT -= dt;
    if (phase === 'ended') { C.caughtT += dt; return; }
    if (cityPaused()) return;
    C.tl += dt;
    const tl = C.tl, c = C.c;
    if (C.dogWet > 0) C.dogWet -= dt;
    if (c.guard && C.guardCalled >= 0 && tl > C.guardCalled + c.guard.walkIn + c.guard.shine + c.guard.walkOut) C.guardCalled = -1;
    if (C.barkT > 0) C.barkT -= dt;
    if (C.uprightT > 0) C.uprightT -= dt;
    // a bin that walks: the target follows the volunteer's hands
    if (c.volunteer) {
      const v = volunteerX(tl), id = 'npc6/volunteer-' + (Math.floor(tl * 3) % 2 ? 'walk1' : 'walk2');
      const h = cPoint(id, 'hand', v.x, GROUND_Y, v.flip);
      targetX = h.x + (v.flip ? 15 : -15);
      C.hand = h;
    }
    // wind from the Songkran pickup's water guns
    C.extraWind = 0;
    for (const car of c.cars ? carsAt(tl) : []) if (car.kind === 'pickup' && car.x > -100 && car.x < 1250) C.extraWind = car.v.wind || 0;
    if (C.extraWind) {
      currentWindX += C.extraWind;
      C.splashT -= dt;
      if (C.splashT <= 0) { C.splashT = 0.6; SoundFX.splash(); }
    }
    // the dog's own marking drops (cartoon, they do not count)
    const ds = dogState(tl);
    if (ds && ds.mode === 'mark') {
      const m = cPoint('npc6/dog-mark', 'mark', ds.x, GROUND_Y, false);
      if (Math.random() < dt * 22) C.dogDrops.push({ x: m.x, y: m.y, vx: -30 - Math.random() * 30, vy: -20, life: 0.8 });
    }
    for (const d of C.dogDrops) { d.vy += 900 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.life -= dt; }
    C.dogDrops = C.dogDrops.filter(d => d.life > 0 && d.y < GROUND_Y + 4);

    // warnings, one per approach
    const w = level.mode === 'stream' ? cityWarnAt(tl) : null;
    if (w && !cityWatchersAt(tl).length) {
      const key = w + Math.floor(tl / 2);
      if (!C.warned[key]) {
        C.warned[key] = 1;
        const tx = { cctv: '📹 กล้องกำลังหันมา! หยุดฉี่ก่อน', drone: '🚁 โดรนบินมาแล้ว!', guard: '🔦 ยามเดินมาแล้ว!', van: '🚐 รถตู้ครอบครัวมาแล้ว!' }[w];
        showToast(tx, 'danger', 1.1);
        SoundFX.coverWarn();
      }
    }
    // caught while peeing
    if (phase === 'streaming') {
      const seen = cityWatchersAt(tl);
      if (seen.length) { cityCaught(seen[0]); return; }
    }
  }

  // stream drops: sign, guard, dog, a target the dog is using. Returns true when the drop is used up.
  function cityDrop(sp) {
    if (!C) return false;
    const c = C.c, tl = C.tl;
    if (c.sign) {
      const hb = cHit('obstacles6/no-pee-sign', c.sign.x, GROUND_Y, false);
      if (inBox(sp.x, sp.y, 2, hb)) { cityCaught('sign'); return true; }
    }
    const gs = guardState(tl);
    if (gs && gs.mode !== 'off') {
      const id = gs.mode === 'shine' ? 'npc6/guard-shine' : 'npc6/guard-walk1';
      if (inBox(sp.x, sp.y, 2, cHit(id, gs.x, GROUND_Y, gs.mode === 'in'))) { cityCaught('guardwet'); return true; }
    }
    const ds = dogState(tl);
    if (ds && ds.mode !== 'off') {
      const id = ds.mode === 'mark' ? 'npc6/dog-mark' : 'npc6/dog-walk1';
      const flip = ds.mode === 'in';
      const hb = cHit(id, ds.x, GROUND_Y, flip);
      const t = level.target;
      const inTarget = ds.mode === 'mark' && sp.x > targetX - t.w / 2 && sp.x < targetX + t.w / 2 && sp.y > t.y - 14 && sp.y < t.y + 42;
      if (inBox(sp.x, sp.y, 3, hb) || inTarget) {
        if (C.dogWet <= 0) {
          C.dogWet = 1.2; C.barkT = 2.2;
          SoundFX.bark();
          showToast('🐶 โดนหมา! หมาเห่าเรียกยาม', 'danger', 1.5);
          if (c.guard && C.guardCalled < 0) C.guardCalled = tl + 0.6;
        }
        messCount++;
        return true;
      }
    }
    return false;
  }
  // thrown items: the swinging bucket bounces them, runners end the level, the half bottle wobbles
  function cityProjectile(pType) {
    if (!C || !projectile) return false;
    const c = C.c, tl = C.tl, p = projectile;
    if (p.type === 'bottlehalf') { // water sloshing inside: the spin speeds up and slows down
      p.vrot = (p.spin0 || (p.spin0 = p.vrot)) * (0.45 + 0.9 * Math.abs(Math.sin(p.life * 5.3 + 0.7)));
    }
    if (c.bucket && !(p.bucketCd > 0)) {
      const b = c.bucket, a = (bucketAngle(tl) * Math.PI) / 180;
      // into the bucket's own frame: undo the swing around the hook
      const dx = p.x - b.x, dy = p.y - b.y;
      const lx = dx * Math.cos(-a) - dy * Math.sin(-a), ly = dx * Math.sin(-a) + dy * Math.cos(-a);
      const [w, h] = cSize('obstacles6/cement-bucket'), hb = cSpr('obstacles6/cement-bucket').hitbox;
      const box = { x: -w / 2 + hb[0] * w, y: b.cable + hb[1] * h, w: hb[2] * w, h: hb[3] * h };
      if (inBox(lx, ly, pType.radius * 0.6, box)) {
        p.bucketCd = 0.25; C.bucketHits = (C.bucketHits || 0) + 1;
        // push back out the way it came, lose most of the speed
        p.vx = -p.vx * 0.35 + Math.cos(a) * 40;
        p.vy = Math.abs(p.vy) * 0.25 + 60;
        p.bounces++;
        SoundFX.clang();
        shakeMag = 6;
        spawnBurst(p.x, p.y, '#cbd5e1', 10);
        showToast('🔔 เคร้ง! ชนถังปูน', '', 0.9);
      }
    }
    if (p.bucketCd > 0) p.bucketCd -= 1 / 60;
    for (const r of runnersAt(tl)) {
      const hb = cHit('npc6/' + r.kind + '-' + r.frame, r.x, GROUND_Y, false);
      if (inBox(p.x, p.y, pType.radius * 0.6, hb)) {
        C.runnerHit = { kind: r.kind, x: r.x };
        spawnBurst(p.x, p.y, '#fde047', 14);
        ghostTrail = [...currentTrail];
        projectile = null;
        SoundFX.thud();
        cityCaught('runner');
        return true;
      }
    }
    return false;
  }
  // a thrown item went into the bin: the half bottle standing upright is a bonus
  function cityLanded(p) {
    if (!C || !p) return;
    if (C.c.volunteer) C.cheer = true;
    if (p.type !== 'bottlehalf') return;
    // the bottle picture leans about 30° to the right: upright when turned back by that much
    let r = (p.rot + 0.52) % (Math.PI * 2);
    if (r > Math.PI) r -= Math.PI * 2;
    if (r < -Math.PI) r += Math.PI * 2;
    if (Math.abs(r) < 0.4) {
      C.uprightT = 2.4; coinsCollected++;
      SoundFX.coin();
      showToast('🍾 ขวดลงแบบตั้งตรง! โบนัส', 'good', 1.8);
    }
  }
  // the hero's extra poses (full body with head): sneaking, blinded, running away
  function cityHeroId() {
    if (!C || !isCity()) return null;
    if (C.caught && C.caught !== 'runner' && C.caught !== 'sign') return C.caughtT < 0.9 ? 'hero/blinded' : 'hero/caught-run';
    if (level.mode === 'stream' && phase === 'aim' && cityWarnAt(C.tl)) return 'hero/sneak-look';
    return null;
  }
  function drawCityHero() {
    const id = cityHeroId();
    if (!id) return false;
    const im = Art.get(id);
    if (!im) return false;
    const [w, h] = cSize(id);
    let x = level.playerX;
    if (id === 'hero/caught-run') x -= Math.min(160, (C.caughtT - 0.9) * 220);
    drawShadow(x, playerBaseY() + 2, 34, 9, 0.24);
    ctx.drawImage(im, x - w / 2, playerBaseY() - h, w, h);
    return true;
  }

  // ---------- drawing (same list format as world 8) ----------
  function cityDrawList() {
    const out = [];
    if (!C) return out;
    const tl = C.tl, c = C.c;
    const img = (L, id, x, y, o = {}) => {
      const [w0, h0] = cSize(id), s = cSpr(id) || {}, a = s.anchor || [0.5, 1];
      out.push({ L, t: 'img', id, x, y, w: o.w || w0, h: o.h || h0, ax: o.ax ?? a[0], ay: o.ay ?? a[1], flip: !!o.flip, alpha: o.alpha ?? 1, rot: o.rot || 0 });
    };
    // back layer: cars on the road, the volunteer behind his bin
    for (const car of c.cars ? carsAt(tl) : []) {
      const id = car.kind === 'pickup' ? 'npc6/pickup-splash' + (Math.floor(tl * 6) % 2 + 1) : car.look ? 'npc6/family-van-look' : 'npc6/family-van-drive';
      img(0, id, car.x, car.v.base);
      if (car.kind === 'pickup') img(0, 'fx/water-spray', car.x + 110, car.v.base - 120, { ay: 0.5, alpha: 0.8 + Math.sin(tl * 12) * 0.2, rot: 0.2 });
    }
    if (c.volunteer) {
      const v = volunteerX(tl);
      const id = C.cheer || (phase === 'ended' && playerEmotion === 'win') ? 'npc6/volunteer-cheer' : 'npc6/volunteer-' + (Math.floor(tl * 3) % 2 ? 'walk1' : 'walk2');
      img(0, id, v.x, GROUND_Y, { flip: v.flip });
    }
    // front layer
    if (c.sign) img(1, 'obstacles6/no-pee-sign', c.sign.x, GROUND_Y);
    if (c.bucket) {
      const b = c.bucket, a = (bucketAngle(tl) * Math.PI) / 180;
      const ex = b.x - Math.sin(a) * b.cable, ey = b.y + Math.cos(a) * b.cable;
      out.push({ L: 1, t: 'line', x1: b.x, y1: b.y - 20, x2: ex, y2: ey, color: 0x3f3f46, width: 3 });
      img(1, 'obstacles6/cement-bucket', ex, ey, { ax: 0.5, ay: 0, rot: a });
    }
    const ds = dogState(tl);
    if (ds && ds.mode !== 'off') {
      const pose = C.dogWet > 0 ? 'wet' : C.barkT > 0 ? 'bark' : ds.mode === 'mark' ? 'mark' : Math.floor(tl * 6) % 2 ? 'walk1' : 'walk2';
      img(1, 'npc6/dog-' + pose, ds.x, GROUND_Y, { flip: ds.mode === 'in' && pose.startsWith('walk') });
      if (C.barkT > 0) img(1, 'fx/woof', ds.x + 40, GROUND_Y - 80, { ay: 0.5, alpha: Math.min(1, C.barkT) });
    }
    for (const d of C.dogDrops) out.push({ L: 1, t: 'circle', x: d.x, y: d.y, r: 2.6, color: 0xfacc15, alpha: 0.9 });
    const gs = guardState(tl);
    if (gs && gs.mode !== 'off') {
      const caught = C.caught === 'guard' || C.caught === 'guardwet';
      const pose = C.caught === 'guardwet' ? 'wet' : caught && C.caughtT > 0.4 ? 'angry' : gs.mode === 'shine' ? 'shine' : Math.floor(tl * 3) % 2 ? 'walk1' : 'walk2';
      img(1, 'npc6/guard-' + pose, gs.x, GROUND_Y, { flip: gs.mode === 'in' && pose.startsWith('walk') });
      if (gs.mode === 'shine' && pose === 'shine') {
        const ln = cPoint('npc6/guard-shine', 'lens', gs.x, GROUND_Y, false);
        const L = ln.x + 30, a0 = GUARD_DIR - GUARD_HALF, a1 = GUARD_DIR + GUARD_HALF;
        out.push({ L: 2, t: 'poly', pts: [ln.x, ln.y, ln.x + Math.cos(a0) * L * 1.3, ln.y + Math.sin(a0) * L * 1.3, ln.x + Math.cos(a1) * L * 1.3, ln.y + Math.sin(a1) * L * 1.3], color: 0xfff3b0, alpha: 0.3 });
      }
    }
    for (const r of runnersAt(tl)) {
      const hit = C.runnerHit && C.runnerHit.kind === r.kind;
      img(1, 'npc6/' + r.kind + '-' + (hit ? 'hit' : r.frame), hit ? C.runnerHit.x : r.x, GROUND_Y);
    }
    if (c.cctv) {
      const pose = C.caught === 'cctv' ? 'caught' : cityWarnAt(tl) === 'cctv' || cityWatchersAt(tl).includes('cctv') ? 'alert' : 'idle';
      const g = cctvGeom(tl, pose);
      const half = (c.cctv.half * Math.PI) / 180, L = 1500;
      out.push({ L: 2, t: 'poly', pts: [g.lx, g.ly, g.lx + Math.cos(g.dir - half) * L, g.ly + Math.sin(g.dir - half) * L, g.lx + Math.cos(g.dir + half) * L, g.ly + Math.sin(g.dir + half) * L], color: pose === 'idle' ? 0x60a5fa : 0xef4444, alpha: 0.32, clipY: GROUND_Y });
      const [w, h] = cSize(g.id), s = cSpr(g.id), pv = s.pivot;
      out.push({ L: 1, t: 'img', id: g.id, x: g.px, y: g.py, w, h, ax: pv[0], ay: pv[1], flip: false, alpha: 1, rot: g.rot });
      if (pose === 'alert') img(3, 'ui/cctv-warn', c.cctv.x - 70, c.cctv.y + 10, { ay: 0.5, alpha: Math.floor(tl * 8) % 2 ? 0.5 : 1, w: 44, h: 44 });
      if (C.caught === 'cctv' && C.flashT > 0) img(3, 'fx/camera-flash', g.lx, g.ly, { ay: 0.5, alpha: Math.min(1, C.flashT * 3) });
    }
    if (c.drone) {
      const d = droneState(tl);
      const warn = cityWarnAt(tl) === 'drone' || cityWatchersAt(tl).includes('drone');
      const id = d.photo ? 'npc6/drone-photo' : warn || C.caught === 'drone' ? 'npc6/drone-alert' : 'npc6/drone-fly' + (Math.floor(tl * 12) % 2 + 1);
      if (!d.photo) {
        const ln = cPoint(id, 'lens', d.x, d.y, d.flip), half = (c.drone.half * Math.PI) / 180, L = 700;
        out.push({ L: 2, t: 'poly', pts: [ln.x, ln.y, ln.x + Math.cos(Math.PI / 2 - half) * L, ln.y + Math.sin(Math.PI / 2 - half) * L, ln.x + Math.cos(Math.PI / 2 + half) * L, ln.y + Math.sin(Math.PI / 2 + half) * L], color: warn ? 0xef4444 : 0x60a5fa, alpha: 0.3, clipY: GROUND_Y });
      }
      img(1, id, d.x, d.y, { flip: d.flip });
      if (warn && !d.photo) img(3, 'ui/cctv-warn', d.x, d.y - 60, { ay: 0.5, alpha: Math.floor(tl * 8) % 2 ? 0.5 : 1, w: 40, h: 40 });
      if (C.caught === 'drone' && C.flashT > 0) img(3, 'fx/camera-flash', d.x, d.y + 40, { ay: 0.5, alpha: Math.min(1, C.flashT * 3) });
    }
    if (C.uprightT > 0) {
      img(3, 'items/bottle-upright', targetX, level.target.y - 30, { ay: 0.5, w: 40, h: 40 });
      img(3, 'ui/bottle-bonus', targetX, level.target.y - 90 - (2.4 - C.uprightT) * 12, { ay: 0.5, alpha: Math.min(1, C.uprightT) });
    }
    if (window.__zyDebugBoxes) {
      const hp = heroPoints();
      for (const p of hp) out.push({ L: 3, t: 'circle', x: p[0], y: p[1], r: 5, color: 0x3b82f6, alpha: 0.9 });
      if (c.sign) { const hb = cHit('obstacles6/no-pee-sign', c.sign.x, GROUND_Y, false); out.push({ L: 3, t: 'rect', ...hb, color: 0xef4444, alpha: 0.25 }); }
      if (c.cctv) { const g = cctvGeom(tl); out.push({ L: 3, t: 'circle', x: g.px, y: g.py, r: 5, color: 0x22c55e, alpha: 1 }, { L: 3, t: 'circle', x: g.lx, y: g.ly, r: 5, color: 0xef4444, alpha: 1 }); }
      if (gs && gs.mode !== 'off') { const hb = cHit(gs.mode === 'shine' ? 'npc6/guard-shine' : 'npc6/guard-walk1', gs.x, GROUND_Y, gs.mode === 'in'); out.push({ L: 3, t: 'rect', ...hb, color: 0xef4444, alpha: 0.2 }); }
      if (ds && ds.mode !== 'off') { const hb = cHit(ds.mode === 'mark' ? 'npc6/dog-mark' : 'npc6/dog-walk1', ds.x, GROUND_Y, ds.mode === 'in'); out.push({ L: 3, t: 'rect', ...hb, color: 0xef4444, alpha: 0.2 }); }
      for (const r of runnersAt(tl)) out.push({ L: 3, t: 'rect', ...cHit('npc6/' + r.kind + '-' + r.frame, r.x, GROUND_Y, false), color: 0xef4444, alpha: 0.2 });
      if (c.bucket) {
        const b = c.bucket, a = (bucketAngle(tl) * Math.PI) / 180, [w, h] = cSize('obstacles6/cement-bucket'), hb = cSpr('obstacles6/cement-bucket').hitbox;
        const corners = [[-w / 2 + hb[0] * w, b.cable + hb[1] * h], [-w / 2 + (hb[0] + hb[2]) * w, b.cable + hb[1] * h], [-w / 2 + (hb[0] + hb[2]) * w, b.cable + (hb[1] + hb[3]) * h], [-w / 2 + hb[0] * w, b.cable + (hb[1] + hb[3]) * h]];
        const pts = [];
        for (const [lx, ly] of corners) pts.push(b.x + lx * Math.cos(a) - ly * Math.sin(a), b.y + lx * Math.sin(a) + ly * Math.cos(a));
        out.push({ L: 3, t: 'poly', pts, color: 0xef4444, alpha: 0.3 });
      }
      if (C.hand) out.push({ L: 3, t: 'circle', x: C.hand.x, y: C.hand.y, r: 5, color: 0x22c55e, alpha: 1 });
    }
    return out;
  }
  function drawListCanvas(list, layers) {
    for (const L of layers) for (const it of list) {
      if (it.L !== L) continue;
      const g = ctx;
      g.save();
      g.globalAlpha = it.alpha ?? 1;
      if (it.t === 'img') {
        const im = Art.get(it.id);
        if (im) {
          g.translate(it.x, it.y);
          if (it.rot) g.rotate(it.rot);
          if (it.flip) g.scale(-1, 1);
          g.drawImage(im, -it.w * it.ax, -it.h * it.ay, it.w, it.h);
        }
      } else {
        const col = '#' + it.color.toString(16).padStart(6, '0');
        if (it.clipY) { g.beginPath(); g.rect(0, 0, WORLD_W, it.clipY); g.clip(); }
        if (it.t === 'poly') {
          g.fillStyle = col; g.beginPath(); g.moveTo(it.pts[0], it.pts[1]);
          for (let i = 2; i < it.pts.length; i += 2) g.lineTo(it.pts[i], it.pts[i + 1]);
          g.closePath(); g.fill();
        } else if (it.t === 'rect') { g.fillStyle = col; g.fillRect(it.x, it.y, it.w, it.h); }
        else if (it.t === 'circle') { g.fillStyle = col; g.beginPath(); g.arc(it.x, it.y, it.r, 0, Math.PI * 2); g.fill(); }
        else if (it.t === 'line') { g.strokeStyle = col; g.lineWidth = it.width || 2; g.beginPath(); g.moveTo(it.x1, it.y1); g.lineTo(it.x2, it.y2); g.stroke(); }
      }
      g.restore();
    }
  }
  function setupCityPixi() {
    if (PX.city) for (const k of ['c0', 'c1', 'c2', 'c3']) PX.city[k].destroy({ children: true });
    PX.city = null;
    if (!isCity()) return;
    const mkL = (parent) => { const c = new PIXI.Container(); parent.addChild(c); const g = new PIXI.Graphics(); c.addChild(g); c.g = g; c.pool = []; return c; };
    // back pieces under the target (volunteer, cars), the rest over the actors
    PX.city = { c0: mkL(PX.propsLayer), c1: mkL(PX.actorLayer), c2: mkL(PX.fxLayer), c3: mkL(PX.uiLayer) };
    PX.city.mask = new PIXI.Graphics().rect(0, 0, WORLD_W, GROUND_Y).fill(0xffffff);
    PX.city.c2.addChild(PX.city.mask);
    PX.city.c2.g.mask = PX.city.mask;
  }
  function renderCityPixi() {
    if (!PX.city) return;
    const list = cityDrawList();
    for (let L = 0; L < 4; L++) {
      const c = PX.city['c' + L], g = c.g;
      g.clear();
      let si = 0;
      for (const it of list) {
        if (it.L !== L) continue;
        if (it.t === 'poly') g.poly(it.pts).fill({ color: it.color, alpha: it.alpha });
        else if (it.t === 'rect') g.rect(it.x, it.y, it.w, it.h).fill({ color: it.color, alpha: it.alpha });
        else if (it.t === 'circle') g.circle(it.x, it.y, it.r).fill({ color: it.color, alpha: it.alpha });
        else if (it.t === 'line') g.moveTo(it.x1, it.y1).lineTo(it.x2, it.y2).stroke({ width: it.width || 2, color: it.color });
        else if (it.t === 'img') {
          const tex = artTex(it.id);
          if (!tex) continue;
          let sp = c.pool[si];
          if (!sp) { sp = new PIXI.Sprite(tex); c.addChild(sp); c.pool[si] = sp; }
          si++;
          sp.visible = true;
          if (sp.texture !== tex) sp.texture = tex;
          sp.anchor.set(it.ax, it.ay);
          sp.position.set(it.x, it.y);
          sp.scale.set((it.flip ? -1 : 1) * it.w / tex.width, it.h / tex.height);
          sp.rotation = it.rot;
          sp.alpha = it.alpha;
        }
      }
      for (let i = si; i < c.pool.length; i++) c.pool[i].visible = false;
    }
  }

  // ---------- test bot for world 8 (debug builds only call it) ----------
  let botMem = { fanned: new Map(), lastFan: -9 };
  function botSimFan(p0, ang, pw, tl0) {
    // where would this puff go if fanned now? → [captureTime | null, touchesNose, closest distance]
    const h = heroHand();
    const q = { ...p0, attached: false };
    const rad = (ang * Math.PI) / 180, sp = 140 + pw * 560;
    const d0 = Math.hypot(q.x - h.x, q.y - h.y), k = d0 < 160 ? 1 : Math.max(0, 1 - (d0 - 160) / 220);
    if (pw > 0) { q.vx = q.vx * (1 - k) + Math.cos(rad) * sp * k; q.vy = q.vy * (1 - k) - Math.sin(rad) * sp * k; }
    let t = tl0, best = 1e9;
    for (let i = 0; i < 60 * 9; i++) {
      puffStep(q, t, 1 / 60); t += 1 / 60;
      if (i % 3 === 0) for (const n of F.npcs) {
        if (!n.present && !(n.rider)) continue;
        if (n.rider && !n.present) continue;
        const ns = npcNose(n, t);
        if (ns && Math.hypot(q.x - ns.x, q.y - ns.y) < q.r * 0.55 + 20 && q.conc > 0.1) return [null, !n.dog, best, !!n.dog];
      }
      best = Math.min(best, Math.hypot(q.x - F.ex.ix, q.y - F.ex.iy));
      if (puffCaught(q, t)) return [t - tl0, false, 0, false];
      if (q.conc <= 0.06) break;
    }
    return [null, false, best, false];
  }
  function fartBotTick(dt) {
    if (!F || phase === 'ended') return;
    const tl = F.tl, c = F.c;
    const covers = coversAt(tl);
    const full = covers.find(cv => cv.level === 'full');
    const short = covers.find(cv => cv.level === 'short');
    const torch = c.script === 'cinema' && (['in', 'shine'].includes(usherState(tl + 0.4).mode) || ['in', 'shine'].includes(usherState(tl).mode));
    const r = F.rel;
    if (r) {
      if (r.burp) { if (!full || full.left < 0.15 || F.burp < 3) fartRelease(); return; }
      if (torch) { fartRelease(); return; }
      if (full) { if (full.left < 0.15 || F.pressure < 5 || r.puff.amount > 44) fartRelease(); }
      else if (short) { if (r.t > 0.75 || short.left < 0.15) fartRelease(); }
      else if (r.t > 0.2) fartRelease();
      return;
    }
    const free = F.puffs.filter(q => !q.sucked && !q.burp).length;
    if (c.burp && F.burps < c.burp.quota && full && full.left > 0.6 && F.burp > 12 && !torch) { fartPress(true); return; }
    if (!torch) {
      if (full && full.left > 0.5 && F.pressure > 10 && free < 2) { fartPress(false); return; }
      if (short && short.left > 0.85 && F.pressure > 14 && free < 2) { fartPress(false); return; }
      if (F.pressure > 90) { fartPress(false); return; }
    }
    if (c.burp && F.burp > 92 && !torch) { // no cover coming in time: cough to make one
      if (F.coughsLeft > 0 && !full) fartCough();
    }
    // fanning
    if (F.fanT > 0 || tl - botMem.lastFan < 0.45) return;
    const h = heroHand();
    for (const p of F.puffs) {
      if (p.attached || p.sucked || p.burp) continue;
      if (Math.hypot(p.x - h.x, p.y - h.y) > 290) continue;
      const lastF = botMem.fanned.get(p.id) || -9;
      if (tl - lastF < 1.2) continue;
      const stay = botSimFan(p, 0, 0, tl);
      if (stay[0] != null && stay[0] < 6) continue; // it gets there on its own
      let best = null;
      for (let a = -70; a <= 85; a += 5) for (let pw = 0.1; pw <= 1.001; pw += 0.1) {
        const s = botSimFan(p, a, pw, tl);
        const score = s[0] != null ? s[0] : s[1] ? 1e6 : (s[3] && c.script === 'van' && !F.blames ? 50 : 100 + s[2]);
        if (!best || score < best.score) best = { a, pw, score };
      }
      if (best && best.score < 1e6) { fartFan(best.a, best.pw); botMem.fanned.set(p.id, tl); botMem.lastFan = tl; }
      break;
    }
  }
  function drawWalker() {
    if (!level.walker || !walkerState) return;
    const wk = level.walker;
    const x = walkerState.x;
    drawShadow(x, GROUND_Y + 2, wk.w * 0.45, 10, 0.25);
    const angry = walkerHitToast > 0;
    // Art pack v3 walkers: office workers, monkey, grandma (2 walk frames, art faces right)
    if (wk.art && Art.enabled()) {
      const hit = walkerGrab > 0;
      let id = wk.art[Math.floor(time * 6) % wk.art.length];
      if (hit && wk.grab) id = wk.grab;
      const img = Art.get(id);
      if (img) {
        const H = wk.h + (wk.kind === 'monkey' ? 25 : 10), w = H * (img.naturalWidth / img.naturalHeight);
        ctx.save();
        ctx.translate(x + (hit ? Math.sin(time * 50) * 2 : 0), GROUND_Y + 4 - (hit ? 0 : Math.abs(Math.sin(time * 9)) * 2));
        const faceRight = wk.kind !== 'monkey';
        if ((walkerState.dir < 0) === faceRight) ctx.scale(-1, 1);
        if (wk.kind === 'grandma') {
          const body = hit && wk.hitArt ? wk.hitArt : id;
          drawBodyFace(body, hit ? 'adults/grandma-face-shock' : 'adults/grandma-face', H, { faceW: 50 });
        } else if (wk.kind === 'office') {
          drawBodyFace(id, id.includes('office2') ? 'adults/seller1' : 'adults/boss2', H, { faceW: 50, chinDy: 10 });
        } else {
          ctx.drawImage(img, -w / 2, -H, w, H);
        }
        ctx.restore();
        ctx.save();
        ctx.fillStyle = 'rgba(254,226,226,0.95)';
        ctx.strokeStyle = '#b91c1c'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.roundRect(x - 62, wk.y - 30, 124, 24, 999); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#b91c1c'; ctx.font = '800 13px Kanit, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(wk.kind === 'monkey' ? '🐒 ระวังลิงแย่ง' : `🚫 ห้ามโดน${wk.name}`, x, wk.y - 13);
        ctx.restore();
        return;
      }
    }
    const bodyId = angry ? 'npc/buffalo-angry' : (Math.floor(time * 4) % 2 ? 'npc/buffalo-walk2' : 'npc/buffalo-walk1');
    const bimg = Art.enabled() && wk.icon === '🐃' ? Art.get(bodyId) : null;
    if (bimg) {
      // art faces right; flip when walking left. Angry: a little stomp shake
      const bw = wk.w + 10, bh = bw * (bimg.naturalHeight / bimg.naturalWidth);
      const shake = angry ? Math.sin(time * 50) * 2 : 0;
      ctx.save();
      ctx.translate(x + shake, GROUND_Y + 4 - Math.abs(Math.sin(time * 8)) * (angry ? 0 : 2));
      if (walkerState.dir < 0) ctx.scale(-1, 1);
      ctx.drawImage(bimg, -bw / 2, -bh, bw, bh);
      ctx.restore();
    } else {
    ctx.save();
    ctx.translate(x, wk.y + wk.h / 2 + 6 + Math.abs(Math.sin(time * 5)) * -3);
    ctx.scale(walkerState.dir > 0 ? -1 : 1, 1); // emoji faces left by default
    ctx.font = `${Math.round(wk.h * 0.95)}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(wk.icon, 0, 0);
    ctx.restore();
    }
    ctx.save();
    ctx.fillStyle = 'rgba(254,226,226,0.95)';
    ctx.strokeStyle = '#b91c1c'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.roundRect(x - 62, wk.y - 30, 124, 24, 999); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#b91c1c'; ctx.font = '800 13px Kanit, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`🚫 ห้ามโดน${wk.name}`, x, wk.y - 13);
    ctx.restore();
  }

  function drawCat() {
    if (!level.cat) return;
    if (drawCatArt()) return;
    const cx = level.cat.x;
    const cy = catState.y;

    // Dynamic ground contact shadow (shrinks as cat jumps higher!)
    const hRatio = Math.max(0.28, 1 - (level.cat.baseY - cy) / 300);
    drawShadow(cx, GROUND_Y + 2, 34 * hRatio, 9 * hRatio, 0.24 * hRatio);

    ctx.save();
    ctx.translate(cx, cy);
    // Cute squash & stretch
    if (catState.jumping) {
      ctx.scale(0.92, 1.09);
    } else {
      ctx.scale(1.06, 0.94);
    }

    // Fluffy wagging tail
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-22, 10);
    ctx.quadraticCurveTo(-50, Math.sin(time * 8) * 18, -36, -18);
    ctx.stroke();
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Dimensional Cat Body
    const cg = ctx.createRadialGradient(-8, 0, 4, 0, 8, 30);
    cg.addColorStop(0, '#fed7aa');
    cg.addColorStop(0.65, '#fb923c');
    cg.addColorStop(1, '#ea580c');
    ctx.fillStyle = cg;
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 8, 29, 21, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    // White cute belly patch
    ctx.fillStyle = '#fff7ed';
    ctx.beginPath();
    ctx.ellipse(4, 15, 14, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cute paws
    ctx.fillStyle = '#fff7ed';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(-10, 24, 7, 5, 0, 0, Math.PI * 2);
    ctx.ellipse(12, 24, 7, 5, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    // Custom Cat Head!
    ctx.save();
    ctx.translate(6, -16);
    CharacterStudio.drawHead(ctx, 'cat', 23, catState.jumping ? 'shock' : 'normal');
    ctx.restore();

    // Warning badge when crouching
    if (!catState.jumping) {
      ctx.fillStyle = '#fef08a';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-28, -68, 56, 22, 999);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1b1d24';
      ctx.font = '800 11px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('เหมียว! 😺', 0, -53);
    }
    ctx.restore();
  }

  function drawBird() {
    if (level.bird && drawBirdArt()) { drawPoop(); return; }
    if (!level.bird) return;
    // Soft distant shadow on ground
    drawShadow(birdState.x, GROUND_Y + 2, 22, 6, 0.12);

    ctx.save();
    ctx.translate(birdState.x, birdState.y);
    if (birdState.dir < 0) ctx.scale(-1, 1);

    const wingY = Math.sin(time * 18) * 18;
    // Tail feathers
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-20, 4);
    ctx.lineTo(-38, -6);
    ctx.lineTo(-34, 12);
    ctx.closePath();
    ctx.fill(); ctx.stroke();

    // Plump shaded body
    const bg = ctx.createRadialGradient(-4, -2, 4, 0, 4, 28);
    bg.addColorStop(0, '#cbd5e1');
    bg.addColorStop(0.65, '#64748b');
    bg.addColorStop(1, '#334155');
    ctx.fillStyle = bg;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(0, 4, 26, 16, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    // Fluttering Wing
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.quadraticCurveTo(-18, -30 + wingY, 12, -4);
    ctx.fill(); ctx.stroke();

    // Custom Bird Head!
    ctx.save();
    ctx.translate(20, -6);
    CharacterStudio.drawHead(ctx, 'bird', 19, birdState.hit ? 'shock' : 'normal');
    ctx.restore();
    ctx.restore();

    drawPoop();
  }
  function drawPoop() {
    if (birdState.poopY !== null && !PX) {
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(birdState.poopX, birdState.poopY, 7, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  const momUnderTarget = () => level.mom && level.mom.kind === 'momsit';
  function drawMom(fromTarget) {
    if (!level.mom || (momState.state === 'hidden' && !level.mom.fixedX)) return;
    if (momUnderTarget() && !fromTarget) return; // mom on the bench is drawn with her lap target
    const stepBob = momState.state === 'warning' || momState.state === 'leaving' ? Math.abs(Math.sin(time * 12)) * 5 : 0;
    ctx.save();
    ctx.translate(momState.x, GROUND_Y);

    if (!drawMomArt(stepBob)) {
    // Contact shadow
    drawShadow(0, 2, 34, 9, 0.24);

    // Cute shoes
    ctx.fillStyle = '#be185d';
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-20, -14, 16, 12, 6);
    ctx.roundRect(4, -14, 16, 12, 6);
    ctx.fill(); ctx.stroke();

    // Shaded Dress body with cute apron
    const dg = ctx.createLinearGradient(-24, -102, 26, -12);
    dg.addColorStop(0, '#f472b6');
    dg.addColorStop(1, '#db2777');
    ctx.fillStyle = dg;
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-18, -102 - stepBob);
    ctx.lineTo(18, -102 - stepBob);
    ctx.lineTo(32, -14 - stepBob);
    ctx.lineTo(-32, -14 - stepBob);
    ctx.closePath();
    ctx.fill(); ctx.stroke();

    // Cute white apron
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.beginPath();
    ctx.roundRect(-14, -76 - stepBob, 28, 52, 8);
    ctx.fill(); ctx.stroke();

    // Custom Mom Head!
    ctx.save();
    ctx.translate(0, -130 - stepBob);
    CharacterStudio.drawHead(ctx, 'mom', 29, momEmotion);
    ctx.restore();

    }

    // Warning or Watching bubble
    const momName = momDisplayName();
    if (momState.state === 'warning') {
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-64, -198, 128, 30, 12);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1b1d24';
      ctx.font = '800 13px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`? ${momName}กำลังเดินมา`, 0, -178);
    } else if (momState.state === 'watching' || phase === 'scold') {
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-64, -198, 128, 30, 12);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 13px Kanit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`👀 ${momName}มองอยู่!!`, 0, -178);
    }
    ctx.restore();

    // Flying slipper! (Pixi draws it as its own sprite)
    if (momState.slipper && !PX) {
      const s = momState.slipper;
      const sx = s.x + (s.tx - s.x) * s.t;
      const sy = s.y + (s.ty - s.y) * s.t - Math.sin(s.t * Math.PI) * 90;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(s.t * Math.PI * 6);
      const sl = Art.get('fx/slipper');
      if (sl) ctx.drawImage(sl, -24, -24, 48, 48);
      else { ctx.font = '40px serif'; ctx.textAlign = 'center'; ctx.fillText('🩴', 0, 12); }
      ctx.restore();
    }
  }

  function drawAimGuides() {
    // Ghost trajectory from previous shot
    if (ghostTrail.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(27,29,36,0.28)';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ghostTrail.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    }

    if (phase !== 'aim' && phase !== 'streaming') return;
    const hand = getHandPos();
    const v = launchVelocity();
    const pType = PROJECTILE_TYPES[curProjType()];

    // Arrow vector (matching reference image!)
    const rad = (angleDeg * Math.PI) / 180;
    const arrowLen = 60 + powerPct * 1.1;
    const ax = hand.x + Math.cos(rad) * arrowLen;
    const ay = hand.y - Math.sin(rad) * arrowLen;
    ctx.save();
    ctx.strokeStyle = '#16a34a';
    ctx.fillStyle = '#16a34a';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hand.x, hand.y);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.translate(ax, ay);
    ctx.rotate(-rad);
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-10, -8);
    ctx.lineTo(-10, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Dotted arc preview (short by default, long if aim help enabled)
    const steps = previewSteps();
    let simX = hand.x, simY = hand.y, simVx = v.vx, simVy = v.vy;
    const simDt = 0.032;
    ctx.save();
    for (let i = 0; i < steps; i++) {
      simVx += currentWindX * pType.windScale * simDt;
      simVy += pType.gravity * simDt;
      simX += simVx * simDt;
      simY += simVy * simDt;
      if (simY > GROUND_Y) break;
      ctx.fillStyle = showLongAim ? `rgba(22,163,74,${0.85 - i / steps * 0.65})` : `rgba(27,29,36,${0.65 - i / steps * 0.5})`;
      ctx.beginPath();
      ctx.arc(simX, simY, showLongAim ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawProjectileAndStream() {
    if (projectile) {
      const pType = PROJECTILE_TYPES[projectile.type];
      // Ground shadow under flying projectile
      const hRatio = Math.max(0.22, 1 - Math.max(0, GROUND_Y - projectile.y) / 480);
      drawShadow(projectile.x, GROUND_Y + 2, 22 * hRatio, 6 * hRatio, 0.22 * hRatio);

      ctx.save();
      ctx.translate(projectile.x, projectile.y);
      ctx.rotate(projectile.rot);
      drawItemIcon(ctx, projectile.type, pType.radius * 2.2, true);
      ctx.restore();
    }

    if (streamParticles.length > 0) {
      ctx.save();
      const dropImg = Art.enabled() ? Art.get('fx/pee-drop') : null;
      for (const sp of streamParticles) {
        if (dropHiddenByRim(sp)) continue;
        if (dropImg) {
          const a = Math.atan2(sp.vy, sp.vx) - Math.PI / 2;
          Art.drawAt(ctx, dropImg, sp.x, sp.y, 18, 18, 0.5, 0.5, false, a);
          continue;
        }
        const wg = ctx.createRadialGradient(sp.x - 2, sp.y - 2, 1, sp.x, sp.y, 8);
        wg.addColorStop(0, '#fef9c3');
        wg.addColorStop(0.6, '#fde047');
        wg.addColorStop(1, '#eab308');
        ctx.fillStyle = wg;
        ctx.strokeStyle = '#a16207';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 7.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
    drawGoalFront();
    if (!(PX && PX.app)) drawV3OverlayCanvas();
  }
  // What the v3 overlays show this frame (shared by Pixi and Canvas2D)
  function v3OverlayState() {
    const o = { tunnel: 0, turb: 0, belt: null };
    if (level.tunnel) o.tunnel = tunnelDark;
    if (level.turbulence) {
      o.belt = turbState === 'calm' ? 'fx/seatbelt-off' : 'fx/seatbelt-on';
      o.turb = turbState === 'shake' ? 1 : 0;
    }
    return o;
  }
  function drawV3OverlayCanvas() {
    const o = v3OverlayState();
    if (o.tunnel > 0.02) { const im = Art.get('fx/tunnel-dark'); ctx.save(); ctx.globalAlpha = o.tunnel; if (im) ctx.drawImage(im, 0, 0, WORLD_W, WORLD_H); else { ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, WORLD_W, WORLD_H); } ctx.restore(); }
    if (o.turb) { const im = Art.get('fx/turbulence-lines'); if (im) { ctx.save(); ctx.globalAlpha = 0.8; ctx.drawImage(im, level.playerX - 60, playerBaseY() - 200, 150, 150); ctx.drawImage(im, targetX - 90, level.target.y - 160, 150, 150); ctx.restore(); } }
    if (o.belt) { const im = Art.get(o.belt); if (im) { ctx.save(); if (turbState === 'warn' && Math.floor(time * 6) % 2) ctx.globalAlpha = 0.5; ctx.drawImage(im, WORLD_W / 2 - 66, 70, 132, 54); ctx.restore(); } }
  }
  function updateV3OverlayPixi() {
    if (!PX.v3) return;
    const o = v3OverlayState();
    const set = (sp, id, x, y, w, h, a) => {
      const tx = id && artTex(id);
      if (!tx || a <= 0.02) { sp.visible = false; return; }
      sp.texture = tx; sp.visible = true; sp.alpha = a;
      sp.position.set(x, y); sp.scale.set(w / tx.width, h / tx.height);
    };
    if (o.tunnel > 0.02 && !artTex('fx/tunnel-dark')) { /* no art: skip */ }
    set(PX.v3.tunnel, 'fx/tunnel-dark', 0, 0, WORLD_W, WORLD_H, o.tunnel);
    set(PX.v3.turb, 'fx/turbulence-lines', targetX - 90, level.target.y - 160, 150, 150, o.turb ? 0.85 + Math.sin(time * 30) * 0.1 : 0);
    set(PX.v3.belt, o.belt, WORLD_W / 2 - 66, 70, 132, 54, o.belt ? (turbState === 'warn' && Math.floor(time * 6) % 2 ? 0.5 : 1) : 0);
  }

  // A drop that is already below the target's front lip is hidden (it sank into the bowl)
  function dropHiddenByRim(sp) {
    const t = level.target;
    if (level.mode !== 'stream' || !Art.GOAL_FRONTS[t.type] || !Art.enabled()) return false;
    const rimY = t.y + (Art.GOAL_RIM_DY[t.type] != null ? Art.GOAL_RIM_DY[t.type] : -10);
    return sp.y > rimY + 4 && Math.abs(sp.x - targetX) < t.w / 2;
  }
  // Front lip of the goal, drawn over the stream so drops sink behind it
  function goalFrontPlacement() {
    const t = level.target;
    const id = Art.GOAL_FRONTS[t.type];
    if (!id || !Art.enabled()) return null;
    const img = Art.get(id);
    const sp = Art.sprite(id);
    if (!img || !sp) return null;
    return placeGoalSprite(t, targetX, img, sp);
  }
  function drawGoalFront() {
    if (PX && PX.app) return; // Pixi draws it as its own sprite
    const g = goalFrontPlacement();
    if (g) ctx.drawImage(g.img, g.x, g.y, g.w, g.h);
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    for (const c of confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
      ctx.strokeRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
      ctx.restore();
    }
  }

  function render() {
    const rect = canvas.parentElement.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = '#1b1d24';
    ctx.fillRect(0, 0, rect.width, rect.height);

    ctx.save();
    const sx = shakeMag ? (Math.random() - 0.5) * shakeMag : 0;
    const sy = shakeMag ? (Math.random() - 0.5) * shakeMag : 0;
    ctx.translate(viewOffsetX + sx, viewOffsetY + sy);
    ctx.scale(viewScale, viewScale);
    if (level.sway && phase !== 'ended') {
      ctx.translate(WORLD_W / 2, WORLD_H / 2);
      ctx.rotate(Math.sin(time * 2.0) * 0.022);
      ctx.translate(-WORLD_W / 2, -WORLD_H / 2);
    }

    // Clip to world bounds
    ctx.beginPath();
    ctx.rect(0, 0, WORLD_W, WORLD_H);
    ctx.clip();

    if (isFart()) {
      drawBackground();
      drawFartCanvas([0, 1, 2]);
      drawParticles();
      drawFartCanvas([3]);
      ctx.restore();
      return;
    }
    drawBackground();
    drawWindIndicator();
    drawFan();
    drawObstacles();
    if (Art.get('obstacles/stall')) drawCanopies();
    drawSleeper();
    drawWalker();
    for (const g of ghosts) drawGhost(g);
    const cityList = C ? cityDrawList() : null;
    if (cityList) drawListCanvas(cityList, [0]);
    drawTarget();
    drawFloorStuff();
    drawCoins();
    drawAimGuides();
    drawPlayer();
    drawCat();
    drawBird();
    drawMom();
    drawProjectileAndStream();
    if (cityList) drawListCanvas(cityList, [1, 2]);
    drawParticles();
    if (cityList) drawListCanvas(cityList, [3]);

    ctx.restore();
  }

  // =====================================================================
  // ======================  PixiJS RENDERER  ============================
  // =====================================================================
  function previewSteps() {
    if (showLongAim) return 46;
    return { 1: 30, 2: 20, 3: 13, 4: 22 }[level.world] || 16;
  }

  function hexNum(c) {
    if (typeof c === 'number') return c;
    if (!c) return 0xffffff;
    if (c[0] === '#') {
      let h = c.slice(1);
      if (h.length === 3) h = h.split('').map(x => x + x).join('');
      return parseInt(h, 16);
    }
    return 0xffffff;
  }

  // A sprite whose texture is a small Canvas2D canvas we re-draw with the existing art functions
  function makeDyn(w, h, res = 2) {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.ceil(w * res));
    c.height = Math.max(2, Math.ceil(h * res));
    const g = c.getContext('2d');
    const tex = PIXI.Texture.from(c);
    const sp = new PIXI.Sprite(tex);
    sp.scale.set(1 / res);
    return { c, g, tex, sp, w, h, res };
  }
  function bakeDyn(d, ox, oy, fn) {
    const saved = ctx;
    ctx = d.g;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, d.c.width, d.c.height);
    ctx.setTransform(d.res, 0, 0, d.res, -ox * d.res, -oy * d.res);
    try { fn(); } catch (e) { console.warn('bake error', e); }
    ctx = saved;
    d.tex.source.update();
    d.sp.position.set(ox, oy);
  }
  function destroyDyn(d) {
    if (!d || d.sp.destroyed) return;
    d.sp.destroy({ texture: true, textureSource: true });
  }

  // Texture straight from an art image (cached); null until the image has loaded
  function artTex(id) {
    if (!PX.artTex) PX.artTex = {};
    if (PX.artTex[id]) return PX.artTex[id];
    const im = Art.get(id);
    if (!im) return null;
    const t = PIXI.Texture.from(im);
    PX.artTex[id] = t;
    return t;
  }

  function initPixiScene() {
    const app = PX.app;
    const stage = app.stage;
    PX.cam = new PIXI.Container();
    PX.world = new PIXI.Container();
    stage.addChild(PX.cam);
    PX.cam.addChild(PX.world);
    const L = (name) => { const c = new PIXI.Container(); PX.world.addChild(c); PX[name] = c; return c; };
    L('bgLayer');
    L('skyLayer');
    PX.glowG = new PIXI.Graphics(); PX.glowG.blendMode = 'add'; PX.world.addChild(PX.glowG);
    PX.leavesG = new PIXI.Graphics(); PX.world.addChild(PX.leavesG);
    PX.leafLayer = new PIXI.Container(); PX.world.addChild(PX.leafLayer);
    L('fanLayer');
    L('propsLayer');
    L('sleeperLayer');
    L('targetLayer');
    PX.floorG = new PIXI.Graphics(); PX.world.addChild(PX.floorG);
    L('pileLayer');
    L('coinLayer');
    PX.aimG = new PIXI.Graphics(); PX.world.addChild(PX.aimG);
    L('actorLayer');
    PX.streamG = new PIXI.Graphics(); PX.world.addChild(PX.streamG);
    L('dropLayer');
    PX.goalFront = new PIXI.Sprite(PIXI.Texture.EMPTY); PX.goalFront.visible = false; PX.world.addChild(PX.goalFront);
    PX.trailG = new PIXI.Graphics(); PX.world.addChild(PX.trailG);
    PX.shadowG = new PIXI.Graphics(); PX.world.addChild(PX.shadowG);
    L('projLayer');
    L('fxLayer');
    // art pack v3 overlays: tunnel darkness, turbulence lines, seatbelt sign
    PX.v3 = {};
    for (const k of ['tunnel', 'turb', 'belt']) {
      const sp = new PIXI.Sprite(PIXI.Texture.EMPTY); sp.visible = false; PX.world.addChild(sp); PX.v3[k] = sp;
    }
    L('popLayer');
    L('uiLayer');

    // World mask (hide anything outside the 1200x650 stage)
    PX.maskG = new PIXI.Graphics().rect(0, 0, WORLD_W, WORLD_H).fill(0xffffff);
    PX.cam.addChild(PX.maskG);
    PX.world.mask = PX.maskG;

    // Screen flash overlay
    PX.flashG = new PIXI.Graphics();
    stage.addChild(PX.flashG);
    PX.flash = { a: 0, color: 0xffffff };

    // Shared textures
    PX.circleTex = makeCircleTexture(true);
    PX.softTex = makeCircleTexture(false);
    PX.rectTex = makeRectTexture();
    PX.coinTex = makeCoinTexture();
    PX.projTex = {};
    PX.particles = [];
    PX.pops = [];
    PX.trail = [];
    PX.filtersActive = [];
    PX.camZoom = 1; PX.camFx = WORLD_W / 2; PX.camFy = WORLD_H / 2;
    PX.targetPunch = 0;

    // Persistent dynamic sprites (created lazily per level)
    PX.dyn = {};

    // Held item (in hand / pulled back) + slipper + poop
    PX.bandG = new PIXI.Graphics();
    PX.world.addChild(PX.bandG);
    PX.elastic = new PIXI.Sprite(PIXI.Texture.EMPTY);
    PX.elastic.anchor.set(0, 0.5);
    PX.elastic.visible = false;
    PX.world.addChild(PX.elastic);
    PX.heldItem = new PIXI.Container();
    PX.world.addChild(PX.heldItem);
    PX.slipper = new PIXI.Sprite(PIXI.Texture.EMPTY);
    PX.slipperEmoji = new PIXI.Text({ text: '🩴', style: { fontSize: 40 } });
    PX.slipper.anchor.set(0.5);
    PX.fxLayer.addChild(PX.slipper);
    PX.poopG = new PIXI.Graphics();
    PX.fxLayer.addChild(PX.poopG);

    // Tutorial hand
    PX.tutorial = new PIXI.Container();
    const tHand = new PIXI.Sprite(PIXI.Texture.EMPTY);
    tHand.width = tHand.height = 1;
    tHand.anchor.set(0.5);
    const tLabel = new PIXI.Text({
      text: 'ลากถอยหลังแล้วปล่อย!',
      style: { fontFamily: 'Kanit, sans-serif', fontSize: 20, fontWeight: '800', fill: 0xffffff, stroke: { color: 0x1b1d24, width: 5 } },
    });
    tLabel.anchor.set(0.5);
    tLabel.position.set(0, 52);
    const tHandEmoji = new PIXI.Text({ text: '👆', style: { fontSize: 46 } });
    tHandEmoji.anchor.set(0.5);
    PX.tutorial.addChild(tHand, tHandEmoji, tLabel);
    PX.tutorial.handEmoji = tHandEmoji;
    PX.tutorial.hand = tHand;
    PX.uiLayer.addChild(PX.tutorial);

    PX.onFx = onPixiFx;
    stage.filterArea = app.screen;
  }

  function makeCircleTexture(outlined) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    if (outlined) {
      g.fillStyle = '#fff';
      g.strokeStyle = '#1b1d24';
      g.lineWidth = 5;
      g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fill(); g.stroke();
    } else {
      const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.35, 'rgba(255,255,255,0.7)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, 64, 64);
    }
    return PIXI.Texture.from(c);
  }
  function makeRectTexture() {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 16;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.strokeStyle = '#1b1d24'; g.lineWidth = 3;
    g.fillRect(1.5, 1.5, 29, 13); g.strokeRect(1.5, 1.5, 29, 13);
    return PIXI.Texture.from(c);
  }
  function makeCoinTexture() {
    const tok = Art.get('fx/token');
    if (tok) {
      const c2 = document.createElement('canvas');
      c2.width = c2.height = 80;
      c2.getContext('2d').drawImage(tok, 4, 4, 72, 72);
      return PIXI.Texture.from(c2);
    }
    const c = document.createElement('canvas');
    c.width = c.height = 80;
    const g = c.getContext('2d');
    g.translate(40, 40);
    g.scale(2, 2);
    const cg = g.createRadialGradient(-5, -5, 2, 0, 0, 16);
    cg.addColorStop(0, '#fef9c3'); cg.addColorStop(0.65, '#facc15'); cg.addColorStop(1, '#d97706');
    g.fillStyle = cg; g.strokeStyle = '#1b1d24'; g.lineWidth = 3;
    g.beginPath(); g.arc(0, 0, 15, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#92400e'; g.font = '800 16px Kanit, sans-serif'; g.textAlign = 'center';
    g.fillText('฿', 0, 6);
    return PIXI.Texture.from(c);
  }
  function getProjTexture(type) {
    if (PX.projTex[type]) return PX.projTex[type];
    const pType = PROJECTILE_TYPES[type];
    const c = document.createElement('canvas');
    const R = (pType.radius + 8) * 2;
    c.width = c.height = Math.ceil(R * 2);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2);
    g.scale(2, 2);
    const usedArt = drawItemIcon(g, type, pType.radius * 2.2, true);
    const tex = PIXI.Texture.from(c);
    // emoji fallback textures are re-made once the art arrives
    if (usedArt || !Art.ITEMS[type] || !Art.enabled()) PX.projTex[type] = tex;
    return tex;
  }

  // Rebuild level-specific layers: static background + obstacles baked once, animated pieces as sprites
  function pixiOnLevelLoad() {
    for (const k of Object.keys(PX.dyn)) {
      const d = PX.dyn[k];
      if (d && d.sp.parent) d.sp.parent.removeChild(d.sp);
      destroyDyn(d);
    }
    PX.dyn = {};
    for (const k of ['bgLayer', 'skyLayer', 'propsLayer', 'coinLayer', 'projLayer', 'pileLayer']) {
      PX[k].removeChildren().forEach(ch => ch.destroy({ children: true }));
    }
    PX.particles.forEach(p => p.sp.destroy());
    PX.particles = [];
    PX.pops.forEach(p => p.t.destroy());
    PX.pops = [];
    PX.trail = [];
    clearFilters();
    PX.camZoom = 1;
    PX.flash.a = 0;
    PX.targetPunch = 0;

    // 1) Static background
    skyItems = { suns: [], clouds: [], glows: [] };
    const bg = makeDyn(WORLD_W, WORLD_H, Math.min(2, Math.max(1, viewScale * (window.devicePixelRatio || 1))));
    bakingStatic = true;
    bakeDyn(bg, 0, 0, () => drawBackground());
    bakingStatic = false;
    PX.bgLayer.addChild(bg.sp);
    PX.dyn.bg = bg;

    // 2) Obstacles (static)
    if (level.obstacles.length) {
      const pr = makeDyn(WORLD_W, WORLD_H, Math.min(2, Math.max(1, viewScale * (window.devicePixelRatio || 1))));
      bakeDyn(pr, 0, 0, () => drawObstacles());
      PX.propsLayer.addChild(pr.sp);
      PX.dyn.props = pr;
    }

    // 3) Sky: clouds as sprites, suns re-drawn per frame (rotating rays)
    PX.clouds = [];
    for (const cl of skyItems.clouds) {
      const d = makeDyn(140 * cl.sc, 90 * cl.sc, 2);
      bakeDyn(d, -40 * cl.sc, -40 * cl.sc, () => drawCuteCloud(0, 0, cl.sc));
      d.baseX = cl.cx; d.cy = cl.cy; d.sc = cl.sc;
      PX.skyLayer.addChild(d.sp);
      PX.clouds.push(d);
      PX.dyn['cloud' + PX.clouds.length] = d;
    }
    PX.suns = skyItems.suns.map((su, i) => {
      const d = makeDyn(su.r * 2 + 70, su.r * 2 + 70, 2);
      d.spec = su;
      PX.skyLayer.addChild(d.sp);
      PX.dyn['sun' + i] = d;
      return d;
    });
    PX.glows = skyItems.glows;

    // 4) Coins
    PX.coinSprites = coins.map(c => {
      const cont = new PIXI.Container();
      const halo = new PIXI.Sprite(PX.softTex);
      halo.anchor.set(0.5); halo.scale.set(0.9); halo.tint = 0xfacc15; halo.alpha = 0.55; halo.blendMode = 'add';
      const sp = new PIXI.Sprite(PX.coinTex);
      sp.anchor.set(0.5); sp.scale.set(0.5);
      cont.addChild(halo, sp);
      cont.coinSp = sp;
      PX.coinLayer.addChild(cont);
      return cont;
    });

    // 5) Projectile sprite (velocity container -> spin sprite)
    PX.projVel = new PIXI.Container();
    PX.projSpin = new PIXI.Sprite(getProjTexture(curProjType()));
    PX.projType = curProjType();
    PX.projSpin.anchor.set(0.5);
    PX.projSpin.scale.set(0.5);
    PX.projVel.addChild(PX.projSpin);
    PX.projLayer.addChild(PX.projVel);

    // Held item for the slingshot
    PX.heldItem.removeChildren().forEach(ch => ch.destroy());
    if (level.mode !== 'stream') {
      const hs = new PIXI.Sprite(getProjTexture(curProjType()));
      PX.heldType = curProjType();
      hs.anchor.set(0.5); hs.scale.set(0.45);
      PX.heldItem.addChild(hs);
    }

    // 6) Dynamic actors
    const mk = (key, w, h, layer, res = 2) => { const d = makeDyn(w, h, res); PX[layer].addChild(d.sp); PX.dyn[key] = d; return d; };
    const t = level.target;
    if (t._w0 == null) t._w0 = t.w;
    if (!isFart()) {
      PX.tbox = targetBox();
      PX.targetH = (GROUND_Y + 44) - PX.tbox.top;
      mk('target', PX.tbox.w, PX.targetH, 'targetLayer');
    }
    if (level.sleeper) mk('sleeper', level.sleeper.w + 160, 340, 'sleeperLayer');
    if (level.fan) mk('fan', level.fan.range * 2 + 40, (GROUND_Y + 30) - (level.fan.y - 68 - level.fan.range - 20), 'fanLayer', level.fan.style === 'smoke' ? 0.8 : 1.25);
    if (level.cat) mk('cat', 200, level.cat.jumpHeight + 210, 'actorLayer');
    if (!isFart()) mk('player', 210, 260, 'actorLayer');
    if (level.walker) mk('walker', 200, (GROUND_Y + 24) - (level.walker.y - 40), 'actorLayer');
    PX.pileCount = 0;
    if (level.bird) mk('bird', 170, 150, 'actorLayer');
    if (level.mom) mk('mom', 240, 270, 'actorLayer');
    PX.ghostAreas = ghosts.map(g => { const a = ghostArea(g); mk('ghost' + g.i, a.w, a.h, 'actorLayer'); return a; });
    PX.canopies = level.obstacles.filter(o => o.style === 'awning').map((o, i) => ({ o, d: mk('canopy' + i, o.w + 40, 90, 'propsLayer') }));
    PX.windPill = mk('windPill', 230, 52, 'uiLayer');
    PX.windPillKey = '';
    setupFartPixi();
    setupCityPixi();
  }

  // ---------- Effects ----------
  function addFilter(f, life, onTick) {
    PX.filtersActive.push({ f, life, max: life, onTick });
    PX.app.stage.filters = PX.filtersActive.map(x => x.f);
  }
  function clearFilters() {
    PX.filtersActive.forEach(x => x.f.destroy && x.f.destroy());
    PX.filtersActive = [];
    PX.app.stage.filters = null;
    PX.world.filters = null;
  }
  function worldToScreen(x, y) {
    const p = PX.world.toGlobal({ x, y });
    return { x: p.x, y: p.y };
  }
  function shockwave(x, y, amp = 24, radius = 320) {
    if (!PIXI.filters || !PIXI.filters.ShockwaveFilter) return;
    if (PX.filtersActive.length > 2) return;
    const c = worldToScreen(x, y);
    const f = new PIXI.filters.ShockwaveFilter({
      center: { x: c.x, y: c.y }, amplitude: amp, wavelength: 150, brightness: 1.08, speed: 700, radius: radius * viewScale,
    });
    f.time = 0;
    addFilter(f, 0.75, (fx, dt) => { fx.time += dt; });
  }
  function spawnSparkles(x, y, color, count = 12, speed = 260) {
    for (let i = 0; i < count; i++) {
      const st = artTex('tint/spark');
      const sp = new PIXI.Sprite(st || PX.softTex);
      sp.anchor.set(0.5);
      sp.tint = hexNum(color);
      if (!st) sp.blendMode = 'add';
      else sp.rotation = Math.random() * 3;
      PX.fxLayer.addChild(sp);
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.8);
      PX.particles.push({ sp, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 0.5 + Math.random() * 0.4, max: 0.9, size: (0.35 + Math.random() * 0.4) * (st ? 0.2 : 1), grav: 220, add: true, vr: st ? (Math.random() - 0.5) * 8 : 0 });
    }
  }
  function popText(x, y, text, color = 0xffffff, size = 26, burst = false) {
    const label = new PIXI.Text({
      text,
      style: { fontFamily: 'Kanit, sans-serif', fontSize: size, fontWeight: '800', fill: color, stroke: { color: 0x1b1d24, width: 5 } },
    });
    label.anchor.set(0.5);
    const t = new PIXI.Container();
    const bt = burst ? artTex('fx/burst') : null;
    if (bt) {
      const b = new PIXI.Sprite(bt);
      b.anchor.set(0.5);
      b.width = label.width * 1.7 + 30;
      b.height = label.height * 2.3 + 10;
      t.addChild(b);
      label.style.fill = 0xef4444;
      label.style.stroke = { color: 0xffffff, width: 4 };
    }
    t.addChild(label);
    t.position.set(x, y);
    PX.popLayer.addChild(t);
    PX.pops.push({ t, life: 1.1, vy: -60 });
  }
  // A short-lived art sprite (egg splat, feathers...) that fades out
  function spawnArtDecal(id, x, y, w, life, vy = 0) {
    const tx = artTex(id);
    if (!tx) return;
    const sp = new PIXI.Sprite(tx);
    sp.anchor.set(0.5, 1);
    PX.fxLayer.addChild(sp);
    const k = w / tx.width;
    PX.particles.push({ sp, x, y, vx: 0, vy, life, max: life, size: k, grav: 0, fixedScale: true });
  }

  function onPixiFx(kind, x, y) {
    switch (kind) {
      case 'win':
        shockwave(x, y - 10, 30, 420);
        spawnSparkles(x, y - 20, '#fde047', 26, 360);
        PX.targetPunch = 1;
        PX.camZoom = Math.max(PX.camZoom, 1.12); PX.camFx = x; PX.camFy = y;
        PX.flash = { a: 0.35, color: 0xffffff };
        popText(x, y - 95, 'ลง!!', 0xfde047, 40, true);
        break;
      case 'fail':
        PX.flash = { a: 0.25, color: 0x1b1d24 };
        break;
      case 'peeSplash': {
        if ((PX.splashCd || 0) > performance.now()) break;
        PX.splashCd = performance.now() + 90;
        spawnArtDecal('fx/pee-splash', x, y, 34, 0.35, 0);
        break;
      }
      case 'feathers': {
        spawnArtDecal('pets/feathers', x, y + 20, 70, 1.0, -40);
        break;
      }
      case 'basket':
        spawnSparkles(x, y - 10, '#86efac', 12, 220);
        popText(x, y - 70, 'ลง!', 0x86efac, 30);
        PX.targetPunch = 1;
        break;
      case 'rim':
        spawnSparkles(x, y, '#ffffff', 8, 180);
        popText(x, y - 40, 'ติดขอบ!', 0xffffff, 22);
        PX.targetPunch = 0.6;
        break;
      case 'boing':
        spawnSparkles(x, y, '#f472b6', 10, 220);
        popText(x, y - 34, 'ดึ๋ง!', 0xf472b6, 26, true);
        break;
      case 'egg':
        shockwave(x, y, 14, 200);
        spawnSparkles(x, y, '#fde047', 14, 200);
        popText(x, y - 40, 'แตก!', 0xfde047, 28, true);
        spawnArtDecal('items/splat', x, Math.min(GROUND_Y + 4, y + 10), 58, 1.8);
        break;
      case 'slap':
        shockwave(x, y, 36, 380);
        PX.flash = { a: 0.5, color: 0xef4444 };
        popText(x + 30, y - 40, 'เพี้ยะ!!', 0xef4444, 40, true);
        break;
      case 'angry':
        shockwave(x, y, 26, 320);
        PX.flash = { a: 0.4, color: 0xef4444 };
        break;
      case 'coin':
        spawnSparkles(x, y, '#facc15', 14, 240);
        popText(x, y - 26, '+1 ฿', 0xfacc15, 24);
        break;
      case 'closecall':
        PX.camZoom = 1.0001; PX.camFx = x; PX.camFy = y;
        if (PIXI.filters && PIXI.filters.ZoomBlurFilter && PX.filtersActive.length < 2) {
          const c = worldToScreen(x, y);
          const f = new PIXI.filters.ZoomBlurFilter({ strength: 0.025, center: [c.x, c.y], innerRadius: 220 * viewScale });
          addFilter(f, 0.5, (fx, dt, k) => { fx.strength = 0.025 * k; });
        }
        break;
    }
  }

  // ---------- Per-frame render ----------
  function renderPixi(rawDt) {
    const dt = Math.min(rawDt, 0.05);
    const shake = shakeMag ? { x: (Math.random() - 0.5) * shakeMag, y: (Math.random() - 0.5) * shakeMag } : { x: 0, y: 0 };
    PX.cam.pivot.set(WORLD_W / 2, WORLD_H / 2);
    PX.cam.position.set(viewOffsetX + (WORLD_W / 2 + shake.x) * viewScale, viewOffsetY + (WORLD_H / 2 + shake.y) * viewScale);
    PX.cam.scale.set(viewScale);
    PX.cam.rotation = level.sway && phase !== 'ended' ? Math.sin(time * 2.0) * 0.022 : 0;

    // Camera zoom: towards the target during close calls / wins, then ease back
    const wantZoom = closeCallT > 0 ? 1.22 : (phase === 'ended' && playerEmotion === 'win' ? 1.06 : 1);
    if (closeCallT > 0) { PX.camFx += (targetX - PX.camFx) * 0.2; PX.camFy += (level.target.y - PX.camFy) * 0.2; }
    PX.camZoom += (wantZoom - PX.camZoom) * Math.min(1, dt * 6);
    const z = PX.camZoom;
    // keep focus point fixed on screen, but never show outside the world
    let wx = PX.camFx * (1 - z), wy = PX.camFy * (1 - z);
    wx = Math.min(0, Math.max(WORLD_W * (1 - z), wx));
    wy = Math.min(0, Math.max(WORLD_H * (1 - z), wy));
    PX.world.scale.set(z);
    PX.world.position.set(wx, wy);

    // Sky
    for (const d of PX.clouds) {
      d.sp.x = ((d.baseX + time * 14) % (WORLD_W + 220)) - 110 - 40 * d.sc;
      d.sp.y = d.cy - 40 * d.sc;
    }
    for (const d of PX.suns) {
      const su = d.spec;
      bakeDyn(d, su.x - su.r - 35, su.y - su.r - 35, () => drawSmilingSun(su.x, su.y, su.r));
    }
    const gg = PX.glowG;
    gg.clear();
    for (const gl of PX.glows) {
      const tw = 0.55 + 0.45 * Math.sin(time * 3 + gl.phase);
      gg.circle(gl.x, gl.y, 20 + tw * 6).fill({ color: hexNum(gl.color), alpha: 0.18 + tw * 0.22 });
    }

    // Leaves (native)
    const lg = PX.leavesG;
    lg.clear();
    const indoor = ['bedroom', 'living', 'kitchen', 'office', 'bathroom', 'restroom', 'bus'].includes(level.scene);
    const leafTex = artTex(indoor ? 'fx/scrap' : 'fx/leaf');
    const showLeaves = Math.abs(currentWindX) >= 12 && !level.sway;
    if (leafTex) {
      while (PX.leafLayer.children.length < windLeaves.length) {
        const sp = new PIXI.Sprite(leafTex); sp.anchor.set(0.5); PX.leafLayer.addChild(sp);
      }
      PX.leafLayer.visible = showLeaves;
      windLeaves.forEach((l, i) => {
        const sp = PX.leafLayer.children[i];
        sp.texture = leafTex;
        sp.position.set(l.x, l.y);
        sp.rotation = l.rot;
        const k = (l.size * 2.6) / leafTex.width;
        sp.scale.set(k, k * (0.6 + 0.4 * Math.abs(Math.sin(l.rot * 2))));
      });
    }
    if (!leafTex && showLeaves) {
      for (const l of windLeaves) {
        const ca = Math.cos(l.rot), sa = Math.sin(l.rot);
        const pts = [];
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          const ex = Math.cos(a) * l.size, ey = Math.sin(a) * l.size * 0.45;
          pts.push(l.x + ex * ca - ey * sa, l.y + ex * sa + ey * ca);
        }
        lg.poly(pts).fill(0x4ade80).stroke({ width: 1.5, color: 0x1b1d24 });
      }
    }
    // Wind pill (re-bake only when it changes)
    const pillKey = Math.abs(currentWindX) > 15 ? `${currentWindX >= 0 ? 1 : -1}:${Math.min(3, Math.ceil(Math.abs(currentWindX) / 90))}` : '';
    if (pillKey !== PX.windPillKey) {
      PX.windPillKey = pillKey;
      bakeDyn(PX.windPill, WORLD_W / 2 - 115, 8, () => drawWindIndicator(false, true));
    }

    // Fan / smoke
    if (PX.dyn.fan) {
      const f = level.fan;
      bakeDyn(PX.dyn.fan, f.x - f.range - 20, f.y - 68 - f.range - 20, () => drawFan());
    }
    // Bouncy canopies (sag after a bounce)
    for (const c of PX.canopies || []) {
      if (!Art.get('obstacles/stall')) { c.d.sp.visible = false; continue; }
      c.d.sp.visible = true;
      bakeDyn(c.d, c.o.x - 20, c.o.y - 20, () => drawCanopies());
    }
    // Sleeper
    if (PX.dyn.sleeper) {
      const sl = level.sleeper;
      bakeDyn(PX.dyn.sleeper, sl.x - 80, GROUND_Y - 290, () => drawSleeper());
    }
    // Target (+ punch squash on win/rim)
    if (PX.dyn.target) {
      const t = level.target;
      const d = PX.dyn.target;
      const tb = PX.tbox;
      const ox = tb.fixed ? tb.x0 : targetX + tb.off;
      bakeDyn(d, ox, tb.top, () => drawTarget());
      PX.targetPunch = Math.max(0, PX.targetPunch - dt * 2.5);
      const p = tb.fixed || t.carrier ? 0 : PX.targetPunch;
      const sq = 1 + Math.sin(p * Math.PI * 3) * 0.12 * p;
      // squash around the base of the target
      const baseY = t.y + 38;
      d.sp.scale.set((1 / d.res) * (2 - sq), (1 / d.res) * sq);
      d.sp.position.set(targetX - (targetX - ox) * (2 - sq), baseY - (baseY - tb.top) * sq);
      if (phase === 'ended' && playerEmotion === 'win') {
        if (!d.glow && PIXI.filters && PIXI.filters.GlowFilter) {
          d.glow = new PIXI.filters.GlowFilter({ distance: 14, outerStrength: 2.2, color: 0xfde047, quality: 0.2 });
          d.sp.filters = [d.glow];
        }
      } else if (d.glow) { d.sp.filters = null; d.glow = null; }
    }
    // Coins
    coins.forEach((c, i) => {
      const cont = PX.coinSprites[i];
      if (!cont) return;
      cont.visible = !c.taken;
      if (c.taken) return;
      cont.position.set(c.x, c.y + Math.sin(time * 4 + c.x * 0.05) * 6);
      cont.coinSp.scale.x = 0.5 * Math.max(0.28, Math.abs(Math.cos(time * 3.5 + c.x * 0.04)));
    });

    // Actors
    if (PX.dyn.cat) {
      const c = level.cat;
      bakeDyn(PX.dyn.cat, c.x - 100, c.baseY - c.jumpHeight - 130, () => drawCat());
    }
    if (PX.dyn.player) {
      const d = PX.dyn.player;
      const by = playerBaseY();
      const rx = heroRunOffset();
      bakeDyn(d, level.playerX + rx - 95, by - 215, () => drawPlayer());
      // release squash & stretch
      const k = releaseKick;
      const sx = 1 + k * 0.12, sy = 1 - k * 0.1;
      d.sp.scale.set(sx / d.res, sy / d.res);
      d.sp.position.set(level.playerX + rx - 95 * sx, (by + 45) - 260 * sy);
    }
    if (PX.dyn.walker && walkerState) {
      bakeDyn(PX.dyn.walker, walkerState.x - 100, level.walker.y - 40, () => drawWalker());
    }
    // Puddles + clothes left on the floor
    {
      const fg = PX.floorG;
      fg.clear();
      for (const p of puddles) {
        fg.ellipse(p.x, p.y, p.r, Math.max(3, p.r * 0.28)).fill({ color: 0xfacc15, alpha: 0.55 }).stroke({ width: 2, color: 0xca8a04, alpha: 0.6 });
      }
      while (PX.pileCount < floorPile.length) {
        const c = floorPile[PX.pileCount++];
        const sp = new PIXI.Sprite(getProjTexture(c.type));
        sp.anchor.set(0.5); sp.scale.set(0.42); sp.rotation = c.rot;
        sp.position.set(c.x, GROUND_Y - 12);
        PX.pileLayer.addChild(sp);
      }
    }
    if (PX.dyn.bird) bakeDyn(PX.dyn.bird, birdState.x - 85, birdState.y - 75, () => drawBird());
    for (const g of ghosts) {
      const d = PX.dyn['ghost' + g.i], a = PX.ghostAreas && PX.ghostAreas[g.i];
      if (!d || !a) continue;
      d.sp.visible = g.alpha > 0.03;
      if (d.sp.visible) bakeDyn(d, a.x, a.y, () => drawGhost(g));
    }
    if (PX.dyn.mom) {
      PX.dyn.mom.sp.visible = (momState.state !== 'hidden' || !!level.mom.fixedX) && !momUnderTarget();
      if (PX.dyn.mom.sp.visible) bakeDyn(PX.dyn.mom, momState.x - 120, GROUND_Y - 225, () => drawMom());
    }
    // Slipper & poop
    const slT = artTex('fx/slipper');
    if (slT && PX.slipper.texture !== slT) { PX.slipper.texture = slT; PX.slipper.anchor.set(0.5); PX.slipper.width = 50; PX.slipper.height = 50 * slT.height / slT.width; }
    if (!slT && !PX.slipperEmoji.parent) { PX.fxLayer.addChild(PX.slipperEmoji); PX.slipperEmoji.anchor.set(0.5); }
    if (slT && PX.slipperEmoji.parent) PX.slipperEmoji.parent.removeChild(PX.slipperEmoji);
    if (!slT) { PX.slipperEmoji.visible = !!momState.slipper; }
    PX.slipper.visible = !!momState.slipper;
    if (momState.slipper) {
      const s = momState.slipper;
      const sx = s.x + (s.tx - s.x) * s.t;
      const sy = s.y + (s.ty - s.y) * s.t - Math.sin(s.t * Math.PI) * 120;
      PX.slipper.position.set(sx, sy);
      PX.slipper.rotation = s.t * 14;
      if (slT) { PX.slipper.width = 50 * (1 + s.t * 0.6); PX.slipper.height = PX.slipper.width * slT.height / slT.width; }
      PX.slipperEmoji.position.set(sx, sy);
      PX.slipperEmoji.rotation = s.t * 14;
    }
    PX.poopG.clear();
    if (birdState.poopY !== null) PX.poopG.circle(birdState.poopX, birdState.poopY, 7).fill(0xf8fafc).stroke({ width: 2, color: 0x1b1d24 });

    renderFartPixi();
    renderCityPixi();
    drawAimPixi();
    drawProjectilePixi(dt);

    // Particles from the game logic (bursts + confetti) mirrored into pooled sprites
    syncLogicParticles();
    for (let i = PX.particles.length - 1; i >= 0; i--) {
      const p = PX.particles[i];
      p.life -= dt;
      if (p.life <= 0) { p.sp.destroy(); PX.particles.splice(i, 1); continue; }
      p.vy += p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.sp.position.set(p.x, p.y);
      if (p.vr) p.sp.rotation += p.vr * dt;
      if (p.frames) {
        const fi = Math.min(p.frames.length - 1, Math.floor((1 - p.life / p.max) * p.frames.length));
        if (p.frames[fi]) p.sp.texture = p.frames[fi];
        p.sp.scale.set(p.size);
        p.sp.alpha = Math.min(1, p.life / p.max * 3);
        continue;
      }
      p.sp.alpha = Math.min(1, p.life / p.max * 1.6);
      if (p.fixedScale) { p.sp.scale.set(p.size); continue; }
      p.sp.scale.set(p.size * (0.6 + 0.4 * p.life / p.max));
    }
    for (let i = PX.pops.length - 1; i >= 0; i--) {
      const p = PX.pops[i];
      p.life -= dt;
      if (p.life <= 0) { p.t.destroy(); PX.pops.splice(i, 1); continue; }
      p.t.y += p.vy * dt;
      p.vy *= 0.94;
      p.t.alpha = Math.min(1, p.life * 2.5);
      const pop = Math.min(1, (1.1 - p.life) * 8);
      p.t.scale.set(0.6 + 0.4 * pop + Math.sin(pop * Math.PI) * 0.25);
    }

    // Tutorial hand on the very first level until the player drags once
    PX.tutorial.visible = !tutorialSeen && playingStarted && currentLevelIdx === 0 && phase === 'aim' && throwsUsed === 0;
    if (PX.tutorial.visible) {
      const hand = getHandPos();
      const u = (time * 0.7) % 1;
      const e = u < 0.6 ? u / 0.6 : 1;
      PX.tutorial.position.set(hand.x + 30, hand.y + 30);
      const ht = artTex('fx/hand');
      if (ht && PX.tutorial.hand.texture !== ht) {
        PX.tutorial.hand.texture = ht; PX.tutorial.hand.anchor.set(0.2, 0.5);
        PX.tutorial.hand.width = 64; PX.tutorial.hand.height = 64 * ht.height / ht.width;
        PX.tutorial.hand.scale.x *= -1; // point back towards the player
      }
      PX.tutorial.hand.position.set(-e * 90, e * 50);
      PX.tutorial.handEmoji.visible = !ht;
      PX.tutorial.handEmoji.position.set(-e * 90, e * 50);
      PX.tutorial.hand.alpha = u < 0.85 ? 1 : (1 - u) / 0.15;
    }

    // Filters life
    for (let i = PX.filtersActive.length - 1; i >= 0; i--) {
      const fa = PX.filtersActive[i];
      fa.life -= rawDt;
      if (fa.onTick) fa.onTick(fa.f, rawDt, Math.max(0, fa.life / fa.max));
      if (fa.life <= 0) {
        PX.filtersActive.splice(i, 1);
        PX.app.stage.filters = PX.filtersActive.length ? PX.filtersActive.map(x => x.f) : null;
        fa.f.destroy && fa.f.destroy();
      }
    }
    // Fail: desaturate world a bit
    if (phase === 'ended' && playerEmotion !== 'win') {
      if (!PX.world.filters) {
        const cm = new PIXI.ColorMatrixFilter();
        cm.saturate(-0.45, false);
        PX.world.filters = [cm];
      }
    } else if (PX.world.filters) {
      PX.world.filters = null;
    }

    // Flash
    PX.flashG.clear();
    if (PX.flash.a > 0.01) {
      const r = canvas.parentElement.getBoundingClientRect();
      PX.flashG.rect(0, 0, r.width, r.height).fill({ color: PX.flash.color, alpha: PX.flash.a });
      PX.flash.a *= Math.pow(0.02, rawDt);
    }

    updateV3OverlayPixi();
    PX.app.renderer.render(PX.app.stage);
  }

  // Mirror game-logic particles (spawnBurst / spawnConfetti) as sprites once, then let them fly natively
  function syncLogicParticles() {
    const spark = artTex('tint/spark');
    const dusts = [1, 2, 3, 4, 5].map(k => artTex('fx/dust' + k));
    const dustDone = new Set();
    while (particles.length) {
      const p = particles.pop();
      const col = (p.color || '').toLowerCase();
      // floor impacts → one animated dust puff per burst
      if ((col === '#cbd5e1' || col === '#f8fafc') && dusts[0]) {
        const key = Math.round(p.x / 30) + ':' + Math.round(p.y / 30);
        if (dustDone.has(key)) continue;
        dustDone.add(key);
        const sp = new PIXI.Sprite(dusts[0]);
        sp.anchor.set(0.5, 0.8);
        PX.fxLayer.addChild(sp);
        PX.particles.push({ sp, x: p.x, y: Math.min(GROUND_Y + 4, p.y + 6), vx: 0, vy: 0, life: 0.5, max: 0.5, size: 0.42, grav: 0, frames: dusts, fixedAlpha: true });
        continue;
      }
      const sp = new PIXI.Sprite(spark || PX.circleTex);
      sp.anchor.set(0.5);
      sp.tint = hexNum(p.color);
      if (spark) sp.rotation = Math.random() * 3;
      PX.fxLayer.addChild(sp);
      PX.particles.push({ sp, x: p.x, y: p.y, vx: p.vx, vy: p.vy, life: p.life, max: p.life, size: (p.r / 26) * (spark ? 0.38 : 1), grav: 480 });
    }
    const confTex = [1, 2, 3, 4].map(k => artTex('tint/confetti' + k));
    while (confetti.length) {
      const c = confetti.pop();
      const ct = confTex[Math.floor(Math.random() * 4)];
      const sp = new PIXI.Sprite(ct || PX.rectTex);
      sp.anchor.set(0.5);
      sp.tint = hexNum(c.color);
      sp.rotation = c.rot;
      PX.fxLayer.addChild(sp);
      PX.particles.push({ sp, x: c.x, y: c.y, vx: c.vx, vy: c.vy, life: c.life, max: c.life, size: (c.size / 26) * (ct ? 0.16 : 1), grav: 520, vr: c.vrot });
    }
  }

  function drawAimPixi() {
    if (isFart()) {
      PX.aimG.clear(); PX.bandG.clear(); PX.heldItem.visible = false; PX.elastic.visible = false;
      return;
    }
    const g = PX.aimG;
    g.clear();
    const bg = PX.bandG;
    bg.clear();
    PX.elastic.visible = false;
    // Ghost trail of the previous throw (dashed)
    if (ghostTrail.length > 1) {
      for (let i = 1; i < ghostTrail.length; i += 2) {
        const a = ghostTrail[i - 1], b = ghostTrail[i];
        g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      }
      g.stroke({ width: 3, color: 0x1b1d24, alpha: 0.28 });
    }

    const hand = getHandPos();
    const off = pullOffsetWorld();
    const aiming = (phase === 'aim' || phase === 'streaming');
    if (level.mode !== 'stream' && PX.heldItem.children[0] && PX.heldType !== curProjType()) {
      PX.heldType = curProjType();
      PX.heldItem.children[0].texture = getProjTexture(PX.heldType);
    }
    PX.heldItem.visible = aiming && level.mode !== 'stream' && energyLeft > 0;
    const pulling = off && pull.valid;

    // Held item: bobs in the hand, follows the finger while pulling
    let hx = hand.x, hy = hand.y;
    if (off) { hx += off.x; hy += off.y; }
    else hy += Math.sin(time * 4) * 2;
    PX.heldItem.position.set(hx, hy);
    PX.heldItem.rotation = off ? Math.atan2(off.y, off.x) * 0.2 : Math.sin(time * 2) * 0.1;

    if (!aiming) return;

    // Rubber band (two strands) while pulling
    if (off && level.mode !== 'stream') {
      const tension = Math.min(1, Math.hypot(off.x, off.y) / 110);
      const col = tension < 0.5 ? 0x8b5a2b : tension < 0.85 ? 0xf59e0b : 0xef4444;
      const et = artTex('fx/elastic');
      if (et) {
        // rubber band stretched from the hand to the held item, thinner as it stretches
        const dx = hx - hand.x, dy = hy - hand.y, dist = Math.hypot(dx, dy);
        PX.elastic.texture = et;
        PX.elastic.visible = true;
        PX.elastic.position.set(hand.x - (dx / (dist || 1)) * 10, hand.y - (dy / (dist || 1)) * 10);
        PX.elastic.rotation = Math.atan2(dy, dx);
        PX.elastic.width = dist + 22;
        PX.elastic.height = 22 - tension * 10;
        PX.elastic.tint = tension > 0.85 ? 0xffb4b4 : 0xffffff;
      } else {
        bg.moveTo(hand.x - 6, hand.y - 8).lineTo(hx, hy).stroke({ width: 7 - tension * 3, color: 0x1b1d24 });
        bg.moveTo(hand.x + 6, hand.y + 6).lineTo(hx, hy).stroke({ width: 7 - tension * 3, color: 0x1b1d24 });
        bg.moveTo(hand.x - 6, hand.y - 8).lineTo(hx, hy).stroke({ width: 4 - tension * 2, color: col });
        bg.moveTo(hand.x + 6, hand.y + 6).lineTo(hx, hy).stroke({ width: 4 - tension * 2, color: col });
      }
      // Power ring
      bg.arc(hand.x, hand.y, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pull.power)
        .stroke({ width: 6, color: pull.power > 0.85 ? 0xef4444 : pull.power > 0.5 ? 0xf59e0b : 0x22c55e, alpha: 0.9 });
    }

    // Trajectory preview (only while pulling in slingshot mode; always in precision/stream mode)
    const showPreview = pulling || document.body.classList.contains('precision') || level.mode === 'stream';
    if (!showPreview) return;
    const v = launchVelocity();
    const pType = PROJECTILE_TYPES[curProjType()];
    const steps = previewSteps();
    let x = hand.x, y = hand.y, vx = v.vx, vy = v.vy;
    const sdt = 0.032;
    for (let i = 0; i < steps; i++) {
      vx += currentWindX * pType.windScale * sdt;
      vy += pType.gravity * sdt;
      x += vx * sdt;
      y += vy * sdt;
      if (y > GROUND_Y) break;
      const a = 0.9 - (i / steps) * 0.7;
      g.circle(x, y, 5.5 - (i / steps) * 2.5).fill({ color: 0xffffff, alpha: a }).stroke({ width: 2, color: 0x1b1d24, alpha: a });
    }
  }

  function drawProjectilePixi(dt) {
    const tg = PX.trailG, sg = PX.shadowG;
    tg.clear(); sg.clear();
    PX.projVel.visible = !!projectile;
    if (projectile && PX.projType !== projectile.type) {
      PX.projType = projectile.type;
      PX.projSpin.texture = getProjTexture(projectile.type);
    }
    if (projectile) {
      PX.trail.push({ x: projectile.x, y: projectile.y });
      if (PX.trail.length > 16) PX.trail.shift();
      const speed = Math.hypot(projectile.vx, projectile.vy);
      const va = Math.atan2(projectile.vy, projectile.vx);
      const st = 1 + Math.min(0.35, speed / 2600);
      PX.projVel.position.set(projectile.x, projectile.y);
      PX.projVel.rotation = va;
      PX.projVel.scale.set(st, 1 / st);
      PX.projSpin.rotation = projectile.rot - va;
      // ground shadow
      const hRatio = Math.max(0.22, 1 - Math.max(0, GROUND_Y - projectile.y) / 480);
      sg.ellipse(projectile.x, GROUND_Y + 2, 22 * hRatio, 6 * hRatio).fill({ color: 0x1b1d24, alpha: 0.22 * hRatio });
    } else if (PX.trail.length) {
      PX.trail.shift();
    }
    // Tapered speed trail
    for (let i = 1; i < PX.trail.length; i++) {
      const a = PX.trail[i - 1], b = PX.trail[i];
      const k = i / PX.trail.length;
      tg.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 2 + k * 12, color: 0xffffff, alpha: k * 0.55, cap: 'round' });
    }
    // Water stream (bonus level)
    const wg = PX.streamG;
    wg.clear();
    const dropTex = artTex('fx/pee-drop');
    const pool = PX.dropLayer.children;
    let used = 0;
    for (const sp of streamParticles) {
      if (dropHiddenByRim(sp)) continue;
      if (dropTex) {
        if (used >= pool.length) { const d = new PIXI.Sprite(dropTex); d.anchor.set(0.5); PX.dropLayer.addChild(d); }
        const d = pool[used++];
        d.texture = dropTex;
        d.visible = true;
        d.position.set(sp.x, sp.y);
        d.rotation = Math.atan2(sp.vy, sp.vx) - Math.PI / 2;
        d.scale.set(18 / dropTex.width);
        continue;
      }
      wg.circle(sp.x, sp.y, 7.8).fill(0xfde047).stroke({ width: 1.6, color: 0xa16207 });
      wg.circle(sp.x - 2.5, sp.y - 2.5, 2.4).fill({ color: 0xffffff, alpha: 0.85 });
    }
    for (let i = used; i < pool.length; i++) pool[i].visible = false;
    // Front lip of the goal over the drops
    const gf = goalFrontPlacement();
    const fs = PX.goalFront;
    if (gf) {
      const tx = artTex(Art.GOAL_FRONTS[level.target.type]);
      if (tx) {
        fs.texture = tx; fs.visible = true;
        fs.position.set(gf.x, gf.y);
        fs.scale.set(gf.w / tx.width, gf.h / tx.height);
      } else fs.visible = false;
    } else fs.visible = false;
  }

  // ---- Input Wiring ----
  angleSlider.addEventListener('input', () => {
    angleDeg = parseFloat(angleSlider.value);
    syncSliderLabels();
  });
  powerSlider.addEventListener('input', () => {
    powerPct = parseFloat(powerSlider.value);
    syncSliderLabels();
  });

  btnGo.addEventListener('click', startAction);

  // ---- Slingshot input (Angry Birds style): drag BACK anywhere on the stage, release to throw ----
  const pull = { active: false, sx: 0, sy: 0, cx: 0, cy: 0, power: 0, valid: false, lastTick: 0, id: null };
  function maxPullPx() {
    const r = canvas.getBoundingClientRect();
    return Math.max(90, Math.min(200, r.height * 0.36));
  }
  function updatePullAim() {
    let dx = pull.sx - pull.cx; // launch direction = opposite of drag
    let dy = pull.sy - pull.cy;
    let dist = Math.hypot(dx, dy);
    // Floating anchor: past full pull the start point follows the finger, so turning the aim
    // back the other way responds at once instead of having to travel all the way back.
    const maxP = maxPullPx();
    if (dist > maxP) {
      pull.sx = pull.cx + (dx / dist) * maxP;
      pull.sy = pull.cy + (dy / dist) * maxP;
      dx = pull.sx - pull.cx; dy = pull.sy - pull.cy; dist = maxP;
    }
    pull.power = Math.min(1, dist / maxPullPx());
    if (dist < 14) { pull.valid = false; return; }
    let ang = (Math.atan2(-dy, dx) * 180) / Math.PI; // screen y is down
    if (ang > 90 || ang < -90) ang = ang > 0 ? 85 : 5; // pulled the wrong way → clamp
    angleDeg = isFart() ? Math.max(-70, Math.min(85, ang)) : Math.max(5, Math.min(85, ang));
    powerPct = 15 + pull.power * 85;
    pull.valid = pull.power >= 0.12;
    angleSlider.value = Math.round(angleDeg);
    powerSlider.value = Math.round(powerPct);
    syncSliderLabels();
    if (Math.abs(pull.power - pull.lastTick) > 0.06) {
      pull.lastTick = pull.power;
      SoundFX.stretch(pull.power);
    }
  }
  // Offset of the held item from the hand, in world units (for drawing the rubber band)
  function pullOffsetWorld() {
    if (!pull.active) return null;
    let ox = (pull.cx - pull.sx) / viewScale;
    let oy = (pull.cy - pull.sy) / viewScale;
    const maxW = maxPullPx() / viewScale;
    const d = Math.hypot(ox, oy);
    const lim = Math.min(maxW, 120);
    if (d > lim) { ox = (ox / d) * lim; oy = (oy / d) * lim; }
    return { x: ox * 0.75, y: oy * 0.75 };
  }

  function startStream() {
    if (level.mode !== 'stream' || phase === 'ended' || phase === 'scold' || energyLeft <= 0) return;
    if (!zipped) { zipped = true; SoundFX.zip(); }
    phase = 'streaming';
    btnGo.textContent = 'STOP';
    btnGo.classList.add('stop');
  }
  function stopStream() {
    if (phase !== 'streaming') return;
    phase = 'aim';
    btnGo.textContent = 'GO';
    btnGo.classList.remove('stop');
  }

  // ---- Stream levels: "hose" aiming — point where the pee should land, hold to pee ----
  function clientToWorld(cx, cy) {
    const r = canvas.getBoundingClientRect();
    return { x: (cx - r.left - viewOffsetX) / viewScale, y: (cy - r.top - viewOffsetY) / viewScale };
  }
  function aimStreamAt(cx, cy) {
    const w = clientToWorld(cx, cy);
    const hand = getHandPos();
    const pT = PROJECTILE_TYPES[curProjType()];
    const g = pT.gravity || 920;
    const dx = Math.max(40, w.x - (hand.x + 6));
    const up = hand.y - w.y; // + = point above the hand
    // lob a little above the straight line to the point, then find the speed that passes through it
    const direct = (Math.atan2(up, dx) * 180) / Math.PI;
    const ang = Math.max(8, Math.min(78, direct + 22));
    const r = (ang * Math.PI) / 180;
    const denom = 2 * Math.cos(r) ** 2 * (dx * Math.tan(r) - up);
    let v = denom > 0 ? Math.sqrt((g * dx * dx) / denom) : pT.maxSpeed;
    let pw = (v / (pT.maxSpeed * 0.92)) * 100;
    angleDeg = ang;
    powerPct = Math.max(15, Math.min(100, pw));
    angleSlider.value = Math.round(angleDeg);
    powerSlider.value = Math.round(powerPct);
    syncSliderLabels();
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!playingStarted) return;
    if (phase !== 'aim' && phase !== 'streaming') return;
    if (pull.active) return;
    if (level.mode === 'stream') {
      SoundFX.unlock();
      pull.active = true; pull.id = e.pointerId; pull.stream = true;
      pull.sx = pull.cx = e.clientX; pull.sy = pull.cy = e.clientY; pull.valid = false;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      tutorialSeen = true;
      aimStreamAt(e.clientX, e.clientY);
      startStream();
      return;
    }
    SoundFX.unlock();
    pull.active = true;
    pull.id = e.pointerId;
    pull.sx = pull.cx = e.clientX;
    pull.sy = pull.cy = e.clientY;
    pull.valid = false;
    pull.lastTick = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    tutorialSeen = true;
    // stream levels: pressing alone does not pee — it starts once the player has pulled back to aim
  });
  canvas.addEventListener('pointermove', (e) => {
    if (level && level.mode === 'stream' && playingStarted) {
      // mouse hover also moves the aim (preview); a held finger/mouse steers the stream
      if ((pull.active && e.pointerId === pull.id) || (!pull.active && e.pointerType === 'mouse' && phase === 'aim')) {
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
        const last = evs && evs.length ? evs[evs.length - 1] : e;
        aimStreamAt(last.clientX, last.clientY);
      }
      return;
    }
    if (!pull.active || e.pointerId !== pull.id) return;
    // use every queued mouse/touch sample so fast drags do not skip and feel sticky
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    const last = evs && evs.length ? evs[evs.length - 1] : e;
    pull.cx = last.clientX;
    pull.cy = last.clientY;
    updatePullAim();
  });
  function endPull(cancelled) {
    if (!pull.active) return;
    pull.active = false;
    if (level.mode === 'stream' || pull.stream) { pull.stream = false; stopStream(); return; }
    if (isFart()) {
      if (F) F.fanPreview = null;
      if (!cancelled && pull.valid) fartFan(angleDeg, pull.power);
      return;
    }
    if (!cancelled && pull.valid && phase === 'aim') {
      SoundFX.release(pull.power);
      releaseKick = 1;
      startAction();
    } else if (Math.hypot(pull.cx - pull.sx, pull.cy - pull.sy) >= 14) {
      SoundFX.cancel();
      showToast('ยกเลิกการโยน (ดึงไม่แรงพอ)', '', 0.9);
    }
  }
  canvas.addEventListener('pointerup', (e) => { if (e.pointerId === pull.id) endPull(false); });
  canvas.addEventListener('pointercancel', () => endPull(true));

  document.getElementById('btnStartPlay').addEventListener('click', () => {
    SoundFX.unlock();
    SoundFX.click();
    playingStarted = true;
    titleOverlay.classList.add('hidden');
    loadLevel(firstUnfinishedIdx(), false);
  });
  // Exit: back to the title screen (progress is already saved); leaves full screen too
  document.getElementById('btnExit').addEventListener('click', () => {
    SoundFX.click();
    if (phase === 'streaming') { try { stopStream(); } catch (_) {} }
    playingStarted = false;
    pull.active = false;
    for (const m of [resultModal, levelsModal, document.getElementById('characterModal')]) if (m) m.classList.add('hidden');
    titleOverlay.classList.remove('hidden');
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
    } catch (_) {}
  });
  document.getElementById('btnOpenStudioFromTitle').addEventListener('click', () => {
    SoundFX.click();
    studio.open('player');
  });
  document.getElementById('btnCharacters').addEventListener('click', () => {
    SoundFX.click();
    studio.open('player');
  });
  document.getElementById('btnAimHelp').addEventListener('click', (e) => {
    SoundFX.click();
    showLongAim = !showLongAim;
    e.currentTarget.classList.toggle('active', showLongAim);
    showToast(showLongAim ? 'เปิดเส้นช่วยเล็งยาวแล้ว 👁️' : 'ปิดเส้นช่วยเล็งยาวแล้ว', '', 1.2);
  });
  function syncAudioButtons() {

    document.getElementById('btnMusic').classList.toggle('off', !SoundFX.musicOn());
    document.getElementById('btnMute').classList.toggle('off', !SoundFX.sfxOn());
  }
  syncAudioButtons();
  document.getElementById('btnMute').addEventListener('click', () => {
    SoundFX.toggleSfx();
    syncAudioButtons();
  });
  document.getElementById('btnMusic').addEventListener('click', () => {
    const on = SoundFX.toggleMusic();
    if (on) SoundFX.startMusic(songForLevel(level));
    syncAudioButtons();
    showToast(on ? '🎵 เปิดเพลงประกอบ' : 'ปิดเพลงประกอบแล้ว', '', 1.1);
  });
  document.getElementById('btnPrecision').addEventListener('click', (e) => {
    SoundFX.click();
    const on = document.body.classList.toggle('precision');
    e.currentTarget.classList.toggle('active', on);
    try { localStorage.setItem('zian_yon_precision', on ? '1' : '0'); } catch (_) {}
    resizeCanvas();
    showToast(on ? '🎚️ โหมดเล็งละเอียด: ใช้แถบมุม/แรง + ปุ่ม GO ได้' : 'กลับไปโหมดหนังสติ๊ก (ลากถอยหลังแล้วปล่อย)', '', 1.8);
  });
  try {
    if (localStorage.getItem('zian_yon_precision') === '1') {
      document.body.classList.add('precision');
      document.getElementById('btnPrecision').classList.add('active');
    }
  } catch (_) {}
  document.getElementById('btnRetry').addEventListener('click', () => {
    SoundFX.click();
    loadLevel(currentLevelIdx, true);
  });
  // Full screen (where the browser allows it; iPhone Safari does not, so the button stays hidden there)
  {
    const fsBtn = document.getElementById('btnFullscreen');
    const root = document.documentElement;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (fsBtn && req && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
      fsBtn.classList.remove('hidden');
      fsBtn.addEventListener('click', () => {
        SoundFX.click();
        const isFs = document.fullscreenElement || document.webkitFullscreenElement;
        try {
          if (isFs) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
          else {
            const p = req.call(root);
            if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (_) {} }).catch(() => fsBtn.classList.add('hidden'));
          }
        } catch (_) { fsBtn.classList.add('hidden'); }
      });
      document.addEventListener('fullscreenchange', () => setTimeout(resizeCanvas, 60));
    }
  }
  document.getElementById('btnResultRetry').addEventListener('click', () => {
    SoundFX.click();
    loadLevel(currentLevelIdx, true);
  });
  document.getElementById('btnResultNext').addEventListener('click', () => {
    SoundFX.click();
    const t = parseInt(document.getElementById('btnResultNext').dataset.target, 10);
    loadLevel(Number.isFinite(t) && t >= 0 ? t : currentLevelIdx + 1, false);
  });

  // Level map: nodes along the path on the art map (percent of the map image)
  const MAP_NODES = { // pin tip positions on map-v2 (percent of the image)
    'w1-1': [18.8, 49.4],
    'w1-2': [10.3, 53.8],
    'w1-3': [5.9, 65.6],
    'w1-4': [10.9, 76.5],
    'w1-5': [20.9, 78.1],
    'w1-6': [30.6, 75.0],
    'w2-1': [40.0, 62.5],
    'w2-2': [47.5, 58.1],
    'w2-3': [53.8, 78.1],
    'w2-4': [62.5, 73.1],
    'w3-1': [71.2, 60.0],
    'w3-2': [74.4, 48.1],
    'w3-3': [69.4, 38.8],
    'w3-4': [90.0, 41.9],
    'pee-1': [81.2, 83.1],
    'pee-2': [79.1, 30.6],
    'pee-3': [86.2, 50.0],
    'pee-4': [84.7, 11.9],
    'pee-5': [50.0, 40.6],
  };
  // Map page 2 (map-v3): pins from the art manifest, groups -> worlds
  (function addMapPage2Nodes() {
    const mp = window.ART_MANIFEST && window.ART_MANIFEST.mapPage2;
    if (!mp || !mp.suggestedPins) return;
    const groupWorld = { office: 5, travel: 6, chaos: 7, pee2: 8 };
    for (const pin of mp.suggestedPins) {
      const w = groupWorld[pin.group];
      const lvls = LEVELS.filter(l => l.world === w);
      const lv = lvls[pin.level - 1];
      if (lv) MAP_NODES[lv.id] = [pin.anchor[0] * 100, pin.anchor[1] * 100];
    }
    // map page 3 (world 7 ghosts)
    const mp3 = window.ART_MANIFEST.mapPage3;
    if (mp3 && mp3.suggestedPins) {
      const lv9 = LEVELS.filter(l => l.world === 9);
      for (const pin of mp3.suggestedPins) {
        const lv = lv9[pin.level - 1];
        if (lv) MAP_NODES[lv.id] = [pin.anchor[0] * 100, pin.anchor[1] * 100];
      }
    }
    // map page 4 (world 8 silent mission)
    const mp4 = window.ART_MANIFEST.mapPage4;
    if (mp4 && mp4.suggestedPins) {
      const lv10 = LEVELS.filter(l => l.world === 10);
      for (const pin of mp4.suggestedPins) {
        const lv = lv10[pin.level - 1];
        if (lv) MAP_NODES[lv.id] = [pin.anchor[0] * 100, pin.anchor[1] * 100];
      }
    }
    // map page 5 (world 9 city)
    const mp5 = window.ART_MANIFEST.mapPage5;
    if (mp5 && mp5.suggestedPins) {
      const lv11 = LEVELS.filter(l => l.world === 11);
      for (const pin of mp5.suggestedPins) {
        const lv = lv11[pin.level - 1];
        if (lv) MAP_NODES[lv.id] = [pin.anchor[0] * 100, pin.anchor[1] * 100];
      }
    }
  })();
  const MAP_PAGES = [
    { img: 'assets/Art/web/map-v2.jpg', worlds: [1, 2, 3, 4] },
    { img: 'assets/Art/web/map-v3.jpg', worlds: [5, 6, 7, 8] },
    { img: 'assets/Art/web/map-v4.jpg', worlds: [9] },
    { img: 'assets/Art/web/map-v5.jpg', worlds: [10] },
    { img: 'assets/Art/web/map-v6.jpg', worlds: [11] },
  ];
  const PIN_COLORS = { 1: 'yellow', 2: 'sky-blue', 3: 'pink-red', 4: 'lime-green', 5: 'orange', 6: 'purple', 7: 'teal', 8: 'lime-green', 9: 'ghost', 10: 'green', 11: 'city' };
  let mapPage = 0;
  const pageOfLevel = (i) => { const w = LEVELS[i] && LEVELS[i].world; return w === 11 ? 4 : w === 10 ? 3 : w >= 9 ? 2 : w >= 5 ? 1 : 0; };
  let mapSelected = -1;
  function renderMapInfo(i) {
    const info = document.getElementById('mapInfo');
    const lv = LEVELS[i];
    if (!lv) { info.innerHTML = '<span class="map-hint">แตะหมุดบนแผนที่เพื่อเลือกด่าน</span>'; return; }
    const open = isUnlocked(i);
    const w = (typeof WORLDS !== 'undefined' && WORLDS.find(x => x.id === lv.world)) || { name: '' };
    const stars = progress[lv.id] || 0;
    info.className = 'map-info ' + (!open ? 'is-locked' : i === currentLevelIdx ? 'is-current' : stars ? 'is-done' : 'is-open');
    info.innerHTML = `
      <img class="map-world-ico" src="${WORLD_ICONS[lv.world] || WORLD_ICONS[1]}" alt="" />
      <div class="map-info-text">
        <div class="map-info-world">${w.name} • ด่าน ${i + 1}</div>
        <div class="map-info-title">${lv.title}</div>
        <div class="map-info-tags">${open ? (lv.tags || []).map(t => `<span>${t}</span>`).join('') : `<span>${lv.unlockAfter ? 'ผ่าน "' + ((LEVELS.find(x => x.id === lv.unlockAfter) || {}).title || '') + '" ก่อน' : 'ผ่านด่านก่อนหน้าก่อนนะ'}</span>`}</div>
      </div>
      <div class="map-info-stars">${starsHtml(stars)}</div>
      <button class="primary-btn map-play" id="btnMapPlay" ${open ? '' : 'disabled'}>${open ? 'เล่น' : 'ล็อกอยู่'}</button>`;
    const btn = document.getElementById('btnMapPlay');
    if (open) btn.onclick = () => {
      SoundFX.click();
      playingStarted = true;
      titleOverlay.classList.add('hidden');
      levelsModal.classList.add('hidden');
      loadLevel(i, false);
    };
  }
  function openLevelsModal(page) {
    if (typeof page !== 'number') { SoundFX.click(); page = pageOfLevel(currentLevelIdx); }
    mapPage = Math.max(0, Math.min(MAP_PAGES.length - 1, page));
    const pg = MAP_PAGES[mapPage];
    const mimg = levelsModal.querySelector('.map-img');
    if (mimg && !mimg.src.endsWith(pg.img)) mimg.src = pg.img;
    const prev = document.getElementById('btnMapPrev'), next = document.getElementById('btnMapNext');
    if (prev) prev.classList.toggle('hidden', mapPage === 0);
    if (next) next.classList.toggle('hidden', mapPage === MAP_PAGES.length - 1);
    resultModal.classList.add('hidden');
    levelsGrid.innerHTML = '';
    let totalStars = 0;
    const nodeOf = {};
    LEVELS.forEach((lv, i) => {
      const stars = progress[lv.id] || 0;
      totalStars += stars;
      if (!pg.worlds.includes(lv.world)) return;
      const open = isUnlocked(i);
      const pos = MAP_NODES[lv.id] || [5 + i * 5, 90];
      const node = document.createElement('button');
      node.className = `level-tile map-node w${lv.world}` + (i === currentLevelIdx ? ' current' : '') + (open ? '' : ' locked') + (stars ? ' done' : '');
      node.style.left = pos[0] + '%';
      node.style.top = pos[1] + '%';
      node.setAttribute('aria-label', `ด่าน ${i + 1}: ${lv.title}`);
      const pin = !open ? 'grey' : PIN_COLORS[lv.world] || 'yellow';
      nodeOf[i] = node;
      node.style.backgroundImage = `url(assets/Art/web/pin-${pin}.png)`;
      node.innerHTML = open
        ? `<span class="node-num">${i + 1}</span><span class="node-stars">${starsHtml(stars)}</span>`
        : `<img class="node-lock" src="assets/Art/web/ui-lock.png" alt="ล็อก" />`;
      node.onclick = () => {
        SoundFX.click();
        mapSelected = i;
        levelsGrid.querySelectorAll('.map-node').forEach(n => n.classList.remove('selected'));
        node.classList.add('selected');
        renderMapInfo(i);
      };
      levelsGrid.appendChild(node);
    });
    // select the current level, or the first open level on this page
    let sel = pageOfLevel(currentLevelIdx) === mapPage ? currentLevelIdx : -1;
    if (sel < 0) {
      const onPage = Object.keys(nodeOf).map(Number);
      sel = onPage.filter(i => isUnlocked(i)).pop();
      if (sel == null) sel = onPage[0];
    }
    mapSelected = sel;
    if (nodeOf[sel]) nodeOf[sel].classList.add('selected');
    renderMapInfo(sel);
    const h2 = levelsModal.querySelector('h2');
    if (h2) h2.innerHTML = `เลือกด่าน <span class="map-total">${STAR_IMG} ${totalStars}/${LEVELS.length * 3}</span>`;
    levelsModal.classList.remove('hidden');
  }

  document.getElementById('btnLevels').addEventListener('click', openLevelsModal);
  { const b = document.getElementById('btnSpecial'); if (b) b.addEventListener('click', (e) => { e.stopPropagation(); useSpecial(); }); }
  { const p = document.getElementById('btnMapPrev'), n = document.getElementById('btnMapNext');
    if (p) p.addEventListener('click', () => { SoundFX.click(); openLevelsModal(mapPage - 1); });
    if (n) n.addEventListener('click', () => { SoundFX.click(); openLevelsModal(mapPage + 1); }); }
  document.getElementById('btnHome').addEventListener('click', openLevelsModal);

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => {
      SoundFX.click();
      document.getElementById(btn.dataset.close).classList.add('hidden');
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (isFart() && (e.code === 'Space' || e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      if (!e.repeat) fartPress(e.code !== 'Space');
      return;
    }
    if (isFart() && (e.key === 'c' || e.key === 'C')) { fartCough(); return; }
    if (e.code === 'Space') { e.preventDefault(); SoundFX.unlock(); startAction(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.key === 'ArrowUp') angleDeg = Math.min(85, angleDeg + 1);
      if (e.key === 'ArrowDown') angleDeg = Math.max(5, angleDeg - 1);
      if (e.key === 'ArrowRight') powerPct = Math.min(100, powerPct + 1);
      if (e.key === 'ArrowLeft') powerPct = Math.max(15, powerPct - 1);
      angleSlider.value = Math.round(angleDeg);
      powerSlider.value = Math.round(powerPct);
      syncSliderLabels();
    }
    if (e.key === 'r' || e.key === 'R') loadLevel(currentLevelIdx, true);
  });

  window.addEventListener('keyup', (e) => {
    if (!isFart() || !F || !F.rel) return;
    if ((e.code === 'Space' && !F.rel.burp) || ((e.key === 'b' || e.key === 'B') && F.rel.burp)) fartRelease();
  });
  // World 8 buttons: hold to let it out
  for (const [id, burp] of [['btnRelease', false], ['btnBurp', true]]) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) {} fartPress(burp); });
    const up = () => { if (F && F.rel && F.rel.burp === burp) fartRelease(); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  { const b = document.getElementById('btnCough'); if (b) b.addEventListener('click', (e) => { e.preventDefault(); fartCough(); }); }
  for (const [id, art] of [['btnRelease', 'ui/btn-release'], ['btnBurp', 'fx/burp-bubble'], ['btnCough', 'ui/btn-cough']]) {
    const im = document.querySelector('#' + id + ' img');
    if (im) im.src = Art.url(art);
  }
  window.addEventListener('blur', () => { if (F && F.rel) fartRelease(); });

  document.getElementById('btnAllowPortrait').addEventListener('click', () => {
    document.body.classList.add('allow-portrait');
  });

  // When art finishes loading, rebuild the baked layers / textures that used the fallback drawing
  let artRefreshTimer = null;
  Art.onLoad(() => {
    clearTimeout(artRefreshTimer);
    artRefreshTimer = setTimeout(() => {
      if (!PX) return;
      PX.projTex = {};
      PX.artTex = {};
      PX.heldType = null;
      PX.projType = null;
      PX.coinTex = makeCoinTexture();
      try { pixiOnLevelLoad(); } catch (e) { console.warn('art refresh', e); }
    }, 150);
  });
  // Preload the shared art while the title screen is up
  {
    const startBtn = document.getElementById('btnStartPlay');
    const label = startBtn.textContent;
    const ids = Art.commonIds().concat(Art.sceneIds(LEVELS[0].scene));
    Art.loadMany(ids, (n, total) => {
      if (n < total) startBtn.textContent = `${label} (โหลดภาพ ${Math.round((n / total) * 100)}%)`;
      else startBtn.textContent = label;
    });
  }

  if (/[?&]debug=1/.test(location.search)) {
    window.__zy = {
    // test helper: play a level with the real game logic, faster than real time (no rendering)
    // actions: [{at: seconds after load, a, p, special}] → {win, phase, throws, energy}
    trialSeq: (i, actions, maxT = 14) => {
      playingStarted = true;
      loadLevel(i, false);
      const steps = Math.round(maxT * 60);
      let ai = 0;
      for (let k = 0; k < steps; k++) {
        const tl = time - levelLoadTime;
        if (ai < actions.length && tl >= actions[ai].at && phase === 'aim' && !projectile) {
          const A = actions[ai++];
          angleDeg = A.a; powerPct = A.p;
          if (A.special && level.special && specialLeft > 0) specialArmed = true;
          startAction();
        }
        update(1 / 60);
        if (phase === 'ended') break;
      }
      return { win: phase === 'ended' && playerEmotion === 'win', phase, done: ai, energy: energyLeft, sp: specialLeft };
    },
    ghosts: () => ghosts.map(g => ({ k: g.kind, x: Math.round(g.x), y: Math.round(g.y), stun: +g.stunT.toFixed(1), arm: Math.round(g.arm || 0), st: g.state, pose: g.pose, a: +g.alpha.toFixed(2) })),
    boxes: (on) => { window.__zyDebugBoxes = on; },
    // ---- world 8 test helpers ----
    fart: () => F && ({ tl: +F.tl.toFixed(2), p: Math.round(F.pressure), b: Math.round(F.burp), s: Math.round(F.susp), ms: Math.round(F.maxSusp), clean: F.clean,
      rel: F.rel ? { t: +F.rel.t.toFixed(2), tier: F.rel.tier, burp: F.rel.burp } : null, out: F.exported, burps: F.burps, released: F.released, lost: F.lost,
      turned: F.turned, sniffed: F.sniffed, blames: F.blames, why: F.failWhy || '', open: exOpenAt(F.tl), covers: coversAt(F.tl).map(c => c.kind + ':' + c.level),
      puffs: F.puffs.map(q => ({ x: Math.round(q.x), y: Math.round(q.y), r: Math.round(q.r), c: +q.conc.toFixed(2), att: !!q.attached, s: !!q.sucked })),
      npcs: F.npcs.map(n => ({ k: n.kind, pose: npcPose(n, F.tl), here: n.present, nose: npcNose(n, F.tl) })), hero: heroPoseId(), butt: heroButt(), phase }),
    fset: (o) => { for (const k of Object.keys(o)) F[k] = o[k]; }, fput: (x, y, conc = 1) => { F.puffs.push({ x, y, vx: 0, vy: 0, r: 26, rMax: 60, amount: 10, conc, age: 0, burp: false, attached: false, id: Math.random() }); },
    city: () => C && ({ tl: +C.tl.toFixed(2), caught: C.caught, seen: cityWatchersAt(C.tl), warn: cityWarnAt(C.tl), dog: dogState(C.tl), guard: guardState(C.tl), called: C.guardCalled,
      cars: carsAt(C.tl).map(c => ({ k: c.kind, x: Math.round(c.x), look: c.look })), tx: Math.round(targetX), cctv: C.c.cctv ? Math.round(cctvAngle(C.tl)) : null, drone: C.c.drone ? droneState(C.tl) : null,
      runners: runnersAt(C.tl).map(r => Math.round(r.x)), upright: C.uprightT > 0, bucketHits: C.bucketHits || 0, coins: coinsCollected, hits: streamHits, mess: messCount, wind: Math.round(currentWindX) }),
    cset: (o) => { for (const k of Object.keys(o)) C[k] = o[k]; },
    // world 9 test aim: like peeAim, but the arc must clear the sign, the speakers' sides and land in the target
    cityAim: () => {
      const t = level.target, hand = getHandPos(), pT = PROJECTILE_TYPES[curProjType()];
      const sign = C && C.c.sign ? cHit('obstacles6/no-pee-sign', C.c.sign.x, GROUND_Y, false) : null;
      let best = null;
      for (let a = 5; a <= 85; a++) for (let pw = 20; pw <= 100; pw += 2) {
        const r = ((a + drunkAngleOffset()) * Math.PI) / 180, sp = (pw / 100) * pT.maxSpeed;
        let x = hand.x + 6, y = hand.y, vx = Math.cos(r) * sp * 0.92, vy = -Math.sin(r) * sp * 0.92;
        let ok = false;
        for (let k = 0; k < 240; k++) {
          vx += currentWindX * 0.7 / 60; vy += 920 / 60; x += vx / 60; y += vy / 60;
          if (x > targetX - t.w / 2 + 12 && x < targetX + t.w / 2 - 12 && y > t.y - 14 && y < t.y + 42) { ok = true; break; }
          if (sign && inBox(x, y, 14, sign)) break;
          if (level.obstacles.some(o => x > o.x - 3 && x < o.x + o.w + 3 && y > o.y && y < o.y + o.h)) break;
          if (y > GROUND_Y || x > WORLD_W) break;
        }
        if (ok) { const d = Math.abs(a - 45); if (!best || d < best[2]) best = [a, pw, d]; }
      }
      return best;
    },
    // is it safe to pee for the next `ahead` seconds?
    cityClear: (ahead = 0.5) => {
      if (!C) return true;
      for (let k = 0; k <= ahead; k += 0.05) {
        const tl = C.tl + k;
        if (cityWatchersAt(tl).length) return false;
        const d = dogState(tl);
        if (d && d.mode === 'mark') return false;
        const gs = guardState(tl);
        if (gs && gs.mode !== 'off' && gs.x < targetX + 120) return false;
      }
      return true;
    },
    press: () => startAction(),
    clist: () => cityDrawList().map(i => i.L + ':' + i.t + ':' + (i.id || i.color) + (i.pts ? ':' + i.pts.map(Math.round).join(',') : '')),
    citySafe: (dt = 0) => C && !cityWatchersAt(C.tl).length && !cityWarnAt(C.tl) && !(dogState(C.tl) && dogState(C.tl).mode === 'mark') && !(guardState(C.tl) && guardState(C.tl).mode !== 'off' && guardState(C.tl).mode !== 'out'),
    fpress: (b) => fartPress(!!b), frelease: () => fartRelease(), ffan: (a, pw) => fartFan(a, pw), fcough: () => fartCough(),
    // a bot that knows the schedule: used by the tests to prove each level can be won
    botTick: (dt = 1 / 60) => fartBotTick(dt),
    trialFart: (i, maxT = 120) => {
      playingStarted = true; titleOverlay.classList.add('hidden'); levelsModal.classList.add('hidden');
      loadLevel(i, false);
      botMem = { fanned: new Map(), lastFan: -9 };
      const steps = Math.round(maxT * 60);
      for (let k = 0; k < steps && phase !== 'ended'; k++) { fartBotTick(1 / 60); update(1 / 60); }
      return { win: phase === 'ended' && playerEmotion === 'win', ...window.__zy.fart(), stars: progress[level.id] || 0 };
    },
    turb: () => turbState, peeAim: () => {
      // test helper: best slider aim whose drop, launched now, lands in the bowl (wind / sway / drunk known)
      const t = level.target, hand = getHandPos(), pT = PROJECTILE_TYPES[curProjType()];
      let best = null;
      for (let a = 5; a <= 85; a++) for (let pw = 20; pw <= 100; pw += 2) {
        const r = ((a + drunkAngleOffset()) * Math.PI) / 180, sp = (pw / 100) * pT.maxSpeed;
        let x = hand.x + 6, y = hand.y, vx = Math.cos(r) * sp * 0.92, vy = -Math.sin(r) * sp * 0.92, tt = time, tx = targetX, td = targetDir;
        const mv = t.moving;
        for (let k = 0; k < 240; k++) {
          tt += 1 / 60;
          if (mv) { tx += td * mv.speed * 65 / 60; if (tx > mv.maxX) { tx = mv.maxX; td = -1; } if (tx < mv.minX) { tx = mv.minX; td = 1; } }
          const wx = level.wind ? (level.wind.base || 0) + (level.wind.gust ? Math.sin(tt * (level.wind.freq || 1)) * level.wind.gust : 0) : 0;
          vx += wx * 0.7 / 60; vy += 920 / 60; x += vx / 60; y += vy / 60;
          if (x > tx - t.w / 2 + 8 && x < tx + t.w / 2 - 8 && y > t.y - 14 && y < t.y + 42) {
            const d = Math.abs(x - tx); if (!best || d < best[2]) best = [a, pw, d]; break;
          }
          if (y > GROUND_Y || x > WORLD_W) break;
        }
      }
      return best;
    }, drunk: () => drunkAngleOffset(), load: (i) => { playingStarted = true; titleOverlay.classList.add('hidden'); levelsModal.classList.add('hidden'); loadLevel(i, false); }, target: () => ({ x: targetX, w: level.target.w, frame: liftFrame, tLoad: levelLoadTime, t: time, filled: (level.target.filled || []).length }), win: () => triggerWin(), fail: () => triggerFail('😵', 'พลาดเป้า!', 'ทดสอบหน้าแพ้'), mom: () => momState.state, phase: () => phase, item: () => curProjType(), seq: () => seqIdx, st: () => ({ hits: streamHits, mess: messCount, wx: walkerState && Math.round(walkerState.x), wind: Math.round(currentWindX), e: Math.round(energyLeft), time: +time.toFixed(2) }) };
  }

  // Main loop
  if (PX) {
    try { initPixiScene(); } catch (e) { console.error('Pixi scene init failed', e); }
  }
  loadLevel(0);
  let lastTs = performance.now();
  // Fixed 60Hz physics step: identical throws on fast and slow devices
  const STEP = 1 / 60;
  let acc = 0;
  function loop(ts) {
    const dt = Math.min(0.25, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < 8) {
      update(STEP);
      acc -= STEP;
      n++;
    }
    if (n === 8) acc = 0;
    if (PX) renderPixi(dt); else render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
