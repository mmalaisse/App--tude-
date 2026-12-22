// Base commune à toutes les apps "Ma vie".
// Les données restent dans CE navigateur (localStorage), rangées en collections : { id: objet }.
// Si la page est ouverte dans Claude, elle utilise en plus la base privée de l'artifact.
// IA : la clé Gemini gratuite des Réglages (partagée avec Blocus Hub). Aucun service payant.
(function () {
  const APP = document.documentElement.dataset.app || 'app';
  const P = 'vie:' + APP + ':';
  const jget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('stockage plein', e); } };
  const loc = { get: c => jget(P + c, {}), set: (c, o) => { jset(P + c, o); touch(); } };
  // horodatage pour la synchronisation entre appareils
  function touch() { jset('vie:_maj', Date.now()); }
  // suppressions (pour que la synchro ne fasse pas réapparaître un élément effacé)
  function tomb(c, id) { const t = jget('vie:_suppr', {}); t[P + c + '/' + id] = Date.now(); jset('vie:_suppr', t); }

  let db = null, live = false;
  const pending = [], subs = [], cache = {};
  const inClaude = !!(window.claude && window.claude.use);

  async function connect() {
    try {
      if (!inClaude) return;
      db = await window.claude.use('db');
      if (!db) return;
      live = true;
      while (pending.length) { const [k, a] = pending.shift(); try { await k(...a); } catch (e) { console.warn(e); } }
      subs.forEach(f => f(true));
    } catch (e) { console.warn('db indisponible', e); db = null; }
  }
  async function dbSet(c, id, data) { await db.doc(c + '/' + id).set(JSON.parse(JSON.stringify(data))); }
  async function dbDel(c, id) { await db.doc(c + '/' + id).delete(); }

  window.Store = {
    app: APP,
    get live() { return live; },
    inClaude,
    onLive(f) { subs.push(f); if (live) f(true); },
    async list(c) {
      if (db) {
        try {
          const s = await db.collection(c).get();
          if (!s.metadata || !s.metadata.fromCache || s.size) {
            const o = {}; s.docs.forEach(d => { o[d.id] = Object.assign({}, d.data()); });
            jset(P + c, o); cache[c] = o; return o;
          }
        } catch (e) { console.warn(e); }
      }
      cache[c] = loc.get(c); return cache[c];
    },
    local(c) { return cache[c] || (cache[c] = loc.get(c)); },
    async put(c, id, data) {
      const o = this.local(c); o[id] = data; loc.set(c, o);
      if (db) { try { await dbSet(c, id, data); } catch (e) { console.warn(e); } }
      else if (inClaude) pending.push([dbSet, [c, id, data]]);
    },
    async del(c, id) {
      const o = this.local(c); delete o[id]; loc.set(c, o); tomb(c, id);
      if (db) { try { await dbDel(c, id); } catch (e) { console.warn(e); } }
      else if (inClaude) pending.push([dbDel, [c, id]]);
    },
    // lire la collection d'une AUTRE app (même navigateur) — pour le hub
    peek(app, c) { return jget('vie:' + app + ':' + c, {}); },
    // écrire un document dans la collection d'une autre app (automatisations du hub)
    poke(app, c, id, doc) { const k = 'vie:' + app + ':' + c; const o = jget(k, {}); o[id] = doc; jset(k, o); touch(); },
    blocus() { return jget('blocus-hub-v1', null); },
    id() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  };

  // ---------- Réglages communs à toutes les apps ----------
  window.Reglages = {
    get() {
      const r = jget('vie:reglages', {});
      const b = jget('blocus-hub-v1', {}).settings || {};
      return Object.assign({ prenom: '', ville: '' }, r, { geminiKey: r.geminiKey || b.geminiKey || '', gClientId: r.gClientId || b.gClientId || '' });
    },
    set(patch) { const r = Object.assign(jget('vie:reglages', {}), patch); jset('vie:reglages', r); return this.get(); }
  };

  // ---------- utilitaires ----------
  window.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  window.today = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  window.addDays = (ds, n) => { const d = new Date(ds + 'T12:00:00'); d.setDate(d.getDate() + n); return today(d); };

  // ---------- IA : Claude si la page est dans Claude, sinon Gemini (gratuit) ----------
  const GEM = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const MODELS = ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-flash-lite-latest', 'gemini-2.5-flash'];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  window.iaErreur = '';
  window.iaDispo = () => inClaude || !!Reglages.get().geminiKey;
  async function gemini(prompt, opts) {
    const key = Reglages.get().geminiKey;
    if (!key) { iaErreur = 'Ajoute ta clé Gemini gratuite dans les Réglages de Ma vie.'; return null; }
    let mi = 0, search = !!(opts && opts.webSearch);
    for (let a = 0; a < 6; a++) {
      const parts = [{ text: prompt }];
      for (const im of (opts && opts.images) || []) { const m = /^data:([^;]+);base64,(.*)$/.exec(im); if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } }); }
      const body = { contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: (opts && opts.maxTokens) || 4096 } };
      if (opts && opts.json) body.generationConfig.responseMimeType = 'application/json';
      if (search) { body.tools = [{ google_search: {} }]; delete body.generationConfig.responseMimeType; }
      let r;
      try { r = await fetch(GEM + MODELS[mi % MODELS.length] + ':generateContent', { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
      catch { iaErreur = 'Pas de connexion internet.'; await sleep(1500); continue; }
      if (r.ok) {
        const j = await r.json();
        const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        if (t) { iaErreur = ''; return t; }
        iaErreur = 'Réponse vide de Gemini.'; mi++; continue;
      }
      const msg = (await r.text()).slice(0, 300);
      if (r.status === 400 && /api key/i.test(msg)) { iaErreur = 'Clé Gemini invalide : vérifie-la dans les Réglages.'; return null; }
      if (r.status === 400 && search) { search = false; continue; }
      if (r.status === 404) { mi++; continue; }
      if (r.status === 429) { iaErreur = 'Limite gratuite de Gemini atteinte, réessaie un peu plus tard.'; if (/day/i.test(msg)) { mi++; if (mi >= MODELS.length) return null; continue; } await sleep(8000 * (a + 1)); continue; }
      if (r.status >= 500) { iaErreur = 'Gemini est surchargé.'; await sleep(2500 * (a + 1)); mi++; continue; }
      iaErreur = 'Erreur Gemini ' + r.status; return null;
    }
    return null;
  }
  window.askClaude = window.askIA = async function (prompt, opts) {
    const imgs = opts && opts.images && opts.images.length;
    if (inClaude && !(imgs && Reglages.get().geminiKey)) {
      try { const sample = await window.claude.use('sample'); if (sample) { const r = await sample(prompt, opts || {}); if (r && r.text) return r.text; } } catch (e) { console.warn(e); }
    }
    return gemini(prompt, opts);
  };
  // ---------- Photos : réduites puis gardées sur l'appareil (IndexedDB, bien plus de place que localStorage) ----------
  window.Photos = (() => {
    let dbp;
    const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('vie-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
    const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('p', mode); const r = fn(t.objectStore('p')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
    const cache = {};
    function reduire(file, max = 1100, q = .78) {
      return new Promise((res, rej) => {
        const img = new Image(), u = URL.createObjectURL(file);
        img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', q)); };
        img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Photo illisible')); };
        img.src = u;
      });
    }
    return {
      reduire,
      async add(file, o) { const url = await reduire(file, o && o.max, o && o.q); const id = 'ph' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); await tx('readwrite', st => st.put(url, id)); cache[id] = url; try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { } return { id, url }; },
      async get(id) { if (!id) return null; if (cache[id]) return cache[id]; const u = await tx('readonly', st => st.get(id)); if (u) cache[id] = u; return u || null; },
      del: id => { delete cache[id]; return tx('readwrite', st => st.delete(id)); },
      // remplit toutes les <img data-ph="id"> d'un bloc
      async hydrate(root) { for (const el of (root || document).querySelectorAll('img[data-ph]')) { const u = await Photos.get(el.dataset.ph); if (u) el.src = u; else el.alt = 'Photo absente sur cet appareil'; } }
    };
  })();

  // extrait un objet/tableau JSON d'une réponse texte
  window.jsonDe = t => { if (!t) return null; try { const a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); return JSON.parse(t.slice(a, b + 1)); } catch { return null; } };

  // ---------- Hors de Claude : bouton retour vers Ma vie + app installable ----------
  if (!inClaude && APP !== 'hub') {
    addEventListener('DOMContentLoaded', () => {
      const a = document.createElement('a');
      a.href = '../hub/'; a.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>'; a.setAttribute('aria-label', 'Retour à Ma vie'); a.className = 'vie-retour';
      a.style.cssText = 'position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:50;width:48px;height:48px;display:flex;align-items:center;justify-content:center;background:#171717e6;color:#fff;border-radius:50%;text-decoration:none;box-shadow:0 6px 20px #0003;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)';
      document.body.appendChild(a);
    });
  }
  if (!inClaude && location.protocol.startsWith('http')) {
    for (const [n, c] of [['apple-mobile-web-app-capable', 'yes'], ['mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-title', 'Ma vie'], ['apple-mobile-web-app-status-bar-style', 'default']]) if (!document.querySelector(`meta[name="${n}"]`)) { const x = document.createElement('meta'); x.name = n; x.content = c; document.head.appendChild(x); }
    if (!document.querySelector('link[rel=apple-touch-icon]')) { const x = document.createElement('link'); x.rel = 'apple-touch-icon'; x.href = '../icons/icon-192.png'; document.head.appendChild(x); }
    if (!document.querySelector('link[rel=manifest]')) { const l = document.createElement('link'); l.rel = 'manifest'; l.href = '../manifest.webmanifest'; document.head.appendChild(l); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => { });
  }

  connect();
})();
