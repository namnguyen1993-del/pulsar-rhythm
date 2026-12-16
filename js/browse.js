// Online beatmap browser using public community mirrors (tries each until one answers).
const enc = encodeURIComponent;
const MIRRORS = [
  {
    name: 'catboy.best',
    search: (q, page, st) => `https://catboy.best/api/v2/search?query=${enc(q)}&mode=0&limit=40&offset=${page * 40}${st === 'ranked' ? '&status=1' : st === 'loved' ? '&status=4' : ''}`,
    dl: id => `https://catboy.best/d/${id}n`,
  },
  {
    name: 'nerinyan',
    search: (q, page, st) => `https://api.nerinyan.moe/search?q=${enc(q)}&m=0&ps=40&p=${page}${st === 'ranked' ? '&s=ranked' : st === 'loved' ? '&s=loved' : '&s=all'}`,
    dl: id => `https://api.nerinyan.moe/d/${id}?nv=1`,
  },
  {
    name: 'osu.direct',
    search: (q, page, st) => `https://osu.direct/api/v2/search?query=${enc(q)}&mode=0&amount=40&offset=${page * 40}${st === 'ranked' ? '&status=1' : st === 'loved' ? '&status=4' : ''}`,
    dl: id => `https://osu.direct/api/d/${id}`,
  },
];
const STATUS = { '-2': 'graveyard', '-1': 'wip', 0: 'pending', 1: 'ranked', 2: 'approved', 3: 'qualified', 4: 'loved' };

function normSet(s) {
  const id = s.id ?? s.SetID ?? s.beatmapset_id ?? s.SetId;
  const maps = (s.beatmaps || s.ChildrenBeatmaps || []).map(b => ({
    mode: typeof b.mode_int === 'number' ? b.mode_int : typeof b.mode === 'number' ? b.mode : b.mode === 'osu' ? 0 : b.Mode ?? (b.mode ? 9 : 0),
    stars: +(b.difficulty_rating ?? b.DifficultyRating ?? b.stars ?? 0),
    version: b.version ?? b.DiffName ?? '',
  })).filter(b => b.mode === 0).sort((a, b) => a.stars - b.stars);
  let status = s.status ?? s.RankedStatus ?? s.ranked;
  if (typeof status === 'number' || /^-?\d$/.test(status)) status = STATUS[status] || 'unknown';
  return {
    id, title: s.title ?? s.Title ?? '', titleU: s.title_unicode || s.title || s.Title, artist: s.artist ?? s.Artist ?? '', creator: s.creator ?? s.Creator ?? '',
    status, maps, bpm: s.bpm ?? s.BPM, plays: s.play_count ?? s.playcount ?? 0, favs: s.favourite_count ?? s.Favourites ?? 0,
    cover: `https://assets.ppy.sh/beatmaps/${id}/covers/list@2x.jpg`, card: `https://assets.ppy.sh/beatmaps/${id}/covers/card.jpg`,
    preview: `https://b.ppy.sh/preview/${id}.mp3`,
  };
}

let working = 0; // index of mirror that last worked
export async function searchSets(q, page = 0, status = 'ranked') {
  let lastErr;
  for (let k = 0; k < MIRRORS.length; k++) {
    const i = (working + k) % MIRRORS.length, m = MIRRORS[i];
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 9000);
      const r = await fetch(m.search(q, page, status), { signal: ctl.signal }); clearTimeout(to);
      if (!r.ok) throw new Error(`${m.name} ${r.status}`);
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (j.beatmapsets || j.data || j.results || []);
      working = i;
      let sets = arr.map(normSet).filter(s => s.id && s.maps.length);
      if (status !== 'all') sets = sets.filter(s => status === 'ranked' ? ['ranked', 'approved'].includes(s.status) : s.status === status || s.status === 'unknown');
      return { sets, mirror: m.name, more: arr.length >= 30 };
    } catch (e) { lastErr = e; }
  }
  throw new Error('Could not reach any beatmap mirror' + (lastErr ? ` (${lastErr.message})` : ''));
}

export async function downloadSet(id, onProgress) {
  let lastErr;
  for (let k = 0; k < MIRRORS.length; k++) {
    const m = MIRRORS[(working + k) % MIRRORS.length];
    try {
      const r = await fetch(m.dl(id));
      if (!r.ok) throw new Error(`${m.name} ${r.status}`);
      const total = +r.headers.get('content-length') || 0;
      if (!r.body || !r.body.getReader) return await r.arrayBuffer();
      const reader = r.body.getReader(); const chunks = []; let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress && onProgress(got, total); }
      const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
      if (out[0] !== 0x50 || out[1] !== 0x4b) throw new Error(`${m.name} sent something that isn't a beatmap`);
      return out.buffer;
    } catch (e) { lastErr = e; }
  }
  throw new Error('Download failed' + (lastErr ? ` (${lastErr.message})` : ''));
}
