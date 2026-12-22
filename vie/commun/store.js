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
  const MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash'];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  window.iaErreur = '';
  window.iaDispo = () => inClaude || !!Reglages.get().geminiKey;
  async function gemini(prompt, opts) {
    const key = Reglages.get().geminiKey;
    if (!key) { iaErreur = 'Ajoute ta clé Gemini gratuite dans les Réglages de Ma vie.'; return null; }
    let mi = 0, search = !!(opts && opts.webSearch);
    for (let a = 0; a < 6; a++) {
      const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: (opts && opts.maxTokens) || 4096 } };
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
    if (inClaude) {
      try { const sample = await window.claude.use('sample'); if (sample) { const r = await sample(prompt, opts || {}); if (r && r.text) return r.text; } } catch (e) { console.warn(e); }
    }
    return gemini(prompt, opts);
  };
  // extrait un objet/tableau JSON d'une réponse texte
  window.jsonDe = t => { if (!t) return null; try { const a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); return JSON.parse(t.slice(a, b + 1)); } catch { return null; } };

  // ---------- Hors de Claude : bouton retour vers Ma vie + app installable ----------
  if (!inClaude && APP !== 'hub') {
    addEventListener('DOMContentLoaded', () => {
      const a = document.createElement('a');
      a.href = '../hub/'; a.textContent = '← Ma vie'; a.className = 'vie-retour';
      a.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:50;background:#1f9d55;color:#fff;padding:10px 14px;border-radius:99px;font:600 14px Inter,system-ui,sans-serif;text-decoration:none;box-shadow:0 6px 20px #0003';
      document.body.appendChild(a);
    });
  }
  if (!inClaude && location.protocol.startsWith('http')) {
    if (!document.querySelector('link[rel=manifest]')) { const l = document.createElement('link'); l.rel = 'manifest'; l.href = '../manifest.webmanifest'; document.head.appendChild(l); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => { });
  }

  connect();
})();
