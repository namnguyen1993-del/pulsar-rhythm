// Built-in original demo track "Neon Drift": synthesized music + generated beatmaps.
export const DEMO_ID = 'builtin-neon-drift';
const BPM = 128, BEAT = 60000 / BPM, BAR = BEAT * 4, BARS = 34;

export async function renderDemoAudio() {
  const sr = 32000, dur = BARS * BAR / 1000 + 1.5;
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OC(1, Math.ceil(sr * dur), sr);
  const master = ctx.createGain(); master.gain.value = 0.55;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp); comp.connect(ctx.destination);
  const s = ms => ms / 1000;
  // noise buffer
  const nb = ctx.createBuffer(1, sr, sr); const nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const hpf = ctx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 7000; hpf.connect(master);
  const kick = t => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(1.0, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.4);
  };
  const hat = (t, v = 0.25, len = 0.05) => {
    const n = ctx.createBufferSource(), g = ctx.createGain(); n.buffer = nb;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    n.connect(g); g.connect(hpf); n.start(t, Math.random() * 0.5); n.stop(t + len + 0.01);
  };
  const snare = t => {
    const n = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(); n.buffer = nb; f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.7;
    g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(f); f.connect(g); g.connect(master); n.start(t); n.stop(t + 0.2);
    const o = ctx.createOscillator(), g2 = ctx.createGain(); o.frequency.value = 200; g2.gain.setValueAtTime(0.4, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g2); g2.connect(master); o.start(t); o.stop(t + 0.12);
  };
  const tone = (t, f, len, type, vol, cutoff) => {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f;
    let out = o;
    if (cutoff) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(cutoff * 2.5, t); lp.frequency.exponentialRampToValueAtTime(cutoff, t + len); o.connect(lp); out = lp; }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    out.connect(g); g.connect(master); o.start(t); o.stop(t + len + 0.02);
  };
  const N = m => 440 * Math.pow(2, (m - 69) / 12);
  const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  const roots = [45, 41, 48, 43];
  const arpPat = [0, 1, 2, 1, 0, 2, 1, 2];
  for (let bar = 0; bar < BARS; bar++) {
    const t0 = bar * BAR; const ci = bar % 4; const ch = chords[ci];
    const kiai = bar >= 16 && bar < 28, outro = bar >= 28, intro = bar < 8, end = bar >= 32;
    for (let b = 0; b < 4; b++) {
      const tb = s(t0 + b * BEAT);
      if (!end || b === 0 && bar === 32) kick(tb);
      if (end) continue;
      hat(s(t0 + b * BEAT + BEAT / 2), 0.22);
      if (kiai) { hat(s(t0 + b * BEAT + BEAT / 4), 0.08); hat(s(t0 + b * BEAT + 3 * BEAT / 4), 0.08); }
      if (!intro && (b === 1 || b === 3)) snare(tb);
      // bass 8ths
      for (let e = 0; e < 2; e++) tone(s(t0 + b * BEAT + e * BEAT / 2), N(roots[ci] - 12 + (e ? 12 : 0)), 0.2, 'sawtooth', 0.28, 500);
    }
    if (end) continue;
    if (!intro) for (const m of ch) tone(s(t0), N(m), BAR / 1000 * 0.95, 'triangle', 0.09, 2400);
    if (kiai || outro) for (let i = 0; i < 16; i++) {
      const m = ch[arpPat[i % 8]] + 12 + (i >= 8 && kiai ? 12 : 0);
      tone(s(t0 + i * BEAT / 4), N(m), 0.14, 'square', 0.06, 3000);
    }
    if (kiai && bar % 2 === 0) { // lead melody
      const mel = [ch[2] + 12, ch[1] + 12, ch[2] + 12, ch[0] + 24];
      mel.forEach((m, i) => tone(s(t0 + i * BEAT), N(m), 0.4, 'sawtooth', 0.07, 2200));
    }
  }
  return await ctx.startRendering();
}

function rng(seed) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }

function genMap(level) {
  const R = rng(level === 0 ? 7 : level === 1 ? 42 : 1337);
  const cfg = [
    { name: 'Easy', AR: 4, CS: 3, OD: 3, HP: 3, SM: 1.0, step: 2, spacing: 110, start: 2 },
    { name: 'Normal', AR: 6, CS: 4, OD: 5, HP: 5, SM: 1.4, step: 1, spacing: 130, start: 2 },
    { name: 'Hard', AR: 8.5, CS: 4.5, OD: 7, HP: 6, SM: 1.8, step: 1, spacing: 170, start: 2 },
  ][level];
  const objs = [];
  let pos = [256, 192], ang = -Math.PI / 2;
  const inb = p => p[0] > 40 && p[0] < 472 && p[1] > 40 && p[1] < 344;
  const step = (dist) => {
    for (let k = 0; k < 24; k++) {
      const n = [pos[0] + Math.cos(ang) * dist, pos[1] + Math.sin(ang) * dist];
      if (inb(n)) return n;
      ang += 0.6 + R() * 0.5;
    }
    return [256 + (R() - 0.5) * 200, 192 + (R() - 0.5) * 150];
  };
  let lastEndBeat = -10;
  const add = (beat, kind, extra = {}) => {
    const t = Math.round(beat * BEAT);
    const bar = Math.floor(beat / 4), b = beat - bar * 4;
    const kiai = bar >= 16 && bar < 28;
    let hs = 0; if (kiai && b === 0) hs |= 4; if (kiai && (b === 1 || b === 3)) hs |= 8; if (!kiai && b === 0 && R() < 0.4) hs |= 2;
    const nc = b === 0 || extra.nc ? 4 : 0;
    if (kind === 'circle') { objs.push(`${Math.round(pos[0])},${Math.round(pos[1])},${t},${1 | nc},${hs},0:0:0:0:`); }
    else if (kind === 'slider') {
      const { beats, slides } = extra;
      const sv = kiai && level > 0 ? 1.25 : 1;
      const len = cfg.SM * 100 * sv * beats;
      const a = pos;
      let endP; let tries = 0;
      do { endP = [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len]; if (!inb(endP)) ang += 0.7; } while (!inb(endP) && ++tries < 12);
      if (!inb(endP)) { objs.push(`${Math.round(a[0])},${Math.round(a[1])},${t},${1 | nc},${hs},0:0:0:0:`); return; }
      let curve;
      if (R() < 0.5) curve = `L|${Math.round(endP[0])}:${Math.round(endP[1])}`;
      else {
        const mx = (a[0] + endP[0]) / 2, my = (a[1] + endP[1]) / 2, px = -Math.sin(ang), py = Math.cos(ang); const bend = (R() < 0.5 ? -1 : 1) * len * 0.22;
        let mid = [mx + px * bend, my + py * bend]; if (!inb(mid)) mid = [mx - px * bend, my - py * bend];
        curve = `P|${Math.round(mid[0])}:${Math.round(mid[1])}|${Math.round(endP[0])}:${Math.round(endP[1])}`;
      }
      objs.push(`${Math.round(a[0])},${Math.round(a[1])},${t},${2 | nc},${hs},${curve},${slides},${len.toFixed(2)}`);
      if (slides % 2) pos = endP;
    }
  };
  const firstBeat = cfg.start * 4, lastBeat = 28 * 4;
  for (let beat = firstBeat; beat < lastBeat; beat += cfg.step) {
    const bar = Math.floor(beat / 4), b = beat % 4, kiai = bar >= 16;
    if (beat < lastEndBeat) continue;
    if (beat > firstBeat) { ang += (R() - 0.5) * (level === 2 && kiai ? 2.6 : 1.6); pos = step(cfg.spacing * (level === 2 && kiai ? 1.25 : 1) * (0.8 + R() * 0.4) * (cfg.step === 2 ? 1 : 0.75)); }
    const r = R();
    if (level === 0) {
      if (b === 0 && r < 0.6) { add(beat, 'slider', { beats: 2, slides: 1 }); lastEndBeat = beat + 4; continue; }
      add(beat, 'circle');
    } else if (level === 1) {
      if ((b === 0 || b === 2) && r < 0.45) { const rev = R() < 0.3 ? 2 : 1; add(beat, 'slider', { beats: 1, slides: rev }); lastEndBeat = beat + 1 * rev + 1; continue; }
      add(beat, 'circle');
      if (kiai && b === 3 && R() < 0.5) { ang += 0.4; pos = step(70); add(beat + 0.5, 'circle'); }
    } else {
      if (b === 0 && r < 0.35) { add(beat, 'slider', { beats: 0.5, slides: R() < 0.4 ? 3 : 1 }); lastEndBeat = beat + 2; continue; }
      add(beat, 'circle');
      if (kiai || R() < 0.4) { ang += (R() - 0.5) * 1.2; pos = step(kiai ? 95 : 80); add(beat + 0.5, 'circle'); }
    }
  }
  // spinner over the outro
  objs.push(`256,192,${Math.round(28 * BAR + BEAT)},12,4,${Math.round(31 * BAR + 2 * BEAT)},0:0:0:0:`);
  objs.push(`256,192,${Math.round(32 * BAR)},5,4,0:0:0:0:`);
  return `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 1000
PreviewTime: ${Math.round(16 * BAR)}
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Neon Drift
TitleUnicode:Neon Drift
Artist:Pulsar
Creator:Pulsar
Version:${cfg.name}

[Difficulty]
HPDrainRate:${cfg.HP}
CircleSize:${cfg.CS}
OverallDifficulty:${cfg.OD}
ApproachRate:${cfg.AR}
SliderMultiplier:${cfg.SM}
SliderTickRate:1

[TimingPoints]
0,${BEAT},4,1,0,70,1,0
${Math.round(16 * BAR)},-80,4,1,0,90,0,1
${Math.round(28 * BAR)},-100,4,1,0,70,0,0

[Colours]
Combo1 : 0,229,255
Combo2 : 255,64,160
Combo3 : 140,255,90
Combo4 : 255,190,40

[HitObjects]
${objs.join('\n')}
`;
}

export function demoSet() {
  const files = {};
  ['Easy', 'Normal', 'Hard'].forEach((n, i) => { files[`Pulsar - Neon Drift (Pulsar) [${n}].osu`] = new Blob([genMap(i)], { type: 'text/plain' }); });
  return { id: DEMO_ID, builtin: true, files, added: 0 };
}
