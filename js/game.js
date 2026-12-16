// Gameplay: timing, input, judgement, scoring, rendering.
import { prepare, posAt, modMultiplier } from './beatmap.js';
import { audio } from './audio.js';

const DEFAULT_COLOURS = [[0, 229, 255], [255, 64, 160], [140, 255, 90], [255, 190, 40], [170, 120, 255]];
const JC = { 300: '#5ff0ff', 100: '#8dff5a', 50: '#ffc23d', 0: '#ff3d6e' };
export const JN = { 300: 'PERFECT', 100: 'GREAT', 50: 'OK', 0: 'MISS' };

export function fullHeight() {
  let el = document.getElementById('vh-probe');
  if (!el) { el = document.createElement('div'); el.id = 'vh-probe'; el.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:100vh;height:100lvh;visibility:hidden;pointer-events:none'; document.body.appendChild(el); }
  return Math.max(window.innerHeight, el.offsetHeight || 0);
}

export function safeInsets() {
  let el = document.getElementById('safe-probe');
  if (!el) { el = document.createElement('div'); el.id = 'safe-probe'; el.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.appendChild(el); }
  const cs = getComputedStyle(el);
  return { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
}

export function gradeOf(r) {
  const total = r.n300 + r.n100 + r.n50 + r.nMiss || 1;
  // accuracy-based grades, friendlier for touch play
  const hd = r.mods.includes('HD') || r.mods.includes('FL');
  const a = r.acc;
  if (a >= 1) return hd ? 'XH' : 'X';
  if (a >= 0.93 && r.nMiss === 0) return hd ? 'SH' : 'S';
  if (a >= 0.85) return 'A';
  if (a >= 0.75) return 'B';
  if (a >= 0.6) return 'C';
  return 'D';
}

export class Game {
  constructor(canvas, opts) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    Object.assign(this, opts); // map, buffer, bg, mods, settings, onEnd, onFail, onPause
    this.p = prepare(this.map, this.mods);
    this.auto = this.mods.includes('AT');
    this.colours = (this.map.colours.length ? this.map.colours : DEFAULT_COLOURS).map(c => `rgb(${c[0]},${c[1]},${c[2]})`);
    this.modMult = modMultiplier(this.mods.filter(m => m !== 'AT'));
    this.score = 0; this.dispScore = 0; this.combo = 0; this.maxCombo = 0;
    this.n300 = this.n100 = this.n50 = this.nMiss = 0; this.health = 1; this.errors = [];
    this.fx = []; this.popups = []; this.ripples = []; this.errMarks = [];
    this.pointers = new Map(); this.lastPtr = [256, 192];
    this.comboPop = 0; this.failed = false; this.ended = false; this.paused = false;
    this.flash = 0;
    for (const o of this.p.objs) this.setupObj(o);
    this.objs = this.p.objs;
    this.first = this.objs[0]; this.last = this.objs[this.objs.length - 1];
    this.endTime = this.last ? (this.last.endTime || this.last.time) : 0;
    this.redTiming = this.map.timing.filter(t => t.uninherited);
    this.kiaiTiming = this.map.timing;
    this.sprites = {};
    this.resize();
    this.bind();
  }

  setupObj(o) {
    o.done = false; o.headDone = false; o.headHit = false; o.hitAt = null; o.result = null; o.fadeT = null;
    if (o.kind === 'slider') {
      const els = [];
      for (let s = 0; s < o.slides; s++) {
        const rev = s % 2 === 1;
        const ticks = rev ? o.ticks.map(f => 1 - f).reverse() : o.ticks;
        for (const f of ticks) els.push({ time: o.time + o.spanDur * (s + (rev ? 1 - f : f)), type: 'tick', span: s, frac: f });
        if (s < o.slides - 1) els.push({ time: o.time + o.spanDur * (s + 1), type: 'repeat', span: s, frac: rev ? 0 : 1 });
      }
      const total = o.endTime - o.time;
      els.push({ time: Math.max(o.time + total / 2, o.endTime - 36), type: 'end', span: o.slides - 1 });
      els.sort((a, b) => a.time - b.time);
      o.els = els; o.elIdx = 0; o.elHit = 0; o.tracking = false;
    }
    if (o.kind === 'spinner') { o.rot = 0; o.spins = 0; o.lastAng = null; o.rpm = 0; o.bonusSpins = 0; o.vis = 0; }
  }

  // ---------- layout ----------
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = fullHeight();
    this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
    this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
    this.dpr = dpr; this.W = W; this.H = H;
    this.ins = safeInsets();
    // bottom margin: safe area or any part of the canvas the screen doesn't actually show
    this.ins.b = Math.max(this.ins.b, H - window.innerHeight) + 8;
    this.rot = H > W; // portrait: play on a rotated playfield
    const rr = this.p.radius;
    let VW, VH, padL, padR;
    if (this.rot) { VW = H; VH = W; padL = this.ins.t + 96; padR = this.ins.b + 56; }
    else { VW = W; VH = H; padL = this.ins.l; padR = this.ins.r; }
    this.VW = VW; this.VH = VH;
    const availW = VW - padL - padR, availH = VH - 10;
    const s = Math.min(availW / (512 + rr * 2), availH / (384 + rr * 1.6)) * (this.settings.playfield || 1);
    this.sc = s; this.ox = padL + (availW - 512 * s) / 2; this.oy = (VH - 384 * s) / 2 + (this.rot ? 0 : 6);
    this.sprites = {};
  }
  X(x) { return this.ox + x * this.sc; }
  Y(y) { return this.oy + y * this.sc; }
  toField(cx, cy) { if (this.rot) { const vx = cy, vy = this.W - cx; cx = vx; cy = vy; } return [(cx - this.ox) / this.sc, (cy - this.oy) / this.sc]; }
  fieldTransform() { const d = this.dpr; if (this.rot) this.g.setTransform(0, d, -d, 0, this.W * d, 0); else this.g.setTransform(d, 0, 0, d, 0, 0); }
  screenTransform() { const d = this.dpr; this.g.setTransform(d, 0, 0, d, 0, 0); }
  // text that stays upright even when the playfield is rotated
  text(str, x, y) { const g = this.g; if (!this.rot) { g.fillText(str, x, y); return; } g.save(); g.translate(x, y); g.rotate(-Math.PI / 2); g.fillText(str, 0, 0); g.restore(); }

  sprite(ci) {
    const key = ci;
    if (this.sprites[key]) return this.sprites[key];
    const r = this.p.radius * this.sc * this.dpr;
    const pad = Math.ceil(r * 0.35), size = Math.ceil(r * 2 + pad * 2);
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); const cx = size / 2; const col = this.colours[ci];
    g.shadowColor = col; g.shadowBlur = r * 0.35;
    g.beginPath(); g.arc(cx, cx, r * 0.93, 0, Math.PI * 2); g.fillStyle = col; g.fill();
    g.shadowBlur = 0;
    const grd = g.createRadialGradient(cx, cx - r * 0.3, r * 0.1, cx, cx, r * 0.82);
    grd.addColorStop(0, '#2a2d4a'); grd.addColorStop(1, '#0c0d1c');
    g.beginPath(); g.arc(cx, cx, r * 0.8, 0, Math.PI * 2); g.fillStyle = grd; g.fill();
    g.lineWidth = r * 0.07; g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.beginPath(); g.arc(cx, cx, r * 0.93, 0, Math.PI * 2); g.stroke();
    g.lineWidth = r * 0.04; g.strokeStyle = col; g.globalAlpha = 0.6;
    g.beginPath(); g.arc(cx, cx, r * 0.62, 0, Math.PI * 2); g.stroke();
    this.sprites[key] = { c, size };
    return this.sprites[key];
  }

  // ---------- input ----------
  bind() {
    const cv = this.cv;
    this.h = {
      down: e => {
        e.preventDefault();
        if (this.paused || this.ended) return;
        const [x, y] = this.toField(e.clientX, e.clientY);
        if (this.handleUiTap(e.clientX, e.clientY)) return;
        this.pointers.set(e.pointerId, { x, y });
        this.lastPtr = [x, y];
        this.ripples.push({ x, y, t: performance.now() });
        if (!this.auto) this.tap(x, y);
      },
      move: e => {
        const p = this.pointers.get(e.pointerId);
        const [x, y] = this.toField(e.clientX, e.clientY);
        this.mouse = [x, y];
        if (!p) return;
        this.spinInput(p, x, y);
        p.x = x; p.y = y; this.lastPtr = [x, y];
      },
      up: e => { this.pointers.delete(e.pointerId); },
      key: e => {
        if (e.repeat) return;
        if (e.key === 'Escape') { this.pause(); return; }
        if ((e.key === 'z' || e.key === 'x') && this.mouse && !this.paused) {
          const [x, y] = this.mouse; this.pointers.set('k' + e.key, { x, y }); this.lastPtr = [x, y];
          this.ripples.push({ x, y, t: performance.now() }); if (!this.auto) this.tap(x, y);
        }
      },
      keyup: e => { this.pointers.delete('k' + e.key); },
      mmove: e => {
        const [x, y] = this.toField(e.clientX, e.clientY); this.mouse = [x, y];
        for (const k of ['kz', 'kx']) { const p = this.pointers.get(k); if (p) { this.spinInput(p, x, y); p.x = x; p.y = y; } }
      },
      resize: () => { const was = this.rot; this.resize(); if (was !== this.rot) this.pause(); },
      vis: () => { if (document.hidden) this.pause(); },
    };
    cv.addEventListener('pointerdown', this.h.down);
    cv.addEventListener('pointermove', this.h.move);
    window.addEventListener('pointerup', this.h.up); window.addEventListener('pointercancel', this.h.up);
    window.addEventListener('keydown', this.h.key); window.addEventListener('keyup', this.h.keyup);
    window.addEventListener('mousemove', this.h.mmove);
    window.addEventListener('resize', this.h.resize);
    document.addEventListener('visibilitychange', this.h.vis);
  }
  unbind() {
    const cv = this.cv;
    cv.removeEventListener('pointerdown', this.h.down); cv.removeEventListener('pointermove', this.h.move);
    window.removeEventListener('pointerup', this.h.up); window.removeEventListener('pointercancel', this.h.up);
    window.removeEventListener('keydown', this.h.key); window.removeEventListener('keyup', this.h.keyup);
    window.removeEventListener('mousemove', this.h.mmove); window.removeEventListener('resize', this.h.resize);
    document.removeEventListener('visibilitychange', this.h.vis);
  }

  handleUiTap(cx, cy) {
    // pause button (top-left)
    if (cx < this.ins.l + 64 && cy < this.ins.t + 64) { this.pause(); return true; }
    if (this.skipVisible && cx > this.W - this.ins.r - 170 && cy > this.H - this.ins.b - 90) { this.skip(); return true; }
    return false;
  }

  tap(x, y) {
    const t = this.t;
    const r = this.p.radius * 1.12; // a little touch forgiveness
    let firstPending = null;
    for (const o of this.objs) {
      if (o.headDone || o.kind === 'spinner') continue;
      if (o.time - this.p.preempt > t) break;
      if (!firstPending) firstPending = o;
      if (Math.hypot(x - o.x, y - o.y) <= r) {
        if (o !== firstPending && firstPending.time < o.time - 3) { o.shake = performance.now(); return; } // notelock
        const dt = t - o.time;
        if (dt < -this.p.w50) { o.shake = performance.now(); return; }
        this.judgeHead(o, dt);
        return;
      }
    }
  }

  judgeHead(o, dt) {
    o.headDone = true; o.hitAt = this.t;
    const a = Math.abs(dt);
    const res = a <= this.p.w300 ? 300 : a <= this.p.w100 ? 100 : a <= this.p.w50 ? 50 : 0;
    if (res) { this.errors.push(dt); this.errMarks.push({ dt, t: performance.now() }); }
    if (o.kind === 'circle') {
      this.judge(o, res, o.x, o.y);
      if (res) audio.hit(o.hitSound, o.volume / 100);
      o.done = true;
    } else {
      o.headHit = res > 0;
      if (res) { o.elHit++; this.score += 30; this.addCombo(); this.heal(0.02); audio.hit(o.edgeSounds ? o.edgeSounds[0] : o.hitSound, o.volume / 100); this.burst(o.x, o.y, o.comboIdx, 8); }
      else this.breakCombo();
    }
  }

  judge(o, res, x, y, comboAdd = true) {
    if (res === 300) this.n300++; else if (res === 100) this.n100++; else if (res === 50) this.n50++; else this.nMiss++;
    if (res) {
      this.score += res + Math.floor(res * Math.max(0, this.combo - 1) * this.p.diffMult * this.modMult / 25);
      if (comboAdd) this.addCombo();
      this.heal(res === 300 ? 0.05 : res === 100 ? 0.02 : 0.005);
      this.burst(x, y, o.comboIdx, res === 300 ? 14 : 8);
    } else { this.breakCombo(); this.hurt(0.06 + this.p.HP * 0.012); }
    o.result = res; o.fadeT = this.t;
    if (res !== 300 || this.settings.show300) this.popups.push({ x, y, res, t: performance.now() });
  }
  addCombo() { this.combo++; if (this.combo > this.maxCombo) this.maxCombo = this.combo; this.comboPop = performance.now(); }
  breakCombo() { if (this.combo >= 20) audio.play('miss', 0.8); this.combo = 0; }
  heal(v) { this.health = Math.min(1, this.health + v); }
  hurt(v) { this.health = Math.max(0, this.health - v); }

  burst(x, y, ci, n) {
    if (this.settings.particles === false) return;
    const col = this.colours[(ci - 1 + this.colours.length) % this.colours.length];
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 160; this.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, col }); }
  }

  spinInput(p, x, y) {
    const sp = this.activeSpinner; if (!sp) return;
    const a0 = Math.atan2(p.y - 192, p.x - 256), a1 = Math.atan2(y - 192, x - 256);
    let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    sp.pending = (sp.pending || 0) + Math.abs(d);
  }

  // ---------- flow ----------
  start() {
    const first = this.first ? this.first.time : 0;
    this.startT = Math.min(-this.map.leadIn, first - this.p.preempt - 900, 0);
    audio.start(this.buffer, this.startT, this.p.rate);
    this.lastFrame = performance.now();
    this.running = true;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }
  skip() {
    const target = this.first.time - this.p.preempt - 900;
    if (target > this.t) { audio.start(this.buffer, target, this.p.rate); this.skipVisible = false; }
  }
  pause() {
    if (this.paused || this.ended) return;
    if (this.failed) return;
    this.paused = true; this.pauseT = this.t; audio.stop(); this.pointers.clear();
    this.onPause && this.onPause();
  }
  async resume() {
    if (!this.paused) return;
    await audio.wake();
    this.stalled = false;
    this.paused = false;
    audio.start(this.buffer, Math.max(this.startT, this.pauseT - 600 * this.p.rate), this.p.rate);
    this.resumeGuard = this.pauseT;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.loop);
  }
  destroy() { this.running = false; this.ended = true; audio.stop(); this.unbind(); }

  loop(now) {
    if (!this.running || this.paused) return;
    // iOS can suspend/interrupt the audio engine (other audio, calls, Siri): pause so a tap can restart it
    if (audio.ctx && audio.ctx.state !== 'running' && !this.failed) { this.stalled = true; this.pause(); return; }
    const dt = Math.min(50, now - this.lastFrame); this.lastFrame = now;
    this.t = audio.time() - (this.settings.offset || 0) * this.p.rate;
    if (this.resumeGuard !== undefined && this.t < this.resumeGuard) { /* replaying the last moment after resume; don't judge */ }
    this.update(dt);
    this.draw(now);
    if (!this.ended) requestAnimationFrame(this.loop);
  }

  update(dtMs) {
    const t = this.t, p = this.p;
    const guard = this.resumeGuard !== undefined && t < this.resumeGuard;
    // auto play
    if (this.auto && !guard) {
      for (const o of this.objs) {
        if (o.time > t) break;
        if (!o.headDone && o.kind !== 'spinner') { this.lastPtr = [o.x, o.y]; this.judgeHead(o, 0); }
      }
    }
    this.activeSpinner = null;
    for (const o of this.objs) {
      if (o.time - p.preempt > t) break;
      if (o.done) continue;
      if (!o.headDone && o.kind !== 'spinner' && t > o.time + p.w50 && !guard) {
        this.judgeHead(o, Infinity);
        if (o.kind === 'circle') continue;
      }
      if (o.kind === 'slider' && t >= o.time) this.updateSlider(o, t, guard);
      if (o.kind === 'spinner' && t >= o.time) this.updateSpinner(o, t, dtMs, guard);
    }
    // health drain (not before first / after last / in breaks)
    if (!this.auto && !guard && this.first && t > this.first.time && t < this.endTime) {
      const inBreak = this.map.breaks.some(b => t > b.start && t < b.end);
      if (!inBreak) this.hurt((0.012 + this.p.HP * 0.0045) * dtMs / 1000 * this.p.rate);
    }
    if (this.health <= 0 && !this.mods.includes('NF') && !this.auto && !this.failed) {
      this.failed = true; this.failT = performance.now(); audio.stop(); audio.play('miss');
      setTimeout(() => { this.ended = true; this.running = false; this.onFail && this.onFail(this.result(false)); }, 1400);
    }
    this.skipVisible = this.first && this.first.time - p.preempt - 900 - t > 2500;
    if (!this.ended && !this.failed && t > this.endTime + 1200) {
      this.ended = true; this.running = false;
      setTimeout(() => { audio.stop(); this.onEnd && this.onEnd(this.result(true)); }, 300);
    }
    // physics
    const k = dtMs / 1000;
    for (const f of this.fx) { f.x += f.vx * k; f.y += f.vy * k; f.vx *= 0.92; f.vy *= 0.92; f.life -= k * 2.2; }
    this.fx = this.fx.filter(f => f.life > 0);
    this.dispScore += (this.score - this.dispScore) * Math.min(1, k * 10);
  }

  updateSlider(o, t, guard) {
    const p = this.p;
    const el = Math.min(t, o.endTime) - o.time;
    const span = Math.min(o.slides - 1, Math.floor(el / o.spanDur));
    let f = (el - span * o.spanDur) / o.spanDur; if (span % 2) f = 1 - f;
    o.ball = posAt(o, Math.max(0, Math.min(1, f)));
    const follow = o.tracking ? p.radius * 2.4 : p.radius * 1.15;
    let tr = this.auto;
    if (!tr) for (const q of this.pointers.values()) if (Math.hypot(q.x - o.ball[0], q.y - o.ball[1]) <= follow) { tr = true; break; }
    o.tracking = tr;
    if (this.auto) this.lastPtr = o.ball;
    if (guard) return;
    while (o.elIdx < o.els.length && o.els[o.elIdx].time <= t) {
      const e = o.els[o.elIdx++];
      const pos = e.type === 'end' ? o.endPos : posAt(o, e.frac);
      if (o.tracking) {
        o.elHit++;
        if (e.type === 'tick') { this.score += 10; this.addCombo(); this.heal(0.01); audio.play('tick', o.volume / 100); }
        else { this.score += 30; this.addCombo(); this.heal(0.02); audio.hit(o.edgeSounds ? (o.edgeSounds[e.type === 'end' ? o.slides : e.span + 1] || 0) : o.hitSound, o.volume / 100); this.burst(pos[0], pos[1], o.comboIdx, 6); }
      } else if (e.type !== 'end') { this.breakCombo(); this.hurt(0.03); }
    }
    if (t >= o.endTime && o.elIdx >= o.els.length) {
      const total = o.els.length + 1; const ratio = o.elHit / total;
      const res = ratio >= 1 ? 300 : ratio >= 0.5 ? 100 : ratio > 0 ? 50 : 0;
      const ep = o.endPos;
      this.judge(o, res, ep[0], ep[1], false);
      o.done = true;
    }
  }

  updateSpinner(o, t, dtMs, guard) {
    if (t <= o.endTime) {
      this.activeSpinner = o;
      let add = o.pending || 0; o.pending = 0;
      if (this.auto) add = Math.PI * 2 * 7 * dtMs / 1000 * this.p.rate;
      const maxAdd = Math.PI * 2 * 9 * dtMs / 1000 * this.p.rate; add = Math.min(add, maxAdd);
      if (guard) add = 0;
      o.rot += add;
      o.rpm = o.rpm * 0.9 + (add / (Math.PI * 2)) / Math.max(1, dtMs) * 60000 / this.p.rate * 0.1;
      const spins = Math.floor(o.rot / (Math.PI * 2));
      while (o.spins < spins) {
        o.spins++;
        if (o.spins > Math.ceil(o.need)) { this.score += 1000; o.bonusSpins++; audio.play('bonus', 0.7); this.heal(0.03); }
        else { this.score += 100; audio.play('spin', 0.8); }
      }
      if (this.auto) this.lastPtr = [256 + Math.cos(o.rot) * 60, 192 + Math.sin(o.rot) * 60];
    } else {
      const ratio = o.rot / (Math.PI * 2) / o.need;
      const res = ratio >= 1 ? 300 : ratio >= 0.75 ? 100 : ratio >= 0.25 ? 50 : 0;
      o.headDone = true; this.judge(o, res, 256, 192); if (res) audio.hit(o.hitSound, o.volume / 100); o.done = true;
    }
  }

  get acc() { const tot = this.n300 + this.n100 + this.n50 + this.nMiss; return tot ? (300 * this.n300 + 100 * this.n100 + 50 * this.n50) / (300 * tot) : 1; }
  result(passed) {
    const errs = this.errors; const mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1);
    const ur = Math.sqrt(errs.reduce((a, b) => a + (b - mean) ** 2, 0) / (errs.length || 1)) * 10 / this.p.rate;
    const r = { score: Math.round(this.score), acc: this.acc, maxCombo: this.maxCombo, n300: this.n300, n100: this.n100, n50: this.n50, nMiss: this.nMiss, mods: this.mods.slice(), passed, ur, meanErr: mean / this.p.rate, totalCombo: this.countMaxCombo(), date: Date.now() };
    r.grade = passed ? gradeOf(r) : 'F';
    r.fc = r.nMiss === 0 && r.maxCombo >= r.totalCombo - Math.ceil(r.totalCombo * 0.01);
    return r;
  }
  countMaxCombo() { let c = 0; for (const o of this.objs) c += o.kind === 'slider' ? 1 + o.els.length : 1; return c; }

  // ---------- rendering ----------
  beatPhase(t) {
    let tp = this.redTiming[0]; if (!tp) return 0;
    for (const x of this.redTiming) { if (x.time <= t) tp = x; else break; }
    const ph = ((t - tp.time) / tp.beatLength) % 1; return ph < 0 ? ph + 1 : ph;
  }
  isKiai(t) { let k = false; for (const x of this.kiaiTiming) { if (x.time <= t) k = x.kiai; else break; } return k; }

  draw(now) {
    const g = this.g, d = this.dpr, t = this.t, p = this.p, s = this.sc;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = '#05060d'; g.fillRect(0, 0, this.W, this.H);
    const kiai = this.isKiai(t); const ph = this.beatPhase(t);
    if (this.bg) {
      const iw = this.bg.width, ih = this.bg.height, k = Math.max(this.W / iw, this.H / ih) * (1.02 + (kiai ? 0.01 * (1 - ph) : 0));
      g.globalAlpha = 1 - (this.settings.dim ?? 0.75);
      g.drawImage(this.bg, (this.W - iw * k) / 2, (this.H - ih * k) / 2, iw * k, ih * k);
      g.globalAlpha = 1;
    } else this.drawGrid(g, t, ph);
    if (kiai) { g.fillStyle = `rgba(120,160,255,${0.06 * (1 - ph) ** 2})`; g.fillRect(0, 0, this.W, this.H); }
    this.fieldTransform();

    const R = p.radius * s;
    // objects: draw later ones first
    const vis = [];
    for (const o of this.objs) {
      if (o.time - p.preempt > t) break;
      const endT = (o.endTime || o.time);
      if (o.done && o.fadeT !== null && t - Math.max(o.fadeT, endT) > 260) continue;
      if (o.kind === 'circle' && o.headDone && t - o.hitAt > 260) continue;
      vis.push(o);
    }
    for (let i = vis.length - 1; i >= 0; i--) {
      const o = vis[i];
      if (o.kind === 'circle') this.drawCircle(o, t, R);
      else if (o.kind === 'slider') this.drawSlider(o, t, R);
      else this.drawSpinner(o, t);
    }
    // approach circles on top
    if (!this.mods.includes('HD') || true) for (let i = vis.length - 1; i >= 0; i--) {
      const o = vis[i]; if (o.kind === 'spinner' || o.headDone) continue;
      if (this.mods.includes('HD') && o !== this.objs[0]) continue;
      const k = (o.time - t) / p.preempt; if (k < 0) continue;
      const a = Math.min(1, (1 - k) * 2.2);
      g.globalAlpha = a * 0.9; g.strokeStyle = this.colours[(o.comboIdx - 1) % this.colours.length]; g.lineWidth = Math.max(2, R * 0.08);
      g.beginPath(); g.arc(this.X(o.x), this.Y(o.y), R * (1 + k * 2.2), 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    // particles
    for (const f of this.fx) { g.globalAlpha = Math.max(0, f.life); g.fillStyle = f.col; g.fillRect(this.X(f.x) - 2, this.Y(f.y) - 2, 4, 4); }
    g.globalAlpha = 1;
    // judgement popups
    for (const pp of this.popups) {
      const age = (now - pp.t) / 600; if (age > 1) continue;
      g.globalAlpha = 1 - age ** 2; g.fillStyle = JC[pp.res];
      g.font = `900 ${Math.round(R * 0.42 * (1 + 0.2 * Math.max(0, 1 - age * 4)))}px Orbitron, system-ui, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      this.text(JN[pp.res], this.X(pp.x) + (this.rot ? age * 18 : 0), this.Y(pp.y) - (this.rot ? 0 : age * 18));
    }
    this.popups = this.popups.filter(pp => now - pp.t < 600);
    g.globalAlpha = 1;
    // touch ripples & pointers
    for (const r of this.ripples) { const a = (now - r.t) / 350; if (a > 1) continue; g.globalAlpha = 1 - a; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(this.X(r.x), this.Y(r.y), 8 + a * 34, 0, Math.PI * 2); g.stroke(); }
    this.ripples = this.ripples.filter(r => now - r.t < 350);
    g.globalAlpha = 1;
    if (this.auto) { const [x, y] = this.lastPtr; this.autoCur = this.autoCur ? [this.autoCur[0] + (x - this.autoCur[0]) * 0.45, this.autoCur[1] + (y - this.autoCur[1]) * 0.45] : [x, y]; g.fillStyle = '#fff'; g.shadowColor = '#5ff0ff'; g.shadowBlur = 16; g.beginPath(); g.arc(this.X(this.autoCur[0]), this.Y(this.autoCur[1]), 9, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0; }
    if (this.mods.includes('FL')) this.drawFlashlight(g);
    this.screenTransform();
    this.drawHud(g, now, t, kiai, ph);
    if (this.failed) {
      const a = Math.min(1, (now - this.failT) / 1200);
      g.fillStyle = `rgba(40,0,10,${a * 0.75})`; g.fillRect(0, 0, this.W, this.H);
    }
  }

  drawGrid(g, t, ph) {
    const grd = g.createRadialGradient(this.W / 2, this.H / 2, 0, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.7);
    grd.addColorStop(0, '#141836'); grd.addColorStop(1, '#05060d');
    g.fillStyle = grd; g.fillRect(0, 0, this.W, this.H);
    g.strokeStyle = 'rgba(90,120,255,0.07)'; g.lineWidth = 1;
    const step = 48, off = (t / 40) % step;
    g.beginPath();
    for (let x = -off; x < this.W; x += step) { g.moveTo(x, 0); g.lineTo(x, this.H); }
    for (let y = -off; y < this.H; y += step) { g.moveTo(0, y); g.lineTo(this.W, y); }
    g.stroke();
  }

  objAlpha(o, t) {
    const p = this.p; const start = o.time - p.preempt;
    if (this.mods.includes('HD')) {
      const fi = p.preempt * 0.4, foStart = start + fi, foDur = p.preempt * 0.3;
      if (t < foStart) return Math.max(0, (t - start) / fi);
      return Math.max(0, 1 - (t - foStart) / foDur);
    }
    return Math.min(1, Math.max(0, (t - start) / p.fadeIn));
  }

  drawHead(o, t, R, x, y) {
    const g = this.g; const ci = (o.comboIdx - 1) % this.colours.length;
    const spr = this.sprite(ci);
    let a = this.objAlpha(o, t), scale = 1;
    if (o.headDone) {
      const age = (t - o.hitAt) / 240;
      if (o.kind === 'circle' && o.result === 0 || (o.kind === 'slider' && !o.headHit)) { a = Math.max(0, 1 - age) * 0.6; }
      else { a = Math.max(0, 1 - age); scale = 1 + age * 0.45; }
      if (a <= 0) return;
    }
    let sx = 0;
    if (o.shake && performance.now() - o.shake < 250) sx = Math.sin((performance.now() - o.shake) / 20) * 5;
    const size = spr.size / this.dpr * scale;
    g.globalAlpha = a;
    g.drawImage(spr.c, this.X(x) - size / 2 + sx, this.Y(y) - size / 2, size, size);
    if (!o.headDone || o.kind === 'circle') {
      g.fillStyle = '#fff'; g.font = `800 ${Math.round(R * 0.72 * scale)}px Orbitron, system-ui, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      this.text(o.comboNum, this.X(x) + sx + (this.rot ? -R * 0.04 : 0), this.Y(y) + (this.rot ? 0 : R * 0.04));
    }
    g.globalAlpha = 1;
  }

  drawCircle(o, t, R) { this.drawHead(o, t, R, o.x, o.y); }

  drawSlider(o, t, R) {
    const g = this.g, p = this.p; const col = this.colours[(o.comboIdx - 1) % this.colours.length];
    let a = this.objAlpha(o, t);
    if (this.mods.includes('HD')) a = t < o.time ? a : Math.max(0, 1 - (t - o.time) / (o.endTime - o.time + 1)) * 0.6;
    else if (t < o.time) a = Math.min(1, (t - (o.time - p.preempt)) / p.fadeIn);
    if (o.done) a *= Math.max(0, 1 - (t - o.endTime) / 220);
    if (t > o.endTime && !o.done) a = 1;
    // snaking
    const snake = this.settings.snaking === false ? 1 : Math.min(1, Math.max(0, (t - (o.time - p.preempt)) / (p.preempt / 3)));
    const pts = o.poly;
    let n = pts.length; let lastPt = null;
    if (snake < 1) { const d = snake * o.pixLen; let i = 1; while (i < n && o.cum[i] < d) i++; n = i; lastPt = posAt(o, snake); }
    g.save(); g.globalAlpha = a; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(this.X(pts[0][0]), this.Y(pts[0][1]));
    for (let i = 1; i < n; i++) g.lineTo(this.X(pts[i][0]), this.Y(pts[i][1]));
    if (lastPt) g.lineTo(this.X(lastPt[0]), this.Y(lastPt[1]));
    g.strokeStyle = col; g.lineWidth = R * 2 * 0.98; g.stroke();
    g.strokeStyle = '#0d0f22'; g.lineWidth = R * 2 * 0.86; g.stroke();
    g.strokeStyle = col; g.globalAlpha = a * 0.16; g.lineWidth = R * 2 * 0.6; g.stroke();
    g.globalAlpha = a * 0.25; g.lineWidth = R * 0.25; g.strokeStyle = '#fff'; g.stroke();
    g.restore();
    // ticks
    if (t < o.endTime) {
      const curSpan = t < o.time ? 0 : Math.floor((t - o.time) / o.spanDur);
      g.fillStyle = '#fff';
      for (const e of o.els) if (e.type === 'tick' && e.span === curSpan && e.time > t) {
        const tp = posAt(o, e.frac); g.globalAlpha = a; g.beginPath(); g.arc(this.X(tp[0]), this.Y(tp[1]), Math.max(2, R * 0.12), 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
      // reverse arrows
      const spansLeft = o.slides - 1 - Math.max(0, curSpan);
      if (spansLeft > 0) {
        const atEnd = (Math.max(0, curSpan) % 2 === 0);
        const pos = atEnd ? pts[pts.length - 1] : pts[0];
        const nb = atEnd ? pts[Math.max(0, pts.length - 4)] : pts[Math.min(pts.length - 1, 3)];
        const ang = Math.atan2(nb[1] - pos[1], nb[0] - pos[0]);
        const pulse = 1 + 0.12 * (1 - this.beatPhase(t));
        g.save(); g.translate(this.X(pos[0]), this.Y(pos[1])); g.rotate(ang); g.scale(pulse, pulse);
        g.globalAlpha = a; g.strokeStyle = '#fff'; g.lineWidth = R * 0.14; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-R * 0.15, -R * 0.4); g.lineTo(R * 0.3, 0); g.lineTo(-R * 0.15, R * 0.4); g.stroke();
        g.restore();
      }
    }
    // tail circle faint
    if (t < o.endTime) {
      const ep = pts[pts.length - 1];
      if (snake >= 1) { g.globalAlpha = a * 0.5; g.strokeStyle = '#fff'; g.lineWidth = R * 0.07; g.beginPath(); g.arc(this.X(ep[0]), this.Y(ep[1]), R * 0.93, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1; }
    }
    // head
    if (!o.headDone || t - o.hitAt < 240) this.drawHead(o, t, R, o.x, o.y);
    // ball + follow circle
    if (t >= o.time && t <= o.endTime && o.ball) {
      const bx = this.X(o.ball[0]), by = this.Y(o.ball[1]);
      g.globalAlpha = 1; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 18;
      g.beginPath(); g.arc(bx, by, R * 0.8, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(bx, by, R * 0.45, 0, Math.PI * 2); g.fill();
      if (o.tracking) { g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 3; g.beginPath(); g.arc(bx, by, R * 2.1, 0, Math.PI * 2); g.stroke(); }
    }
  }

  drawSpinner(o, t) {
    const g = this.g, p = this.p; const cx = this.X(256), cy = this.Y(192);
    const appear = Math.min(1, Math.max(0, (t - (o.time - p.preempt * 0.5)) / 300));
    let a = appear; if (o.done) a *= Math.max(0, 1 - (t - o.endTime) / 250);
    if (a <= 0) return;
    const Rm = Math.min(this.VH * 0.42, 190 * this.sc);
    const prog = Math.min(1, o.rot / (Math.PI * 2) / o.need);
    const timeLeft = t < o.time ? 1 : Math.max(0, 1 - (t - o.time) / (o.endTime - o.time));
    g.save(); g.globalAlpha = a; g.translate(cx, cy);
    g.fillStyle = 'rgba(5,6,13,0.55)'; g.beginPath(); g.arc(0, 0, Rm * 1.05, 0, Math.PI * 2); g.fill();
    // time-left ring
    g.strokeStyle = 'rgba(255,255,255,0.15)'; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, Rm, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = '#ff40a0'; g.beginPath(); g.arc(0, 0, Rm, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * timeLeft); g.stroke();
    // progress fill
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, Rm * 0.9); grd.addColorStop(0, 'rgba(95,240,255,0)'); grd.addColorStop(1, prog >= 1 ? 'rgba(140,255,90,0.5)' : 'rgba(95,240,255,0.35)');
    g.fillStyle = grd; g.beginPath(); g.arc(0, 0, Rm * 0.9 * prog, 0, Math.PI * 2); g.fill();
    // rotating blades
    g.rotate(o.rot);
    g.strokeStyle = prog >= 1 ? '#8dff5a' : '#5ff0ff'; g.lineWidth = 4; g.shadowColor = g.strokeStyle; g.shadowBlur = 14;
    for (let i = 0; i < 3; i++) { g.rotate(Math.PI * 2 / 3); g.beginPath(); g.arc(0, 0, Rm * 0.7, 0, Math.PI * 0.45); g.stroke(); }
    g.shadowBlur = 0;
    g.rotate(-o.rot - 0);
    g.restore();
    g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    g.font = `900 ${Math.round(Rm * 0.18)}px Orbitron, system-ui, sans-serif`;
    this.text(prog >= 1 ? (o.bonusSpins ? `+${o.bonusSpins * 1000}` : 'CLEAR!') : 'SPIN!', cx, cy);
    g.font = `600 ${Math.round(Rm * 0.08)}px Orbitron, system-ui, sans-serif`; g.fillStyle = 'rgba(255,255,255,0.7)';
    if (this.rot) this.text(`${Math.round(o.rpm)} RPM`, cx - Rm * 0.75, cy); else g.fillText(`${Math.round(o.rpm)} RPM`, cx, cy + Rm * 0.75);
    g.globalAlpha = 1;
  }

  drawFlashlight(g) {
    const [x, y] = this.auto && this.autoCur ? this.autoCur : this.lastPtr;
    const r = (this.combo > 200 ? 0.62 : this.combo > 100 ? 0.8 : 1) * 210 * this.sc;
    const cx = this.X(x), cy = this.Y(y);
    const grd = g.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(0,0,0,0.97)');
    g.fillStyle = grd; g.fillRect(-50, -50, this.VW + 100, this.VH + 100);
  }

  drawHud(g, now, t, kiai, ph) {
    const W = this.W, L = this.ins.l + 14, Rr = W - this.ins.r - 14, T = this.ins.t, H = this.H - this.ins.b;
    g.save(); g.translate(0, T);
    // health bar
    const hw = this.rot ? Rr - L - 52 : Math.min(W * 0.36, 320);
    g.fillStyle = 'rgba(255,255,255,0.1)'; roundRect(g, L + 52, 16, hw, 8, 4); g.fill();
    const hg = g.createLinearGradient(L + 52, 0, L + 52 + hw, 0); hg.addColorStop(0, '#ff40a0'); hg.addColorStop(1, '#5ff0ff');
    g.fillStyle = this.health < 0.25 ? '#ff3d6e' : hg; roundRect(g, L + 52, 16, Math.max(8, hw * this.health), 8, 4); g.fill();
    // pause button
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.arc(L + 18, 22, 18, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.fillRect(L + 12, 15, 4, 14); g.fillRect(L + 20, 15, 4, 14);
    // score / acc
    g.textAlign = 'right'; g.textBaseline = 'top'; g.fillStyle = '#fff';
    const sy = this.rot ? 38 : 0;
    g.font = '800 28px Orbitron, system-ui, sans-serif';
    g.fillText(String(Math.round(this.dispScore)).padStart(8, '0'), Rr, 8 + sy);
    g.font = '600 16px Orbitron, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillText((this.acc * 100).toFixed(2) + '%', Rr, 42 + sy);
    // progress
    const total = this.endTime - (this.first ? this.first.time : 0);
    const prog = Math.max(0, Math.min(1, (t - (this.first ? this.first.time : 0)) / (total || 1)));
    g.strokeStyle = 'rgba(255,255,255,0.15)'; g.lineWidth = 3; g.beginPath(); g.arc(Rr - 118, 51 + sy, 8, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = t < (this.first ? this.first.time : 0) ? '#8dff5a' : '#fff'; g.beginPath(); g.arc(Rr - 118, 51 + sy, 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (t < (this.first ? this.first.time : 0) ? 1 : prog)); g.stroke();
    if (this.mods.length) { g.font = '700 12px Orbitron, system-ui, sans-serif'; g.fillStyle = '#ffc23d'; g.fillText(this.mods.join(' '), Rr, 64 + sy); }
    // combo
    const pop = Math.max(0, 1 - (now - this.comboPop) / 160);
    g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillStyle = '#fff';
    g.font = `900 ${Math.round(38 * (1 + pop * 0.18))}px Orbitron, system-ui, sans-serif`;
    if (this.combo > 0) { g.shadowColor = kiai ? '#ff40a0' : '#5ff0ff'; g.shadowBlur = 12; g.fillText(this.combo + 'x', L + 4, H - T - 16); g.shadowBlur = 0; }
    // hit error meter
    if (this.settings.errorBar !== false) {
      const cx = W / 2, y = H - T - 16, sc = 0.9; const w50 = this.p.w50 * sc, w100 = this.p.w100 * sc, w300 = this.p.w300 * sc;
      g.globalAlpha = 0.7;
      g.fillStyle = '#ffc23d'; g.fillRect(cx - w50, y - 3, w50 * 2, 6);
      g.fillStyle = '#8dff5a'; g.fillRect(cx - w100, y - 3, w100 * 2, 6);
      g.fillStyle = '#5ff0ff'; g.fillRect(cx - w300, y - 3, w300 * 2, 6);
      g.fillStyle = '#fff'; g.fillRect(cx - 1, y - 9, 2, 12);
      for (const m of this.errMarks) { const a = 1 - (now - m.t) / 3000; if (a <= 0) continue; g.globalAlpha = a; g.fillRect(cx + m.dt * sc - 1, y - 12, 2, 12); }
      this.errMarks = this.errMarks.filter(m => now - m.t < 3000);
      g.globalAlpha = 1;
    }
    if (this.skipVisible) {
      const bx = Rr - 150, by = H - T - 70;
      g.fillStyle = 'rgba(95,240,255,0.15)'; g.strokeStyle = '#5ff0ff'; g.lineWidth = 2; roundRect(g, bx, by, 150, 50, 14); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = '800 18px Orbitron, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('SKIP ▸▸', bx + 75, by + 26);
    }
    if (this.auto) { g.textAlign = 'center'; g.textBaseline = 'top'; g.font = '700 13px Orbitron, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillText('AUTOPLAY', W / 2, this.rot ? 96 : 10); }
    g.restore();
  }
}

function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
