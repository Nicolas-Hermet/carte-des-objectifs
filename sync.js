// Stockage local + synchronisation chiffrée, sans serveur à soi.
//
// Chaque élément de la carte est un enregistrement {v, t, by} : v = contenu (null si supprimé),
// t = horodatage, by = appareil. À la fusion, l'enregistrement le plus récent gagne.
// Une carte partagée est publiée en un seul événement Nostr remplaçable (NIP-78, kind 30078),
// compressé puis chiffré en AES-GCM. La clé dérive du secret présent dans le lien (#m=...).
import {schnorr} from './vendor/secp256k1.js';

export const RELAYS = ['wss://nos.lol', 'wss://relay.damus.io', 'wss://relay.primal.net', 'wss://nostr.mom', 'wss://relay.nostr.band'];
const KIND = 30078, TAG = 'carte-des-objectifs', MAX = 60000;
const te = new TextEncoder(), td = new TextDecoder();
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? te.encode(s) : s));
const pipe = async (b, s) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer());

export const newId = () => b64(crypto.getRandomValues(new Uint8Array(16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
export const validId = s => /^[\w-]{22}$/.test(s || '');

/* ---------- fusion ---------- */
const ID = /^[\w-]{1,40}$/;
const okValue = v => v === null || (typeof v === 'object' && !Array.isArray(v) && ['n', 'l', 'c'].includes(v.t));
export const newer = (a, b) => !b || a.t > b.t || (a.t === b.t && a.by > b.by);
export function clean(recs, now = Date.now()) {
  const out = {};
  if (recs && typeof recs === 'object') for (const [id, r] of Object.entries(recs))
    if (ID.test(id) && r && Number.isFinite(r.t) && r.t < now + 864e5 && typeof r.by === 'string' && okValue(r.v)) out[id] = {v: r.v, t: r.t, by: r.by};
  return out;
}
/** Fusionne src dans dst (Map). Renvoie true si dst a changé. */
export function merge(dst, src) {
  let ch = false;
  for (const id in src) if (newer(src[id], dst.get(id))) { dst.set(id, src[id]); ch = true; }
  return ch;
}
/** dst contient-il quelque chose que src n'a pas encore ? */
export const ahead = (dst, src) => [...dst].some(([id, r]) => newer(r, src[id]));

/* ---------- chiffrement et événement ---------- */
export async function keys(id) {
  const sk = await sha('signature:' + id);
  return {sk, pk: hex(schnorr.getPublicKey(sk)), aes: await crypto.subtle.importKey('raw', await sha('chiffrement:' + id), 'AES-GCM', false, ['encrypt', 'decrypt'])};
}
export async function seal(k, recs, at) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), z = await pipe(te.encode(JSON.stringify(recs)), new CompressionStream('deflate-raw'));
  const c = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, k.aes, z)), all = new Uint8Array(12 + c.length);
  all.set(iv); all.set(c, 12);
  const e = {pubkey: k.pk, created_at: at, kind: KIND, tags: [['d', TAG]], content: b64(all)};
  const h = await sha(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]));
  return {...e, id: hex(h), sig: hex(await schnorr.signAsync(h, k.sk))};
}
export async function unseal(k, e) { // AES-GCM authentifie : seul un détenteur du lien a pu écrire ce contenu
  const b = unb64(e.content), z = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b.slice(0, 12)}, k.aes, b.slice(12));
  return clean(JSON.parse(td.decode(await pipe(z, new DecompressionStream('deflate-raw')))));
}

/* ---------- cartes connues de cet appareil ---------- */
const ls = {get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }, del: k => { try { localStorage.removeItem(k); } catch {} }};
export const maps = () => Object.entries(ls.get('cartes') || {}).map(([id, m]) => ({id, ...m})).sort((a, b) => b.at - a.at);
export const forget = id => { const m = ls.get('cartes') || {}; delete m[id]; ls.set('cartes', m); ls.del('carte:' + id); ls.del('vue:' + id); };
const device = ls.get('appareil') || newId().slice(0, 8); ls.set('appareil', device);

/* ---------- carte ouverte ---------- */
export function openMap(id, {invited = false, relays = RELAYS} = {}) {
  const recs = new Map(Object.entries(clean(ls.get('carte:' + id)))), subs = new Set(), watchers = new Set();
  let shared = !!(ls.get('cartes') || {})[id]?.shared || invited, k = null, last = 0, clock = 0, stored = true, tooBig = false, timer = 0, rev = 0, waiting = shared && !recs.size;
  const conns = [], chan = 'BroadcastChannel' in globalThis ? new BroadcastChannel('carte:' + id) : null;
  const plain = () => Object.fromEntries(recs);

  function save() {
    const disk = clean(ls.get('carte:' + id)); merge(recs, disk); // un autre onglet a pu écrire entre-temps
    stored = ls.set('carte:' + id, plain());
    const m = ls.get('cartes') || {}, roots = [...recs.values()].map(r => r.v).filter(v => v?.t === 'n' && !v.parent && v.text).sort((a, b) => (a.order || 0) - (b.order || 0));
    if (recs.size || shared) { m[id] = {title: String(roots[0]?.text || 'Carte sans titre').slice(0, 80), at: Date.now(), shared}; ls.set('cartes', m); }
  }
  const snap = () => ({metadata: {fromCache: false}, docs: [...recs].filter(([, r]) => r.v).map(([i, r]) => ({id: i, data: () => r.v}))});
  const emit = () => { if (!waiting) for (const f of subs) f(snap()); };
  const label = () => {
    if (!stored) return ['Stockage du navigateur indisponible : rien n’est enregistré', true];
    if (!shared) return ['Enregistré sur cet appareil'];
    if (tooBig) return ['Carte trop grande pour être synchronisée', true];
    const on = conns.filter(c => c.ready);
    if (!on.length) return [conns.some(c => c.trying) ? 'Connexion au partage…' : 'Hors ligne, enregistré sur cet appareil'];
    return [on.some(c => c.done === rev && !c.stale) ? 'Synchronisé' : 'Synchronisation…'];
  };
  const tell = () => { for (const f of watchers) f(...label()); };

  function write(i, v) {
    clock = Math.max(Date.now(), clock + 1, (recs.get(i)?.t || 0) + 1);
    const r = {v, t: clock, by: device}; recs.set(i, r); save(); chan?.postMessage({[i]: r});
    changed();
  }
  function changed() { rev++; for (const c of conns) c.stale = true; schedule(); tell(); }
  function take(src) { const ch = merge(recs, src); if (ch) { save(); emit(); } return ch; }
  if (chan) chan.onmessage = e => { if (e.data === 'partagée') { if (!shared) { shared = true; start(); } return; } if (take(clean(e.data))) changed(); };

  function schedule(ms = 500) { if (shared && !timer) timer = setTimeout(publish, ms + Math.random() * 300); }
  async function publish() {
    timer = 0;
    const to = conns.filter(c => c.ready && c.stale); if (!to.length || !recs.size) return tell();
    const r = rev; last = Math.max(Math.floor(Date.now() / 1000), last + 1);
    const e = await seal(k, plain(), last);
    tooBig = e.content.length > MAX; if (tooBig) return tell();
    for (const c of to) if (c.ws?.readyState === 1) { c.sent.set(e.id, r); c.ws.send(JSON.stringify(['EVENT', e])); }
    tell();
  }
  function connect(url) {
    const c = {url, ready: false, trying: true, stale: false, done: -1, sent: new Map(), tries: 0, ws: null, wait: 0};
    conns.push(c);
    c.open = () => {
      clearTimeout(c.wait); if (c.ws && c.ws.readyState < 2) return;
      c.trying = true; let ws; try { ws = c.ws = new WebSocket(url); } catch { c.trying = false; return; }
      const limit = setTimeout(() => ws.close(), 8000);
      let queue = Promise.resolve(), held = {};
      ws.onopen = () => { clearTimeout(limit); ws.send(JSON.stringify(['REQ', 'carte', {kinds: [KIND], authors: [k.pk], '#d': [TAG], limit: 1}])); };
      ws.onmessage = m => { queue = queue.then(async () => {
        let d; try { d = JSON.parse(m.data); } catch { return; }
        if (d[0] === 'EVENT' && d[2]?.pubkey === k.pk) {
          let got; try { got = await unseal(k, d[2]); } catch { return; }
          last = Math.max(last, d[2].created_at | 0); held = got; waiting = false;
          take(got); c.stale = ahead(recs, got); if (c.stale) schedule(900); else c.done = rev;
          emit();
        } else if (d[0] === 'EOSE') { c.ready = true; c.trying = false; c.tries = 0; c.stale = ahead(recs, held); if (c.stale) schedule(); else if (recs.size) c.done = rev; ended(); }
        else if (d[0] === 'OK' && c.sent.has(d[1])) {
          const r = c.sent.get(d[1]); c.sent.delete(d[1]);
          if (d[2]) { c.done = r; if (r === rev) c.stale = false; }
          else if (!/^duplicate|^replaced/.test(d[3] || '')) { c.refused = String(d[3] || ''); clearTimeout(c.again); c.again = setTimeout(() => schedule(0), 20000); }
        }
        tell();
      }); };
      ws.onclose = () => { clearTimeout(limit); if (c.ws !== ws) return; c.ready = c.trying = false; c.tries++; c.wait = setTimeout(c.open, Math.min(60000, 1500 * 2 ** c.tries)); ended(); tell(); };
    };
    c.open();
  }
  // Invité dont l'appareil n'a encore rien : on attend le contenu avant d'afficher une carte vide.
  function ended(force) { if (waiting && (force || conns.every(c => !c.trying))) { waiting = false; emit(); } }
  let startP = null;
  const start = () => startP ||= (async () => {
    k = await keys(id); save(); rev++; relays.forEach(connect); setTimeout(() => ended(true), 9000); tell();
  })();
  if (shared) start();
  const wake = () => { if (shared) for (const c of conns) if (!c.ready && !c.trying) { c.tries = 0; c.open(); } };
  globalThis.addEventListener?.('online', wake);
  globalThis.document?.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  return {
    id, get shared() { return shared; }, label, conns,
    async share() { if (!shared) { shared = true; chan?.postMessage('partagée'); } await start(); for (const c of conns) if (ahead(recs, {})) c.stale = true; schedule(0); },
    onStatus(f) { watchers.add(f); f(...label()); },
    export: () => ({format: TAG, version: 1, items: Object.fromEntries([...recs].filter(([, r]) => r.v).map(([i, r]) => [i, r.v]))}),
    import(d) {
      const it = d?.format === TAG && d.items; if (!it || typeof it !== 'object') throw Error('format');
      const ok = Object.entries(it).filter(([i, v]) => ID.test(i) && v && okValue(v)); if (!ok.length) throw Error('vide');
      for (const [i, v] of ok) write(i, v); emit();
    },
    // Même interface que la base de l'app d'origine
    db: {
      doc: p => { const i = p.split('/')[1]; return {set: async v => { write(i, v); if (!stored) throw Error('stockage'); }, delete: async () => write(i, null)}; },
      collection: () => ({limit: () => ({onSnapshot: f => { subs.add(f); if (!waiting) queueMicrotask(() => f(snap())); }})}),
    },
  };
}
