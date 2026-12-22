// Sauvegarde commune à toutes les apps "Ma vie".
// Dans une page Claude (artifact) : base de données privée (db) que Claude peut aussi lire et compléter.
// Ailleurs (GitHub Pages, fichier local) : localStorage du navigateur.
// Les données sont rangées en collections : { id: objet }.
(function () {
  const P = 'vie:' + (document.documentElement.dataset.app || 'app') + ':';
  const loc = {
    get(c) { try { return JSON.parse(localStorage.getItem(P + c) || '{}'); } catch { return {}; } },
    set(c, o) { try { localStorage.setItem(P + c, JSON.stringify(o)); } catch {} }
  };
  let db = null, live = false;
  const pending = [];
  const subs = [];
  const cache = {};

  async function connect() {
    try {
      if (!window.claude || !window.claude.use) return;
      db = await window.claude.use('db');
      if (!db) return;
      live = true;
      // vide la file d'attente des écritures faites avant la connexion
      while (pending.length) { const [k, a] = pending.shift(); try { await k(...a); } catch (e) { console.warn(e); } }
      subs.forEach(f => f(true));
    } catch (e) { console.warn('db indisponible', e); db = null; }
  }

  async function dbSet(c, id, data) { await db.doc(c + '/' + id).set(JSON.parse(JSON.stringify(data))); }
  async function dbDel(c, id) { await db.doc(c + '/' + id).delete(); }

  window.Store = {
    get live() { return live; },
    onLive(f) { subs.push(f); if (live) f(true); },
    // liste une collection (db si connecté, sinon copie locale)
    async list(c) {
      if (db) {
        try {
          const s = await db.collection(c).get();
          if (!s.metadata || !s.metadata.fromCache || s.size) {
            const o = {};
            s.docs.forEach(d => { o[d.id] = Object.assign({}, d.data()); });
            loc.set(c, o); cache[c] = o; return o;
          }
        } catch (e) { console.warn(e); }
      }
      cache[c] = loc.get(c); return cache[c];
    },
    local(c) { return cache[c] || (cache[c] = loc.get(c)); },
    async put(c, id, data) {
      const o = this.local(c); o[id] = data; loc.set(c, o);
      if (db) { try { await dbSet(c, id, data); } catch (e) { console.warn(e); } }
      else pending.push([(...a) => dbSet(...a), [c, id, data]]);
    },
    async del(c, id) {
      const o = this.local(c); delete o[id]; loc.set(c, o);
      if (db) { try { await dbDel(c, id); } catch (e) { console.warn(e); } }
      else pending.push([(...a) => dbDel(...a), [c, id]]);
    },
    id() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  };

  // utilitaires partagés
  window.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  window.today = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  window.askClaude = async function (prompt, opts) {
    try {
      if (!window.claude || !window.claude.use) return null;
      const sample = await window.claude.use('sample');
      if (!sample) return null;
      const r = await sample(prompt, opts || {});
      return r && r.text;
    } catch (e) { console.warn(e); return null; }
  };

  connect();
})();
