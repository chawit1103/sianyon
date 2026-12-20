// Art loader for the "SianYon-Art" packs v1 + v2 (assets/Art; manifest merged by tools-build-manifest.py).
// - Reads window.ART_MANIFEST (js/art-manifest.js) — no fetch, works offline.
// - Loads images lazily and caches them; get(id) returns the image only once it is ready,
//   so every draw function can fall back to the old procedural drawing until then.
// - If the page is opened as file:// the browser taints canvases that use these images,
//   which would break WebGL textures. We detect that once and switch the art off (old look),
//   so the game never crashes. Serve the folder over http (start-game.command) to see the art.
const Art = (() => {
  const BASE = 'assets/Art/';
  const M = window.ART_MANIFEST || { sprites: {} };
  const cache = {}; // id -> { img, ok, done, promise }
  let enabled = !/[?&]art=0/.test(location.search);
  let taintChecked = false;
  const listeners = [];

  // ---------- name maps: game data → art ids ----------
  const SCENES = {
    bedroom: 'bedroom', living: 'living', balcony: 'balcony', yard: 'garden', kitchen: 'kitchen',
    bathroom: 'bath', market: 'market', office: 'office', mookata: 'grill',
    restroom: 'restroom', field: 'field', cliff: 'cliff', bus: 'bus',
  };
  // art pack v3 scenes use the same name in levels.js and in assets/Art/scenes
  for (const n of ['home-night', 'pub-restroom', 'street-night', 'train', 'plane', 'classroom', 'meeting', 'canteen',
    'library', 'lift-lobby', 'beach', 'temple', 'songkran', 'floating-market', 'molam', 'toilet-stalls', 'birthday',
    'carwash', 'rooftop', 'mothers-day',
    // art pack v4 (world 7 ghosts)
    'cemetery', 'abandoned-temple', 'haunted-field', 'canal-house', 'banana-grove',
    // art pack v5 (world 8 silent mission)
    'condo-lift', 'boardroom', 'yoga-studio', 'cinema', 'van', 'wedding-hall',
    // art pack v6 (world 9 city)
    'gas-station-back', 'pub-alley', 'construction-site', 'highway-shoulder', 'marathon-station', 'concert-backstage']) SCENES[n] = n;
  // boss night: the canal house with its deeper, mistier sky (mid + floor layers stay the same)
  SCENES['canal-house-deep'] = { far: 'canal-house-deep', base: 'canal-house' };
  const ITEMS = {
    shirt: 'items/shirt', sock: 'items/sock', broom: 'items/broom', paper: 'items/paper', plush: 'items/bear',
    banana: 'items/banana', egg: 'items/egg', towel: 'items/towel', coin: 'items/coin', pork: 'items/pork',
    pants: 'items/pants', undies: 'items/undies',
    loveletter: 'items/loveletter', pen: 'items/pen', tray: 'items/tray', book: 'items/book', keycard: 'items/keycard',
    coconut: 'items/coconut', satang: 'items/satang', waterballoon: 'items/waterballoon', banknote: 'items/banknote',
    garland: 'items/garland', tissue: 'items/tissue', cake: 'items/cake', sponge: 'items/sponge',
    wetshirt: 'items/wet-shirt', jasmine: 'items/jasmine-garland',
    orangepeel: 'items/orange-peel', lunchbox: 'items/lunchbox', key: 'items/key', talisman: 'items/talisman',
    bananabunch: 'items/banana-bunch', gas: 'fx/gas-puff1', bottlehalf: 'items/bottle-half', bottleempty: 'items/bottle-empty',
  };
  const GOALS = {
    basket: 'goals/basket', trashBin: 'goals/bin', broomBin: 'goals/bucket', toybox: 'goals/box',
    bowl: 'goals2/bowl', tray: 'goals2/tray', grill: 'goals2/grill', toilet: 'goals2/toilet', bucket: 'goals/bucket',
    urinal: 'goals2/urinal', bush: 'goals2/bush',
    lamppost: 'goals2/lamppost', trainToilet: 'goals2/train-toilet', planeToilet: 'goals2/plane-toilet',
    desk: 'goals/desk', penholder: 'goals/penholder', trayrack: 'goals/trayrack', bookcart: 'goals/bookcart',
    lift: 'goals/lift', beachbin: 'goals/beachbin', almsbowl: 'goals/almsbowl', boatbasket: 'goals/boatbasket',
    stage: 'goals/stage', stallgap: 'goals/stall-gap', roofbucket: 'goals/roofbucket', clothesline: 'goals/clothesline',
    momlap: 'goals/mom-lap',
    ghostbin: 'goals/ghost-bin', pinto: 'goals/pinto', haybasket: 'goals/hay-basket', window2: 'goals/window2',
    bananapit: 'goals2/banana-pit',
    draingrate: 'goals6/drain-grate', gutter: 'goals6/gutter', roadbush: 'goals6/roadside-bush', speakergap: 'goals6/speaker-gap',
    recyclebin: 'goals6/recycle-bin', handbin: 'goals6/handheld-bin',
  };
  // Goals that have a separate front-lip image (drawn over things sinking into them)
  const GOAL_FRONTS = {
    urinal: 'goals2/urinal-front', bush: 'goals2/bush-front', toilet: 'goals2/toilet-front',
    lamppost: 'goals2/lamppost-front', trainToilet: 'goals2/train-toilet-front', planeToilet: 'goals2/plane-toilet-front',
    desk: 'goals/desk-front', penholder: 'goals/penholder-front', trayrack: 'goals/trayrack-front', bookcart: 'goals/bookcart-front',
    lift: 'goals/lift-front', beachbin: 'goals/beachbin-front', almsbowl: 'goals/almsbowl-front', stage: 'goals/stage-front',
    stallgap: 'goals/stall-gap-front', clothesline: 'goals/clothesline-front', momlap: 'goals/mom-lap-front',
    ghostbin: 'goals/ghost-bin-front', pinto: 'goals/pinto-front', haybasket: 'goals/hay-basket-front',
    window2: 'goals/window2-front', bananapit: 'goals2/banana-pit-front',
    draingrate: 'goals6/drain-grate-front', gutter: 'goals6/gutter-front', roadbush: 'goals6/roadside-bush-front',
    speakergap: 'goals6/speaker-gap-front', recyclebin: 'goals6/recycle-bin-front', handbin: 'goals6/handheld-bin-front',
  };
  // Rim line relative to the level's target.y: v1 goals sit 10 units above it, the v2 goals on it
  const GOAL_RIM_DY = { urinal: 0, bush: 0 };
  // UI icons for the projectile chip (replace the emoji where an icon exists)
  const UI_ITEMS = { towel: 'ui/item-towel-wet', egg: 'ui/item-egg', paper: 'ui/item-paper', water: 'fx/pee-drop' };
  const FACES = {
    player: { deadpan: 'faces/player1', smug: 'faces/player2', shock: 'faces/player3', cool: 'faces/player4' },
    mom: { mom_strict: 'faces/mom1', mom_roller: 'faces/mom2', mom_glasses: 'faces/mom3', mom_boss: 'faces/mom4' },
    cat: { orange: 'faces/cat1', black: 'faces/cat2', calico: 'faces/cat3', grumpy: 'faces/cat4' },
    bird: { pigeon: 'faces/bird1', crow: 'faces/bird2', duck: 'faces/bird3', parrot: 'faces/bird4' },
    dad: { dad_mustache: 'adults/dad1', dad_bald: 'adults/dad2', dad_glasses: 'adults/dad3' },
    boss: { boss_slick: 'adults/boss1', boss_glasses: 'adults/boss2', boss_bald: 'adults/boss3' },
  };
  // Neck points (fraction of image from top-left) for headless bodies, measured from the art.
  const NECKS = {
    'mom/walk': [0.587, 0.03], 'mom/angry': [0.494, 0.17], 'mom/throw': [0.62, 0.19], 'mom/watch': [0.586, 0.2],
    'npc/sleep': [0.293, 0.23], 'npc/wake': [0.509, 0.185], 'npc/typing': [0.55, 0.035], 'npc/coffee': [0.449, 0.18],
    'npc/stand': [0.525, 0.17], 'npc/seller': [0.48, 0.02], 'npc/cheer': [0.474, 0.17],
    'pets/cat-body': [0.78, 0.36], 'pets/bird-body': [0.7, 0.03],
  };

  function sprite(id) { return M.sprites[id] || null; }
  // Neck point: the manifest value first, then the measured constants
  function neck(id) { const s = M.sprites[id]; return (s && s.neck) || NECKS[id] || null; }
  function path(id) {
    const s = M.sprites[id];
    if (s) return BASE + (s.runtime || s.file);
    return BASE + id + '.png';
  }

  function checkTaint(img) {
    if (taintChecked) return;
    taintChecked = true;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 2;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, 2, 2);
      g.getImageData(0, 0, 1, 1);
    } catch (e) {
      enabled = false;
      console.warn('[เซียนโยน] Art disabled: open the game through a local web server (file:// taints images). Using the built-in drawings.');
      listeners.forEach(fn => { try { fn('disabled'); } catch (_) {} });
    }
  }

  const retries = {};
  function load(id) {
    if (cache[id]) return cache[id].promise;
    const img = new Image();
    img.decoding = 'async';
    const rec = { img, ok: false, done: false };
    rec.promise = new Promise(res => {
      img.onload = () => {
        rec.ok = true; rec.done = true;
        checkTaint(img);
        listeners.forEach(fn => { try { fn(id); } catch (_) {} });
        res(true);
      };
      img.onerror = () => {
        rec.done = true; console.warn('[เซียนโยน] missing art', id); res(false);
        // a dropped request (bad network, a site mid-update) should not leave a part missing for good:
        // forget the failure so the next Art.get() asks again, a few times
        const tries = (retries[id] || 0) + 1;
        retries[id] = tries;
        if (tries < 4) setTimeout(() => { if (cache[id] === rec) delete cache[id]; }, 1500 * tries);
      };
    });
    img.src = path(id) + (retries[id] ? (path(id).includes('?') ? '&' : '?') + 'r=' + retries[id] : '');
    cache[id] = rec;
    return rec.promise;
  }

  // Non-blocking: returns the ready image or null (and starts loading it).
  function get(id) {
    if (!enabled || !id) return null;
    const r = cache[id];
    if (!r) { load(id); return null; }
    return r.ok ? r.img : null;
  }

  function loadMany(ids, onProgress) {
    let n = 0;
    const uniq = [...new Set(ids.filter(Boolean))];
    return Promise.all(uniq.map(id => load(id).then(ok => { n++; onProgress && onProgress(n, uniq.length); return ok; })));
  }

  // Assets every level needs (heroes, faces, items, goals, fx). Scenes load per level.
  function commonIds() {
    const ids = [];
    for (const p of ['idle', 'aim', 'throw', 'win', 'shock', 'hit', 'pee', 'strip-pull', 'strip-shirtless',
      'strip-underwear', 'strip-towel', 'walk1', 'walk2', 'walk3', 'walk4']) ids.push('hero/' + p);
    ids.push('fx/pee-drop', 'fx/pee-splash', 'goals2/toilet-full', ...Object.values(GOAL_FRONTS));
    ids.push('npc/buffalo-walk1', 'npc/buffalo-walk2', 'npc/buffalo-angry', 'npc/janitor-walk', 'npc/janitor-watch',
      'npc/janitor-angry', 'adults/janitor-face', 'adults/janitor-face-suspicious', 'adults/janitor-face-furious');
    for (let i = 1; i <= 4; i++) ids.push('mom/walk' + i, 'pets/cat-walk' + i, 'pets/bird-fly' + i);
    ids.push('obstacles/canopy-sag');
    for (const slot of Object.values(FACES)) ids.push(...Object.values(slot));
    ids.push(...Object.values(ITEMS), 'items/splat');
    for (const g of new Set(Object.values(GOALS))) ids.push(g + '-idle', g + '-rim', g + '-win');
    ids.push('adults/angry', 'adults/sweat', 'adults/shades', 'adults/frame', 'adults/seller1', 'adults/seller2');
    ids.push('mom/walk', 'mom/angry', 'mom/throw', 'mom/watch', 'mom/normal', 'mom/suspicious', 'mom/furious', 'mom/yell');
    ids.push('npc/sleep', 'npc/wake', 'npc/typing', 'npc/coffee', 'npc/stand', 'npc/seller', 'npc/cheer');
    ids.push('pets/idle', 'pets/crouch', 'pets/jump', 'pets/swipe', 'pets/up', 'pets/level', 'pets/down', 'pets/stunned',
      'pets/cat-body', 'pets/bird-body', 'pets/feathers', 'pets/poop');
    ids.push('obstacles/wardrobe', 'obstacles/fence', 'obstacles/counter', 'obstacles/crates', 'obstacles/table',
      'obstacles/stall', 'obstacles/stand', 'obstacles/steel', 'obstacles/canopy', 'obstacles/sag', 'obstacles/vacuum');
    for (const f of ['spark', 'dust1', 'dust2', 'dust3', 'dust4', 'dust5', 'splash', 'drop', 'smoke', 'leaf', 'scrap',
      'elastic', 'hand', 'token', 'slipper', 'fan', 'rotor', 'burst', 'wind']) ids.push('fx/' + f);
    ids.push('tint/spark', 'tint/confetti1', 'tint/confetti2', 'tint/confetti3', 'tint/confetti4');
    // art pack v3: poses and frames whose ids are built at run time
    for (const p of ['idle', 'pee', 'hiccup', 'win', 'fall']) ids.push('hero/drunk-' + p);
    ids.push('goals/lift-open', 'goals/lift-half', 'goals/lift-closed', 'goals2/urinal-ghost', ...Object.values(UI_ITEMS));
    return ids;
  }
  function sceneIds(scene) {
    const s = SCENES[scene];
    if (s && typeof s === 'object') return ['scenes/' + s.far + '-far', 'scenes/' + s.base + '-mid', 'scenes/' + s.base + '-floor'];
    return s ? ['scenes/' + s + '-far', 'scenes/' + s + '-mid', 'scenes/' + s + '-floor'] : [];
  }
  // Art a level needs beyond the shared set: its scene, and for world 8 (mode 'fart') the hero poses,
  // smell fx, UI and only the people / exhaust of that level (ids are built from the manifest names)
  const FART_COMMON = ['hero/fart-hold', 'hero/fart-release', 'hero/fart-fan', 'hero/fart-caught', 'hero/burp',
    'hero/sit-hold', 'hero/sit-release', 'hero/sit-fan', 'hero/sit-caught', 'hero/yoga-dog', 'hero/yoga-lie',
    'fx/gas-puff1', 'fx/gas-puff2', 'fx/gas-puff3', 'fx/gas-wisp', 'fx/burp-bubble', 'fx/stink-lines',
    'ui/cover-ding', 'ui/cover-laugh', 'ui/cover-whoosh', 'ui/cover-boom', 'ui/cover-music', 'ui/cover-cough', 'ui/cover-brass',
    'ui/pressure-frame', 'ui/pressure-fill', 'ui/suspect-eye', 'ui/btn-release', 'ui/btn-cough'];
  function levelIds(lv) {
    const ids = sceneIds(lv.scene);
    if (lv.city) { // world 9: the people / camera / cars of this level and the shared pieces
      const c = lv.city, want = [];
      if (c.cctv) want.push('npc6/cctv-');
      if (c.drone) want.push('npc6/drone-');
      if (c.guard) want.push('npc6/guard-');
      if (c.dog) want.push('npc6/dog-', 'fx/woof');
      if (c.cars) want.push('npc6/pickup-', 'npc6/family-van-', 'fx/water-spray');
      if (c.volunteer) want.push('npc6/volunteer-');
      if (c.runners) want.push('npc6/runner-');
      if (c.sign) want.push('obstacles6/no-pee-sign');
      if (c.bucket) want.push('obstacles6/cement-bucket', 'items/bottle-upright', 'ui/bottle-bonus');
      want.push('hero/sneak-look', 'hero/blinded', 'hero/caught-run', 'ui/cctv-warn', 'fx/camera-flash');
      for (const k of Object.keys(M.sprites)) if (want.some(w => k.startsWith(w))) ids.push(k);
      return ids;
    }
    if (lv.mode !== 'fart' || !lv.fart) return ids;
    ids.push(...FART_COMMON);
    const kinds = new Set(lv.fart.npcs.map(n => n.kind));
    for (const k of Object.keys(M.sprites)) {
      const m = /^npc5\/(.+)-[a-z0-9]+$/.exec(k);
      if (m && kinds.has(m[1])) ids.push(k);
    }
    const ex = M.exhausts && M.exhausts[lv.id];
    if (ex) for (const st of ex.states) ids.push(ex.id + '-' + st);
    return ids;
  }
  function sceneLayers(scene) {
    const ids = sceneIds(scene);
    if (!ids.length) return null;
    const imgs = ids.map(get);
    return imgs.every(Boolean) ? imgs : null;
  }

  // Draw an image with its anchor at (x, y), sized w × h, optional horizontal flip and rotation.
  function drawAt(ctx, img, x, y, w, h, ax = 0.5, ay = 1, flip = false, rot = 0) {
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(img, -w * ax, -h * ay, w, h);
    ctx.restore();
  }
  // Size of a sprite in game units (runtime 2x pixels / 2), or from the image itself
  function unitSize(id, img) {
    const s = M.sprites[id];
    if (s && s.pixels) return [s.pixels[0] / 2, s.pixels[1] / 2];
    return img ? [img.naturalWidth / 2, img.naturalHeight / 2] : [0, 0];
  }

  function url(id) { return path(id); }
  function onLoad(fn) { listeners.push(fn); }

  return {
    load, get, loadMany, sprite, neck, path, url, onLoad, drawAt, unitSize,
    commonIds, sceneIds, sceneLayers, levelIds, FART_COMMON,
    SCENES, ITEMS, GOALS, GOAL_FRONTS, GOAL_RIM_DY, UI_ITEMS, FACES, NECKS,
    enabled: () => enabled,
  };
})();
