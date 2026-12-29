// Fusion des signaux du capteur (pur, sans dépendance : testable, voir outils/essai-capteur.mjs).
// Ne réagit qu'à DEUX situations : 1) tu es sur ton téléphone, 2) tu as quitté la pièce.
// Tout le reste (regarder ailleurs, écrire, lire, taper, réfléchir les yeux mi-clos…) compte comme du travail.
//
// Signaux (plusieurs fois par seconde, voir capteur.js) :
//   face, faceBox, pitch et yaw (degrés, pitch > 0 = tête baissée), gazeDown 0..1, person, personBox
//   vuTel : le détecteur d'objets a regardé cette image ; phones : [{ score, box }] ; zone : partie de l'image regardée
//   hands : [{ x, y, box, prise 0..1 (forme d'une main qui tient un téléphone), stylo 0..1, pts }]
// Sortie : { status: "focus" | "writing" | "phone" | "absent", phoneConf, presentConf, lookingDown, calibrated, why, tel }

export const CFG = {
  absentAfter: 8,      // s sans personne avant « parti de la pièce »
  phoneOn: 0.6,        // confiance pour déclarer « téléphone » (réglée par tes corrections)
  phoneOff: 0.3,       // confiance pour revenir au travail
  phoneHold: 1.2,      // s au-dessus du seuil pour confirmer
  memory: 10,          // s pendant lesquelles un téléphone vu en main reste « en mémoire »
  weakPresence: 60,    // s pendant lesquelles corps ou mains sans visage = toujours toi
  meuble: 25,          // s immobile sans main dessus : c'est un objet du décor
  calib: 3,            // s de visage pour apprendre ta position de travail
};
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), pente = (x, a, b) => clamp((x - a) / (b - a));
const med = (l) => { const s = [...l].sort((a, b) => a - b); return s[s.length >> 1]; };
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const dans = (p, b, m = 0) => p[0] > b.x - m && p[0] < b.x + b.w + m && p[1] > b.y - m && p[1] < b.y + b.h + m;

export function createFusion(cfg = {}) {
  const C = { ...CFG, ...cfg };
  const m = { t: 0, faceAt: -1e9, base: cfg.base || null, calib: [], calT: 0, noPerson: 0, phoneConf: 0, above: 0, inHand: -1e9, status: "focus", why: "", tel: [], prise: 0, down: 0, boostUntil: -1e9, vetoUntil: -1e9, decor: [...(cfg.decor || [])] };

  // suit chaque téléphone d'une image à l'autre : score lissé, mouvement, main dessus ou non
  function suivre(sig, dt) {
    for (const k of m.tel) { k.vuDepuis += dt; k.vites *= Math.exp(-dt / 0.8); }
    if (sig.vuTel !== false) {
      const pris = new Set();
      for (const p of [...(sig.phones || [])].sort((a, b) => b.score - a.score)) {
        const c = centre(p.box); let k = m.tel.filter((x) => !pris.has(x)).map((x) => [Math.hypot(x.c.x - c.x, x.c.y - c.y), x]).sort((a, b) => a[0] - b[0])[0];
        if (k && k[0] < Math.max(0.1, Math.max(p.box.w, p.box.h) * 0.8)) {
          k = k[1]; const dep = Math.hypot(c.x - k.c.x, c.y - k.c.y); if (dep > 0.012) k.vites += Math.min(0.12, dep);
          k.c = { x: k.c.x + (c.x - k.c.x) * 0.6, y: k.c.y + (c.y - k.c.y) * 0.6 }; k.box = p.box; k.score = Math.max(p.score, k.score + (p.score - k.score) * 0.35); k.n++; k.taux += (1 - k.taux) * (1 - Math.exp(-(k.vuDepuis || dt) / 2.5));
        } else if (k && k[0] < 0.02) continue;
        else { k = { c, box: p.box, score: p.score * 0.8, n: 1, vites: 0, ne: m.t, calme: 0, ancre: c, vuDepuis: 0, taux: 0.15 }; m.tel.push(k); }
        k.vuDepuis = 0; pris.add(k);
      }
      // zone regardée mais rien trouvé : la confiance descend
      for (const k of m.tel) if (!pris.has(k) && (!sig.zone || dans([k.c.x, k.c.y], sig.zone))) { k.score *= Math.exp(-dt / (sig.zone ? 1.2 : 3.5)); k.taux *= Math.exp(-2 * dt / 2.5); }
    }
    const hs = sig.hands || [];
    for (const k of m.tel) {
      k.main = hs.find((h) => (h.pts || []).filter((q) => dans(q, k.box, 0.015)).length >= 3 || (!h.pts && dans([h.x, h.y], k.box, 0.05))) || null;
      k.pres = !k.main && hs.some((h) => Math.abs(h.x - k.c.x) < k.box.w / 2 + 0.13 && Math.abs(h.y - k.c.y) < k.box.h / 2 + 0.13);
      if (Math.hypot(k.c.x - k.ancre.x, k.c.y - k.ancre.y) > 0.035) { k.ancre = { ...k.c }; k.calme = 0; k.decor = false; } else if (!k.main) k.calme += dt; else k.calme = Math.min(k.calme, 1);
      if (k.calme > C.meuble) k.decor = true;
      if (m.decor.some((d) => Math.hypot(d.x - k.c.x, d.y - k.c.y) < 0.06) && !k.main) k.decor = true;
    }
    m.tel = m.tel.filter((k) => k.score > 0.06 && k.vuDepuis < (k.decor ? 30 : 6));
  }

  return {
    get memory() { return m; },
    recalibrate() { m.base = null; m.calib = []; m.calT = 0; },
    // avis extérieur (Gemini, ou toi) : confirme ou infirme pendant quelques secondes
    external(phone, secs = 12) { if (phone) { m.boostUntil = m.t + secs; m.vetoUntil = -1e9; } else { m.vetoUntil = m.t + secs; m.boostUntil = -1e9; } },
    // « ce n'était pas mon téléphone » : l'objet vu à cet endroit rejoint le décor
    pasTelephone() { const k = [...m.tel].sort((a, b) => b.score - a.score)[0]; if (k) { k.decor = true; if (!k.main) m.decor.push({ x: +k.c.x.toFixed(3), y: +k.c.y.toFixed(3) }); } m.decor = m.decor.slice(-6); m.vetoUntil = m.t + 20; m.phoneConf = 0; m.above = 0; m.inHand = -1e9; m.status = "focus"; return m.decor; },
    step(sig, dt) {
      m.t += dt; if (sig.face) m.faceAt = m.t;
      const hs = sig.hands || [];
      // ---------- Présence : le visage fait foi ; corps ou mains seuls ne comptent qu'après avoir vu ton visage
      const present = sig.face || ((sig.person || hs.length > 0) && m.t - m.faceAt < C.weakPresence);
      m.noPerson = present ? 0 : m.noPerson + dt; const absent = m.noPerson >= C.absentAfter;

      // ---------- Tête baissée, par rapport à TA position de travail
      let down = 0;
      if (sig.face && sig.pitch != null) {
        if (!m.base) { m.calib.push([sig.pitch, sig.yaw || 0]); m.calT += dt; if (m.calT >= C.calib && m.calib.length >= 8) m.base = { p: med(m.calib.map((x) => x[0])), y: med(m.calib.map((x) => x[1])) }; }
        else { const d = sig.pitch - m.base.p; down = pente(d, 7, 20); if (Math.abs(d) < 6 && Math.abs((sig.yaw || 0) - m.base.y) < 12 && m.phoneConf < 0.2) { m.base.p += d * dt / 60; m.base.y += ((sig.yaw || 0) - m.base.y) * dt / 60; } }
      } else if (!sig.face && present) down = m.t - m.faceAt > 0.6 ? 0.8 : m.down; // plus de visage mais un corps : tête très baissée
      m.down += (down - m.down) * (1 - Math.exp(-dt / 0.35)); const gaze = pente(sig.gazeDown || 0, 0.3, 0.7), bas = Math.max(m.down, m.down > 0.2 ? gaze : 0);

      // ---------- Téléphone
      suivre(sig, dt);
      let ev = 0, top = null; const why = [];
      for (const k of m.tel) {
        const fb = sig.faceBox; k.visage = !!fb && Math.abs(k.c.x - (fb.x + fb.w / 2)) < fb.w * 0.95 && k.c.y > fb.y - 0.02 && k.c.y < fb.y + fb.h * 1.05; // appel, selfie
        const bouge = k.vites > 0.03, tenu = !!k.main || (k.pres && bouge) || (k.visage && k.n > 1), leve = k.c.y < 0.62 && k.calme < 6;
        const regarde = bas > 0.3 || gaze > 0.5 || k.visage || leve || !sig.face;
        const stylo = k.main ? k.main.stylo || 0 : 0; let e = k.score - 0.25 * stylo; if (tenu) e += 0.2; if (k.visage) e += 0.2; if (k.main) e += 0.15 * k.main.prise;
        if (regarde) { if (k.score > 0.16) e += 0.18; if (tenu && k.score > 0.16 && stylo < 0.6 && k.n > 2) e = Math.max(e, 0.66); } else e = Math.min(e, 0.55); // en main mais tu regardes ton écran
        if (!tenu && !bouge) e *= k.calme > 2 ? 0.25 : 0.6; // posé sur le bureau
        if (k.decor && !tenu) e = 0; if (k.n < 2) e = Math.min(e, 0.5); // une seule image ne suffit jamais
        if (tenu && k.n > 2 && k.score > (stylo > 0.5 ? 0.4 : 0.2)) m.inHand = m.t;
        if (k.n > 6 && k.taux < 0.12) e *= 0.5; k.ev = e; if (e > ev) { ev = e; top = k; }
      }
      // reposé et immobile : on oublie qu'il était en main
      if (m.tel.some((k) => k.score > 0.25 && !k.main && !k.pres && k.calme > 2.5) && !hs.some((h) => h.prise > 0.6)) m.inHand = -1e9;
      const recent = m.t - m.inHand < C.memory, prise = Math.max(0, ...hs.map((h) => h.prise || 0)), stylo = Math.max(0, ...hs.map((h) => h.stylo || 0));
      m.prise = clamp(m.prise + (prise > 0.55 && bas > 0.35 ? dt / 5 : -dt / 3)); // main qui tient quelque chose + tête baissée vers elle
      const joint = hs.length >= 2 && Math.hypot(hs[0].x - hs[1].x, hs[0].y - hs[1].y) < 0.28;
      if (recent && bas > 0.45 && stylo < 0.6) ev = Math.max(ev, 0.55 + 0.15 * gaze + 0.15 * prise + (joint ? 0.1 : 0)); // sorti du champ ou caché par tes doigts
      if (!recent && ev < 0.35) ev = Math.max(ev, 0.45 * m.prise * (1 - stylo)); // jamais assez pour sonner tout seul : juste un doute
      if (m.t < m.boostUntil) ev = Math.max(ev, 0.9); if (m.t < m.vetoUntil) ev = Math.min(ev, 0.15);
      ev = clamp(ev); m.phoneConf += (ev - m.phoneConf) * (1 - Math.exp(-dt / (ev > m.phoneConf ? 0.9 : 2.2))); m.above = m.phoneConf >= C.phoneOn ? m.above + dt : 0;

      // ---------- Décision
      let status;
      if (absent) status = "absent";
      else if (m.status === "phone" && m.phoneConf > C.phoneOff) status = "phone";
      else if (m.above >= C.phoneHold) status = "phone";
      else if (!present) status = m.status === "absent" ? "absent" : "focus"; // quelques secondes hors champ : on attend
      else status = bas > 0.5 ? "writing" : "focus";
      if (status === "phone") { if (top?.score > 0.3) why.push("téléphone visible"); if (top?.main || recent) why.push("dans ta main"); if (top?.visage) why.push("près du visage"); if (bas > 0.4) why.push("tête baissée"); }
      else if (status === "absent") why.push(`personne devant la caméra depuis ${Math.round(m.noPerson)} s`);
      m.status = status; m.why = why.join(" + ");
      return { status, best: top ? top.score : 0, doute: ev, phoneConf: m.phoneConf, presentConf: present ? 1 : Math.max(0, 1 - m.noPerson / C.absentAfter), lookingDown: bas, calibrated: !!m.base, base: m.base, why: m.why, tel: m.tel.map((k) => ({ box: k.box, score: k.score, decor: !!k.decor, tenu: !!k.main })) };
    },
  };
}
