// Fusion des signaux du tracker webcam (pur, sans dépendance : testable).
// Ne réagit qu'à DEUX situations : 1) tu es sur ton téléphone, 2) tu as quitté la pièce.
// Tout le reste (regarder ailleurs, écrire sur ta feuille, lire tes notes, yeux mi-clos…) compte comme du travail.
//
// Signaux par image (toutes les ~0,5 s) :
//   face      : visage trouvé (bool) ;   faceBox {x,y,w,h} normalisé
//   person    : une personne est visible (détecteur d'objets), même de dos ou tête baissée
//   phones    : [{score, box{x,y,w,h}}] téléphones détectés
//   hands     : [{x,y}] centre de chaque main visible (normalisé)
//   pitch     : inclinaison de la tête (ratio nez / yeux-menton), plus grand = tête plus baissée
//   gazeDown  : 0..1 regard vers le bas (blendshapes)
//
// Sortie : { status: "focus" | "writing" | "phone" | "absent", phoneConf, presentConf, label, why }

export const CFG = {
  absentAfter: 8,        // s sans personne avant « parti de la pièce »
  phoneOn: 0.6,          // confiance pour déclarer « téléphone »
  phoneOff: 0.3,         // confiance pour revenir au travail
  phoneHold: 1.5,        // s au-dessus du seuil pour confirmer
  headDown: 0.09,        // écart d'inclinaison (par rapport à ta position de travail) = tête baissée
  memory: 12,            // s pendant lesquelles un téléphone vu reste « en mémoire »
  weakPresence: 45,      // s pendant lesquelles corps/mains sans visage = toujours toi
};

export function createFusion(cfg = {}) {
  const C = { ...CFG, ...cfg };
  const m = {
    t: 0, faceAt: -1e9, base: null, baseN: 0, calib: [],
    phoneConf: 0, phoneAbove: 0, phoneSeenAt: -1e9, phoneNearHands: -1e9,
    noPerson: 0, status: "focus", why: "", last: null, still: 0, moveAt: -1e9,
    boostUntil: -1e9, vetoUntil: -1e9, peak: 0, moves: 0,
  };
  const fusion = {
    get memory() { return m; },
    recalibrate() { m.base = null; m.baseN = 0; m.calib = []; },
    // avis extérieur (vérification par Gemini) : confirme ou infirme pendant quelques secondes
    external(phone, secs = 12) { if (phone) { m.boostUntil = m.t + secs; m.vetoUntil = -1e9; } else { m.vetoUntil = m.t + secs; m.boostUntil = -1e9; } },
    step(sig, dt) {
      m.t += dt;
      // visage = présence sûre ; corps ou mains seuls ne comptent que juste après avoir vu ton visage
      // (tête très baissée sur le téléphone) — une chaise, une veste ou un poster ne te remplacent pas
      if (sig.face) m.faceAt = m.t;
      const present = sig.face || ((sig.person || sig.hands?.length > 0) && m.t - m.faceAt < C.weakPresence);
      // ---------- Présence ----------
      m.noPerson = present ? 0 : m.noPerson + dt;
      const absent = m.noPerson >= C.absentAfter;

      // ---------- Posture : tête baissée par rapport à TA position de travail ----------
      let down = 0;
      if (sig.face && sig.pitch != null) {
        if (m.base == null) {
          m.calib.push(sig.pitch);
          if (m.calib.length >= 6) { const s = [...m.calib].sort((a, b) => a - b); m.base = s[s.length >> 1]; }
        } else {
          const d = sig.pitch - m.base;
          down = Math.max(0, Math.min(1, (d - C.headDown * 0.5) / C.headDown));
          // la position de travail dérive lentement (tu bouges sur ta chaise) : on la suit quand tu es droit
          if (Math.abs(d) < C.headDown * 0.5 && (sig.gazeDown || 0) < 0.4) m.base += (sig.pitch - m.base) * 0.02;
        }
      } else if (!sig.face && present) down = 0.8; // corps visible mais plus de visage : tête très baissée ou tournée
      const gaze = Math.max(0, Math.min(1, ((sig.gazeDown || 0) - 0.25) / 0.45));
      const lookingDown = Math.max(down, down > 0.2 ? gaze : 0);

      // ---------- Téléphone ----------
      let best = 0, nearHands = false, atFace = false, raised = false;
      // un téléphone tenu bouge un peu tout le temps ; un téléphone posé sur le bureau est immobile
      const top = [...(sig.phones || [])].sort((a, b) => b.score - a.score)[0];
      if (top) {
        const c = { x: top.box.x + top.box.w / 2, y: top.box.y + top.box.h / 2 };
        const mv = m.last ? Math.hypot(c.x - m.last.x, c.y - m.last.y) : 0;
        if (mv > 0.15) m.still = 0;            // autre objet / autre endroit
        else if (mv > 0.015) { m.still = 0; m.moves = Math.min(5, m.moves + 1); if (m.moves >= 2) m.moveAt = m.t; } else { m.still += dt; m.moves = Math.max(0, m.moves - 1); }
        m.last = c;
      }
      const resting = m.still > 2.5 && m.t - m.moveAt > 2.5;   // posé, immobile
      const moving = m.t - m.moveAt < 3;
      const hs = sig.hands || [];
      for (const p of sig.phones || []) {
        let s = p.score;
        const cx = p.box.x + p.box.w / 2, cy = p.box.y + p.box.h / 2;
        // la main est sur le téléphone (tu le tiens / tu scrolles), ou juste à côté et il bouge
        const onIt = hs.some((h) => Math.abs(h.x - cx) < p.box.w / 2 + 0.05 && Math.abs(h.y - cy) < p.box.h / 2 + 0.05);
        const beside = moving && hs.some((h) => Math.abs(h.x - cx) < p.box.w / 2 + 0.12 && Math.abs(h.y - cy) < p.box.h / 2 + 0.12);
        if (onIt || beside) { s += 0.2; nearHands = true; }
        if (cy < 0.65) raised = true; // tenu levé devant toi (un téléphone posé est en bas de l'image)
        // à l'oreille ou devant le visage (appel, selfie)
        const fb = sig.faceBox;
        if (fb && Math.abs(cx - (fb.x + fb.w / 2)) < fb.w * 0.85 && cy > fb.y && cy < fb.y + fb.h * 1.05) { s += 0.3; atFace = true; }
        // seul un téléphone POSÉ (immobile, sans main dessus) est ignoré
        if (resting && !nearHands && !atFace) s *= 0.3;
        else if (!moving && !nearHands && !atFace) s *= 0.6; // vient d'apparaître, pas encore vu bouger
        else if (!nearHands && !atFace) s *= 0.9; // dans ta main mais la main n'est pas visible
        best = Math.max(best, Math.min(1, s));
      }
      // mémoire courte : le détecteur rate souvent le téléphone 1 image sur 2 (mains devant, angle) → on garde le pic récent
      m.peak = Math.max(best, m.peak * Math.exp(-dt / 4));
      best = m.peak;
      if (best > 0.3) m.phoneSeenAt = m.t;
      if (nearHands || (best > 0.3 && moving)) m.phoneNearHands = m.t;
      if (resting && !nearHands && !atFace) m.phoneNearHands = -1e9; // reposé sur le bureau : on oublie
      const recentInHand = m.t - m.phoneNearHands < C.memory;
      const hands = hs;
      const twoHandsTogether = hands.length >= 2 && Math.hypot(hands[0].x - hands[1].x, hands[0].y - hands[1].y) < 0.28;
      const towardPhone = lookingDown > 0.3 || (sig.gazeDown || 0) > 0.4 || atFace || raised || !sig.face;

      // évidence instantanée
      let ev = best;
      if (best > 0.2 && towardPhone) ev += 0.2;                                         // téléphone vu + tu le regardes
      if (best > 0.15 && moving && towardPhone) ev = Math.max(ev, 0.65);                 // il bouge dans tes mains et tu le regardes
      if (recentInHand && lookingDown > 0.5) ev = Math.max(ev, 0.5 + 0.3 * gaze);         // sorti du champ mais tu regardes toujours vers le bas
      if (recentInHand && twoHandsTogether && lookingDown > 0.4) ev = Math.max(ev, 0.7);  // mains réunies + tête baissée
      if (!recentInHand && best < 0.2) ev = Math.min(ev, 0.2);                          // aucun téléphone : tête baissée = tu écris
      if (!towardPhone) ev = Math.min(ev, 0.55);                                         // téléphone en main mais tu regardes ton écran
      if (m.t < m.boostUntil) ev = Math.max(ev, 0.9);
      if (m.t < m.vetoUntil) ev = Math.min(ev, 0.2);
      // intégrateur : monte vite quand c'est net, redescend doucement
      const k = ev > m.phoneConf ? 1 - Math.exp(-dt / 1.2) : 1 - Math.exp(-dt / 3);
      m.phoneConf += (ev - m.phoneConf) * k;
      m.phoneAbove = m.phoneConf >= C.phoneOn ? m.phoneAbove + dt : 0;

      // ---------- Décision (avec hystérésis) ----------
      let status;
      if (absent) status = "absent";
      else if (m.status === "phone" && m.phoneConf > C.phoneOff) status = "phone";
      else if (m.phoneAbove >= C.phoneHold) status = "phone";
      else if (!present) status = m.status === "absent" ? "absent" : "focus"; // quelques secondes hors champ : on attend
      else status = lookingDown > 0.5 ? "writing" : "focus";
      const why = status === "phone" ? [best > 0.35 && "téléphone visible", nearHands && "dans ta main", atFace && "près du visage", lookingDown > 0.4 && "tête baissée", gaze > 0.4 && "regard vers le bas"].filter(Boolean).join(" + ")
        : status === "absent" ? `personne devant la caméra depuis ${Math.round(m.noPerson)} s` : "";
      m.status = status; m.why = why;
      return { status, best, phoneConf: m.phoneConf, presentConf: present ? 1 : Math.max(0, 1 - m.noPerson / C.absentAfter), lookingDown, calibrated: m.base != null, why };
    },
  };
  return fusion;
}
