// Tiny IndexedDB wrapper: beatmap sets, scores, key/value settings.
const DB_NAME = 'pulsar';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('sets', { keyPath: 'id' });
      const s = db.createObjectStore('scores', { keyPath: 'id', autoIncrement: true });
      s.createIndex('mapKey', 'mapKey');
      db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}


function reqP(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

export const db = {
  async putSet(set) { const d = await open(); const t = d.transaction('sets', 'readwrite'); t.objectStore('sets').put(set); return done(t); },
  async getSet(id) { const d = await open(); return reqP(d.transaction('sets').objectStore('sets').get(id)); },
  async allSets() { const d = await open(); return reqP(d.transaction('sets').objectStore('sets').getAll()); },
  async deleteSet(id) { const d = await open(); const t = d.transaction('sets', 'readwrite'); t.objectStore('sets').delete(id); return done(t); },
  async clearSets() { const d = await open(); const t = d.transaction('sets', 'readwrite'); t.objectStore('sets').clear(); return done(t); },
  async addScore(s) { const d = await open(); const t = d.transaction('scores', 'readwrite'); const r = t.objectStore('scores').add(s); await done(t); return r.result; },
  async scoresFor(mapKey) { const d = await open(); return reqP(d.transaction('scores').objectStore('scores').index('mapKey').getAll(mapKey)); },
  async allScores() { const d = await open(); return reqP(d.transaction('scores').objectStore('scores').getAll()); },
  async clearScores() { const d = await open(); const t = d.transaction('scores', 'readwrite'); t.objectStore('scores').clear(); return done(t); },
  async get(key) { const d = await open(); return reqP(d.transaction('kv').objectStore('kv').get(key)); },
  async set(key, val) { const d = await open(); const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(val, key); return done(t); },
};

function done(t) { return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); }
