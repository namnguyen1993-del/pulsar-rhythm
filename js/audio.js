// Web Audio: music playback with a smooth game clock, synthesized hit sounds.
export const audio = {
  ctx: null, music: null, sfx: null, buffers: {}, src: null,
  startedAt: 0, offsetMs: 0, rate: 1, playing: false, perfAnchor: 0, songAnchor: 0,
  musicVol: 0.8, sfxVol: 0.7,

  init() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.music = this.ctx.createGain(); this.music.gain.value = this.musicVol; this.music.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.gain.value = this.sfxVol; this.sfx.connect(this.ctx.destination);
    // unlock on iOS
    const b = this.ctx.createBuffer(1, 1, 22050); const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start(0);
    this.makeSounds();
  },
  setVolumes(m, s) { this.musicVol = m; this.sfxVol = s; if (this.ctx) { this.music.gain.value = m; this.sfx.gain.value = s; } },

  makeSounds() {
    const sr = this.ctx.sampleRate;
    const mk = (dur, fn) => { const n = Math.floor(sr * dur); const b = this.ctx.createBuffer(1, n, sr); const d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = fn(i / sr, i); return b; };
    let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
    this.buffers.normal = mk(0.09, t => (Math.sin(2 * Math.PI * 1800 * t) * 0.35 * Math.exp(-t * 70) + rnd() * 0.5 * Math.exp(-t * 90) + Math.sin(2 * Math.PI * 180 * t) * 0.5 * Math.exp(-t * 40)));
    this.buffers.whistle = mk(0.25, t => Math.sin(2 * Math.PI * (2200 + 300 * Math.sin(t * 40)) * t) * 0.25 * Math.exp(-t * 14));
    this.buffers.finish = mk(0.6, t => (rnd() * 0.35 + Math.sin(2 * Math.PI * 520 * t) * 0.2 + Math.sin(2 * Math.PI * 787 * t) * 0.15) * Math.exp(-t * 6));
    this.buffers.clap = mk(0.15, t => rnd() * 0.6 * (Math.exp(-t * 60) + 0.6 * Math.exp(-Math.max(0, t - 0.012) * 40) * (t > 0.012)));
    this.buffers.tick = mk(0.04, t => Math.sin(2 * Math.PI * 3000 * t) * 0.18 * Math.exp(-t * 120));
    this.buffers.miss = mk(0.25, t => Math.sin(2 * Math.PI * (300 - 600 * t) * t) * 0.4 * Math.exp(-t * 12));
    this.buffers.spin = mk(0.05, t => Math.sin(2 * Math.PI * 1200 * t) * 0.12 * Math.exp(-t * 80));
    this.buffers.bonus = mk(0.3, t => (Math.sin(2 * Math.PI * 1320 * t) + Math.sin(2 * Math.PI * 1980 * t) * 0.5) * 0.2 * Math.exp(-t * 10));
    this.buffers.ui = mk(0.06, t => Math.sin(2 * Math.PI * (900 + 2000 * t) * t) * 0.25 * Math.exp(-t * 60));
    this.buffers.uiBig = mk(0.35, t => (Math.sin(2 * Math.PI * 440 * t * (1 + t)) * 0.3 + Math.sin(2 * Math.PI * 880 * t * (1 + t)) * 0.15) * Math.exp(-t * 8));
  },
  play(name, vol = 1) {
    if (!this.ctx || !this.buffers[name]) return;
    const s = this.ctx.createBufferSource(); s.buffer = this.buffers[name];
    const g = this.ctx.createGain(); g.gain.value = vol; s.connect(g); g.connect(this.sfx); s.start();
  },
  hit(hitSound, vol = 1) {
    this.play('normal', vol);
    if (hitSound & 2) this.play('whistle', vol);
    if (hitSound & 4) this.play('finish', vol);
    if (hitSound & 8) this.play('clap', vol);
  },

  async decode(arrayBuf) {
    this.init();
    return await new Promise((res, rej) => {
      const p = this.ctx.decodeAudioData(arrayBuf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
  },

  // Start music so that song time `fromMs` (in map time) is "now". Negative means lead-in silence.
  start(buffer, fromMs, rate = 1) {
    this.stop();
    this.init();
    this.rate = rate; this.buffer = buffer;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer; src.playbackRate.value = rate; src.connect(this.music);
    const delay = fromMs < 0 ? -fromMs / 1000 / rate : 0;
    const off = Math.max(0, fromMs / 1000);
    if (off < buffer.duration) src.start(now + delay, off);
    this.src = src;
    this.ctxAnchor = now; this.songAnchor = fromMs;
    this.perfAnchor = performance.now(); this.playing = true;
    this.lastT = fromMs;
  },
  get running() { return this.ctx && this.ctx.state === 'running'; },
  async wake() { this.init(); try { await Promise.race([this.ctx.resume(), new Promise(r => setTimeout(r, 400))]); } catch (e) {} return this.running; },
  stop() { if (this.src) { try { this.src.stop(); } catch (e) {} this.src.disconnect(); this.src = null; } this.playing = false; },
  // map-time in ms (before user offset)
  time() {
    if (!this.playing) return this.lastT || 0;
    const ctxT = this.songAnchor + (this.ctx.currentTime - this.ctxAnchor) * 1000 * this.rate;
    const perfT = this.songAnchor + (performance.now() - this.perfAnchor) * this.rate;
    // perf clock is smooth; resync to audio clock when it drifts
    if (Math.abs(perfT - ctxT) > 40 * this.rate) { this.perfAnchor = performance.now(); this.songAnchor = ctxT; return (this.lastT = ctxT); }
    return (this.lastT = Math.max(this.lastT, perfT));
  },

  // Looping menu preview
  preview(buffer, fromMs) {
    this.init();
    this.stopPreview();
    const src = this.ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    src.loopStart = Math.max(0, fromMs / 1000); src.loopEnd = buffer.duration;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, this.ctx.currentTime); g.gain.linearRampToValueAtTime(1, this.ctx.currentTime + 0.8);
    src.connect(g); g.connect(this.music); src.start(0, Math.max(0, Math.min(buffer.duration - 1, fromMs / 1000)));
    this.prev = { src, g, start: this.ctx.currentTime, from: fromMs, buffer };
  },
  stopPreview() {
    if (!this.prev) return;
    const { src, g } = this.prev; const t = this.ctx.currentTime;
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 0.25);
    try { src.stop(t + 0.3); } catch (e) {}
    this.prev = null;
  },
  previewTime() {
    if (!this.prev) return -1;
    const p = this.prev; const dur = p.buffer.duration * 1000; const ls = Math.max(0, p.from);
    let t = p.from + (this.ctx.currentTime - p.start) * 1000;
    if (t > dur) t = ls + (t - dur) % Math.max(1, dur - ls);
    return t;
  },
};
