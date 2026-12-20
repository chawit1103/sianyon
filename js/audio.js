// Procedural Web Audio: funny SFX + light looping background music (zero external assets, no licensing issues)
const SoundFX = (() => {
  const SETTINGS_KEY = 'zian_yon_audio_v1';
  let ctx = null;
  let master = null, sfxBus = null, musicBus = null, musicDuck = null;
  let settings = { sfx: true, music: true };
  try { settings = { ...settings, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch (_) {}

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
  }

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      // Gentle limiter so stacked effects never clip
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 6;
      master.connect(comp);
      comp.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = settings.sfx ? 1 : 0;
      sfxBus.connect(master);
      musicDuck = ctx.createGain();
      musicDuck.gain.value = 1;
      musicBus = ctx.createGain();
      musicBus.gain.value = settings.music ? 0.55 : 0;
      musicBus.connect(musicDuck);
      musicDuck.connect(master);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  // ---------- Low-level voices ----------
  function tone(freqStart, freqEnd, duration, type = 'sine', volume = 0.14, delay = 0, bus = null) {
    const c = ensureCtx();
    if (!c) return;
    if (!bus && !settings.sfx) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t0);
    if (freqEnd !== freqStart) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(bus || sfxBus);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  let noiseBuf = null;
  function getNoise(c) {
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate * 1.5, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  function noise(duration, filterFreq = 800, volume = 0.08, delay = 0, type = 'bandpass', bus = null, q = 1.5, freqEnd = null) {
    const c = ensureCtx();
    if (!c) return;
    if (!bus && !settings.sfx) return;
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = getNoise(c);
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(filterFreq, t0);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(freqEnd, t0 + duration);
    filter.Q.setValueAtTime(q, t0);
    const gain = c.createGain();
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(bus || sfxBus);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + duration + 0.05);
  }

  // ---------- Music engine ----------
  // Note helpers: semitone offsets from A4 (440Hz)
  const NOTE = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
  function hz(name, octave) {
    const base = NOTE[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0);
    return 440 * Math.pow(2, (base + (octave - 4) * 12) / 12);
  }
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // Songs: chords = [rootMidi, quality] per bar; melody = 16th-step string per bar using scale degrees 1-9 ('.' = rest, '-' = hold)
  const SONGS = {
    home: {
      bpm: 104, swing: 0.12, style: 'uke',
      scale: [60, 62, 64, 67, 69, 72, 74, 76, 79], // C major pentatonic-ish
      chords: [[48, 'maj'], [45, 'min'], [41, 'maj'], [43, 'maj']],
      melody: [
        '3.5.6-5.3...2.1.', '2.3.5---3.......', '1.1.2.3-5.3.2...', '5.6.5.3.2-1.....',
        '3.5.6-8.6.5...3.', '5.6.8---9.8.6...', '6.5.3.2.3.5.3.2.', '1-------........',
      ],
      drums: 'soft',
    },
    chaos: {
      bpm: 114, swing: 0.06, style: 'pizz',
      scale: [57, 59, 60, 62, 64, 65, 67, 69, 72], // A minor
      chords: [[45, 'min'], [41, 'maj'], [43, 'maj'], [40, 'maj']],
      melody: [
        '1.3.5.3.4.3.2...', '1.3.5.8.7...5...', '6.5.4.5.6...4...', '5.4.3.2.#.......',
        '8.8.7.5.6.5.4...', '3.4.5.3.1...3...', '4.6.4.2.5.7.5.3.', '1.......1.......',
      ],
      drums: 'sneaky',
    },
    outside: {
      bpm: 122, swing: 0.0, style: 'thai',
      scale: [55, 57, 59, 62, 64, 67, 69, 71, 74], // G major pentatonic (Thai-ish ระนาด feel)
      chords: [[43, 'maj'], [43, 'maj'], [36, 'maj'], [38, 'maj']],
      melody: [
        '5.6.8.6.5.3.5...', '6.5.3.2.3.......', '2.3.5.6.5.3.2.1.', '2.3.2.1.1.......',
        '8.8.9.8.6.5.6...', '5.6.5.3.2.3.5...', '6.8.6.5.3.2.3.5.', '1.......1.......',
      ],
      drums: 'ching',
    },
    bonus: {
      bpm: 96, swing: 0.15, style: 'bubble',
      scale: [62, 64, 66, 69, 71, 74, 76, 78, 81], // D major pentatonic
      chords: [[50, 'maj'], [47, 'min'], [43, 'maj'], [45, 'maj']],
      melody: [
        '1.3.5.3.6.5.3...', '2.3.5.....3.2...', '1.3.5.8.6.5.3...', '5.3.2.1.........',
      ],
      drums: 'soft',
    },
  };

  const music = {
    song: null, songName: null, step: 0, nextTime: 0, timer: null, playing: false,
    tension: 0, wantedSong: 'home',
  };

  function chordNotes(root, q) {
    const third = q === 'min' ? 3 : 4;
    return [root, root + third, root + 7];
  }

  // Instruments (all go to musicBus)
  function mPluck(freq, t, vol, dur = 0.35, type = 'triangle') {
    const c = ctx;
    const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    f.type = 'lowpass'; f.frequency.setValueAtTime(Math.min(6000, freq * 6), t);
    f.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 1.5), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(musicBus);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function mBell(freq, t, vol, dur = 0.5) {
    // Two-op bell (glock / ระนาด-ish mallet)
    const c = ctx;
    const car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), g = c.createGain();
    car.type = 'sine'; mod.type = 'sine';
    car.frequency.setValueAtTime(freq, t);
    mod.frequency.setValueAtTime(freq * 3.5, t);
    mg.gain.setValueAtTime(freq * 1.2, t);
    mg.gain.exponentialRampToValueAtTime(1, t + dur * 0.6);
    mod.connect(mg); mg.connect(car.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    car.connect(g); g.connect(musicBus);
    car.start(t); mod.start(t); car.stop(t + dur + 0.02); mod.stop(t + dur + 0.02);
  }
  function mKick(t, vol = 0.32) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g); g.connect(musicBus);
    o.start(t); o.stop(t + 0.2);
  }
  function mNoise(t, freq, dur, vol, type = 'highpass', q = 0.8) {
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(musicBus);
    src.start(t, Math.random()); src.stop(t + dur + 0.02);
  }
  function mChing(t, open = true) {
    // Thai ฉิ่ง (open ring) / ฉับ (closed)
    if (open) {
      for (const [fr, v] of [[2637, 0.05], [3951, 0.03], [5274, 0.015]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = fr;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(v, t + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
        o.connect(g); g.connect(musicBus); o.start(t); o.stop(t + 0.75);
      }
    } else {
      mNoise(t, 4200, 0.06, 0.09, 'bandpass', 2);
    }
  }

  function scheduleStep(step, t) {
    const s = music.song;
    const sixteenth = 60 / s.bpm / 4;
    const barIdx = Math.floor(step / 16) % s.chords.length;
    const pos = step % 16;
    const [root, q] = s.chords[barIdx];
    const notes = chordNotes(root, q);
    const tens = music.tension;

    // Bass
    if (s.style === 'pizz') {
      if (pos % 4 === 0) mPluck(midiHz(root - 12 + (pos === 8 ? 7 : 0)), t, 0.22, 0.22, 'triangle');
      if (pos === 14) mPluck(midiHz(root - 12 + 5), t, 0.14, 0.15, 'triangle');
    } else {
      if (pos === 0 || pos === 8) mPluck(midiHz(root - 12), t, 0.24, 0.4, 'triangle');
      if (pos === 6 || pos === 14) mPluck(midiHz(root - 12 + 7), t, 0.14, 0.25, 'triangle');
    }

    // Chords
    if (s.style === 'uke' || s.style === 'bubble') {
      if (pos === 4 || pos === 12 || pos === 10) {
        notes.forEach((n, i) => mPluck(midiHz(n + 12), t + i * 0.012, 0.045, 0.3, 'triangle'));
      }
    } else if (s.style === 'pizz') {
      if (pos === 2 || pos === 6 || pos === 10 || pos === 14) {
        notes.forEach(n => mPluck(midiHz(n + 12), t, 0.03, 0.12, 'square'));
      }
    } else if (s.style === 'thai') {
      if (pos % 4 === 2) notes.forEach(n => mPluck(midiHz(n + 12), t, 0.035, 0.18, 'triangle'));
    }

    // Melody
    const bar = s.melody[Math.floor(step / 16) % s.melody.length];
    const ch = bar[pos];
    if (ch && ch !== '.' && ch !== '-') {
      const deg = ch === '#' ? 4 : parseInt(ch, 10);
      let len = 1;
      while (bar[pos + len] === '-') len++;
      const dur = Math.max(0.18, len * sixteenth * 1.3);
      const f = midiHz(s.scale[Math.min(s.scale.length - 1, deg - 1)] + 12);
      if (s.style === 'thai' || s.style === 'bubble') mBell(f, t, 0.07, dur + 0.25);
      else if (s.style === 'pizz') mPluck(f, t, 0.08, 0.2, 'square');
      else mBell(f, t, 0.06, dur + 0.3);
    }

    // Drums
    if (s.drums === 'soft') {
      if (pos === 0 || pos === 8) mKick(t, 0.22);
      if (pos === 4 || pos === 12) mNoise(t, 1800, 0.09, 0.05, 'bandpass', 0.7);
      if (pos % 2 === 1) mNoise(t, 7000, 0.03, 0.018);
    } else if (s.drums === 'sneaky') {
      if (pos === 0 || pos === 7 || pos === 10) mKick(t, 0.2);
      if (pos === 4 || pos === 12) mNoise(t, 2400, 0.06, 0.06, 'bandpass', 1.2);
      if (pos % 4 === 2) mNoise(t, 8000, 0.025, 0.02);
    } else if (s.drums === 'ching') {
      if (pos === 0 || pos === 8) mKick(t, 0.24);
      if (pos === 4 || pos === 12) mChing(t, false); // ฉับ
      if (pos === 2 || pos === 10) mChing(t, true); // ฉิ่ง
      if (pos % 2 === 1) mNoise(t, 6000, 0.02, 0.012);
    }

    // Tension layer: ticking + low pulse when Mom is coming / close calls
    if (tens > 0.05) {
      if (pos % 2 === 0) mNoise(t, 3000, 0.03, 0.04 * tens, 'bandpass', 3);
      if (pos % 4 === 0) mPluck(midiHz(root - 24), t, 0.18 * tens, 0.2, 'sawtooth');
    }
  }

  function tick() {
    if (!music.playing || !ctx) return;
    const s = music.song;
    const sixteenth = 60 / s.bpm / 4;
    while (music.nextTime < ctx.currentTime + 0.15) {
      const swingOff = music.step % 2 === 1 ? sixteenth * s.swing : 0;
      try { scheduleStep(music.step, music.nextTime + swingOff); } catch (_) {}
      music.step++;
      music.nextTime += sixteenth;
    }
  }

  function startMusic(name) {
    music.wantedSong = name || music.wantedSong;
    const c = ensureCtx();
    if (!c) return;
    const want = SONGS[music.wantedSong] ? music.wantedSong : 'home';
    if (music.playing && music.songName === want) return;
    music.song = SONGS[want];
    music.songName = want;
    music.step = 0;
    music.nextTime = c.currentTime + 0.08;
    music.playing = true;
    if (!music.timer) music.timer = setInterval(tick, 25);
  }

  function stopMusic() {
    music.playing = false;
  }

  function duck(amount = 0.25, seconds = 1.2) {
    if (!ctx) return;
    const t = ctx.currentTime;
    musicDuck.gain.cancelScheduledValues(t);
    musicDuck.gain.setValueAtTime(musicDuck.gain.value, t);
    musicDuck.gain.linearRampToValueAtTime(amount, t + 0.08);
    musicDuck.gain.linearRampToValueAtTime(1, t + seconds);
  }

  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  });

  // Throttle repeated SFX (e.g. bounce spam)
  const lastPlay = {};
  function throttle(key, ms) {
    const now = performance.now();
    if (lastPlay[key] && now - lastPlay[key] < ms) return false;
    lastPlay[key] = now;
    return true;
  }

  return {
    // settings
    isMuted: () => !settings.sfx,
    sfxOn: () => settings.sfx,
    musicOn: () => settings.music,
    toggleMute() { // legacy: toggles SFX
      return !this.toggleSfx();
    },
    toggleSfx() {
      settings.sfx = !settings.sfx;
      saveSettings();
      ensureCtx();
      if (sfxBus) sfxBus.gain.value = settings.sfx ? 1 : 0;
      if (settings.sfx) tone(520, 740, 0.08, 'triangle', 0.1);
      return settings.sfx;
    },
    toggleMusic() {
      settings.music = !settings.music;
      saveSettings();
      ensureCtx();
      if (musicBus) musicBus.gain.setTargetAtTime(settings.music ? 0.55 : 0, ctx.currentTime, 0.08);
      if (settings.music) startMusic();
      return settings.music;
    },
    unlock() { ensureCtx(); },
    startMusic, stopMusic, duck,
    setTension(v) { music.tension = Math.max(0, Math.min(1, v)); },

    // ---------- SFX ----------
    throw() {
      tone(220, 560, 0.14, 'triangle', 0.15);
      noise(0.14, 1400, 0.06);
    },
    // Rubber-band release twang
    release(power = 0.6) {
      tone(180 + power * 220, 90, 0.16, 'sawtooth', 0.07);
      tone(300 + power * 500, 900 + power * 600, 0.12, 'triangle', 0.12);
      noise(0.18, 2200, 0.05 + power * 0.05, 0, 'bandpass', null, 1.2, 600);
    },
    // Stretch creak tick while pulling (pitch rises with power)
    stretch(power) {
      if (!throttle('stretch', 45)) return;
      tone(260 + power * 520, 240 + power * 500, 0.035, 'square', 0.025);
    },
    cancel() { tone(400, 220, 0.1, 'sine', 0.08); },
    bounce() {
      if (!throttle('bounce', 60)) return;
      tone(190, 360, 0.09, 'sine', 0.14);
    },
    rim() {
      if (!throttle('rim', 90)) return;
      tone(1320, 1250, 0.25, 'triangle', 0.09);
      tone(1980, 1900, 0.18, 'sine', 0.05);
      tone(240, 160, 0.08, 'sine', 0.12);
    },
    boing() {
      const c = ensureCtx(); if (!c || !settings.sfx) return;
      const t = c.currentTime;
      const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g = c.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(520, t + 0.3);
      lfo.frequency.value = 22; lg.gain.value = 40;
      lfo.connect(lg); lg.connect(o.frequency);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      o.connect(g); g.connect(sfxBus);
      o.start(t); lfo.start(t); o.stop(t + 0.5); lfo.stop(t + 0.5);
    },
    thud() {
      noise(0.12, 300, 0.12, 0, 'lowpass');
      tone(120, 60, 0.12, 'sine', 0.14);
    },
    eggCrack() {
      noise(0.05, 3500, 0.14, 0, 'bandpass', null, 2);
      noise(0.07, 2500, 0.11, 0.05, 'bandpass', null, 2);
      noise(0.25, 900, 0.1, 0.1, 'lowpass');
      tone(300, 120, 0.2, 'sine', 0.06, 0.1);
    },
    splat() {
      noise(0.2, 700, 0.14, 0, 'lowpass');
      tone(200, 70, 0.18, 'sine', 0.1);
    },
    coin() {
      tone(988, 988, 0.07, 'sine', 0.12);
      tone(1319, 1319, 0.14, 'sine', 0.12, 0.06);
    },
    whoosh() {
      if (!throttle('whoosh', 400)) return;
      noise(0.45, 400, 0.05, 0, 'bandpass', null, 0.8, 1600);
    },
    closeCall() {
      // Little drum roll for "will it go in?!"
      for (let i = 0; i < 7; i++) noise(0.05, 1800, 0.03 + i * 0.006, i * 0.045, 'bandpass', null, 1);
    },
    win() {
      duck(0.15, 1.8);
      tone(523, 523, 0.11, 'triangle', 0.16, 0);
      tone(659, 659, 0.11, 'triangle', 0.16, 0.09);
      tone(784, 784, 0.13, 'triangle', 0.16, 0.18);
      tone(1046, 1046, 0.32, 'triangle', 0.18, 0.28);
      tone(1568, 1568, 0.4, 'sine', 0.06, 0.3);
    },
    fail() {
      duck(0.1, 2.4);
      tone(300, 290, 0.22, 'sawtooth', 0.08, 0);
      tone(280, 270, 0.22, 'sawtooth', 0.08, 0.22);
      tone(260, 250, 0.22, 'sawtooth', 0.08, 0.44);
      tone(240, 175, 0.45, 'sawtooth', 0.09, 0.66);
    },
    unlock2() {
      tone(784, 784, 0.1, 'sine', 0.1, 0);
      tone(988, 988, 0.1, 'sine', 0.1, 0.1);
      tone(1319, 1319, 0.3, 'sine', 0.12, 0.2);
    },
    meow() {
      tone(680, 920, 0.12, 'triangle', 0.11, 0);
      tone(920, 500, 0.22, 'triangle', 0.11, 0.12);
    },
    catSwat() {
      noise(0.12, 2200, 0.11);
      tone(500, 180, 0.14, 'sawtooth', 0.1);
      noise(0.3, 5000, 0.05, 0.05, 'highpass'); // hiss
    },
    birdSquawk() {
      tone(1400, 900, 0.1, 'square', 0.06, 0);
      tone(1250, 720, 0.14, 'square', 0.06, 0.11);
    },
    momStep() { tone(110, 55, 0.08, 'sine', 0.12); },
    momScold() {
      duck(0.1, 2);
      tone(580, 260, 0.14, 'sawtooth', 0.12, 0);
      tone(660, 240, 0.14, 'sawtooth', 0.12, 0.15);
      tone(740, 210, 0.22, 'sawtooth', 0.13, 0.3);
    },
    snore() {
      if (!throttle('snore', 2500)) return;
      noise(0.9, 180, 0.07, 0, 'lowpass', null, 4, 320);
      tone(70, 95, 0.9, 'sawtooth', 0.025);
      tone(440, 900, 0.5, 'sine', 0.025, 1.1); // whistle out
    },
    dadAwake() {
      duck(0.1, 2.2);
      tone(160, 90, 0.5, 'sawtooth', 0.14);
      tone(240, 120, 0.5, 'square', 0.06);
      noise(0.5, 600, 0.1, 0, 'bandpass', null, 0.6);
    },
    bossHey() {
      duck(0.1, 2.2);
      tone(330, 420, 0.12, 'square', 0.09, 0);
      tone(420, 260, 0.3, 'square', 0.09, 0.13);
    },
    slap() {
      noise(0.09, 1200, 0.2);
      tone(220, 60, 0.1, 'triangle', 0.18);
    },
    roombaBeep() {
      if (!throttle('roomba', 2500)) return;
      tone(1200, 1200, 0.06, 'square', 0.03);
      tone(1600, 1600, 0.06, 'square', 0.03, 0.08);
    },
    nearMiss() { tone(440, 780, 0.12, 'sine', 0.1); },
    zip() {
      // zipper: fast ratchet of tiny clicks rising in pitch
      for (let i = 0; i < 10; i++) noise(0.018, 2500 + i * 300, 0.07, i * 0.022, 'bandpass', null, 6);
    },
    rustle(item) {
      const len = item === 'undies' ? 0.5 : item === 'pants' ? 0.45 : 0.3;
      noise(len, 1800, 0.06, 0, 'bandpass', null, 0.7, 900);
      noise(len * 0.6, 3200, 0.03, 0.12, 'bandpass', null, 1.2);
      if (item === 'pants') { tone(140, 90, 0.08, 'sine', 0.12, 0.2); tone(140, 90, 0.08, 'sine', 0.12, 0.45); } // hop thumps
    },
    trickle() {
      if (!throttle('trickle', 110)) return;
      noise(0.14, 2600 + Math.random() * 1400, 0.035, 0, 'bandpass', null, 3);
    },
    moo() {
      if (!throttle('moo', 1500)) return;
      tone(160, 120, 0.7, 'sawtooth', 0.07);
      tone(162, 118, 0.7, 'triangle', 0.08);
    },
    splash() {
      noise(0.08, 1800, 0.04);
      tone(650 + Math.random() * 250, 900, 0.05, 'sine', 0.03);
    },
    click() { tone(500, 600, 0.04, 'sine', 0.06); },
    // ---- World 9 (city) ----
    cameraFlash() { noise(0.08, 5000, 0.12, 0, 'highpass', null, 0.7); tone(1400, 900, 0.25, 'square', 0.05, 0.05); tone(880, 880, 0.12, 'square', 0.06, 0.3); tone(880, 880, 0.12, 'square', 0.06, 0.5); },
    bark() { for (let i = 0; i < 2; i++) { tone(520, 260, 0.12, 'sawtooth', 0.12, i * 0.22); noise(0.1, 900, 0.06, i * 0.22, 'bandpass', null, 2); } },
    clang() { tone(1250, 1180, 0.5, 'triangle', 0.12); tone(1870, 1800, 0.35, 'sine', 0.06); noise(0.05, 4000, 0.08); },
    // ---- World 8 (silent mission) ----
    fartTap() { noise(0.22, 1400, 0.03, 0, 'bandpass', null, 2, 700); },
    fartLoud(len = 0.2) {
      // a wobbly low buzz: two detuned saws dropping in pitch + breathy noise
      const f = 70 + Math.random() * 40;
      tone(f, f * 0.75, len, 'sawtooth', 0.11);
      tone(f * 1.5, f * 1.1, len * 0.8, 'square', 0.035);
      noise(len, 300, 0.05, 0, 'lowpass', null, 1);
    },
    burp(big = false) {
      if (!big && !throttle('burp', 150)) return;
      const f = big ? 110 : 150 + Math.random() * 30;
      tone(f, f * 0.6, big ? 0.9 : 0.22, 'sawtooth', big ? 0.14 : 0.09);
      noise(big ? 0.8 : 0.18, 500, 0.04, 0, 'bandpass', null, 2);
    },
    cough() {
      for (let i = 0; i < 2; i++) { noise(0.13, 900, 0.12, i * 0.22, 'bandpass', null, 1.2, 500); tone(220, 160, 0.1, 'square', 0.04, i * 0.22); }
    },
    sniff() { if (throttle('sniff', 300)) { noise(0.12, 3000, 0.05, 0, 'highpass', null, 0.7); noise(0.12, 3000, 0.05, 0.16, 'highpass', null, 0.7); } },
    gasp() { tone(500, 900, 0.18, 'sine', 0.1); tone(700, 1200, 0.15, 'triangle', 0.05, 0.05); },
    slurp() { tone(300, 1400, 0.25, 'sine', 0.08); noise(0.25, 1200, 0.04, 0, 'bandpass', null, 2, 3000); },
    door(open) { noise(0.35, open ? 900 : 600, 0.04, 0, 'bandpass', null, 1, open ? 1600 : 300); },
    brake() { noise(0.6, 3200, 0.06, 0, 'bandpass', null, 8, 2400); tone(1800, 1500, 0.5, 'sawtooth', 0.025); },
    coverWarn() { tone(880, 880, 0.06, 'square', 0.03); tone(880, 880, 0.06, 'square', 0.03, 0.12); },
    cover(kind) {
      // the noise that hides a fart (louder than the fart itself)
      if (kind === 'ding') { tone(1320, 1320, 0.7, 'sine', 0.16); tone(990, 990, 0.9, 'sine', 0.12, 0.25); }
      else if (kind === 'laugh') { for (let i = 0; i < 6; i++) tone(320 + (i % 2) * 90, 260, 0.13, 'triangle', 0.09, i * 0.2); }
      else if (kind === 'whoosh') noise(1.3, 700, 0.09, 0, 'bandpass', null, 0.8, 300);
      else if (kind === 'boom') { noise(1.2, 160, 0.3, 0, 'lowpass', null, 0.7, 60); tone(80, 35, 0.9, 'sine', 0.28); }
      else if (kind === 'popcorn') { for (let i = 0; i < 10; i++) noise(0.03, 3500, 0.06, i * 0.18 + Math.random() * 0.08, 'bandpass', null, 3); }
      else if (kind === 'music') { const n = [392, 440, 523, 440, 392, 330]; n.forEach((f, i) => tone(f, f, 0.32, 'square', 0.05, i * 0.36)); }
      else if (kind === 'brass') { const n = [262, 330, 392, 523, 392, 523]; n.forEach((f, i) => { tone(f, f, 0.32, 'sawtooth', 0.07, i * 0.34); tone(f * 1.5, f * 1.5, 0.3, 'square', 0.025, i * 0.34); }); }
      else if (kind === 'cough') { /* the cough plays its own sound */ }
    },
  };
})();
