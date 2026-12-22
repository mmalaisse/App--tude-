// Moteur du matin de Ma vie : tout ce qui se met à jour TOUT SEUL à l'ouverture de l'app,
// sans Claude ni serveur. Il lit les données de toutes tes apps (même navigateur),
// calcule la synthèse, les habitudes, les pistes, et prend la météo (Open-Meteo, gratuit, sans clé).
(function () {
  const ds = today();
  const num = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : 0; };
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
  const lastDate = o => Object.values(o || {}).map(x => x && x.date).filter(Boolean).sort().pop() || null;
  const last7 = () => { const a = []; for (let i = 0; i < 7; i++) a.push(addDays(ds, -i)); return a; };
  const monday = d => { const x = new Date(d + 'T12:00:00'); const w = (x.getDay() + 6) % 7; x.setDate(x.getDate() - w); return today(x); };

  // ---------- liens vers les apps ----------
  const ART = {
    annee: 'https://claude.ai/artifact/8i8if1vAPcn7VBSkKTyzYd', sport: 'https://claude.ai/artifact/9M4E8hX8JGVTCzp4yxc8Zu', cerveau: 'https://claude.ai/artifact/ASBGKdwhD8Te6da7YSod44',
    bilan: 'https://claude.ai/artifact/Cmjv8uL2jCrTpjSwTrqsKg', biblio: 'https://claude.ai/artifact/DoJAE53HtjSfDwzQ1jgLUx', parolefr: 'https://claude.ai/artifact/MYK7jyz87ViAiPXYh8keCJ',
    paroleen: 'https://claude.ai/artifact/M8b8ikzj3v44QbmQeS5dho', budget: 'https://claude.ai/artifact/BTWW2wgVwT2k76cF2V54uG', entretiens: 'https://claude.ai/artifact/GUzbFk5ZiFB2opZN94Dtaj',
    marque: 'https://claude.ai/artifact/5Z9LfcnuHgNicHHRoHfBV3'
  };
  const DIR = { annee: 'annee-2027', sport: 'sport', cerveau: 'cerveau', bilan: 'bilan', biblio: 'bibliotheque', parolefr: 'parole-fr', paroleen: 'parole-en', budget: 'budget', entretiens: 'entretiens', marque: 'marque', italien: 'italien', repas: 'repas', voyages: 'voyages', focus: 'focus', journal: 'journal', style: 'style', dossiers: 'dossiers' };
  const link = k => (Store.inClaude && ART[k]) ? ART[k] : '../' + DIR[k] + '/';
  const BLOCUS = 'https://mmalaisse.github.io/App--tude-/';

  // ---------- météo : Open-Meteo (gratuit, sans clé) ----------
  const WMO = { 0: 'Grand soleil', 1: 'Plutôt ensoleillé', 2: 'Partiellement nuageux', 3: 'Couvert', 45: 'Brouillard', 48: 'Brouillard givrant', 51: 'Bruine légère', 53: 'Bruine', 55: 'Bruine forte', 56: 'Bruine verglaçante', 57: 'Bruine verglaçante', 61: 'Pluie faible', 63: 'Pluie', 65: 'Forte pluie', 66: 'Pluie verglaçante', 67: 'Pluie verglaçante', 71: 'Neige faible', 73: 'Neige', 75: 'Forte neige', 77: 'Grains de neige', 80: 'Averses', 81: 'Averses', 82: 'Grosses averses', 85: 'Averses de neige', 86: 'Averses de neige', 95: 'Orage', 96: 'Orage et grêle', 99: 'Orage et grêle' };
  const ICON = c => c === 0 || c === 1 ? '☀️' : c === 2 ? '⛅' : c === 3 ? '☁️' : c < 50 ? '🌫️' : c < 70 || (c >= 80 && c < 83) ? '🌧️' : c < 80 || c === 85 || c === 86 ? '❄️' : '⛈️';
  async function geocode(ville) {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name: ville, count: '1', language: 'fr' }));
    const j = await r.json(); const g = (j.results || [])[0];
    if (!g) throw new Error('Ville introuvable : ' + ville);
    return { lat: g.latitude, lon: g.longitude, nom: g.name + (g.country ? ', ' + g.country : '') };
  }
  function conseil(m) {
    const t = [];
    if (m.pluie >= 60) t.push('prends un parapluie'); else if (m.pluie >= 35) t.push('un parapluie dans le sac, au cas où');
    if (m.min <= 3) t.push('gros manteau, bonnet et gants'); else if (m.max <= 10) t.push('manteau chaud'); else if (m.max <= 17) t.push('une veste suffit'); else if (m.max >= 27) t.push('t-shirt et de l\'eau');
    if (m.code === 0 && m.max >= 12 && m.pluie < 30) t.push('parfait pour courir dehors');
    if (m.vent >= 35) t.push('ça va souffler');
    return t.length ? t.map(x => x[0].toUpperCase() + x.slice(1)).join(' · ') + '.' : 'Rien de spécial à prévoir.';
  }
  // ---------- mode vacances : planning allégé, météo de l'endroit où tu es ----------
  function vacances() {
    const v = Reglages.get().vacances;
    if (!v || !v.on) return null;
    if (v.jusqu && v.jusqu < today()) { Reglages.set({ vacances: { ...v, on: false, fini: today() } }); return null; }
    return v;
  }
  const villeActive = () => { const v = vacances(); return (v && v.ville) || Reglages.get().ville; };
  async function meteo(force) {
    const R = { ...Reglages.get(), ville: villeActive() };
    if (!R.ville) return null;
    const key = ds + '-' + R.ville.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const c = Store.local('meteo')[key];
    if (c && !force && c.t && Date.now() - c.t < 3 * 3600e3) return c;
    let { lat, lon } = R;
    const geo = Reglages.get().geo || {};
    if (geo[R.ville]) ({ lat, lon } = geo[R.ville]);
    else if (lat == null || R.villeGeo !== R.ville) { const g = await geocode(R.ville); lat = g.lat; lon = g.lon; Reglages.set({ geo: { ...geo, [R.ville]: { lat, lon } } }); }
    const q = new URLSearchParams({ latitude: lat, longitude: lon, current: 'temperature_2m,weather_code,apparent_temperature,wind_speed_10m', daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset', hourly: 'temperature_2m,precipitation_probability,weather_code', timezone: 'auto', forecast_days: '2' });
    const j = await (await fetch('https://api.open-meteo.com/v1/forecast?' + q)).json();
    const d = j.daily || {}, cu = j.current || {};
    const h = j.hourly || {};
    const heures = (h.time || []).map((t, i) => ({ t, temp: h.temperature_2m[i], pluie: h.precipitation_probability[i], code: h.weather_code[i] })).filter(x => x.t.startsWith(ds) && +x.t.slice(11, 13) >= new Date().getHours()).filter((x, i) => i % 3 === 0).slice(0, 6);
    const m = {
      temp: cu.temperature_2m, ressenti: cu.apparent_temperature, vent: cu.wind_speed_10m, code: d.weather_code?.[0] ?? cu.weather_code,
      min: d.temperature_2m_min?.[0], max: d.temperature_2m_max?.[0], pluie: d.precipitation_probability_max?.[0] ?? 0,
      lever: (d.sunrise?.[0] || '').slice(11), coucher: (d.sunset?.[0] || '').slice(11),
      demain: { min: d.temperature_2m_min?.[1], max: d.temperature_2m_max?.[1], ciel: WMO[d.weather_code?.[1]] || '', icone: ICON(d.weather_code?.[1]) },
      heures, t: Date.now()
    };
    m.ciel = WMO[m.code] || ''; m.icone = ICON(m.code); m.conseil = conseil(m);
    await Store.put('meteo', key, m);
    return m;
  }

  // ---------- lecture de toutes les apps ----------
  function lire() {
    const b = Store.blocus() || {};
    return {
      sportJ: Store.peek('sport', 'jours'), sportS: Store.peek('sport', 'seances'), sportP: Store.peek('sport', 'plan').principal || {},
      bilan: Store.peek('bilan', 'jours'),
      pfr: Store.peek('parolefr', 'sessions'), pen: Store.peek('paroleen', 'sessions'),
      annee: { obj: Store.peek('annee2027', 'objectifs'), jours: Store.peek('annee2027', 'jours'), ev: Store.peek('annee2027', 'evenements') },
      biblio: Store.peek('bibliotheque', 'elements'),
      cerveau: Store.peek('cerveau', 'notes'),
      budget: { dep: Store.peek('budget', 'depenses'), fixes: Store.peek('budget', 'fixes'), S: Store.peek('budget', 'reglages').budget || {} },
      histoires: Store.peek('entretiens', 'histoires'),
      italien: Store.peek('italien', 'cartes'), italienS: Store.peek('italien', 'sessions'),
      repas: Store.peek('repas', 'jours'),
      focus: Store.peek('focus', 'sessions'),
      journal: Store.peek('journal', 'pages'),
      voyages: Store.peek('voyages', 'voyages'),
      blocus: b
    };
  }
  function budgetCalc(B) {
    const inc = num(B.S.revenus), sav = num(B.S.epargne), fix = Object.values(B.fixes).reduce((a, f) => a + num(f.montant), 0);
    const m = ds.slice(0, 7); const list = Object.values(B.dep).filter(d => (d.date || '').startsWith(m));
    const spent = list.reduce((a, d) => a + num(d.montant), 0); const budget = inc - sav - fix; const left = budget - spent;
    const now = new Date(); const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); const dl = dim - now.getDate() + 1;
    const spentToday = list.filter(d => d.date === ds).reduce((a, d) => a + num(d.montant), 0);
    return { inc, budget, spent, left, parJour: dl ? Math.max(0, (left + spentToday) / dl - spentToday) : left, pct: budget > 0 ? spent / budget : 0, mois: now.getDate() / dim };
  }
  function examens(b) {
    return (b.courses || []).filter(c => c.examDate && c.examDate >= ds).map(c => ({ nom: c.short || c.name, date: c.examDate, j: daysBetween(ds, c.examDate) })).sort((a, b) => a.j - b.j);
  }
  function parole(o) {
    const l = Object.values(o || {}).filter(s => s.date).sort((a, b) => (b.t || 0) - (a.t || 0));
    const days = new Set(l.map(s => s.date)); let st = 0, d = ds; if (!days.has(d)) d = addDays(d, -1); while (days.has(d)) { st++; d = addDays(d, -1); }
    const sem = l.filter(s => s.date >= addDays(ds, -6));
    return { n: l.length, dernier: l[0] || null, serie: st, semaine: sem.length, scoreMoy: sem.length ? Math.round(sem.reduce((a, s) => a + (s.score || 0), 0) / sem.length) : null, ticsMoy: sem.length ? +(sem.reduce((a, s) => a + (s.ticsMin || 0), 0) / sem.length).toFixed(1) : null, aujourdhui: l.some(s => s.date === ds) };
  }

  function stats() {
    const D = lire(); const s = { D };
    // sport
    const J = D.sportJ; const j7 = last7().map(d => J[d]).filter(Boolean);
    s.sommeil = j7.filter(x => x.sommeil).length ? +(j7.filter(x => x.sommeil).reduce((a, x) => a + x.sommeil, 0) / j7.filter(x => x.sommeil).length).toFixed(1) : null;
    s.seancesSem = Object.values(D.sportS).filter(x => x.date >= monday(ds)).length;
    s.seanceAuj = Object.values(D.sportS).some(x => x.date === ds);
    s.pasAuj = num(J[ds]?.pas);
    s.sportDernier = lastDate(D.sportS);
    // bilan
    s.bilanDernier = Object.keys(D.bilan).sort().pop() || null;
    s.bilanAuj = !!D.bilan[ds];
    const b7 = last7().map(d => D.bilan[d]).filter(Boolean);
    s.energie = b7.filter(x => x.energie).length ? +(b7.reduce((a, x) => a + num(x.energie), 0) / b7.filter(x => x.energie).length).toFixed(1) : null;
    s.bilansSem = b7.length;
    // oral
    s.pfr = parole(D.pfr); s.pen = parole(D.pen);
    // 2027
    const og = Object.values(D.annee.obj); s.objTotal = og.length; s.objFaits = og.filter(o => o.fait).length;
    const tj = D.annee.jours[ds]; s.trois = tj ? (tj.trois || []).filter(t => t && t.t) : []; s.troisFaites = s.trois.filter(t => t.fait).length;
    s.evAuj = Object.values(D.annee.ev).filter(e => e.date === ds);
    // lecture
    const bl = Object.values(D.biblio); s.enCours = bl.filter(x => x.statut === 'en-cours'); s.livres = bl.length; s.lusAnnee = bl.filter(x => x.statut === 'fini' && (x.fin || x.date || '').startsWith(ds.slice(0, 4))).length;
    // budget
    s.budget = budgetCalc(D.budget);
    // études (Blocus Hub)
    s.exams = examens(D.blocus); s.pomoAuj = (D.blocus.pomodoroLog || []).filter(l => l.date === ds).reduce((a, l) => a + (l.minutes || 0), 0);
    s.pomoSem = (D.blocus.pomodoroLog || []).filter(l => l.date >= monday(ds)).reduce((a, l) => a + (l.minutes || 0), 0);
    s.examsConfirmes = !!D.blocus.examsConfirmed;
    // entretiens
    const hs = Object.values(D.histoires); s.histoires = hs.length; s.histoiresIncompletes = hs.filter(h => /\[|à compléter/i.test(h.r || '') || !h.r).length;
    // cerveau
    s.notes = Object.keys(D.cerveau).length;
    // nouvelles apps
    const cartes = Object.values(D.italien); s.itaCartes = cartes.length; s.itaDues = cartes.filter(c => !c.due || c.due <= ds).length; s.itaAuj = Object.values(D.italienS).some(x => x.date === ds);
    s.focusAuj = Object.values(D.focus).filter(x => x.date === ds).reduce((a, x) => a + (x.minutes || 0), 0);
    s.repasAuj = D.repas[ds] || null;
    const ec = Store.peek('focus', 'ecran'); s.ecranAuj = ec[ds] ? num(ec[ds].minutes) : null; s.ecranObj = num(localStorage.getItem('vie:focus:objectif')) || 80;
    const e7 = last7().map(d => ec[d]).filter(Boolean); s.ecranMoy = e7.length ? Math.round(e7.reduce((x, y) => x + num(y.minutes), 0) / e7.length) : null;
    s.protAuj = s.repasAuj ? num(s.repasAuj.proteines) : null;
    s.journalAuj = !!D.journal[ds];
    const vs = Object.values(D.voyages).filter(v => v.depart && v.depart >= ds).sort((a, b) => a.depart.localeCompare(b.depart)); s.voyage = vs[0] || null;
    return s;
  }

  // ---------- synthèse lisible (« Ce que disent tes apps ») ----------
  function synthese(s) {
    const p = [];
    const e = s.exams[0];
    if (e) p.push({ app: 'Études', k: 'blocus', url: BLOCUS, texte: `${e.nom} dans ${e.j} jour${e.j > 1 ? 's' : ''} (${new Date(e.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}). ${s.pomoAuj ? s.pomoAuj + ' min d\'étude aujourd\'hui.' : 'Pas encore de Pomodoro aujourd\'hui.'}`, alerte: e.j <= 7 && !s.pomoAuj });
    if (s.budget.inc) { const b = s.budget; p.push({ app: 'Budget', k: 'budget', texte: `${Math.round(b.parJour)} € à dépenser aujourd'hui · ${Math.round(b.spent)} € sur ${Math.round(b.budget)} € ce mois.`, alerte: b.pct > b.mois + .1 }); }
    if (s.sommeil != null) p.push({ app: 'Sport', k: 'sport', texte: `Sommeil moyen ${s.sommeil} h sur 7 jours · ${s.seancesSem} séance${s.seancesSem > 1 ? 's' : ''} cette semaine.`, alerte: s.sommeil < 7 });
    else if (s.seancesSem) p.push({ app: 'Sport', k: 'sport', texte: `${s.seancesSem} séance(s) cette semaine.` });
    if (s.pfr.n || s.pen.n) p.push({ app: 'Oral', k: 'parolefr', texte: `Série de ${Math.max(s.pfr.serie, s.pen.serie)} jour(s) · ${s.pfr.semaine + s.pen.semaine} exercice(s) cette semaine${s.pfr.ticsMoy != null ? ' · ' + s.pfr.ticsMoy + ' tics/min en français' : ''}.` });
    if (s.objTotal) p.push({ app: '2027', k: 'annee', texte: `${s.objFaits}/${s.objTotal} objectifs atteints.${s.trois.length ? ` Aujourd'hui : ${s.troisFaites}/${s.trois.length} de tes 3 choses.` : ' Tes 3 choses du jour ne sont pas encore écrites.'}` });
    if (s.itaCartes) p.push({ app: 'Italien', k: 'italien', texte: `${s.itaDues} carte(s) à réviser aujourd'hui.`, alerte: s.itaDues > 20 });
    if (s.voyage) p.push({ app: 'Voyages', k: 'voyages', texte: `${s.voyage.titre || s.voyage.destination} dans ${daysBetween(ds, s.voyage.depart)} jours.` });
    if (s.ecranMoy != null) p.push({ app: 'Écran', k: 'focus', texte: `${s.ecranMoy} min d'écran perso par jour en moyenne (objectif ${s.ecranObj}).`, alerte: s.ecranMoy > s.ecranObj });
    if (s.protAuj != null) p.push({ app: 'Repas', k: 'repas', texte: `${Math.round(s.protAuj)} g de protéines notés aujourd'hui.` });
    if (s.enCours.length) p.push({ app: 'Lecture', k: 'biblio', texte: `En cours : ${s.enCours.slice(0, 2).map(x => x.titre).join(', ')}.` });
    if (s.histoires) p.push({ app: 'Entretiens', k: 'entretiens', texte: `${s.histoires} histoire(s) prête(s)${s.histoiresIncompletes ? ', dont ' + s.histoiresIncompletes + ' à compléter avec un chiffre' : ''}.` });
    // apps oubliées
    const oublis = [];
    if (s.bilanDernier && daysBetween(s.bilanDernier, ds) > 2) oublis.push('le bilan du soir (' + daysBetween(s.bilanDernier, ds) + ' j)');
    const dp = [s.pfr.dernier?.date, s.pen.dernier?.date].filter(Boolean).sort().pop();
    if (dp && daysBetween(dp, ds) > 3) oublis.push('l\'oral (' + daysBetween(dp, ds) + ' j)');
    if (s.sportDernier && daysBetween(s.sportDernier, ds) > 4) oublis.push('le sport (' + daysBetween(s.sportDernier, ds) + ' j)');
    if (oublis.length) p.push({ app: 'À reprendre', texte: 'Tu as un peu oublié ' + oublis.join(', ') + '.', alerte: true });
    return p.map(x => Object.assign(x, { url: x.url || (x.k ? link(x.k) : '') }));
  }

  // ---------- habitudes cochées automatiquement ----------
  function habitudes(s) {
    const r = {
      sport: s.seanceAuj || s.pasAuj >= 8000,
      parole: s.pfr.aujourdhui || s.pen.aujourdhui,
      etude: s.pomoAuj >= 25 || s.focusAuj >= 25,
      bilan: s.bilanAuj,
      italien: s.itaAuj,
      ecran: s.ecranAuj != null && s.ecranAuj <= s.ecranObj,
      journal: !!s.journalAuj
    };
    return r;
  }

  // ---------- pistes d'amélioration générées par règles (pas besoin d'IA) ----------
  function pistes(s) {
    const w = monday(ds), out = [];
    const add = (id, titre, texte, domaine) => out.push({ id: 'r-' + id + '-' + w, titre, texte, domaine, date: ds, source: 'auto' });
    if (s.sommeil != null && s.sommeil < 7) add('sommeil', 'Viser 7 h 30 de sommeil', `Tu dors ${s.sommeil} h en moyenne. Essaie : écran coupé à 23 h, et le téléphone hors de la chambre.`, 'Santé');
    if (s.exams[0] && s.exams[0].j <= 14 && s.pomoSem < 300) add('blocus', 'Plus de blocs d\'étude cette semaine', `${s.exams[0].nom} arrive dans ${s.exams[0].j} jours et tu as ${s.pomoSem} min d'étude cette semaine. Vise 4 Pomodoros par jour.`, 'Études');
    if (s.budget.inc && s.budget.pct > s.budget.mois + .1) add('budget', 'Freiner les dépenses', `Tu as utilisé ${Math.round(s.budget.pct * 100)} % du budget alors que le mois en est à ${Math.round(s.budget.mois * 100)} %. Regarde la catégorie la plus grosse dans Budget Erasmus.`, 'Budget');
    if (!s.budget.inc) add('budget0', 'Configurer ton budget Erasmus', 'Entre tes revenus du mois et ton loyer : l\'app te dira chaque jour combien tu peux dépenser.', 'Budget');
    if (s.pfr.ticsMoy != null && s.pfr.ticsMoy > 4) add('tics', 'Défi zéro tic', `Tu fais ${s.pfr.ticsMoy} tics par minute. Fais le défi « zéro tic » 3 fois cette semaine dans Parole.`, 'Oral');
    if (s.pfr.n + s.pen.n === 0) add('oral0', 'Premier exercice d\'oral', 'Fais 60 secondes de parole libre dans Parole : ça donne ton point de départ.', 'Oral');
    if (s.histoires < 5) add('histoires', 'Compléter ta banque d\'histoires', `Tu as ${s.histoires} histoire(s). Il en faut 5 ou 6 pour couvrir toutes les questions d'entretien.`, 'Carrière');
    if (s.histoiresIncompletes) add('chiffres', 'Ajouter des chiffres à tes histoires', 'Un résultat chiffré rend une histoire mémorable : nombre de personnes, temps gagné, %.', 'Carrière');
    if (s.objTotal < 5) add('obj', 'Écrire tes objectifs 2027', 'Ajoute au moins 5 objectifs datés dans Mon année 2027 (sport, études, argent, créatif).', 'Objectifs');
    if (s.bilansSem < 3) add('bilan', 'Bilan du soir 5 jours sur 7', `Tu en as fait ${s.bilansSem} cette semaine. 2 minutes avant de dormir suffisent.`, 'Habitudes');
    if (s.seancesSem < 2 && new Date().getDay() >= 4) add('sport', 'Caser une séance avant dimanche', `${s.seancesSem} séance cette semaine. Une course de 30 min suffit.`, 'Sport');
    if (!s.itaCartes) add('ita', 'Commencer l\'italien', 'Dix minutes par jour dans Italiano : tu seras plus à l\'aise dès ton arrivée à Milan.', 'Erasmus');
    if (s.ecranMoy != null && s.ecranMoy > s.ecranObj) add('ecran', 'Réduire l\'écran perso', `Tu es à ${s.ecranMoy} min par jour pour un objectif de ${s.ecranObj}. Mets Instagram et TikTok dans un dossier sur la 2e page, et active le mode Concentration après 22 h.`, 'Écran');
    if (vacances()) return out.filter(p => !/Études|Carrière|Oral|Habitudes|Erasmus/.test(p.domaine));
    if (s.enCours.length === 0 && s.livres) add('lecture', 'Reprendre un livre', 'Aucun livre en cours dans ta bibliothèque. Choisis-en un pour 10 pages par jour.', 'Lecture');
    return out;
  }

  // ---------- récap du matin ----------
  function recapLocal(ctx) {
    const { P, m, ev, mails, s } = ctx; const L = [];
    const vac = vacances(); if (vac) L.push(`🌴 Mode vacances${vac.jusqu ? ' jusqu\'au ' + new Date(vac.jusqu + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : ''} : planning allégé, profite.`);
    if (m) L.push(`${m.icone} ${Math.round(m.temp)}° à ${villeActive()}, ${m.ciel.toLowerCase()} (${Math.round(m.min)}° / ${Math.round(m.max)}°). ${m.conseil}`);
    if (ev && ev.length) L.push('📅 ' + ev.slice(0, 4).map(e => { const t = e.start?.dateTime ? new Date(e.start.dateTime) : null; return (t ? t.getHours() + 'h' + String(t.getMinutes()).padStart(2, '0') + ' ' : '') + (e.summary || ''); }).join(' · ') + (ev.length > 4 ? ` (+${ev.length - 4})` : ''));
    else if (ev) L.push('📅 Rien dans ton agenda aujourd\'hui.');
    if (mails) { const imp = mails.filter(x => x.cat === 'CATEGORY_PERSONAL'); L.push(`✉️ ${mails.length} mail(s) non lu(s)` + (imp.length ? ` · à regarder : ${imp.slice(0, 3).map(x => x.de + ' (' + x.sujet.slice(0, 40) + ')').join(', ')}` : '')); }
    if (s.exams[0]) L.push(`🎓 ${s.exams[0].nom} dans ${s.exams[0].j} jours.`);
    if (s.budget.inc) L.push(`💶 ${Math.round(s.budget.parJour)} € à dépenser aujourd'hui.`);
    const sug = !s.trois.length ? 'écris tes 3 choses du jour dans Mon année 2027' : s.sommeil != null && s.sommeil < 7 ? 'couche-toi plus tôt ce soir' : !s.pfr.aujourdhui && !s.pen.aujourdhui ? 'fais tes 5 minutes d\'oral avant midi' : 'garde le téléphone loin pendant ton premier bloc de travail';
    L.push('👉 Idée du jour : ' + sug + '.');
    return L.join('\n');
  }
  async function recapIA(ctx) {
    const { P, m, ev, mails, s } = ctx;
    const data = {
      jour: new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), ville: villeActive(), vacances: vacances() ? { jusqu: vacances().jusqu || null, ou: vacances().ville || null } : null,
      meteo: m && { temp: m.temp, min: m.min, max: m.max, ciel: m.ciel, pluie: m.pluie, conseil: m.conseil },
      agenda: (ev || []).map(e => ({ titre: e.summary, debut: e.start?.dateTime || e.start?.date, lieu: e.location })),
      mails: (mails || []).map(x => ({ de: x.de, sujet: x.sujet, extrait: x.extrait, type: x.cat })),
      examens: s.exams.slice(0, 3), budgetParJour: s.budget.inc ? Math.round(s.budget.parJour) : null, sommeilMoyen: s.sommeil,
      troisChoses: s.trois.map(t => t.t), seriesOral: s.pfr.serie, tachesDuJour: ctx.taches
    };
    return askIA(`Tu es l'assistant personnel de ${P.prenom || 'cet étudiant'} (étudiant belge à l'ICHEC, Erasmus à Milan, kick boxing le mardi). Écris son récap du matin en français, en tutoyant, ton direct et chaleureux, 6 à 9 lignes courtes, sans titre ni markdown, une idée par ligne avec un emoji au début : météo + quoi porter, rendez-vous avec l'heure, les mails qui comptent vraiment (ignore pubs, réseaux sociaux et newsletters, dis seulement combien il y en a), examens proches, budget du jour, puis une suggestion concrète pour bien utiliser la journée. Si un mail parle d'entretien ou de candidature, dis-lui d'ouvrir la Banque d'histoires. S'il est en vacances (champ vacances), garde un ton détendu : pas d'études ni de productivité, propose plutôt de profiter, bouger, lire ou prendre une belle photo pour son journal. N'invente rien. Données : ${JSON.stringify(data)}`);
  }

  window.Moteur = { vacances, villeActive, meteo, stats, synthese, habitudes, pistes, recapLocal, recapIA, link, BLOCUS, monday, daysBetween };
})();
