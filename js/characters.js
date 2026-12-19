// Character Studio: Custom faces (preset or uploaded photo with crop, zoom, rotate & comic filters)
const CharacterStudio = (() => {
  const STORAGE_KEY = 'zian_yon_characters_v1';

  const PRESETS = {
    player: [
      { id: 'deadpan', label: 'ยิ้มกวน', icon: '😊', draw: 'deadpan' },
      { id: 'smug', label: 'ขี้เล่น', icon: '😏', draw: 'smug' },
      { id: 'shock', label: 'ตาโตฮา', icon: '😲', draw: 'shock' },
      { id: 'cool', label: 'เด็กแว่น', icon: '🤓', draw: 'cool' },
    ],
    mom: [
      { id: 'mom_strict', label: 'แม่ดุ', icon: '😠', draw: 'mom_strict' },
      { id: 'mom_roller', label: 'ม้วนผม', icon: '👩‍🦱', draw: 'mom_roller' },
      { id: 'mom_glasses', label: 'แม่แว่น', icon: '🧐', draw: 'mom_glasses' },
      { id: 'mom_boss', label: 'แม่ตัวตึง', icon: '😡', draw: 'mom_boss' },
    ],
    cat: [
      { id: 'orange', label: 'เจ้าส้ม', icon: '🐱', draw: 'orange' },
      { id: 'black', label: 'แมวดำ', icon: '🐈‍⬛', draw: 'black' },
      { id: 'calico', label: 'สามสี', icon: '😺', draw: 'calico' },
      { id: 'grumpy', label: 'แมวหน้าบึ้ง', icon: '😾', draw: 'grumpy' },
    ],
    bird: [
      { id: 'pigeon', label: 'พิราบ', icon: '🐦', draw: 'pigeon' },
      { id: 'crow', label: 'อีกา', icon: '🐦‍⬛', draw: 'crow' },
      { id: 'duck', label: 'เป็ดก๊าบ', icon: '🦆', draw: 'duck' },
      { id: 'parrot', label: 'นกแก้ว', icon: '🦜', draw: 'parrot' },
    ],
    dad: [
      { id: 'dad_mustache', label: 'พ่อหนวดเฟิ้ม', icon: '👨', draw: 'dad_mustache' },
      { id: 'dad_bald', label: 'พ่อหัวล้าน', icon: '👨‍🦲', draw: 'dad_bald' },
      { id: 'dad_glasses', label: 'พ่อแว่น', icon: '🤓', draw: 'dad_glasses' },
    ],
    boss: [
      { id: 'boss_slick', label: 'หัวหน้าผมเยิ้ม', icon: '🧑‍💼', draw: 'boss_slick' },
      { id: 'boss_glasses', label: 'หัวหน้าแว่นดุ', icon: '🧐', draw: 'boss_glasses' },
      { id: 'boss_bald', label: 'บอสหัวเงา', icon: '👴', draw: 'boss_bald' },
    ],
  };

  const DEFAULTS = {
    player: { name: 'เราเอง', mode: 'preset', preset: 'deadpan', style: 'photo', dataUrl: null },
    mom: { name: 'แม่', mode: 'preset', preset: 'mom_strict', style: 'photo', dataUrl: null },
    cat: { name: 'เจ้าส้ม', mode: 'preset', preset: 'orange', style: 'photo', dataUrl: null },
    bird: { name: 'นกป่วน', mode: 'preset', preset: 'pigeon', style: 'photo', dataUrl: null },
    dad: { name: 'พ่อ', mode: 'preset', preset: 'dad_mustache', style: 'photo', dataUrl: null },
    boss: { name: 'หัวหน้า', mode: 'preset', preset: 'boss_slick', style: 'photo', dataUrl: null },
  };

  let state = loadState();
  const imgCache = {}; // slot -> HTMLImageElement

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const merged = clone(DEFAULTS);
        for (const k of Object.keys(DEFAULTS)) {
          if (parsed[k]) merged[k] = { ...merged[k], ...parsed[k] };
        }
        return merged;
      }
    } catch (_) {}
    return clone(DEFAULTS);
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Storage might be full if huge image; silently keep in memory
    }
  }

  function warmCache(slot) {
    const c = state[slot];
    if (c && c.mode === 'photo' && c.dataUrl) {
      const im = new Image();
      im.src = c.dataUrl;
      imgCache[slot] = im;
    } else {
      delete imgCache[slot];
    }
  }

  for (const s of Object.keys(DEFAULTS)) warmCache(s);

  function get(slot) {
    return state[slot] || DEFAULTS[slot];
  }

  function set(slot, data) {
    state[slot] = { ...get(slot), ...data };
    warmCache(slot);
    saveState();
  }

  function resetSlot(slot) {
    state[slot] = clone(DEFAULTS[slot]);
    delete imgCache[slot];
    saveState();
  }

  // Draw comic preset head OR uploaded photo head at (0, 0) with radius r
  // Art face for a preset (+ mom's expression heads when she uses the default preset)
  function artFaceId(slot, presetId, emotion) {
    if (typeof Art === 'undefined' || !Art.enabled()) return null;
    if (slot === 'mom' && presetId === 'mom_strict') {
      if (emotion === 'angry') return 'mom/furious';
      if (emotion === 'yell') return 'mom/yell';
      if (emotion === 'watch') return 'mom/suspicious';
    }
    return (Art.FACES[slot] || {})[presetId] || null;
  }
  function artFace(slot, presetId, emotion) {
    const id = artFaceId(slot, presetId, emotion);
    let im = id ? Art.get(id) : null;
    if (!im && id && id.startsWith('mom/')) im = Art.get((Art.FACES.mom || {})[presetId]);
    return im;
  }

  function drawHead(ctx, slot, r, emotion = 'normal') {
    const cfg = get(slot);
    ctx.save();
    const hasArt = typeof Art !== 'undefined' && Art.enabled();

    if (cfg.mode === 'photo' && imgCache[slot] && imgCache[slot].complete && imgCache[slot].naturalWidth > 0) {
      const frame = hasArt ? Art.get('adults/frame') : null;
      if (frame) ctx.drawImage(frame, -r * 1.14, -r * 1.14, r * 2.28, r * 2.28);
      // Sticker outline shadow + white backing
      ctx.beginPath();
      ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = Math.max(3, r * 0.14);
      ctx.strokeStyle = '#1b1d24';
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(imgCache[slot], -r, -r, r * 2, r * 2);
      ctx.restore();

      // Add subtle comic border on inner edge
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#1b1d24';
      ctx.stroke();
    } else {
      const im = artFace(slot, cfg.preset, emotion);
      if (im) {
        // art faces are round stickers with their own white border; mom expression heads are wider
        const wide = im.naturalWidth / im.naturalHeight;
        const h = r * 2.15;
        ctx.drawImage(im, -h * wide / 2, -h / 2, h * wide, h);
      } else {
        drawPresetFace(ctx, slot, cfg.preset, r, emotion === 'watch' || emotion === 'yell' ? 'angry' : emotion);
      }
    }

    // Reactive emotion overlays (work on BOTH uploaded photos and presets!)
    if (!(slot === 'mom' && cfg.mode !== 'photo' && cfg.preset === 'mom_strict' && hasArt && (emotion === 'angry' || emotion === 'yell'))) {
      drawEmotionOverlay(ctx, r, emotion === 'yell' ? 'angry' : emotion);
    }
    ctx.restore();
  }

  function drawPresetFace(ctx, slot, presetId, r, emotion) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Subtle soft drop shadow behind sticker face
    ctx.save();
    ctx.fillStyle = 'rgba(27,29,36,0.14)';
    ctx.beginPath();
    ctx.arc(0, r * 0.08, r * 1.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const drawBlush = (lx, ly, rx, ry, br = r * 0.16, alpha = 0.45) => {
      ctx.save();
      ctx.fillStyle = `rgba(251, 113, 133, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(lx, ly, br * 1.25, br * 0.72, 0, 0, Math.PI * 2);
      ctx.ellipse(rx, ry, br * 1.25, br * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawGloss = (x = -r * 0.32, y = -r * 0.46, gw = r * 0.34, gh = r * 0.16) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.42);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(0, 0, gw, gh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    if (slot === 'cat') {
      const coatMap = {
        orange: { main: '#fb923c', light: '#fed7aa', dark: '#ea580c', inner: '#fda4af' },
        black: { main: '#334155', light: '#64748b', dark: '#1e293b', inner: '#f472b6' },
        calico: { main: '#fef3c7', light: '#ffffff', dark: '#fde68a', inner: '#fda4af' },
        grumpy: { main: '#cbd5e1', light: '#f1f5f9', dark: '#94a3b8', inner: '#fda4af' },
      };
      const pal = coatMap[presetId] || coatMap.orange;
      const strokeW = Math.max(2.5, r * 0.12);

      // Cute rounded ears with pink inner ear
      for (const side of [-1, 1]) {
        ctx.fillStyle = pal.main;
        ctx.strokeStyle = '#1b1d24';
        ctx.lineWidth = strokeW;
        ctx.beginPath();
        ctx.moveTo(side * r * 0.82, -r * 0.25);
        ctx.quadraticCurveTo(side * r * 0.96, -r * 1.18, side * r * 0.2, -r * 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = pal.inner;
        ctx.beginPath();
        ctx.moveTo(side * r * 0.66, -r * 0.36);
        ctx.quadraticCurveTo(side * r * 0.76, -r * 0.92, side * r * 0.32, -r * 0.68);
        ctx.closePath();
        ctx.fill();
      }

      // Dimensional head gradient
      const hg = ctx.createRadialGradient(-r * 0.28, -r * 0.32, r * 0.12, 0, 0, r * 1.05);
      hg.addColorStop(0, pal.light);
      hg.addColorStop(0.65, pal.main);
      hg.addColorStop(1, pal.dark);
      ctx.beginPath();
      ctx.ellipse(0, r * 0.02, r * 1.04, r * 0.94, 0, 0, Math.PI * 2);
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = strokeW;
      ctx.stroke();

      // Calico patch or cute forehead stripes
      if (presetId === 'calico') {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(-r * 0.44, -r * 0.28, r * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.arc(r * 0.48, -r * 0.34, r * 0.26, 0, Math.PI * 2);
        ctx.fill();
      } else if (presetId === 'orange') {
        ctx.strokeStyle = '#c2410c';
        ctx.lineWidth = Math.max(2, r * 0.09);
        for (const ox of [-r * 0.22, 0, r * 0.22]) {
          ctx.beginPath();
          ctx.moveTo(ox, -r * 0.85);
          ctx.lineTo(ox, -r * 0.56);
          ctx.stroke();
        }
      }

      drawGloss(-r * 0.35, -r * 0.48, r * 0.28, r * 0.12);
      drawBlush(-r * 0.56, r * 0.14, r * 0.56, r * 0.14, r * 0.15, 0.55);

      // Shiny cute eyes with catchlights
      const eyeColor = presetId === 'black' ? '#fde047' : '#1b1d24';
      for (const side of [-1, 1]) {
        ctx.fillStyle = eyeColor;
        ctx.beginPath();
        ctx.arc(side * r * 0.33, -r * 0.12, r * 0.16, 0, Math.PI * 2);
        ctx.fill();
        // Catchlight sparkle
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(side * r * 0.33 - r * 0.05, -r * 0.18, r * 0.06, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(side * r * 0.33 + r * 0.05, -r * 0.07, r * 0.028, 0, Math.PI * 2);
        ctx.fill();
      }

      if (presetId === 'grumpy') {
        ctx.strokeStyle = '#1b1d24';
        ctx.lineWidth = Math.max(2.5, r * 0.11);
        ctx.beginPath();
        ctx.moveTo(-r * 0.54, -r * 0.36);
        ctx.lineTo(-r * 0.12, -r * 0.22);
        ctx.moveTo(r * 0.54, -r * 0.36);
        ctx.lineTo(r * 0.12, -r * 0.22);
        ctx.stroke();
      }

      // Cute pink nose & happy :3 smile
      ctx.fillStyle = '#fb7185';
      ctx.beginPath();
      ctx.ellipse(0, r * 0.1, r * 0.12, r * 0.085, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = presetId === 'black' ? '#f8fafc' : '#1b1d24';
      ctx.lineWidth = Math.max(2, r * 0.085);
      ctx.beginPath();
      if (emotion === 'shock') {
        ctx.arc(0, r * 0.34, r * 0.14, 0, Math.PI * 2);
        ctx.fillStyle = '#fb7185';
        ctx.fill();
      } else {
        ctx.moveTo(-r * 0.24, r * 0.23);
        ctx.quadraticCurveTo(-r * 0.12, r * 0.42, 0, r * 0.22);
        ctx.quadraticCurveTo(r * 0.12, r * 0.42, r * 0.24, r * 0.23);
      }
      ctx.stroke();

      // Whiskers
      ctx.strokeStyle = presetId === 'black' ? '#e2e8f0' : '#1b1d24';
      ctx.lineWidth = 1.8;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * r * 0.5, r * 0.16);
        ctx.lineTo(side * r * 1.12, r * 0.02);
        ctx.moveTo(side * r * 0.5, r * 0.3);
        ctx.lineTo(side * r * 1.12, r * 0.34);
        ctx.stroke();
      }
      return;
    }

    if (slot === 'bird') {
      const birdPal = {
        pigeon: { main: '#94a3b8', light: '#cbd5e1', dark: '#64748b' },
        crow: { main: '#334155', light: '#64748b', dark: '#0f172a' },
        duck: { main: '#facc15', light: '#fef08a', dark: '#eab308' },
        parrot: { main: '#22c55e', light: '#86efac', dark: '#15803d' },
      };
      const pal = birdPal[presetId] || birdPal.pigeon;
      const strokeW = Math.max(2.5, r * 0.13);

      // Cute top tuft feathers
      ctx.fillStyle = presetId === 'parrot' ? '#ef4444' : pal.light;
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = strokeW * 0.85;
      ctx.beginPath();
      ctx.ellipse(-r * 0.12, -r * 0.98, r * 0.16, r * 0.28, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(r * 0.14, -r * 0.94, r * 0.13, r * 0.22, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Head gradient
      const bg = ctx.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.1, 0, 0, r * 1.05);
      bg.addColorStop(0, pal.light);
      bg.addColorStop(0.65, pal.main);
      bg.addColorStop(1, pal.dark);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = '#1b1d24';
      ctx.stroke();

      drawGloss(-r * 0.3, -r * 0.45, r * 0.3, r * 0.13);
      drawBlush(r * 0.08, r * 0.26, r * 0.54, r * 0.22, r * 0.12, 0.5);

      // Cute smiling Beak with shine
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.moveTo(r * 0.62, -r * 0.14);
      ctx.quadraticCurveTo(r * 1.44, r * 0.02, r * 0.62, r * 0.34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Smile seam on beak
      ctx.strokeStyle = '#9a3412';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(r * 0.66, r * 0.12);
      ctx.quadraticCurveTo(r * 0.92, r * 0.2, r * 1.1, r * 0.08);
      ctx.stroke();

      // Big glossy cute eye
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.beginPath();
      ctx.arc(r * 0.26, -r * 0.18, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1b1d24';
      ctx.beginPath();
      ctx.arc(r * 0.35, -r * 0.16, r * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(r * 0.3, -r * 0.23, r * 0.06, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Human cute dimensional head (player / mom)
    const skinG = ctx.createRadialGradient(-r * 0.28, -r * 0.32, r * 0.12, 0, 0, r * 1.06);
    if (emotion === 'angry') {
      skinG.addColorStop(0, '#ffe4e6');
      skinG.addColorStop(0.7, '#fecaca');
      skinG.addColorStop(1, '#fca5a5');
    } else {
      skinG.addColorStop(0, '#ffffff');
      skinG.addColorStop(0.72, '#fff7ed');
      skinG.addColorStop(1, '#fed7aa');
    }
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = skinG;
    ctx.fill();
    ctx.lineWidth = Math.max(3, r * 0.13);
    ctx.strokeStyle = '#1b1d24';
    ctx.stroke();

    drawGloss(-r * 0.36, -r * 0.44, r * 0.28, r * 0.13);

    if (slot === 'dad' || slot === 'boss') {
      const isBald = presetId === 'dad_bald' || presetId === 'boss_bald';
      const sw = Math.max(3, r * 0.13);
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = sw;
      if (!isBald) {
        ctx.fillStyle = slot === 'boss' ? '#111827' : '#3f2a1d';
        ctx.beginPath();
        if (slot === 'boss') {
          // Slick side-part
          ctx.arc(0, -r * 0.1, r * 1.02, Math.PI * 1.05, Math.PI * 1.95);
          ctx.quadraticCurveTo(r * 0.2, -r * 0.55, -r * 0.98, -r * 0.3);
        } else {
          ctx.arc(0, -r * 0.18, r * 1.0, Math.PI * 1.1, Math.PI * 1.9);
        }
        ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(2, r * 0.08);
        ctx.beginPath(); ctx.arc(0, -r * 0.2, r * 0.75, Math.PI * 1.3, Math.PI * 1.6); ctx.stroke();
      } else {
        // Shiny dome + side tufts
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath(); ctx.ellipse(-r * 0.1, -r * 0.72, r * 0.3, r * 0.1, -0.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#6b7280';
        ctx.beginPath(); ctx.ellipse(-r * 0.92, -r * 0.05, r * 0.16, r * 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(r * 0.92, -r * 0.05, r * 0.16, r * 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = Math.max(2.5, r * 0.1);
      drawBlush(-r * 0.5, r * 0.2, r * 0.5, r * 0.2, r * 0.13, 0.4);
      // Eyes: closed arcs when sleeping, angry slants, else dots
      if (emotion === 'sleep') {
        ctx.beginPath();
        ctx.arc(-r * 0.34, -r * 0.08, r * 0.15, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.moveTo(r * 0.49, -r * 0.08);
        ctx.arc(r * 0.34, -r * 0.08, r * 0.15, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#1b1d24';
        ctx.beginPath();
        ctx.arc(-r * 0.34, -r * 0.06, r * 0.11, 0, Math.PI * 2);
        ctx.arc(r * 0.34, -r * 0.06, r * 0.11, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        if (emotion === 'angry') {
          ctx.moveTo(-r * 0.58, -r * 0.42); ctx.lineTo(-r * 0.14, -r * 0.24);
          ctx.moveTo(r * 0.58, -r * 0.42); ctx.lineTo(r * 0.14, -r * 0.24);
        } else {
          ctx.moveTo(-r * 0.55, -r * 0.3); ctx.lineTo(-r * 0.15, -r * 0.32);
          ctx.moveTo(r * 0.55, -r * 0.3); ctx.lineTo(r * 0.15, -r * 0.32);
        }
        ctx.lineWidth = Math.max(3, r * 0.13);
        ctx.stroke();
        ctx.lineWidth = Math.max(2.5, r * 0.1);
      }
      if (presetId === 'dad_glasses' || presetId === 'boss_glasses') {
        ctx.fillStyle = 'rgba(224,242,254,0.35)';
        ctx.beginPath();
        ctx.roundRect(-r * 0.62, -r * 0.24, r * 0.5, r * 0.36, 6);
        ctx.roundRect(r * 0.12, -r * 0.24, r * 0.5, r * 0.36, 6);
        ctx.fill(); ctx.stroke();
      }
      // Mustache for dads
      if (slot === 'dad' && presetId !== 'dad_glasses') {
        ctx.fillStyle = '#3f2a1d';
        ctx.beginPath();
        ctx.ellipse(-r * 0.2, r * 0.26, r * 0.24, r * 0.1, 0.25, 0, Math.PI * 2);
        ctx.ellipse(r * 0.2, r * 0.26, r * 0.24, r * 0.1, -0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      // Mouth
      ctx.beginPath();
      if (emotion === 'angry') {
        ctx.ellipse(0, r * 0.5, r * 0.26, r * 0.18, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#e11d48'; ctx.fill(); ctx.stroke();
      } else if (emotion === 'sleep') {
        ctx.ellipse(0, r * 0.5, r * 0.1, r * 0.12, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#7f1d1d'; ctx.fill(); ctx.stroke();
      } else {
        ctx.moveTo(-r * 0.22, r * 0.48);
        ctx.quadraticCurveTo(0, slot === 'boss' ? r * 0.5 : r * 0.62, r * 0.22, r * 0.48);
        ctx.stroke();
      }
      return;
    }

    if (slot === 'mom') {
      // Hair with warm highlight
      ctx.fillStyle = '#4a3222';
      ctx.beginPath();
      ctx.arc(0, -r * 0.22, r * 1.02, Math.PI * 1.04, Math.PI * 1.96);
      ctx.fill();
      ctx.stroke();
      // Hair shine arc
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.beginPath();
      ctx.arc(0, -r * 0.22, r * 0.78, Math.PI * 1.25, Math.PI * 1.65);
      ctx.stroke();
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = Math.max(3, r * 0.13);

      if (presetId === 'mom_roller') {
        for (const [ox, col] of [[-r * 0.52, '#f472b6'], [0, '#fb7185'], [r * 0.52, '#f472b6']]) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(ox, -r * 0.92, r * 0.28, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.beginPath();
          ctx.arc(ox - r * 0.08, -r * 1.0, r * 0.08, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = '#4a3222';
        ctx.beginPath();
        ctx.arc(r * 0.65, -r * 0.85, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      drawBlush(-r * 0.54, r * 0.2, r * 0.46, r * 0.2, r * 0.16, emotion === 'angry' ? 0.7 : 0.48);

      // Cute expressive eyes
      for (const ex of [-r * 0.34, r * 0.25]) {
        ctx.fillStyle = '#1b1d24';
        ctx.beginPath();
        ctx.arc(ex, -r * 0.05, r * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(ex - r * 0.04, -r * 0.1, r * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.lineWidth = Math.max(2.5, r * 0.1);
      ctx.beginPath();
      if (emotion === 'angry') {
        ctx.moveTo(-r * 0.58, -r * 0.38);
        ctx.lineTo(-r * 0.14, -r * 0.18);
        ctx.moveTo(r * 0.5, -r * 0.38);
        ctx.lineTo(r * 0.06, -r * 0.18);
      } else {
        ctx.moveTo(-r * 0.55, -r * 0.26);
        ctx.quadraticCurveTo(-r * 0.34, -r * 0.38, -r * 0.14, -r * 0.24);
        ctx.moveTo(r * 0.48, -r * 0.26);
        ctx.quadraticCurveTo(r * 0.26, -r * 0.38, r * 0.06, -r * 0.24);
      }
      ctx.stroke();

      if (presetId === 'mom_glasses') {
        ctx.lineWidth = 2.5;
        ctx.fillStyle = 'rgba(224,242,254,0.35)';
        ctx.beginPath();
        ctx.roundRect(-r * 0.6, -r * 0.25, r * 0.48, r * 0.36, 6);
        ctx.roundRect(r * 0.02, -r * 0.25, r * 0.48, r * 0.36, 6);
        ctx.fill();
        ctx.stroke();
      }

      // Funny expressive mouth (cute sly smile normally, hilarious big scold when angry!)
      ctx.beginPath();
      if (emotion === 'angry') {
        ctx.ellipse(-r * 0.04, r * 0.42, r * 0.32, r * 0.24, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#e11d48';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillRect(-r * 0.22, r * 0.24, r * 0.36, r * 0.09);
      } else {
        ctx.moveTo(-r * 0.28, r * 0.34);
        ctx.quadraticCurveTo(-r * 0.02, r * 0.58, r * 0.24, r * 0.32);
        ctx.stroke();
      }
      return;
    }

    // Player cute funny smiling face!
    drawBlush(-r * 0.05, r * 0.16, r * 0.72, r * 0.18, r * 0.15, 0.52);

    const eyeR = presetId === 'shock' || emotion === 'shock' ? r * 0.17 : r * 0.135;
    for (const [ex, ey] of [[r * 0.16, -r * 0.16], [r * 0.56, -r * 0.12]]) {
      ctx.fillStyle = '#1b1d24';
      ctx.beginPath();
      ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
      ctx.fill();
      // Sparkly catchlights for cuteness!
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex - eyeR * 0.3, ey - eyeR * 0.32, eyeR * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + eyeR * 0.28, ey + eyeR * 0.22, eyeR * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cute raised eyebrows
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = Math.max(2, r * 0.085);
    ctx.beginPath();
    if (presetId === 'smug') {
      ctx.moveTo(r * 0.0, -r * 0.38);
      ctx.quadraticCurveTo(r * 0.18, -r * 0.48, r * 0.32, -r * 0.34);
      ctx.moveTo(r * 0.44, -r * 0.32);
      ctx.lineTo(r * 0.7, -r * 0.36);
    } else if (emotion === 'shock') {
      ctx.moveTo(r * 0.02, -r * 0.44);
      ctx.quadraticCurveTo(r * 0.16, -r * 0.56, r * 0.3, -r * 0.44);
      ctx.moveTo(r * 0.42, -r * 0.4);
      ctx.quadraticCurveTo(r * 0.56, -r * 0.52, r * 0.7, -r * 0.4);
    } else {
      ctx.moveTo(r * 0.02, -r * 0.36);
      ctx.quadraticCurveTo(r * 0.16, -r * 0.46, r * 0.3, -r * 0.36);
      ctx.moveTo(r * 0.42, -r * 0.32);
      ctx.quadraticCurveTo(r * 0.56, -r * 0.42, r * 0.7, -r * 0.32);
    }
    ctx.stroke();

    if (presetId === 'cool') {
      ctx.lineWidth = 2.6;
      ctx.fillStyle = 'rgba(186,230,253,0.35)';
      ctx.strokeStyle = '#1b1d24';
      ctx.beginPath();
      ctx.arc(r * 0.16, -r * 0.16, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.57, -r * 0.12, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.41, -r * 0.14);
      ctx.lineTo(r * 0.33, -r * 0.14);
      ctx.stroke();
    }

    // Big cheerful, funny smiles!
    ctx.strokeStyle = '#1b1d24';
    ctx.lineWidth = Math.max(2.5, r * 0.1);
    ctx.beginPath();
    if (emotion === 'shock') {
      ctx.ellipse(r * 0.34, r * 0.34, r * 0.17, r * 0.21, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#fb7185';
      ctx.fill();
      ctx.stroke();
    } else if (emotion === 'win') {
      // Joyful laughing grin!
      ctx.moveTo(r * 0.02, r * 0.22);
      ctx.quadraticCurveTo(r * 0.36, r * 0.74, r * 0.7, r * 0.2);
      ctx.closePath();
      ctx.fillStyle = '#e11d48';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillRect(r * 0.12, r * 0.22, r * 0.48, r * 0.11);
    } else if (presetId === 'smug') {
      ctx.moveTo(r * 0.04, r * 0.28);
      ctx.quadraticCurveTo(r * 0.36, r * 0.54, r * 0.68, r * 0.16);
      ctx.stroke();
    } else {
      // Warm friendly goofy smile!
      ctx.moveTo(r * 0.06, r * 0.26);
      ctx.quadraticCurveTo(r * 0.35, r * 0.58, r * 0.65, r * 0.22);
      ctx.stroke();
    }
  }

  function drawEmotionOverlay(ctx, r, emotion) {
    if (typeof Art !== 'undefined' && Art.enabled()) {
      const id = emotion === 'angry' ? 'adults/angry' : emotion === 'shock' ? 'adults/sweat' : emotion === 'win' ? 'adults/shades' : null;
      const im = id ? Art.get(id) : null;
      if (im) {
        if (emotion === 'angry') ctx.drawImage(im, r * 0.35, -r * 1.15, r * 0.8, r * 0.76);
        else if (emotion === 'shock') ctx.drawImage(im, -r * 1.2, -r * 1.0, r * 0.6, r * 0.71);
        else ctx.drawImage(im, -r * 0.9, -r * 0.42, r * 1.8, r * 0.65);
        return;
      }
    }
    if (emotion === 'angry') {
      // Comic anger vein mark
      ctx.save();
      ctx.translate(r * 0.72, -r * 0.72);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 4;
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(4, 4);
        ctx.quadraticCurveTo(10, 4, 10, 10);
        ctx.stroke();
      }
      ctx.restore();
    } else if (emotion === 'shock') {
      // Sweat drop
      ctx.save();
      ctx.translate(-r * 0.85, -r * 0.55);
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#1b1d24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.quadraticCurveTo(8, 2, 0, 10);
      ctx.quadraticCurveTo(-8, 2, 0, -10);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (emotion === 'win') {
      // Thug-life sunglasses!
      ctx.save();
      ctx.fillStyle = '#111827';
      ctx.fillRect(-r * 0.65, -r * 0.32, r * 0.58, r * 0.28);
      ctx.fillRect(r * 0.07, -r * 0.32, r * 0.58, r * 0.28);
      ctx.fillRect(-r * 0.08, -r * 0.25, r * 0.16, r * 0.08);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(-r * 0.56, -r * 0.28, r * 0.12, r * 0.2);
      ctx.fillRect(r * 0.16, -r * 0.28, r * 0.12, r * 0.2);
      ctx.restore();
    }
  }

  // ---- Interactive Crop Studio UI Controller ----
  function initStudioUI(onSaved) {
    const modal = document.getElementById('characterModal');
    const cropCanvas = document.getElementById('cropCanvas');
    const cctx = cropCanvas.getContext('2d');
    const zoomInput = document.getElementById('cropZoom');
    const rotateInput = document.getElementById('cropRotate');
    const uploadInput = document.getElementById('photoUpload');
    const nameInput = document.getElementById('charNameInput');
    const presetGrid = document.getElementById('presetGrid');
    const cropTip = document.getElementById('cropTip');

    let activeSlot = 'player';
    let draft = null;
    let sourceImg = null;
    let panX = 0, panY = 0, zoom = 1, rotDeg = 0;
    let dragging = false, lastX = 0, lastY = 0;

    function open(slot = 'player') {
      activeSlot = slot;
      loadDraft();
      modal.classList.remove('hidden');
    }

    function loadDraft() {
      draft = clone(get(activeSlot));
      nameInput.value = draft.name;
      zoom = 1;
      rotDeg = 0;
      panX = 0;
      panY = 0;
      zoomInput.value = 1;
      rotateInput.value = 0;

      if (draft.mode === 'photo' && draft.dataUrl) {
        const im = new Image();
        im.onload = () => { sourceImg = im; renderCrop(); };
        im.src = draft.dataUrl;
      } else {
        sourceImg = null;
      }

      document.querySelectorAll('.slot-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.slot === activeSlot);
      });
      document.querySelectorAll('.style-pill').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.style === draft.style);
      });
      renderPresets();
      renderCrop();
    }

    function renderPresets() {
      presetGrid.innerHTML = '';
      PRESETS[activeSlot].forEach(p => {
        const btn = document.createElement('button');
        btn.className = 'preset-btn' + (draft.mode === 'preset' && draft.preset === p.id ? ' active' : '');
        const fid = typeof Art !== 'undefined' && Art.enabled() ? (Art.FACES[activeSlot] || {})[p.id] : null;
        btn.innerHTML = fid
          ? `<img class="preset-img" src="${Art.url(fid)}" alt=""><div>${p.label}</div>`
          : `<span>${p.icon}</span><div>${p.label}</div>`;
        btn.onclick = () => {
          SoundFX.click();
          draft.mode = 'preset';
          draft.preset = p.id;
          sourceImg = null;
          renderPresets();
          renderCrop();
        };
        presetGrid.appendChild(btn);
      });
    }

    function applyFilterToImageData(ctx, w, h, style) {
      if (style === 'photo') return;
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (style === 'toon') {
          // Bold posterized comic colors
          d[i] = Math.round(r / 52) * 52;
          d[i + 1] = Math.round(g / 52) * 52;
          d[i + 2] = Math.round(b / 52) * 52;
        } else if (style === 'sketch') {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const v = lum > 135 ? 248 : lum > 85 ? 160 : 28;
          d[i] = d[i + 1] = d[i + 2] = v;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    function drawSourceToContext(targetCtx, size, withMask = true) {
      targetCtx.clearRect(0, 0, size, size);
      targetCtx.save();
      if (withMask) {
        targetCtx.beginPath();
        targetCtx.arc(size / 2, size / 2, size * 0.44, 0, Math.PI * 2);
        targetCtx.clip();
      }
      if (sourceImg) {
        targetCtx.save();
        targetCtx.translate(size / 2 + panX * (size / 240), size / 2 + panY * (size / 240));
        targetCtx.rotate((rotDeg * Math.PI) / 180);
        const baseScale = Math.max(size / sourceImg.naturalWidth, size / sourceImg.naturalHeight);
        const sc = baseScale * zoom;
        targetCtx.drawImage(
          sourceImg,
          (-sourceImg.naturalWidth * sc) / 2,
          (-sourceImg.naturalHeight * sc) / 2,
          sourceImg.naturalWidth * sc,
          sourceImg.naturalHeight * sc
        );
        targetCtx.restore();
        applyFilterToImageData(targetCtx, size, size, draft.style);
      } else {
        targetCtx.fillStyle = '#fffdf5';
        targetCtx.fillRect(0, 0, size, size);
        targetCtx.translate(size / 2, size / 2);
        const im = artFace(activeSlot, draft.preset, 'normal');
        if (im) {
          const h = size * 0.34 * 2.15, wide = im.naturalWidth / im.naturalHeight;
          targetCtx.drawImage(im, -h * wide / 2, -h / 2, h * wide, h);
        } else {
          drawPresetFace(targetCtx, activeSlot, draft.preset, size * 0.34, 'normal');
        }
      }
      targetCtx.restore();
    }

    function renderCrop() {
      const size = cropCanvas.width;
      cctx.clearRect(0, 0, size, size);
      cctx.fillStyle = '#e2e8f0';
      cctx.fillRect(0, 0, size, size);

      drawSourceToContext(cctx, size, false);

      // Circular crop guide overlay
      cctx.save();
      cctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      cctx.beginPath();
      cctx.rect(0, 0, size, size);
      cctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2, true);
      cctx.fill();

      cctx.beginPath();
      cctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
      cctx.lineWidth = 4;
      cctx.strokeStyle = '#1b1d24';
      cctx.stroke();
      cctx.restore();

      cropTip.textContent = sourceImg
        ? 'ลากรูปเพื่อจัดตำแหน่งหน้า • กดบันทึกได้เลย!'
        : 'อัปโหลดรูปจริง หรือเลือกการ์ตูนด้านขวา';
    }

    function exportCroppedDataUrl() {
      const out = document.createElement('canvas');
      out.width = 160;
      out.height = 160;
      const octx = out.getContext('2d');
      drawSourceToContext(octx, 160, false);
      return out.toDataURL('image/jpeg', 0.86);
    }

    // Crop canvas drag
    cropCanvas.addEventListener('pointerdown', (e) => {
      if (!sourceImg) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      cropCanvas.setPointerCapture(e.pointerId);
    });
    cropCanvas.addEventListener('pointermove', (e) => {
      if (!dragging || !sourceImg) return;
      panX += e.clientX - lastX;
      panY += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      renderCrop();
    });
    cropCanvas.addEventListener('pointerup', () => { dragging = false; });

    zoomInput.addEventListener('input', () => {
      zoom = parseFloat(zoomInput.value);
      renderCrop();
    });
    rotateInput.addEventListener('input', () => {
      rotDeg = parseFloat(rotateInput.value);
      renderCrop();
    });

    uploadInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const im = new Image();
        im.onload = () => {
          sourceImg = im;
          draft.mode = 'photo';
          panX = 0; panY = 0; zoom = 1; rotDeg = 0;
          zoomInput.value = 1; rotateInput.value = 0;
          renderPresets();
          renderCrop();
        };
        im.src = reader.result;
      };
      reader.readAsDataURL(file);
      uploadInput.value = '';
    });

    document.getElementById('btnUsePreset').addEventListener('click', () => {
      SoundFX.click();
      draft.mode = 'preset';
      sourceImg = null;
      renderPresets();
      renderCrop();
    });

    document.querySelectorAll('.slot-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        SoundFX.click();
        activeSlot = btn.dataset.slot;
        loadDraft();
      });
    });

    document.querySelectorAll('.style-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        SoundFX.click();
        draft.style = btn.dataset.style;
        document.querySelectorAll('.style-pill').forEach(b => b.classList.toggle('active', b === btn));
        renderCrop();
      });
    });

    document.getElementById('btnResetChar').addEventListener('click', () => {
      SoundFX.click();
      resetSlot(activeSlot);
      loadDraft();
      if (onSaved) onSaved();
    });

    document.getElementById('btnSaveChar').addEventListener('click', () => {
      SoundFX.coin();
      draft.name = (nameInput.value || '').trim() || DEFAULTS[activeSlot].name;
      if (draft.mode === 'photo' && sourceImg) {
        draft.dataUrl = exportCroppedDataUrl();
      } else {
        draft.dataUrl = null;
      }
      set(activeSlot, draft);
      modal.classList.add('hidden');
      if (onSaved) onSaved();
    });

    return { open };
  }

  return { get, set, resetSlot, drawHead, initStudioUI };
})();
