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
  phoneOn: 0.7,          // confiance pour déclarer « téléphone »
  phoneOff: 0.3,         // confiance pour revenir au travail
  phoneHold: 2.5,        // s au-dessus du seuil pour confirmer
  headDown: 0.09,        // écart d'inclinaison (par rapport à ta position de travail) = tête baissée
  memory: 25,            // s pendant lesquelles un téléphone vu reste « en mémoire »
  weakPresence: 45,      // s pendant lesquelles corps/mains sans visage = toujours toi
};

export function createFusion(cfg = {}) {
  const C = { ...CFG, ...cfg };
  const m = {
    t: 0, faceAt: -1e9, base: null, baseN: 0, calib: [],
    phoneConf: 0, phoneAbove: 0, phoneSeenAt: -1e9, phoneNearHands: -1e9,
    noPerson: 0, status: "focus", why: "", last: null, still: 0, moveAt: -1e9,
  };
  const fusion = {
    get memory() { return m; },
    recalibrate() { m.base = null; m.baseN = 0; m.calib = []; },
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
          if (m.calib.length >= 10) { const s = [...m.calib].sort((a, b) => a - b); m.base = s[s.length >> 1]; }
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
        else if (mv > 0.012) { m.still = 0; m.moveAt = m.t; } else m.still += dt;
        m.last = c;
      }
      const resting = m.still > 4 && m.t - m.moveAt > 4;
      const moving = m.t - m.moveAt < 3;
      if (resting && !(sig.hands || []).some((h) => top && Math.abs(h.x - m.last.x) < top.box.w / 2 + 0.03 && Math.abs(h.y - m.last.y) < top.box.h / 2 + 0.03)) { m.phoneNearHands = -1e9; m.phoneSeenAt = Math.min(m.phoneSeenAt, m.t - C.memory * 0.8); }
      for (const p of sig.phones || []) {
        let s = p.score;
        const cx = p.box.x + p.box.w / 2, cy = p.box.y + p.box.h / 2;
        // tenu en main : une main est sur / à côté du téléphone
        // la main est SUR le téléphone (tu le tiens / tu scrolles), ou juste à côté et il bouge (tu le manipules)
        const hs = sig.hands || [];
        const onIt = hs.some((h) => Math.abs(h.x - cx) < p.box.w / 2 + 0.03 && Math.abs(h.y - cy) < p.box.h / 2 + 0.03);
        const beside = moving && hs.some((h) => Math.abs(h.x - cx) < p.box.w / 2 + 0.1 && Math.abs(h.y - cy) < p.box.h / 2 + 0.1);
        if (onIt || beside) { s += 0.25; nearHands = true; if (cy < 0.6) raised = true; }
        // à l'oreille ou devant le visage (appel, selfie)
        const fb = sig.faceBox;
        if (fb && Math.abs(cx - (fb.x + fb.w / 2)) < fb.w * 0.85 && cy > fb.y && cy < fb.y + fb.h * 1.05) { s += 0.3; atFace = true; }
        // un téléphone posé, immobile et loin des mains, compte peu (il est juste sur le bureau)
        if (!nearHands && !atFace) s *= 0.55;
        if (resting && !atFace && !nearHands) s *= 0.5;
        best = Math.max(best, Math.min(1, s));
      }
      if (best > 0.35 && (!resting || atFace)) m.phoneSeenAt = m.t;
      if (nearHands) m.phoneNearHands = m.t;
      const recentPhone = m.t - m.phoneSeenAt < C.memory;
      const recentInHand = m.t - m.phoneNearHands < C.memory;
      // mains réunies devant toi + tête et regard baissés = posture « téléphone » typique
      const hands = sig.hands || [];
      const twoHandsTogether = hands.length >= 2 && Math.hypot(hands[0].x - hands[1].x, hands[0].y - hands[1].y) < 0.28;
      const handsLow = hands.some((h) => h.y > 0.45);

      // évidence instantanée
      let ev = best * 0.9;
      if (best > 0.35 && lookingDown > 0.4) ev += 0.2;                             // téléphone vu + tête baissée
      if (recentInHand && lookingDown > 0.5) ev = Math.max(ev, 0.55 + 0.3 * gaze);  // téléphone sorti du champ mais tu regardes toujours vers le bas
      if (recentPhone && twoHandsTogether && handsLow && lookingDown > 0.4) ev = Math.max(ev, 0.7);
      if (!recentPhone) ev = Math.min(ev, 0.45 * best + 0.1);
      // il faut que tu sois tourné vers le téléphone : tête/regard baissés, téléphone à l'oreille ou levé devant toi
      if (!(lookingDown > 0.35 || atFace || raised)) ev = Math.min(ev, 0.5);                       // sans aucun téléphone vu : jamais d'alerte (tête baissée = tu écris)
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
      return { status, phoneConf: m.phoneConf, presentConf: present ? 1 : Math.max(0, 1 - m.noPerson / C.absentAfter), lookingDown, calibrated: m.base != null, why };
    },
  };
  return fusion;
}
