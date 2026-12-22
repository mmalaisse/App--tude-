// Connexion Google GRATUITE, directement depuis le navigateur (sans serveur, sans Claude).
// Il faut un « ID client OAuth » Google (gratuit, 5 minutes à créer : voir Réglages de Ma vie).
// Accès en LECTURE à l'agenda et aux mails, et un dossier caché de ton Drive pour synchroniser tes appareils.
(function () {
  const SCOPES = [
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/drive.appdata',
    // seulement les agendas créés par Ma vie (pour les rappels sur le téléphone), pas les tiens
    'https://www.googleapis.com/auth/calendar.app.created'
  ].join(' ');
  const SCOPE_V = '2';
  const TK = 'vie:_gtoken';
  let gisP = null;
  if (localStorage.getItem('vie:_gscopev') !== SCOPE_V) { localStorage.removeItem(TK); localStorage.removeItem('vie:_gconnu'); }
  const tok = () => { try { const t = JSON.parse(sessionStorage.getItem(TK) || localStorage.getItem(TK) || 'null'); return t && t.exp > Date.now() + 60000 ? t.v : null; } catch { return null; } };
  function gis() {
    return (gisP ||= new Promise((res, rej) => {
      if (window.google?.accounts?.oauth2) return res();
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => res(); s.onerror = () => { gisP = null; rej(new Error('Impossible de charger la connexion Google (internet ?)')); };
      document.head.appendChild(s);
    }));
  }
  // interactive = true seulement après un clic (sinon le navigateur bloque la fenêtre)
  async function connect(interactive) {
    const t = tok(); if (t) return t;
    const id = Reglages.get().gClientId;
    if (!id) throw new Error('noclient');
    if (!interactive) throw new Error('needclick');
    await gis();
    return new Promise((res, rej) => {
      const c = google.accounts.oauth2.initTokenClient({
        client_id: id, scope: SCOPES,
        callback: r => {
          if (r.error) return rej(new Error('Connexion Google refusée : ' + r.error));
          const v = { v: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 };
          localStorage.setItem(TK, JSON.stringify(v)); localStorage.setItem('vie:_gconnu', '1'); localStorage.setItem('vie:_gscopev', SCOPE_V); res(v.v);
        },
        error_callback: e => rej(new Error('Connexion Google annulée' + (e?.type ? ' (' + e.type + ')' : '')))
      });
      c.requestAccessToken({ prompt: localStorage.getItem('vie:_gconnu') ? '' : 'consent' });
    });
  }
  async function api(url, opt) {
    const t = await connect(false);
    const r = await fetch(url, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + t }, opt && opt.headers) }));
    if (r.status === 401) { localStorage.removeItem(TK); throw new Error('needclick'); }
    if (r.status === 403 && /insufficient|scope/i.test(await r.clone().text())) { localStorage.removeItem(TK); localStorage.removeItem('vie:_gconnu'); throw new Error('needclick'); }
    if (!r.ok) throw new Error('Google ' + r.status + ' : ' + (await r.text()).slice(0, 160));
    return r.status === 204 ? null : r.json();
  }

  // Rappels : un agenda « Ma vie · rappels » créé par l'app, avec une notification à l'heure de chaque rappel.
  // Google Agenda les affiche sur le téléphone même quand Ma vie est fermée.
  const CAL = 'https://www.googleapis.com/calendar/v3/calendars';
  const BYDAY = { '': '', 'L-V': ';BYDAY=MO,TU,WE,TH,FR', 'L': ';BYDAY=MO', 'Ma': ';BYDAY=TU', 'Me': ';BYDAY=WE', 'J': ';BYDAY=TH', 'V': ';BYDAY=FR', 'Sa': ';BYDAY=SA', 'D': ';BYDAY=SU' };
  async function rappels(items, baseUrl) {
    const json = b => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    let cal = localStorage.getItem('vie:_gcal');
    const map = JSON.parse(localStorage.getItem('vie:_gcalev') || '{}');
    if (cal) { try { await api(CAL + '/' + encodeURIComponent(cal)); } catch (e) { if (/ 404| 410/.test(e.message)) cal = null; else throw e; } }
    if (!cal) { const c = await api(CAL, json({ summary: 'Ma vie · rappels', description: 'Créé par Ma vie. Tu peux le supprimer à tout moment.', timeZone: 'Europe/Brussels' })); cal = c.id; localStorage.setItem('vie:_gcal', cal); for (const k in map) delete map[k]; }
    for (const [k, id] of Object.entries(map)) { await api(CAL + '/' + encodeURIComponent(cal) + '/events/' + id, { method: 'DELETE' }).catch(() => { }); delete map[k]; }
    const d = new Date(); const ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    for (const r of items) {
      const [h, m] = r.h.split(':').map(Number); const e = new Date(2000, 0, 1, h, m + 5); const fin = String(e.getHours()).padStart(2, '0') + ':' + String(e.getMinutes()).padStart(2, '0');
      const ev = await api(CAL + '/' + encodeURIComponent(cal) + '/events', json({
        summary: r.t, description: r.url ? new URL(r.url, baseUrl).href : '', transparency: 'transparent',
        start: { dateTime: ds + 'T' + r.h + ':00', timeZone: 'Europe/Brussels' }, end: { dateTime: ds + 'T' + (fin < r.h ? '23:59' : fin) + ':00', timeZone: 'Europe/Brussels' },
        recurrence: ['RRULE:FREQ=' + (BYDAY[r.j || ''] ? 'WEEKLY' : 'DAILY') + (BYDAY[r.j || ''] || '')],
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] }
      }));
      map[r.id] = ev.id;
    }
    localStorage.setItem('vie:_gcalev', JSON.stringify(map)); localStorage.setItem('vie:_gcalsync', String(Date.now()));
    return items.length;
  }

  async function agenda(fromDs, toDs) {
    const q = new URLSearchParams({ timeMin: new Date(fromDs + 'T00:00:00').toISOString(), timeMax: new Date(toDs + 'T00:00:00').toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' });
    const j = await api('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + q);
    return (j.items || []).filter(e => e.status !== 'cancelled').map(e => ({ summary: e.summary, start: e.start, end: e.end, location: e.location }));
  }
  async function mails(query, max) {
    const j = await api('https://gmail.googleapis.com/gmail/v1/users/me/messages?' + new URLSearchParams({ q: query || 'in:inbox is:unread newer_than:2d', maxResults: String(max || 20) }));
    const ids = (j.messages || []).map(m => m.id);
    const out = await Promise.all(ids.map(id => api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`).catch(() => null)));
    return out.filter(Boolean).map(m => {
      const h = n => (m.payload?.headers || []).find(x => x.name === n)?.value || '';
      const from = h('From'); const nom = (from.match(/^"?([^"<]+?)"?\s*</) || [])[1] || from;
      const labels = m.labelIds || [];
      return { de: nom.trim(), sujet: h('Subject'), extrait: (m.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 160), url: 'https://mail.google.com/mail/u/0/#inbox/' + m.threadId, cat: labels.find(l => l.startsWith('CATEGORY_')) || 'CATEGORY_PERSONAL' };
    });
  }

  // ---------- Synchronisation entre appareils (dossier caché appDataFolder de ton Drive) ----------
  const FILE = 'ma-vie.json';
  function snapshot() {
    const o = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith('vie:') && !k.startsWith('vie:_g')) o[k] = localStorage.getItem(k);
    }
    // les clés secrètes ne quittent jamais l'appareil
    try { const r = JSON.parse(o['vie:reglages'] || '{}'); delete r.geminiKey; delete r.gClientId; o['vie:reglages'] = JSON.stringify(r); } catch { }
    return o;
  }
  function merge(remote) {
    const sup = Object.assign({}, JSON.parse(remote['vie:_suppr'] || '{}'), JSON.parse(localStorage.getItem('vie:_suppr') || '{}'));
    localStorage.setItem('vie:_suppr', JSON.stringify(sup));
    for (const [k, v] of Object.entries(remote)) {
      if (k === 'vie:_suppr' || k === 'vie:_maj') continue;
      let R, L; try { R = JSON.parse(v); } catch { continue; }
      const lraw = localStorage.getItem(k);
      if (k === 'vie:reglages') { const l = JSON.parse(lraw || '{}'); localStorage.setItem(k, JSON.stringify(Object.assign({}, R, l))); continue; }
      if (lraw == null) L = {}; else { try { L = JSON.parse(lraw); } catch { L = {}; } }
      if (R && typeof R === 'object' && !Array.isArray(R) && L && typeof L === 'object' && !Array.isArray(L)) {
        const m = Object.assign({}, R, L); // un document modifié des deux côtés : on garde celui de cet appareil
        for (const id of Object.keys(m)) if (sup[k + '/' + id]) delete m[id];
        localStorage.setItem(k, JSON.stringify(m));
      } else if (lraw == null) localStorage.setItem(k, v);
    }
  }
  async function findFile() {
    const j = await api('https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ spaces: 'appDataFolder', q: `name='${FILE}'`, fields: 'files(id,modifiedTime)' }));
    return (j.files || [])[0] || null;
  }
  async function sync() {
    const f = await findFile();
    if (f) {
      const t = await connect(false);
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`, { headers: { Authorization: 'Bearer ' + t } });
      if (r.ok) { try { merge(await r.json()); } catch { } }
    }
    const body = JSON.stringify(snapshot());
    const t = await connect(false);
    if (f) {
      await fetch(`https://www.googleapis.com/upload/drive/v3/files/${f.id}?uploadType=media`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body });
    } else {
      const fd = new FormData();
      fd.append('metadata', new Blob([JSON.stringify({ name: FILE, parents: ['appDataFolder'] })], { type: 'application/json' }));
      fd.append('file', new Blob([body], { type: 'application/json' }));
      await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { Authorization: 'Bearer ' + t }, body: fd });
    }
    localStorage.setItem('vie:_sync', String(Date.now()));
    return true;
  }

  // ---------- Sauvegarde manuelle (fichier) ----------
  function exporter() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 1)], { type: 'application/json' }));
    a.download = 'ma-vie-sauvegarde-' + today() + '.json'; a.click();
  }
  async function importer(file) {
    const j = JSON.parse(await file.text());
    // accepte aussi le format { "app": { "collection": { id: doc } } }
    const flat = {};
    for (const [k, v] of Object.entries(j)) {
      if (k.startsWith('vie:')) flat[k] = typeof v === 'string' ? v : JSON.stringify(v);
      else if (v && typeof v === 'object') for (const [c, docs] of Object.entries(v)) flat['vie:' + k + ':' + c] = JSON.stringify(docs);
    }
    merge(flat);
    return Object.keys(flat).length;
  }

  window.Google = {
    get ready() { return !!Reglages.get().gClientId; },
    get connected() { return !!tok(); },
    connect, agenda, mails, sync, exporter, importer, rappels
  };
})();
