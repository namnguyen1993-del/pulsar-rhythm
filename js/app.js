import { db } from './db.js';
import { readZip } from './zip.js';
import { parseOsu, estimateStars, bpmOf, mapLength, MODS, modMultiplier, rateOf } from './beatmap.js';
import { audio } from './audio.js';
import { Game, gradeOf, JN, fullHeight } from './game.js';
const gr = s => (s.passed ? gradeOf(s) : 'F');
const grLabel = g => g.replace('X', 'SS').replace('H', '');
import { demoSet, renderDemoAudio, DEMO_ID } from './demo.js';
import { searchSets, downloadSet } from './browse.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DEFAULTS = { name: 'Player', musicVol: 0.8, sfxVol: 0.7, offset: 0, dim: 0.75, playfield: 1, errorBar: true, show300: false, particles: true, snaking: true };
const S = { settings: { ...DEFAULTS }, sets: [], sel: null, mods: new Set(), sort: 'added', search: '', game: null, bufCache: new Map(), urlCache: new Map(), screen: 'title', lastResult: null };

// ---------------- helpers ----------------
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
function loading(on, text = 'Loading…') { $('#loading').classList.toggle('show', on); $('#loadingText').textContent = text; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function fmtTime(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function fmtNum(n) { return Math.round(n).toLocaleString('en-US'); }
function starColor(s) { const stops = [[0, '#4fc0ff'], [2, '#4fffd5'], [2.7, '#7cff4f'], [3.5, '#f6f05c'], [4.5, '#ff8068'], [5.5, '#ff4e6f'], [6.5, '#c645b8'], [7.5, '#6563de'], [9, '#18158e']]; let c = stops[0][1]; for (const [v, col] of stops) if (s >= v) c = col; return c; }
// Files are stored as ArrayBuffers (Safari can lose or hang on Blobs kept in IndexedDB); hand out fresh in-memory Blobs.
function asBlob(v) { return v instanceof Blob ? v : new Blob([v]); }
function findFile(set, name) {
  if (!name) return null; const n = name.replace(/\\/g, '/').toLowerCase();
  for (const k of Object.keys(set.files)) if (k.replace(/\\/g, '/').toLowerCase() === n) return asBlob(set.files[k]);
  for (const k of Object.keys(set.files)) if (k.toLowerCase().split('/').pop() === n.split('/').pop()) return asBlob(set.files[k]);
  return null;
}
function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]); }
function bgUrl(set, m) {
  const key = set.id + '|' + m.bg; if (S.urlCache.has(key)) return S.urlCache.get(key);
  const f = findFile(set, m.bg); const url = f ? URL.createObjectURL(f) : null; S.urlCache.set(key, url); return url;
}
const isLandscape = () => window.innerWidth > window.innerHeight;
function mapKey(setId, file) { return setId + '/' + file; }

// performance rating for a single play (our own formula)
function perf(sc) {
  if (!sc.passed || !sc.stars) return 0;
  const comboF = Math.pow(Math.min(1, sc.maxCombo / Math.max(1, sc.totalCombo || sc.maxCombo)), 0.6);
  const missF = Math.pow(0.97, sc.nMiss);
  let mod = 1; if (sc.mods.includes('HD')) mod *= 1.06; if (sc.mods.includes('FL')) mod *= 1.12; if (sc.mods.includes('NF')) mod *= 0.9; if (sc.mods.includes('EZ')) mod *= 0.6;
  return Math.pow(sc.stars, 2.4) * 6 * Math.pow(sc.acc, 9) * comboF * missF * mod;
}

// ---------------- settings ----------------
async function loadSettings() { const s = await db.get('settings'); S.settings = { ...DEFAULTS, ...(s || {}) }; audio.setVolumes(S.settings.musicVol, S.settings.sfxVol); }
function saveSettings() { db.set('settings', S.settings); audio.setVolumes(S.settings.musicVol, S.settings.sfxVol); }

// ---------------- import ----------------
async function buildSet(files, opts = {}) {
  // files: {name: Blob|Uint8Array}
  const blobs = {};
  for (const [k, v] of Object.entries(files)) blobs[k] = v instanceof Blob ? v : new Blob([v]);
  const osuNames = Object.keys(blobs).filter(n => n.toLowerCase().endsWith('.osu'));
  if (!osuNames.length) throw new Error('No .osu difficulty files found');
  const maps = []; let skipped = 0; let setIdNum = 0; let first = null;
  for (const n of osuNames) {
    const text = await blobs[n].text();
    const m = parseOsu(text);
    if (m.mode !== 0) { skipped++; continue; }
    if (!m.objects.length) continue;
    first = first || m;
    setIdNum = setIdNum || +(m.meta.BeatmapSetID || 0);
    const bpm = bpmOf(m);
    maps.push({ file: n, title: m.title, titleU: m.titleU, artist: m.artist, creator: m.creator, version: m.version, stars: +estimateStars(m).toFixed(2),
      CS: m.CS, AR: m.AR, OD: m.OD, HP: m.HP, bpm, length: mapLength(m) - (m.objects[0]?.time || 0), objects: m.objects.length, audio: m.audio, bg: m.bg, preview: m.previewTime,
      circles: m.objects.filter(o => o.kind === 'circle').length, sliders: m.objects.filter(o => o.kind === 'slider').length, spinners: m.objects.filter(o => o.kind === 'spinner').length });
  }
  if (!maps.length) throw new Error(skipped ? 'Only taiko/catch/mania difficulties in this set; TAPZ! plays standard maps' : 'No playable difficulties');
  maps.sort((a, b) => a.stars - b.stars);
  const id = opts.id || (setIdNum > 0 ? 'set-' + setIdNum : 'h-' + hash(first.title + '|' + first.artist + '|' + first.creator));
  // keep only the files we need (difficulties, audio, backgrounds)
  const need = new Set(osuNames.map(n => n.toLowerCase()));
  for (const m of maps) { if (m.audio) need.add(m.audio.toLowerCase()); if (m.bg) need.add(m.bg.replace(/\\/g, '/').toLowerCase()); }
  const kept = {};
  for (const [k, v] of Object.entries(blobs)) { const kk = k.replace(/\\/g, '/').toLowerCase(); if (need.has(kk) || need.has(kk.split('/').pop())) kept[k] = await v.arrayBuffer(); }
  return { id, files: kept, maps, title: first.title, artist: first.artist, creator: first.creator, added: opts.added ?? Date.now(), builtin: !!opts.builtin, skipped };
}

async function importFiles(fileList) {
  const list = [...fileList]; if (!list.length) return;
  loading(true, 'Importing…');
  let ok = 0, fail = 0, lastId = null; const loose = {};
  for (const f of list) {
    try {
      const lower = f.name.toLowerCase();
      const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
      const isZip = head[0] === 0x50 && head[1] === 0x4b;
      if (isZip || lower.endsWith('.osz') || lower.endsWith('.zip')) {
        $('#loadingText').textContent = `Importing ${f.name}…`;
        const files = await readZip(await f.arrayBuffer());
        const set = await buildSet(files);
        await db.putSet(set); ok++; lastId = set.id;
        if (set.skipped) toast(`${set.skipped} non-standard difficulties skipped`);
      } else loose[f.name] = f;
    } catch (e) { console.error(e); fail++; toast(`${f.name}: ${e.message}`, 4000); }
  }
  if (Object.keys(loose).length) {
    try { const set = await buildSet(loose); await db.putSet(set); ok++; lastId = set.id; }
    catch (e) { fail++; toast(e.message, 4000); }
  }
  await loadSets();
  loading(false);
  if (ok) { toast(`Imported ${ok} beatmap set${ok > 1 ? 's' : ''}${fail ? `, ${fail} failed` : ''}`); const s = S.sets.find(x => x.id === lastId); if (s) { S.sel = { setId: s.id, file: s.maps[s.maps.length > 1 ? 1 : 0].file }; } go('select'); }
}

async function loadSets() {
  S.sets = await db.allSets();
  // migrate sets saved with Blob files to ArrayBuffers
  for (const set of S.sets) {
    if (set.builtin || !Object.values(set.files).some(v => v instanceof Blob)) continue;
    try {
      for (const k of Object.keys(set.files)) if (set.files[k] instanceof Blob) set.files[k] = await withTimeout(set.files[k].arrayBuffer(), 15000, 'read timeout');
      await db.putSet(set);
    } catch (e) { console.warn('migrate failed', set.id, e); set.broken = true; }
  }
  const oldDemo = S.sets.find(s => s.id === DEMO_ID);
  if (oldDemo && oldDemo.artist !== 'TAPZ!') { S.sets = S.sets.filter(s => s !== oldDemo); }
  if (!S.sets.some(s => s.id === DEMO_ID)) {
    const d = demoSet(); const set = await buildSet(d.files, { id: DEMO_ID, builtin: true, added: 0 });
    await db.putSet(set); S.sets.push(set);
  }
}

// ---------------- audio buffers ----------------
async function demoBuffer() {
  audio.init();
  const cached = await db.get('demoAudio-v1');
  if (cached && cached.pcm) {
    const pcm = new Int16Array(cached.pcm);
    const b = audio.ctx.createBuffer(1, pcm.length, cached.sr); const d = b.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32767;
    return b;
  }
  const buf = await renderDemoAudio();
  const d = buf.getChannelData(0); const pcm = new Int16Array(d.length);
  for (let i = 0; i < d.length; i++) pcm[i] = Math.max(-1, Math.min(1, d[i])) * 32767;
  db.set('demoAudio-v1', { sr: buf.sampleRate, pcm: pcm.buffer }).catch(() => {});
  return buf;
}
async function getBuffer(set, m) {
  const key = set.id + '|' + (m.audio || '').toLowerCase();
  if (S.bufCache.has(key)) return S.bufCache.get(key);
  // one decode per song at a time (preview and PLAY used to decode the same song twice)
  S.decoding = S.decoding || new Map();
  if (S.decoding.has(key)) return S.decoding.get(key);
  const job = (async () => {
    let buf;
    if (set.id === DEMO_ID) buf = await demoBuffer();
    else {
      const f = findFile(set, m.audio); if (!f) throw new Error('Audio file missing from this beatmap');
      const bytes = await withTimeout(f.arrayBuffer(), 15000, 'Couldn\'t read this song from storage. Delete it and download it again.');
      try { buf = await withTimeout(audio.decode(bytes), 30000, 'decode timeout'); }
      catch (e) { throw new Error('Your phone can\'t decode this song\'s audio (' + (m.audio.split('.').pop() || '?') + ')'); }
    }
    if (S.bufCache.size > 1) S.bufCache.delete(S.bufCache.keys().next().value);
    S.bufCache.set(key, buf);
    return buf;
  })();
  S.decoding.set(key, job);
  try { return await job; } finally { S.decoding.delete(key); }
}

// ---------------- navigation ----------------
function go(name) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  $('#' + name).classList.add('active');
  S.screen = name;
  if (name === 'select') renderSelect();
  if (name === 'profile') renderProfile();
  if (name === 'settings') renderSettings();
  if (name === 'browse') openBrowse(); else stopBrPreview();
  if (name === 'title') { $('#title').classList.add('open'); }
  audio.play('ui', 0.6);
}

// ---------------- title / menu ----------------
let menuOpened = false;
function openMenu() {
  audio.init();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (!menuOpened) { menuOpened = true; audio.play('uiBig'); $('#title').classList.add('open'); playMenuMusic(); }
}
async function playMenuMusic() {
  const pick = selectedMap() || (() => { const s = S.sets[Math.floor(Math.random() * S.sets.length)]; return s ? { set: s, m: s.maps[0] } : null; })();
  if (!pick) return;
  if (!S.sel) S.sel = { setId: pick.set.id, file: pick.m.file };
  await previewSelected();
}
let previewKey = null;
async function previewSelected() {
  const p = selectedMap(); if (!p) return;
  const key = p.set.id + '|' + p.m.audio;
  updateNowPlaying(p);
  if (previewKey === key && audio.prev) return;
  previewKey = key;
  try {
    const buf = await getBuffer(p.set, p.m);
    if (previewKey !== key || S.game) return;
    audio.preview(buf, p.m.preview > 0 ? p.m.preview : buf.duration * 400);
    S.previewBpm = p.m.bpm && p.m.bpm.main || 120;
    S.previewOffset = 0;
    // try to read the first red line offset for beat sync
    const txt = await findFile(p.set, p.m.file)?.text();
    if (txt) { const pm = parseOsu(txt); const red = pm.timing.find(t => t.uninherited); if (red) { S.previewOffset = red.time; S.previewBeat = red.beatLength; } }
  } catch (e) { console.warn(e); }
}
function updateNowPlaying(p) { $('#nowPlaying').innerHTML = `♪ <b>${esc(p.m.title)}</b> — ${esc(p.m.artist)}`; }
function selectedMap() {
  if (!S.sel) return null;
  const set = S.sets.find(s => s.id === S.sel.setId); if (!set) return null;
  const m = set.maps.find(x => x.file === S.sel.file) || set.maps[0];
  return { set, m };
}

// ---------------- background fx (menus) ----------------
const fx = { cv: $('#bgfx'), shapes: [], running: true };
function fxResize() { const d = Math.min(2, devicePixelRatio || 1); fx.cv.width = innerWidth * d; fx.cv.height = fullHeight() * d; fx.d = d; }
function fxInit() {
  fxResize(); addEventListener('resize', fxResize);
  for (let i = 0; i < 26; i++) fx.shapes.push(newShape(true));
  requestAnimationFrame(fxLoop);
}
function newShape(any) { return { x: Math.random(), y: any ? Math.random() : 1.15, s: 20 + Math.random() * 80, v: 0.01 + Math.random() * 0.03, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, h: [190, 320, 265, 40][Math.floor(Math.random() * 4)], k: Math.floor(Math.random() * 3) }; }
let lastFx = performance.now();
function fxLoop(now) {
  requestAnimationFrame(fxLoop);
  if (S.game) return;
  const dt = Math.min(0.05, (now - lastFx) / 1000); lastFx = now;
  const g = fx.cv.getContext('2d'), W = fx.cv.width, H = fx.cv.height;
  // beat phase from preview
  let ph = (now / 500) % 1;
  const pt = audio.ctx ? audio.previewTime() : -1;
  if (pt >= 0 && S.previewBeat) { ph = ((pt - S.previewOffset) / S.previewBeat) % 1; if (ph < 0) ph += 1; }
  const pulse = Math.pow(1 - ph, 3);
  const grd = g.createRadialGradient(W * 0.3, H * 0.5, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.8);
  grd.addColorStop(0, `rgb(${22 + pulse * 10},${20 + pulse * 8},${56 + pulse * 20})`); grd.addColorStop(1, '#05060d');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  for (const s of fx.shapes) {
    s.y -= s.v * dt * (1 + pulse * 2); s.r += s.vr * dt;
    if (s.y < -0.2) Object.assign(s, newShape(false));
    const x = s.x * W, y = s.y * H, sz = s.s * fx.d * (1 + pulse * 0.08);
    g.save(); g.translate(x, y); g.rotate(s.r);
    g.strokeStyle = `hsla(${s.h},100%,65%,${0.12 + pulse * 0.1})`; g.lineWidth = 2 * fx.d;
    g.beginPath();
    if (s.k === 0) { for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3; g.lineTo(Math.cos(a) * sz, Math.sin(a) * sz); } g.closePath(); }
    else if (s.k === 1) g.arc(0, 0, sz * 0.7, 0, Math.PI * 2);
    else g.rect(-sz / 2, -sz / 2, sz, sz);
    g.stroke(); g.restore();
  }
  const logo = $('#logo'); if (logo && S.screen === 'title') logo.style.transform = `scale(${1 + pulse * 0.045})`;
}

// ---------------- song select ----------------
function sortedSets() {
  let list = S.sets.slice();
  const q = S.search.trim().toLowerCase();
  if (q) list = list.filter(s => [s.title, s.artist, s.creator, ...s.maps.map(m => m.version + ' ' + m.titleU)].join(' ').toLowerCase().includes(q));
  const by = { added: (a, b) => b.added - a.added, title: (a, b) => a.title.localeCompare(b.title), artist: (a, b) => a.artist.localeCompare(b.artist), stars: (a, b) => Math.max(...a.maps.map(m => m.stars)) - Math.max(...b.maps.map(m => m.stars)) }[S.sort];
  return list.sort(by);
}
async function bestGrades() {
  const all = await db.allScores(); const best = {};
  for (const s of all) if (s.passed && (!best[s.mapKey] || s.score > best[s.mapKey].score)) best[s.mapKey] = s;
  return best;
}
async function renderSelect() {
  const list = sortedSets();
  if (!S.sel && list.length) S.sel = { setId: list[0].id, file: list[0].maps[0].file };
  const best = await bestGrades();
  const el = $('#setList');
  el.innerHTML = list.map(s => {
    const open = S.sel && S.sel.setId === s.id;
    const thumb = s.maps[0].bg ? bgUrl(s, s.maps[0]) : null;
    return `<div class="set-card ${open ? 'open' : ''}" data-set="${esc(s.id)}">
      ${thumb ? `<div class="thumb" style="background-image:url('${thumb}')"></div>` : '<div class="thumb" style="background:linear-gradient(120deg,#2a1d6a,#0f3b5a)"></div>'}
      <div class="head"><div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist)} · mapped by ${esc(s.creator)}</div>
      <div class="dots">${s.maps.map(m => `<i style="background:${starColor(m.stars)}"></i>`).join('')}</div></div>
      <div class="diffs">${s.maps.map(m => { const b = best[mapKey(s.id, m.file)]; return `<button class="diff ${open && S.sel.file === m.file ? 'sel' : ''}" data-file="${esc(m.file)}">
        <span class="star-chip" style="background:${starColor(m.stars)}">★ ${m.stars.toFixed(2)}</span><span class="v">${esc(m.version)}</span>${b ? `<span class="gr g-${gr(b)}">${grLabel(gr(b))}</span>` : ''}</button>`; }).join('')}</div>
    </div>`;
  }).join('') || '<div class="empty">No beatmaps match.</div>';
  renderDetails();
}
async function renderDetails() {
  const p = selectedMap();
  if (!p) return;
  const { set, m } = p;
  const url = m.bg ? bgUrl(set, m) : null;
  $('#selBg').style.backgroundImage = url ? `url('${url}')` : 'linear-gradient(120deg,#2a1d6a,#0f3b5a)';
  $('#selTitle').textContent = m.titleU || m.title;
  $('#selArtist').textContent = `${m.artist} · mapped by ${m.creator}`;
  const rate = rateOf([...S.mods]);
  $('#selDiff').innerHTML = `<span class="star-chip" style="background:${starColor(m.stars)}">★ ${m.stars.toFixed(2)}</span> ${esc(m.version)}`;
  const bpm = m.bpm ? (m.bpm.min === m.bpm.max ? Math.round(m.bpm.main * rate) : `${Math.round(m.bpm.min * rate)}–${Math.round(m.bpm.max * rate)}`) : '?';
  const hr = S.mods.has('HR'), ez = S.mods.has('EZ');
  const adj = v => Math.min(10, v * (hr ? 1.4 : 1) * (ez ? 0.5 : 1));
  const st = [['CS', Math.min(10, m.CS * (hr ? 1.3 : 1) * (ez ? 0.5 : 1))], ['AR', adj(m.AR)], ['OD', adj(m.OD)], ['HP', adj(m.HP)]];
  $('#selStats').innerHTML = [['LENGTH', fmtTime(m.length / rate)], ['BPM', bpm], ['OBJECTS', m.objects], ['SLIDERS', m.sliders]].map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('')
    + st.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${+v.toFixed(1)}</b><div class="bar"><i style="width:${v * 10}%"></i></div></div>`).join('');
  const scores = (await db.scoresFor(mapKey(set.id, m.file))).filter(s => s.passed).sort((a, b) => b.score - a.score);
  $('#boardCount').textContent = scores.length ? `${scores.length} play${scores.length > 1 ? 's' : ''}` : '';
  $('#board').innerHTML = scores.slice(0, 20).map((s, i) => `<div class="score-row"><div class="g g-${gr(s)}">${grLabel(gr(s))}</div>
    <div><div class="s">${fmtNum(s.score)}</div><div class="d">${s.mods.length ? s.mods.join('') + ' · ' : ''}${new Date(s.date).toLocaleDateString()}</div></div>
    <div class="r">${(s.acc * 100).toFixed(2)}%<br><span class="d">${s.maxCombo}x${s.fc ? ' FC' : ''}</span></div></div>`).join('') || '<div class="empty">No scores yet. Go set one!</div>';
  $('#delBtn').style.display = set.builtin ? 'none' : '';
  $('#modsLabel').textContent = [...S.mods].join('');
}
$('#setList').addEventListener('click', e => {
  const diff = e.target.closest('.diff'); const card = e.target.closest('.set-card'); if (!card) return;
  const set = S.sets.find(s => s.id === card.dataset.set);
  if (diff) {
    if (S.sel.setId === set.id && S.sel.file === diff.dataset.file) { startPlay(); return; } // double tap = play
    S.sel = { setId: set.id, file: diff.dataset.file }; audio.play('ui', 0.5);
    $$('.diff').forEach(d => d.classList.toggle('sel', d === diff)); renderDetails(); previewSelected(); return;
  }
  if (S.sel && S.sel.setId === set.id) return;
  S.sel = { setId: set.id, file: set.maps[Math.min(1, set.maps.length - 1)].file }; audio.play('ui', 0.5);
  renderSelect().then(() => { const c = document.querySelector(`.set-card[data-set="${CSS.escape(set.id)}"]`); c && c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  previewSelected();
});
$('#search').addEventListener('input', e => { S.search = e.target.value; renderSelect(); });
$('#sortBtn').addEventListener('click', () => { const order = ['added', 'title', 'artist', 'stars']; S.sort = order[(order.indexOf(S.sort) + 1) % order.length]; toast('Sorted by ' + { added: 'recently added', title: 'title', artist: 'artist', stars: 'difficulty' }[S.sort], 1200); renderSelect(); });
$('#randomBtn').addEventListener('click', () => { const l = sortedSets(); if (!l.length) return; const s = l[Math.floor(Math.random() * l.length)]; S.sel = { setId: s.id, file: s.maps[Math.floor(Math.random() * s.maps.length)].file }; renderSelect(); previewSelected(); });
$('#delBtn').addEventListener('click', async () => {
  const p = selectedMap(); if (!p || p.set.builtin) return;
  if (!confirm(`Delete "${p.set.title}" from TAPZ!? Your scores stay saved.`)) return;
  await db.deleteSet(p.set.id); S.sel = null; await loadSets(); renderSelect(); toast('Beatmap deleted');
});
$('#playBtn').addEventListener('click', () => startPlay());

// ---------------- mods ----------------
function renderMods() {
  $('#modGrid').innerHTML = Object.entries(MODS).map(([k, m]) => `<button class="mod ${S.mods.has(k) ? 'on' : ''}" data-mod="${k}"><b>${k}</b><span>${m.name}</span><small>${m.desc}</small></button>`).join('');
  $('#modMult').textContent = S.mods.has('AT') ? 'unranked' : modMultiplier([...S.mods]).toFixed(2) + 'x';
}
$('#modsBtn').addEventListener('click', () => { renderMods(); $('#modsPanel').classList.add('show'); });
$('#modsClose').addEventListener('click', () => { $('#modsPanel').classList.remove('show'); renderDetails(); db.set('mods', [...S.mods]); });
$('#modsPanel').addEventListener('click', e => { if (e.target.id === 'modsPanel') $('#modsClose').click(); });
$('#modGrid').addEventListener('click', e => {
  const b = e.target.closest('.mod'); if (!b) return; const k = b.dataset.mod;
  const excl = { EZ: ['HR'], HR: ['EZ'], DT: ['HT'], HT: ['DT'], NF: [], AT: [] };
  if (S.mods.has(k)) S.mods.delete(k); else { S.mods.add(k); (excl[k] || []).forEach(x => S.mods.delete(x)); }
  audio.play('ui', 0.6); renderMods();
});

// ---------------- gameplay ----------------
let pendingStart = null;
async function startPlay() {
  const p = selectedMap(); if (!p) return;
  audio.init();
  loading(true, 'Loading beatmap…');
  try {
    const { set, m } = p;
    if (set.broken) throw new Error('This beatmap\'s files got damaged in storage. Delete it and download it again.');
    const text = await withTimeout(findFile(set, m.file).text(), 15000, 'Couldn\'t read this beatmap from storage. Delete it and download it again.');
    const map = parseOsu(text);
    $('#loadingText').textContent = 'Loading song… (long songs can take a few seconds)';
    const buffer = await getBuffer(set, m);
    let bg = null;
    const url = m.bg ? bgUrl(set, m) : null;
    if (url) { bg = new Image(); bg.src = url; try { await withTimeout(bg.decode(), 5000, 'bg'); } catch (e) { bg = null; } }
    audio.stopPreview(); previewKey = null;
    loading(false);
    $$('.screen').forEach(s => s.classList.remove('active'));
    const cv = $('#game'); cv.classList.remove('hidden');
    const mods = [...S.mods];
    S.current = { set, m, map, buffer, bg, mods };
    S.game = new Game(cv, {
      map, buffer, bg, mods, settings: S.settings,
      onPause: () => { $('#pauseHint').textContent = S.game && S.game.stalled ? 'Sound was interrupted. Tap Continue to resume.' : ''; $('#pausePanel').classList.add('show'); },
      onEnd: r => finishPlay(r),
      onFail: r => { recordPlay(r); $('#failInfo').textContent = `${fmtNum(r.score)} · ${(r.acc * 100).toFixed(2)}% · ${r.maxCombo}x`; $('#failPanel').classList.add('show'); },
    });
    await document.fonts.ready;
    await audio.wake();
    S.game.start();
  } catch (e) { console.error(e); loading(false); toast(e.message || 'Could not load this beatmap', 4000); endGame(); go('select'); }
}
function endGame() { if (S.game) { S.game.destroy(); S.game = null; } $('#game').classList.add('hidden'); ['#pausePanel', '#failPanel'].forEach(s => $(s).classList.remove('show')); }
function retry() { endGame(); startPlay(); }
function quitToSelect() { endGame(); go('select'); previewSelected(); }
$('#resumeBtn').addEventListener('click', () => { $('#pausePanel').classList.remove('show'); S.game && S.game.resume(); });
$('#retryBtn').addEventListener('click', retry);
$('#quitBtn').addEventListener('click', quitToSelect);
$('#failRetry').addEventListener('click', retry);
$('#failQuit').addEventListener('click', quitToSelect);

async function recordPlay(r) {
  if (r.mods.includes('AT')) return null;
  const { set, m } = S.current;
  const rec = { ...r, mapKey: mapKey(set.id, m.file), setId: set.id, title: m.title, artist: m.artist, version: m.version, stars: estimateStars(S.current.map, r.mods), player: S.settings.name };
  rec.perf = perf(rec);
  const prevBest = (await db.scoresFor(rec.mapKey)).filter(s => s.passed).reduce((a, s) => Math.max(a, s.score), 0);
  await db.addScore(rec);
  const st = (await db.get('stats')) || { plays: 0, time: 0 }; st.plays++; st.time += mapLength(S.current.map) / (rateOf(r.mods)); await db.set('stats', st);
  rec.newBest = r.passed && rec.score > prevBest;
  return rec;
}
async function finishPlay(r) {
  const rec = await recordPlay(r);
  endGame();
  showResults(rec || r);
}
function showResults(r) {
  const { set, m } = S.current;
  go('results');
  const url = m.bg ? bgUrl(set, m) : null; $('#resBg').style.backgroundImage = url ? `url('${url}')` : 'none';
  const g = $('#resGrade'); g.className = 'res-grade g-' + r.grade; g.textContent = r.grade.replace('X', 'SS').replace('H', '');
  g.style.animation = 'none'; g.offsetWidth; g.style.animation = '';
  $('#resTitle').textContent = `${m.title} [${m.version}]`;
  $('#resSub').textContent = `${m.artist} · played by ${S.settings.name}${r.mods.length ? ' · ' + r.mods.join(' ') : ''}`;
  const badges = []; if (r.newBest) badges.push('<span class="badge">NEW BEST</span>'); if (r.fc) badges.push('<span class="badge fc">FULL COMBO</span>'); if (r.mods.includes('AT')) badges.push('<span class="badge fc">AUTOPLAY</span>');
  $('#resBadges').innerHTML = badges.join('');
  const items = [['PERFECT', r.n300, '#5ff0ff'], ['GREAT', r.n100, '#8dff5a'], ['OK', r.n50, '#ffc23d'], ['MISS', r.nMiss, '#ff3d6e'], ['ACCURACY', (r.acc * 100).toFixed(2) + '%'], ['MAX COMBO', `${r.maxCombo}x`], ['UNSTABLE RATE', r.ur.toFixed(1)], ['RATING', r.perf ? Math.round(r.perf) : '—']];
  $('#resGrid').innerHTML = items.map(([k, v, c]) => `<div class="stat"><small ${c ? `style="color:${c}"` : ''}>${k}</small><b>${v}</b></div>`).join('');
  const hits = r.n300 + r.n100 + r.n50; const me = Math.round(r.meanErr || 0);
  const off = $('#resOffset');
  if (!r.mods.includes('AT') && hits >= 10 && Math.abs(me) >= 12) {
    off.innerHTML = `You tapped <b>${Math.abs(me)} ms ${me > 0 ? 'late' : 'early'}</b> on average. <button class="pill" id="fixOff">Fix my timing</button>`;
    off.style.display = '';
    $('#fixOff').onclick = () => { S.settings.offset += me; saveSettings(); off.innerHTML = `Timing offset set to <b>${S.settings.offset > 0 ? '+' : ''}${S.settings.offset} ms</b>. Hit RETRY to feel it.`; };
  } else off.style.display = 'none';
  const el = $('#resScore'); const t0 = performance.now();
  const tick = now => { const k = Math.min(1, (now - t0) / 1100); el.textContent = fmtNum(r.score * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  audio.play('uiBig');
  // gentle music under results
  previewSelected();
}
$('#resRetry').addEventListener('click', () => { go('select'); startPlay(); });
$('#resBack').addEventListener('click', () => go('select'));


// ---------------- online browser ----------------
const BR = { q: '', status: 'ranked', page: 0, sets: [], loading: false, dl: {} };
function installed(id) { return S.sets.some(s => s.id === 'set-' + id); }
function openBrowse() { if (!BR.sets.length && !BR.loading) brSearch(true); }
async function brSearch(reset) {
  if (BR.loading) return;
  BR.loading = true;
  if (reset) { BR.page = 0; BR.sets = []; $('#brGrid').innerHTML = '<div class="br-msg"><div class="spinner" style="margin:0 auto 10px"></div>Searching…</div>'; }
  try {
    const r = await searchSets(BR.q, BR.page, BR.status);
    BR.sets = BR.sets.concat(r.sets.filter(s => !BR.sets.some(x => x.id === s.id))); BR.more = r.more; BR.mirror = r.mirror; BR.err = null;
  } catch (e) { BR.err = e.message; }
  BR.loading = false; renderBrowse();
}
function renderBrowse() {
  const g = $('#brGrid');
  if (BR.err && !BR.sets.length) {
    g.innerHTML = `<div class="br-msg">Couldn't reach the beatmap servers right now.<br><small>${esc(BR.err)}</small><br><br>You can still download <b>.osz</b> files in Safari from the <a href="https://osu.ppy.sh/beatmapsets" target="_blank" rel="noopener">official beatmap listing</a>, then use <b>Import</b>.<br><br><button class="pill" id="brRetry">Try again</button></div>`;
    $('#brRetry').onclick = () => brSearch(true); return;
  }
  if (!BR.sets.length) { g.innerHTML = '<div class="br-msg">No standard-mode beatmaps found.</div>'; return; }
  g.innerHTML = BR.sets.map(s => {
    const inst = installed(s.id); const d = BR.dl[s.id];
    const label = inst ? '✓ Installed' : d ? (d.err ? 'Retry ⬇' : d.pct != null ? `${d.pct}%` : 'Starting…') : '⬇ Download';
    return `<div class="br-card" data-id="${s.id}"><div class="cv" style="background-image:url('${s.cover}')"></div>
      <div class="in"><div class="st">${esc(s.status)}</div><div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist)} · ${esc(s.creator)}</div>
      <div class="chips">${s.maps.slice(0, 10).map(m => `<span style="background:${starColor(m.stars)}" title="${esc(m.version)}">${m.stars.toFixed(1)}</span>`).join('')}${s.maps.length > 10 ? `<span style="background:#fff">+${s.maps.length - 10}</span>` : ''}</div></div>
      <div class="acts"><button class="pv ${BR.playing === s.id ? 'on' : ''}">${BR.playing === s.id ? '■' : '▶'}</button><button class="dl ${inst ? 'done' : ''}"><i style="width:${d && d.pct ? d.pct : 0}%"></i><span>${label}</span></button></div></div>`;
  }).join('') + (BR.more ? '<button class="pill br-more" id="brMore">Load more</button>' : '');
  const more = $('#brMore'); if (more) more.onclick = () => { BR.page++; more.textContent = 'Loading…'; brSearch(false); };
}
function stopBrPreview() { const a = $('#brAudio'); if (a) { if (!a.paused) a.pause(); if (a.src) { a.removeAttribute('src'); a.load(); } } if (audio.ctx) audio.ctx.resume().catch(() => {}); if (BR.playing) { BR.playing = null; if (S.screen === 'browse') renderBrowse(); } }
$('#brGrid').addEventListener('click', async e => {
  const card = e.target.closest('.br-card'); if (!card) return; const id = +card.dataset.id; const set = BR.sets.find(s => s.id === id);
  if (e.target.closest('.pv')) {
    const a = $('#brAudio');
    if (BR.playing === id) { stopBrPreview(); return; }
    audio.stopPreview(); previewKey = null;
    a.src = set.preview; a.volume = S.settings.musicVol; a.play().catch(() => toast('No preview for this one'));
    a.onended = () => stopBrPreview();
    BR.playing = id; renderBrowse(); return;
  }
  if (e.target.closest('.dl')) {
    if (installed(id)) { S.sel = { setId: 'set-' + id, file: S.sets.find(s => s.id === 'set-' + id).maps[0].file }; go('select'); previewSelected(); return; }
    if (BR.dl[id] && !BR.dl[id].err) return;
    BR.dl[id] = { pct: 0 }; renderBrowse();
    try {
      let lastR = 0;
      const buf = await downloadSet(id, (got, total) => { const pct = total ? Math.floor(got / total * 100) : null; BR.dl[id].pct = pct ?? Math.round(got / 1048576 * 10) / 10 + ' MB'; const now = performance.now(); if (now - lastR > 150) { lastR = now; renderBrowse(); } });
      BR.dl[id].pct = 'Installing';
      renderBrowse();
      const files = await readZip(buf);
      const built = await buildSet(files, { id: 'set-' + id });
      await db.putSet(built); await loadSets();
      delete BR.dl[id]; renderBrowse();
      toast(`Added ${built.title}${built.skipped ? ` (${built.skipped} non-standard diffs skipped)` : ''}`);
    } catch (err) { console.error(err); BR.dl[id] = { err: true }; renderBrowse(); toast(err.message, 4000); }
  }
});
let brT;
$('#brSearch').addEventListener('input', e => { BR.q = e.target.value; clearTimeout(brT); brT = setTimeout(() => brSearch(true), 450); });
$('#brSearch').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(brT); e.target.blur(); brSearch(true); } });
$('#brStatus').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; BR.status = b.dataset.st; $$('#brStatus button').forEach(x => x.classList.toggle('on', x === b)); brSearch(true); });

// ---------------- profile ----------------
async function renderProfile() {
  const all = (await db.allScores()).sort((a, b) => b.date - a.date);
  const passed = all.filter(s => s.passed);
  const bestPer = {};
  for (const s of passed) { const p = s.perf ?? perf(s); if (!bestPer[s.mapKey] || p > bestPer[s.mapKey].p) bestPer[s.mapKey] = { s, p }; }
  const tops = Object.values(bestPer).sort((a, b) => b.p - a.p);
  const rating = tops.reduce((a, x, i) => a + x.p * Math.pow(0.95, i), 0);
  const totalScore = all.reduce((a, s) => a + s.score, 0);
  const level = Math.floor(Math.sqrt(totalScore / 40000)) + 1; const curL = (level - 1) ** 2 * 40000, nextL = level ** 2 * 40000;
  const acc = tops.length ? tops.slice(0, 50).reduce((a, x, i) => a + x.s.acc * Math.pow(0.95, i), 0) / tops.slice(0, 50).reduce((a, x, i) => a + Math.pow(0.95, i), 0) : 0;
  const st = (await db.get('stats')) || { plays: 0, time: 0 };
  const maxCombo = all.reduce((a, s) => Math.max(a, s.maxCombo), 0);
  const hits = all.reduce((a, s) => a + s.n300 + s.n100 + s.n50, 0);
  $('#profName').textContent = S.settings.name; $('#avatar').textContent = (S.settings.name[0] || 'P').toUpperCase();
  $('#profLevel').textContent = 'Lv ' + level; $('#profLvBar').style.width = ((totalScore - curL) / (nextL - curL) * 100) + '%';
  $('#profRating').textContent = fmtNum(rating);
  $('#statGrid').innerHTML = [['PLAY COUNT', fmtNum(st.plays || all.length)], ['ACCURACY', (acc * 100).toFixed(2) + '%'], ['TOTAL SCORE', fmtNum(totalScore)], ['PLAY TIME', Math.round((st.time || 0) / 60000) + ' min'], ['MAX COMBO', maxCombo + 'x'], ['TOTAL HITS', fmtNum(hits)], ['MAPS CLEARED', Object.keys(bestPer).length], ['BEATMAP SETS', S.sets.length]]
    .map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
  const gc = { X: 0, S: 0, A: 0, B: 0, C: 0, D: 0 };
  const bestGrade = {}; for (const s of passed) { if (!bestGrade[s.mapKey] || s.score > bestGrade[s.mapKey].score) bestGrade[s.mapKey] = s; }
  for (const s of Object.values(bestGrade)) gc[gr(s).replace('H', '')]++;
  $('#gradeRow').innerHTML = Object.entries(gc).map(([g, n]) => `<div><b class="g-${g}">${g === 'X' ? 'SS' : g}</b>${n}</div>`).join('');
  const row = (s, p) => `<div class="play"><div class="g g-${gr(s)}">${grLabel(gr(s))}</div>
    <div style="min-width:0"><div class="t">${esc(s.title)} <span class="m">[${esc(s.version)}]</span></div><div class="m">${(s.acc * 100).toFixed(2)}% · ${s.maxCombo}x${s.mods.length ? ' · ' + s.mods.join('') : ''} · ${new Date(s.date).toLocaleDateString()}</div></div>
    <div class="r">${p !== undefined ? Math.round(p) + '<small>rating</small>' : fmtNum(s.score) + `<small>${s.passed ? '' : 'failed'}</small>`}</div></div>`;
  $('#topPlays').innerHTML = tops.slice(0, 15).map(x => row(x.s, x.p)).join('') || '<div class="empty">Clear a map to get your first top play.</div>';
  $('#recentPlays').innerHTML = all.slice(0, 15).map(s => row(s)).join('') || '<div class="empty">No plays yet.</div>';
}

// ---------------- settings ----------------
function renderSettings() {
  const s = S.settings;
  $('#sName').value = s.name; $('#sMusic').value = s.musicVol; $('#sSfx').value = s.sfxVol; $('#sDim').value = s.dim; $('#sPlayfield').value = s.playfield;
  $('#sErr').checked = s.errorBar; $('#s300').checked = s.show300; $('#sParticles').checked = s.particles; $('#sSnake').checked = s.snaking;
  $('#sOffset').textContent = `${s.offset > 0 ? '+' : ''}${s.offset} ms`;
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { $('#storageInfo').textContent = `${(e.usage / 1048576).toFixed(1)} MB used`; });
}
const bindSet = (id, key, prop = 'value', conv = Number) => $(id).addEventListener('input', e => { S.settings[key] = conv(e.target[prop]); saveSettings(); });
bindSet('#sMusic', 'musicVol'); bindSet('#sSfx', 'sfxVol'); bindSet('#sDim', 'dim'); bindSet('#sPlayfield', 'playfield');
bindSet('#sErr', 'errorBar', 'checked', Boolean); bindSet('#s300', 'show300', 'checked', Boolean); bindSet('#sParticles', 'particles', 'checked', Boolean); bindSet('#sSnake', 'snaking', 'checked', Boolean);
$('#sName').addEventListener('change', e => { S.settings.name = e.target.value.trim() || 'Player'; saveSettings(); });
$$('[data-off]').forEach(b => b.addEventListener('click', () => { S.settings.offset += +b.dataset.off; saveSettings(); renderSettings(); }));
$('#sSfx').addEventListener('change', () => audio.hit(0));
$('#wipeMaps').addEventListener('click', async () => { if (!confirm('Delete all imported beatmaps? Scores are kept.')) return; await db.clearSets(); S.sel = null; S.bufCache.clear(); await loadSets(); toast('All imported beatmaps deleted'); renderSettings(); });
$('#wipeScores').addEventListener('click', async () => { if (!confirm('Reset all your scores and stats? This cannot be undone.')) return; await db.clearScores(); await db.set('stats', { plays: 0, time: 0 }); toast('Scores reset'); });
$('#exportBtn').addEventListener('click', async () => {
  const data = { app: 'pulsar', v: 1, date: Date.now(), settings: S.settings, stats: await db.get('stats'), scores: await db.allScores() };
  const name = `tapz-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'TAPZ! backup' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
});
$('#restoreBtn').addEventListener('click', () => $('#backupIn').click());
$('#backupIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (d.app !== 'pulsar') throw new Error('Not a TAPZ! backup');
    const existing = new Set((await db.allScores()).map(s => s.mapKey + s.date));
    let n = 0; for (const s of d.scores || []) { if (existing.has(s.mapKey + s.date)) continue; delete s.id; await db.addScore(s); n++; }
    if (d.settings) { S.settings = { ...DEFAULTS, ...d.settings }; saveSettings(); }
    if (d.stats) await db.set('stats', d.stats);
    renderSettings(); toast(`Restored ${n} scores`);
  } catch (err) { toast('Restore failed: ' + err.message, 4000); }
});

// offset calibration
$('#calibBtn').addEventListener('click', () => {
  audio.init(); audio.stopPreview(); previewKey = null;
  const ctx = audio.ctx; const interval = 0.5, n = 20; const t0 = ctx.currentTime + 1;
  const beats = []; for (let i = 0; i < n; i++) { const t = t0 + i * interval; beats.push(t); const s = ctx.createBufferSource(); s.buffer = audio.buffers[i % 4 === 0 ? 'clap' : 'normal']; s.connect(audio.sfx); s.start(t); }
  const taps = []; const panel = $('#calib'); panel.classList.add('show'); $('#calibText').textContent = 'Tap anywhere on each click. 16 taps.';
  let raf; const anim = () => { const now = ctx.currentTime; const near = beats.some(b => Math.abs(now - b) < 0.06); $('#calibDot').classList.toggle('beat', near); raf = requestAnimationFrame(anim); }; anim();
  const onTap = e => {
    if (e.target.id === 'calibCancel') return;
    const now = ctx.currentTime; let best = beats[0]; for (const b of beats) if (Math.abs(b - now) < Math.abs(best - now)) best = b;
    if (best - t0 >= interval * 3 && Math.abs(now - best) < 0.25) taps.push((now - best) * 1000);
    $('#calibText').textContent = `${taps.length} / 16`;
    if (taps.length >= 16) {
      taps.sort((a, b) => a - b); const med = Math.round(taps[8]);
      S.settings.offset = med; saveSettings(); cleanup(); toast(`Offset set to ${med > 0 ? '+' : ''}${med} ms`); renderSettings();
    }
  };
  const cleanup = () => { cancelAnimationFrame(raf); panel.classList.remove('show'); panel.removeEventListener('pointerdown', onTap); };
  panel.addEventListener('pointerdown', onTap);
  $('#calibCancel').onclick = cleanup;
  setTimeout(() => { if (panel.classList.contains('show') && taps.length < 16) { cleanup(); toast('Calibration timed out, try again'); } }, (n * interval + 3) * 1000);
});

// ---------------- global wiring ----------------
$$('[data-go]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); go(b.dataset.go); }));
$$('[data-act="import"]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); audio.init(); $('#fileIn').click(); }));
$('#fileIn').addEventListener('change', e => { const files = e.target.files; importFiles(files).finally(() => { e.target.value = ''; }); });
$('#logoBtn').addEventListener('click', () => { openMenu(); });
$('#title').addEventListener('click', e => { if (!menuOpened) openMenu(); });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
// stop bounce scrolling on non-scroll areas
document.addEventListener('touchmove', e => { if (!e.target.closest('.scroll, .scroll-y, .set-list, .board, .sheet, input[type=range]')) e.preventDefault(); }, { passive: false });
document.addEventListener('visibilitychange', () => { if (document.hidden) { audio.stopPreview(); previewKey = null; } else if (!S.game && menuOpened) previewSelected(); });

// drag & drop for desktop
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });

(async function boot() {
  fxInit();
  await loadSettings();
  const mods = await db.get('mods'); if (mods) S.mods = new Set(mods.filter(m => MODS[m]));
  try { await loadSets(); } catch (e) { console.error(e); toast('Storage unavailable: ' + e.message, 5000); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  window.__pulsar = S;
})();
