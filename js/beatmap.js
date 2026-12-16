// Parser for the .osu text beatmap format (standard mode), slider paths, stacking, difficulty.
export function parseOsu(text) {
  const m = { general: {}, meta: {}, diff: {}, timing: [], objects: [], colours: [], bg: null, breaks: [] };
  let section = '';
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) { section = sec[1]; continue; }
    if (section === 'General' || section === 'Metadata' || section === 'Difficulty') {
      const i = line.indexOf(':'); if (i < 0) continue;
      const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
      (section === 'General' ? m.general : section === 'Metadata' ? m.meta : m.diff)[k] = v;
    } else if (section === 'Events') {
      const p = line.split(',');
      if ((p[0] === '0' || p[0] === 'Background') && p[1] === '0' && !m.bg) m.bg = p[2].replace(/"/g, '');
      if (p[0] === '2' || p[0] === 'Break') m.breaks.push({ start: +p[1], end: +p[2] });
    } else if (section === 'TimingPoints') {
      const p = line.split(',');
      const tp = { time: +p[0], beatLength: +p[1], meter: +(p[2] || 4), volume: +(p[5] || 100), uninherited: p[6] === undefined ? true : p[6] === '1', kiai: ((+p[7] || 0) & 1) === 1 };
      m.timing.push(tp);
    } else if (section === 'Colours') {
      const mm = line.match(/^Combo\d+\s*:\s*(\d+),(\d+),(\d+)/);
      if (mm) m.colours.push([+mm[1], +mm[2], +mm[3]]);
    } else if (section === 'HitObjects') {
      const p = line.split(',');
      const type = +p[3];
      const o = { x: +p[0], y: +p[1], time: +p[2], newCombo: (type & 4) !== 0, comboSkip: (type >> 4) & 7, hitSound: +p[4] || 0 };
      if (type & 1) o.kind = 'circle';
      else if (type & 2) {
        o.kind = 'slider';
        const cp = p[5].split('|');
        o.curveType = cp[0];
        o.points = [[o.x, o.y]].concat(cp.slice(1).map(s => s.split(':').map(Number)));
        o.slides = +p[6] || 1;
        o.length = +p[7] || 0;
        o.edgeSounds = p[8] ? p[8].split('|').map(Number) : null;
      } else if (type & 8) { o.kind = 'spinner'; o.endTime = +p[5]; o.x = 256; o.y = 192; }
      else continue;
      m.objects.push(o);
    }
  }
  const g = m.general, d = m.diff, md = m.meta;
  m.mode = +(g.Mode || 0);
  m.audio = g.AudioFilename || '';
  m.leadIn = +(g.AudioLeadIn || 0);
  m.previewTime = +(g.PreviewTime || -1);
  m.stackLeniency = +(g.StackLeniency || 0.7);
  m.title = md.Title || 'Unknown'; m.titleU = md.TitleUnicode || m.title;
  m.artist = md.Artist || 'Unknown'; m.creator = md.Creator || ''; m.version = md.Version || 'Normal';
  m.HP = +(d.HPDrainRate ?? 5); m.CS = +(d.CircleSize ?? 5); m.OD = +(d.OverallDifficulty ?? 5);
  m.AR = d.ApproachRate !== undefined ? +d.ApproachRate : m.OD;
  m.SM = +(d.SliderMultiplier || 1.4); m.TR = +(d.SliderTickRate || 1);
  m.timing.sort((a, b) => a.time - b.time);
  return m;
}

// ---------- slider curves ----------
function bezier(pts) {
  const n = Math.max(8, Math.min(200, Math.ceil(approxLen(pts) / 4)));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; let tmp = pts.map(p => [p[0], p[1]]);
    for (let k = tmp.length - 1; k > 0; k--) for (let j = 0; j < k; j++) {
      tmp[j][0] += (tmp[j + 1][0] - tmp[j][0]) * t; tmp[j][1] += (tmp[j + 1][1] - tmp[j][1]) * t;
    }
    out.push(tmp[0]);
  }
  return out;
}
function approxLen(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; }
function perfect(a, b, c) {
  const D = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(D) < 1e-3) return null;
  const A = a[0] ** 2 + a[1] ** 2, B = b[0] ** 2 + b[1] ** 2, C = c[0] ** 2 + c[1] ** 2;
  const cx = (A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / D;
  const cy = (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / D;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  let t0 = Math.atan2(a[1] - cy, a[0] - cx), t1 = Math.atan2(b[1] - cy, b[0] - cx), t2 = Math.atan2(c[1] - cy, c[0] - cx);
  const norm = x => { while (x < 0) x += 2 * Math.PI; while (x >= 2 * Math.PI) x -= 2 * Math.PI; return x; };
  let dir = 1, d1 = norm(t1 - t0), d2 = norm(t2 - t0);
  if (d1 > d2) { dir = -1; d2 = 2 * Math.PI - d2; }
  const n = Math.max(8, Math.ceil(r * d2 / 4));
  const out = [];
  for (let i = 0; i <= n; i++) { const t = t0 + dir * d2 * i / n; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return out;
}
function catmull(pts) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    for (let s = 0; s < 20; s++) {
      const t = s / 20, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function buildPath(o) {
  const pts = o.points;
  let poly = [];
  if (o.curveType === 'P' && pts.length === 3) poly = perfect(pts[0], pts[1], pts[2]) || bezier(pts);
  else if (o.curveType === 'C') poly = catmull(pts);
  else if (o.curveType === 'L') poly = pts.map(p => [p[0], p[1]]);
  else {
    let seg = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      seg.push(pts[i]);
      const last = i === pts.length - 1;
      const red = !last && pts[i][0] === pts[i + 1][0] && pts[i][1] === pts[i + 1][1];
      if (red || last) {
        const b = seg.length === 2 ? seg : bezier(seg);
        poly.push(...(poly.length ? b.slice(1) : b));
        seg = [pts[i]]; if (red) i++;
      }
    }
  }
  // cumulative lengths, then trim/extend to declared length
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  let L = o.length > 0 ? o.length : cum[cum.length - 1];
  const total = cum[cum.length - 1];
  if (total < L && poly.length >= 2) {
    const a = poly[poly.length - 2], b = poly[poly.length - 1];
    const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ext = L - total;
    poly[poly.length - 1] = [b[0] + (b[0] - a[0]) / dl * ext, b[1] + (b[1] - a[1]) / dl * ext];
    cum[cum.length - 1] = L;
  } else if (total > L) {
    let i = 1; while (i < cum.length && cum[i] < L) i++;
    if (i < cum.length) {
      const f = (L - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      poly[i] = [poly[i - 1][0] + (poly[i][0] - poly[i - 1][0]) * f, poly[i - 1][1] + (poly[i][1] - poly[i - 1][1]) * f];
      cum[i] = L; poly.length = i + 1; cum.length = i + 1;
    }
  }
  if (poly.length < 2) { poly = [pts[0], pts[0]]; cum.length = 0; cum.push(0, 0.001); L = 0.001; }
  o.poly = poly; o.cum = cum; o.pixLen = L;
}

export function posAt(o, p) { // p in [0,1] along path
  const d = p * o.pixLen, cum = o.cum, poly = o.poly;
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid; else hi = mid; }
  const f = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return [poly[lo][0] + (poly[hi][0] - poly[lo][0]) * f, poly[lo][1] + (poly[hi][1] - poly[lo][1]) * f];
}

// ---------- prepare map for play with mods ----------
export const MODS = {
  EZ: { name: 'Easy', mult: 0.5, desc: 'Bigger circles, slower approach, more forgiving' },
  NF: { name: 'No Fail', mult: 0.5, desc: 'You can\'t fail, no matter what' },
  HT: { name: 'Half Time', mult: 0.3, desc: '0.75x speed' },
  HR: { name: 'Hard Rock', mult: 1.06, desc: 'Everything harder, playfield flipped' },
  DT: { name: 'Double Time', mult: 1.12, desc: '1.5x speed' },
  HD: { name: 'Hidden', mult: 1.06, desc: 'Circles fade out before you hit them' },
  FL: { name: 'Flashlight', mult: 1.12, desc: 'Only see around your last touch' },
  AT: { name: 'Auto', mult: 0, desc: 'Watch a perfect play (not saved)' },
};
export function modMultiplier(mods) { return mods.reduce((a, k) => a * (MODS[k] ? MODS[k].mult : 1), 1); }
export function rateOf(mods) { return mods.includes('DT') ? 1.5 : mods.includes('HT') ? 0.75 : 1; }

export function arToMs(ar) { return ar < 5 ? 1200 + 600 * (5 - ar) / 5 : 1200 - 750 * (ar - 5) / 5; }

export function prepare(map, mods = []) {
  let { CS, AR, OD, HP } = map;
  if (mods.includes('HR')) { CS = Math.min(10, CS * 1.3); AR = Math.min(10, AR * 1.4); OD = Math.min(10, OD * 1.4); HP = Math.min(10, HP * 1.4); }
  if (mods.includes('EZ')) { CS *= 0.5; AR *= 0.5; OD *= 0.5; HP *= 0.5; }
  const flip = mods.includes('HR');
  const radius = 54.4 - 4.48 * CS;
  const preempt = arToMs(AR);
  const w300 = 80 - 6 * OD, w100 = 140 - 8 * OD, w50 = 200 - 10 * OD;
  const red = map.timing.filter(t => t.uninherited);
  const objs = [];
  let combo = 0, comboIdx = 0, ti = 0, ri = 0;
  const allT = map.timing;
  for (let i = 0; i < map.objects.length; i++) {
    const s = map.objects[i];
    const o = Object.assign({}, s);
    if (flip) { o.y = 384 - o.y; if (o.points) o.points = o.points.map(p => [p[0], 384 - p[0 + 1]]); }
    if (i === 0 || o.newCombo || o.kind === 'spinner') { comboIdx += 1 + (i === 0 ? 0 : o.comboSkip); combo = 0; }
    if (o.kind === 'spinner') { /* spinners don't show numbers */ }
    combo++;
    o.comboNum = combo; o.comboIdx = comboIdx;
    // timing point lookup
    let beat = red.length ? red[0].beatLength : 500, sv = 1, vol = 100, kiai = false;
    for (const t of red) { if (t.time <= o.time + 1) beat = t.beatLength; else break; }
    for (const t of allT) {
      if (t.time > o.time + 1) break;
      vol = t.volume; kiai = t.kiai;
      if (t.uninherited) sv = 1; else sv = t.beatLength < 0 ? Math.min(10, Math.max(0.1, -100 / t.beatLength)) : 1;
    }
    o.volume = vol;
    if (o.kind === 'slider') {
      buildPath(o);
      const pxPerBeat = map.SM * 100 * sv;
      o.spanDur = o.pixLen / pxPerBeat * beat;
      o.endTime = o.time + o.spanDur * o.slides;
      // ticks (as fraction of a span)
      const tickDist = pxPerBeat / map.TR;
      o.ticks = [];
      if (tickDist > 0 && o.pixLen > 0) for (let d = tickDist; d < o.pixLen - tickDist * 0.1; d += tickDist) o.ticks.push(d / o.pixLen);
      if (o.ticks.length > 32) o.ticks.length = 32;
      o.endPos = posAt(o, o.slides % 2 ? 1 : 0);
    } else if (o.kind === 'circle') { o.endTime = o.time; o.endPos = [o.x, o.y]; }
    else o.endPos = [256, 192];
    o.stack = 0;
    objs.push(o);
  }
  // stacking (simplified osu! stable algorithm)
  const stackThresh = preempt * map.stackLeniency;
  for (let i = objs.length - 1; i > 0; i--) {
    let n = i; const oi = objs[i];
    if (oi.stack !== 0 || oi.kind === 'spinner') continue;
    while (--n >= 0) {
      const on = objs[n];
      if (on.kind === 'spinner') continue;
      if (oi.time - on.endTime > stackThresh) break;
      if (on.kind === 'slider' && Math.hypot(on.endPos[0] - oi.x, on.endPos[1] - oi.y) < 3) {
        let off = oi.stack - on.stack + 1;
        for (let j = n + 1; j <= i; j++) if (Math.hypot(on.endPos[0] - objs[j].x, on.endPos[1] - objs[j].y) < 3) objs[j].stack -= off;
        break;
      }
      if (Math.hypot(on.x - oi.x, on.y - oi.y) < 3) { on.stack = oi.stack + 1; i; }
    }
  }
  const stackOff = radius / 10;
  for (const o of objs) if (o.stack) {
    const dx = -o.stack * stackOff * (flip ? 1 : 1), dy = -o.stack * stackOff * (flip ? -1 : 1);
    o.x += dx; o.y += dy;
    if (o.poly) { o.poly = o.poly.map(p => [p[0] + dx, p[1] + dy]); o.endPos = [o.endPos[0] + dx, o.endPos[1] + dy]; }
  }
  // spinner requirements
  for (const o of objs) if (o.kind === 'spinner') {
    const dur = (o.endTime - o.time) / 1000;
    o.need = Math.max(1, dur * (OD > 5 ? 1.5 + 0.2 * OD : 1.5 + 0.12 * OD) * 0.6);
  }
  const diffMult = Math.round((map.HP + map.CS + map.OD) / 38 * 5) || 2;
  return { objs, radius, preempt, fadeIn: Math.min(400, preempt * 0.66), w300, w100, w50, HP, OD, CS, AR, rate: rateOf(mods), mods, diffMult, flip };
}

export function mapLength(map) {
  const o = map.objects; if (!o.length) return 0;
  const last = o[o.length - 1];
  return (last.endTime || last.time) + 0;
}

export function bpmOf(map) {
  const red = map.timing.filter(t => t.uninherited && t.beatLength > 0);
  if (!red.length) return 0;
  const bpms = red.map(t => 60000 / t.beatLength);
  return { min: Math.round(Math.min(...bpms)), max: Math.round(Math.max(...bpms)), main: Math.round(60000 / red[0].beatLength) };
}

// Rough star estimate from jump distance + note density
export function estimateStars(map, mods = []) {
  const p = prepare(map, mods); const objs = p.objs; const rate = p.rate;
  if (objs.length < 2) return 0;
  const strains = [];
  for (let i = 1; i < objs.length; i++) {
    const a = objs[i - 1], b = objs[i];
    const dt = Math.max(40, (b.time - (a.kind === 'slider' ? a.time : a.endTime)) / rate);
    const from = a.kind === 'slider' ? a.endPos : [a.x, a.y];
    let d = Math.hypot(b.x - from[0], b.y - from[1]) / (2 * p.radius);
    if (a.kind === 'slider') d += a.pixLen / (2 * p.radius) * 0.35;
    strains.push((d + 0.5) / (dt / 1000));
  }
  strains.sort((a, b) => b - a);
  const top = strains.slice(0, Math.max(1, Math.ceil(strains.length * 0.12)));
  const s = top.reduce((a, b) => a + b, 0) / top.length;
  const lenBonus = 1 + Math.min(0.15, objs.length / 6000);
  return Math.max(0.5, 1.0 * Math.sqrt(s) * lenBonus * (p.AR > 9.5 ? 1.05 : 1));
}
