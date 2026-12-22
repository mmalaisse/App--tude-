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

  // ---------- Fichiers (PDF, Word, images…) gardés sur l'appareil, jamais synchronisés ----------
  window.Fichiers = {
    MAX: 25 * 1024 * 1024,
    async add(file) {
      if (file.size > this.MAX) throw new Error('Fichier trop lourd (25 Mo maximum).');
      const id = 'fi' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const d = await new Promise((res, rej) => { const r = indexedDB.open('vie-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      await new Promise((res, rej) => { const t = d.transaction('p', 'readwrite'); t.objectStore('p').put({ blob: file, n: file.name, type: file.type || 'application/octet-stream' }, id); t.oncomplete = res; t.onerror = () => rej(t.error); });
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { }
      return { id, n: file.name, type: file.type || '', size: file.size, date: new Date().toLocaleDateString('sv-SE') };
    },
    async get(id) {
      const d = await new Promise((res, rej) => { const r = indexedDB.open('vie-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      return new Promise(res => { const q = d.transaction('p').objectStore('p').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
    },
    del(id) { return Photos.del(id); },
    async ouvrir(id) { const f = await this.get(id); if (!f) return false; const u = URL.createObjectURL(f.blob); const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; if (!/^(image\/|application\/pdf|text\/)/.test(f.type)) a.download = f.n; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); return true; },
    // Gemini lit les PDF, les images et le texte (pas les .docx)
    lisible: t => /^(image\/|application\/pdf|text\/)/.test(t || ''),
    async dataURL(id) { const f = await this.get(id); if (!f) return null; if (f.blob.size > 15 * 1024 * 1024) return null; return new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^;]*;/, 'data:' + (f.type || 'application/pdf') + ';')); r.readAsDataURL(f.blob); }); },
    taille: n => n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko'
  };

  // ---------- Verrou : code (et Face ID / empreinte si le téléphone le permet) ----------
  window.Verrou = (() => {
    const K = 'vie:_gverrou', OK = 'vie:_ok', DELAI = 5 * 60 * 1000;
    const conf = () => { try { return JSON.parse(localStorage.getItem(K) || 'null'); } catch { return null; } };
    const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
    async function hash(code, sel) { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']); return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(sel), iterations: 150000, hash: 'SHA-256' }, k, 256)); }
    const ouvert = () => { const t = +sessionStorage.getItem(OK) || 0; return Date.now() - t < DELAI; };
    const touche = () => sessionStorage.setItem(OK, Date.now());
    async function bioDispo() { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; } }
    async function bioCreer() {
      const c = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'Ma vie' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'moi', displayName: 'Ma vie' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000 } });
      return btoa(String.fromCharCode(...new Uint8Array(c.rawId)));
    }
    async function bioTester(idb64) {
      const id = Uint8Array.from(atob(idb64), c => c.charCodeAt(0));
      const a = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', timeout: 60000 } });
      return !!(a && a.response && (new Uint8Array(a.response.authenticatorData)[32] & 4));
    }
    function ecran() {
      const c = conf(); if (!c || document.getElementById('vie-verrou')) return;
      const d = document.createElement('div'); d.id = 'vie-verrou'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Ma vie est verrouillée');
      d.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0f1115;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:16px/1.5 Inter,system-ui,sans-serif;padding:24px';
      d.innerHTML = '<div style="font-size:42px">🔒</div><b style="font-size:22px">Ma vie est verrouillée</b><form style="display:flex;gap:8px"><input type="password" inputmode="numeric" autocomplete="off" aria-label="Ton code" placeholder="Code" style="font:22px Inter,sans-serif;letter-spacing:.3em;text-align:center;width:170px;padding:12px;border-radius:14px;border:1px solid #333;background:#1b1e24;color:#fff"><button style="border:0;border-radius:14px;padding:0 18px;background:#fff;color:#111;font:600 16px Inter,sans-serif;cursor:pointer">OK</button></form>' + (c.bio ? '<button id="vie-bio" style="border:1px solid #444;background:none;color:#fff;border-radius:14px;padding:11px 18px;font:600 15px Inter,sans-serif;cursor:pointer">Face ID / empreinte</button>' : '') + '<small id="vie-err" style="color:#f87171;min-height:22px" aria-live="polite"></small>';
      (document.body || document.documentElement).appendChild(d);
      document.documentElement.style.overflow = 'hidden';
      const fin = () => { touche(); d.remove(); document.documentElement.style.overflow = ''; };
      let essais = 0;
      d.querySelector('form').onsubmit = async e => { e.preventDefault(); const i = d.querySelector('input'); if (await hash(i.value, c.sel) === c.h) return fin(); essais++; i.value = ''; d.querySelector('#vie-err').textContent = essais >= 5 ? 'Trop d\'essais. Attends 30 secondes.' : 'Code incorrect.'; if (essais >= 5) { i.disabled = true; setTimeout(() => { i.disabled = false; essais = 0; }, 30000); } };
      const b = d.querySelector('#vie-bio'); if (b) { const go = async () => { try { if (await bioTester(c.bio)) fin(); } catch { d.querySelector('#vie-err').textContent = 'Utilise ton code.'; } }; b.onclick = go; go(); }
      else setTimeout(() => d.querySelector('input').focus(), 50);
    }
    if (!inClaude) {
      const go = () => { if (conf() && !ouvert()) ecran(); };
      if (document.body) go(); else addEventListener('DOMContentLoaded', go);
      document.addEventListener('visibilitychange', () => { if (document.hidden) { if (!document.getElementById('vie-verrou') && conf()) touche(); } else go(); });
      ['pointerdown', 'keydown'].forEach(ev => addEventListener(ev, () => { if (conf() && !document.getElementById('vie-verrou')) touche(); }, { passive: true }));
    }
    return {
      get actif() { return !!conf(); }, get bio() { return !!(conf() || {}).bio; }, bioDispo,
      async activer(code) { if (!/^\d{4,8}$/.test(code)) throw new Error('Le code doit faire 4 à 8 chiffres.'); const sel = hex(crypto.getRandomValues(new Uint8Array(16))); localStorage.setItem(K, JSON.stringify({ h: await hash(code, sel), sel })); touche(); },
      async ajouterBio() { const c = conf(); if (!c) throw new Error('Mets d\'abord un code.'); c.bio = await bioCreer(); localStorage.setItem(K, JSON.stringify(c)); },
      async desactiver(code) { const c = conf(); if (!c) return true; if (await hash(code, c.sel) !== c.h) return false; localStorage.removeItem(K); return true; },
      verrouiller() { sessionStorage.removeItem(OK); ecran(); }
    };
  })();

  // extrait un objet/tableau JSON d'une réponse texte
  window.jsonDe = t => { if (!t) return null; try { const a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); return JSON.parse(t.slice(a, b + 1)); } catch { return null; } };

  // ---------- Hors de Claude : le même menu sur le côté dans toutes les apps ----------
  window.VIE_APPS = [
    ['Aujourd\'hui', [['annee-2027', '#4338ca', '🗓️', 'Mon année 2027'], ['dossiers', '#0e7490', '🗂️', 'Mes dossiers'], ['bilan', '#5b21b6', '🌙', 'Bilan'], ['journal', '#9a3412', '📓', 'Journal']]],
    ['Corps & santé', [['sport', '#c2410c', '🥊', 'Athlete OS'], ['repas', '#b45309', '🥗', 'Repas & courses'], ['focus', '#334155', '⏱️', 'Focus']]],
    ['Argent & vie', [['budget', '#0f766e', '💶', 'Budget Erasmus'], ['voyages', '#0369a1', '✈️', 'Voyages'], ['style', '#57534e', '🧥', 'Style & envies']]],
    ['Apprendre', [['italien', '#15803d', '🇮🇹', 'Italiano'], ['parole-fr', '#be123c', '🎙️', 'Parole'], ['parole-en', '#1d4ed8', '🇬🇧', 'Speak English'], ['bibliotheque', '#7c2d12', '📚', 'Bibliothèque'], ['entretiens', '#4d5b23', '💼', 'Banque d\'histoires'], ['cerveau', '#a21caf', '🧠', 'Second cerveau']]]
  ];
  if (!inClaude && APP !== 'hub') {
    addEventListener('DOMContentLoaded', () => {
      const dir = location.pathname.replace(/\/(index\.html)?$/, '').split('/').pop();
      if (!document.querySelector('link[href*="Instrument+Serif"]')) { const f = document.createElement('link'); f.rel = 'stylesheet'; f.href = 'https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;500;600&display=swap'; document.head.appendChild(f); }
      const css = document.createElement('style');
      css.textContent = `
.vie-side{position:fixed;inset:0 auto 0 0;width:236px;z-index:70;background:#15161a;color:#e9e7e2;padding:max(16px,env(safe-area-inset-top)) 12px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;font:14.5px/1.4 Inter,system-ui,sans-serif;scrollbar-width:thin}
.vie-side .b{display:flex;align-items:center;gap:10px;font-weight:600;font-size:16px;padding:4px 8px 12px;color:#fff;text-decoration:none}.vie-side .b i{font-style:normal;width:30px;height:30px;border-radius:9px;background:#fff;color:#15161a;display:grid;place-items:center;font-weight:800}
.vie-side .g{font:600 11px Inter,sans-serif;letter-spacing:.09em;text-transform:uppercase;color:#8b8a86;padding:13px 10px 4px}
.vie-side a.l{display:flex;align-items:center;gap:10px;color:#d8d6d0;text-decoration:none;padding:7px 10px;border-radius:9px;min-height:36px}
.vie-side a.l:hover{background:#ffffff12;color:#fff}.vie-side a.l[aria-current=page]{background:#ffffff1f;color:#fff;font-weight:600}
.vie-side a.l i{font-style:normal;width:22px;height:22px;border-radius:6px;display:grid;place-items:center;font-size:12px;flex:none}
body.vie-on{padding-left:236px}
body.vie-on h1:not(nav h1),body.vie-on .view>h2:first-child{font-family:"Instrument Serif",Georgia,serif!important;font-weight:400!important;letter-spacing:-.01em!important}
body.vie-on .app{grid-template-columns:minmax(0,1fr)!important}
body.vie-on nav.side{position:sticky;top:0;z-index:5;flex-direction:row!important;overflow-x:auto;padding:10px!important;border-right:0!important}
body.vie-on .app>nav:not(.vie-side){flex-direction:row!important;height:auto!important;overflow-x:auto;position:sticky;top:0;z-index:5;border-right:0!important;width:auto!important}body.vie-on .app>nav:not(.vie-side) a{flex:none}
body.vie-on nav.side h1{display:none}body.vie-on nav.side a{flex:none}
.vie-side{flex-direction:column!important;height:auto!important;border:0!important;align-items:stretch!important;justify-content:flex-start!important}
.vie-side a.l,.vie-side a.b{flex-direction:row!important;text-align:left!important;width:auto!important;height:auto!important;justify-content:flex-start!important;font:inherit!important;margin:0!important;background-color:transparent;box-shadow:none!important}.vie-side a.b{font-weight:600!important;font-size:16px!important}.vie-side a.l[aria-current=page]{background:#ffffff1f!important;font-weight:600!important}.vie-side a.l::before,.vie-side a.b::before{display:none!important}
.vie-menu{display:none}
.vie-scrim{position:fixed;inset:0;background:#0006;z-index:65;display:none}
@media(max-width:900px){body.vie-on{padding-left:0}.vie-side{transform:translateX(-102%);transition:transform .25s;width:min(290px,86vw);box-shadow:20px 0 60px #0006}.vie-side.open{transform:none}.vie-scrim.on{display:block}
.vie-menu{display:flex;position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:60;width:50px;height:50px;align-items:center;justify-content:center;background:#15161ae8;color:#fff;border:0;border-radius:50%;box-shadow:0 6px 20px #0003;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);cursor:pointer}}
@media print{.vie-side,.vie-menu{display:none}body.vie-on{padding-left:0}}`;
      document.head.appendChild(css);
      const n = document.createElement('nav'); n.className = 'vie-side'; n.setAttribute('aria-label', 'Toutes tes apps');
      n.innerHTML = '<a class="b" href="../hub/"><i>M</i>Ma vie</a><a class="l" href="../hub/"><i style="background:#d9603f">🏠</i>Accueil</a>' + VIE_APPS.map(([g, l]) => '<div class="g">' + g + '</div>' + l.map(([d, c, e, t]) => '<a class="l" href="../' + d + '/"' + (d === dir ? ' aria-current="page"' : '') + '><i style="background:' + c + '">' + e + '</i>' + t + '</a>').join('')).join('') + '<a class="l" href="https://mmalaisse.github.io/App--tude-/" target="_blank" rel="noopener"><i style="background:#1e3a5f">🎓</i>Blocus Hub</a>';
      const sc = document.createElement('div'); sc.className = 'vie-scrim';
      const m = document.createElement('button'); m.className = 'vie-menu vie-retour'; m.setAttribute('aria-label', 'Ouvrir le menu des apps'); m.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
      const ferme = () => { n.classList.remove('open'); sc.classList.remove('on'); };
      m.onclick = () => { n.classList.add('open'); sc.classList.add('on'); }; sc.onclick = ferme; addEventListener('keydown', e => { if (e.key === 'Escape') ferme(); });
      document.body.append(n, sc, m); document.body.classList.add('vie-on');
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
