// Planificateur automatique (sans IA) + utilitaires de dates.
import { get } from "./store.js";

export const STATUS = [
  { id: "todo", label: "À voir", left: 1 },
  { id: "vu", label: "Vu une fois", left: 0.6 },
  { id: "revu", label: "Révisé", left: 0.3 },
  { id: "ok", label: "Maîtrisé", left: 0 },
];
export const statusLeft = (s) => STATUS.find((x) => x.id === s)?.left ?? 1;

export const todayISO = () => iso(new Date());
export function iso(d) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}
export function addDays(isoDate, n) {
  const d = new Date(isoDate + "T12:00:00");
  d.setDate(d.getDate() + n);
  return iso(d);
}
export function daysBetween(a, b) {
  return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
}
export const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function fmtDate(isoDate, opts = { weekday: "long", day: "numeric", month: "long" }) {
  return new Date(isoDate + "T12:00:00").toLocaleDateString("fr-BE", opts);
}

// Charge restante d'un cours (en heures estimées).
export function remainingHours(c) {
  if (!c.chapters.length) return 12; // valeur par défaut si aucun chapitre encodé
  return c.chapters.reduce((s, ch) => s + (ch.hours || 3) * statusLeft(ch.status), 0);
}
export function progress(c) {
  if (!c.chapters.length) return 0;
  const tot = c.chapters.reduce((s, ch) => s + (ch.hours || 3), 0);
  return 1 - remainingHours(c) / tot;
}

// Cours encore à passer à une date donnée, triés par date d'examen.
export function upcoming(date) {
  return get().courses.filter((c) => c.examDate && c.examDate >= date).sort((a, b) => a.examDate.localeCompare(b.examDate));
}

// Répartition du temps entre cours pour un jour donné.
export function allocation(date) {
  const ups = upcoming(date);
  if (!ups.length) return [];
  const examToday = ups.find((c) => c.examDate === date);
  const eveOf = ups.find((c) => daysBetween(date, c.examDate) === 1);
  if (eveOf) return [{ course: eveOf, share: 1, mode: "veille" }];
  const items = ups
    .filter((c) => c !== examToday)
    .map((c) => {
      const days = Math.max(1, daysBetween(date, c.examDate));
      // urgence = charge restante / jours restants, avec bonus pour l'examen le plus proche
      return { course: c, score: (remainingHours(c) + 2) / days };
    });
  const total = items.reduce((s, i) => s + i.score, 0) || 1;
  return items.map((i) => ({ course: i.course, share: i.score / total, mode: "normal" })).sort((a, b) => b.share - a.share);
}

function nextTasks(c, mode) {
  if (mode === "veille") {
    return [
      { type: "reviser", task: "Relire la fiche de synthèse complète" },
      { type: "quiz", task: "Quiz IA sur tout le cours" },
      { type: "flashcards", task: "Toutes les flashcards du cours" },
      { type: "reviser", task: "Retravailler les points ratés au quiz" },
      { type: "exercices", task: "Questions d'examens / exercices types" },
      { type: "bilan", task: "Dernier tour rapide des « À retenir »" },
    ];
  }
  const chs = [...c.chapters].sort((a, b) => statusLeft(b.status) - statusLeft(a.status) || 0);
  const out = [];
  const ordered = [...c.chapters.filter((x) => x.status === "todo"), ...c.chapters.filter((x) => x.status === "vu"), ...c.chapters.filter((x) => x.status === "revu")];
  for (const ch of ordered.length ? ordered : chs) {
    if (ch.status === "todo") out.push({ type: "apprendre", task: `Apprendre : ${ch.title}`, chapterId: ch.id });
    else if (ch.status === "vu") out.push({ type: "reviser", task: `Réviser + flashcards : ${ch.title}`, chapterId: ch.id });
    else if (ch.status === "revu") out.push({ type: "quiz", task: `Quiz / exercices : ${ch.title}`, chapterId: ch.id });
    else out.push({ type: "quiz", task: `Entretien : ${ch.title}`, chapterId: ch.id });
  }
  if (!out.length) out.push({ type: "apprendre", task: "Avancer dans la matière (encode tes chapitres pour un plan précis)" });
  return out;
}

// Construit l'horaire de la journée en blocs Pomodoro.
export function autoPlan(date) {
  const s = get().settings;
  const p = s.pomodoro;
  const blocks = [];
  const ups = upcoming(date);
  const examToday = ups.find((c) => c.examDate === date);
  let t = toMin(s.dayStart);
  let end = toMin(s.dayEnd);
  const lunch = toMin(s.lunch), dinner = toMin(s.dinner);

  if (!ups.length) {
    return { source: "auto", summary: "Plus aucun examen à venir : bravo, profite ! 🎉", blocks: [], tips: [] };
  }

  if (examToday) {
    const et = toMin(examToday.examTime || "09:00");
    if (et - 60 > t) blocks.push({ start: toHHMM(Math.max(t, et - 90)), end: toHHMM(et - 30), courseId: examToday.id, type: "bilan", task: "Petit tour léger des « À retenir » (pas de nouvelle matière)" });
    blocks.push({ start: toHHMM(et), end: toHHMM(et + 180), courseId: examToday.id, type: "examen", task: `EXAMEN — ${examToday.name}` });
    t = et + 180 + 90; // repos après l'examen
    end = Math.min(end, t + 240); // après-midi allégée
    if (t >= end) return finish();
  }

  const alloc = allocation(date);
  const block = p.work * 2 + p.short; // ~ 2 pomodoros
  const slots = [];
  // compter les créneaux disponibles
  let tt = t, n = 0, lunchDone = false, dinnerDone = false;
  while (tt + block <= end) {
    if (!lunchDone && tt + block > lunch && tt < lunch + 60) { tt = Math.max(tt, lunch) + 60; lunchDone = true; continue; }
    if (!dinnerDone && tt + block > dinner && tt < dinner + 45) { tt = Math.max(tt, dinner) + 45; dinnerDone = true; continue; }
    tt += block + (n % 2 === 1 ? p.long : p.short); n++;
  }
  // nombre de créneaux par cours (méthode des plus grands restes), réserve 1 créneau flashcards si >= 4
  const reserveCards = n >= 4 && get().decks.some((d) => d.cards.length) ? 1 : 0;
  const avail = n - reserveCards;
  let counts = alloc.map((a) => ({ a, k: Math.floor(a.share * avail), r: a.share * avail - Math.floor(a.share * avail) }));
  let left = avail - counts.reduce((s, x) => s + x.k, 0);
  counts.sort((x, y) => y.r - x.r).forEach((x) => { if (left > 0) { x.k++; left--; } });
  counts = counts.filter((x) => x.k > 0).sort((x, y) => y.a.share - x.a.share);
  // interleave: on alterne les cours pour éviter la fatigue
  const queue = [];
  const taskLists = new Map(counts.map((x) => [x.a.course.id, nextTasks(x.a.course, x.a.mode)]));
  const used = new Map();
  while (counts.some((x) => x.k > 0)) {
    for (const x of counts) {
      if (x.k <= 0) continue;
      const list = taskLists.get(x.a.course.id);
      const i = used.get(x.a.course.id) || 0;
      queue.push({ courseId: x.a.course.id, ...list[i % list.length] });
      used.set(x.a.course.id, i + 1);
      x.k--;
      // 2 créneaux d'affilée pour le cours prioritaire (meilleure concentration)
      if (x === counts[0] && x.k > 0) {
        const j = used.get(x.a.course.id);
        queue.push({ courseId: x.a.course.id, ...list[j % list.length] });
        used.set(x.a.course.id, j + 1);
        x.k--;
      }
    }
  }
  if (reserveCards) queue.splice(Math.min(queue.length, 3), 0, { courseId: "all", type: "flashcards", task: "Cartes à revoir aujourd'hui (tous les cours)" });

  // file d'attente de secours si des créneaux courts libèrent du temps
  const extra = counts.length ? [...queue] : [];
  lunchDone = false; dinnerDone = false; n = 0;
  let qi = 0;
  const meal = (at, len, task) => { blocks.push({ start: toHHMM(Math.max(t, at)), end: toHHMM(Math.max(t, at) + len), courseId: "none", type: "repas", task }); t = Math.max(t, at) + len; };
  while (t + p.work <= end) {
    const nextMeal = !lunchDone ? lunch : !dinnerDone ? dinner : end;
    const room = Math.min(nextMeal, end) - t;
    if (room < p.work) {
      if (!lunchDone) { meal(lunch, 60, "Dîner (midi) — vraie pause, sans écran"); lunchDone = true; continue; }
      if (!dinnerDone) { meal(dinner, 45, "Souper"); dinnerDone = true; continue; }
      break;
    }
    const q = qi < queue.length ? queue[qi] : extra[(qi - queue.length) % Math.max(1, extra.length)];
    if (!q) break;
    qi++;
    const len = room >= block ? block : p.work;
    blocks.push({ start: toHHMM(t), end: toHHMM(t + len), ...q });
    t += len;
    const brk = n % 2 === 1 ? p.long : p.short;
    if (t + brk < Math.min(nextMeal, end) - 5) blocks.push({ start: toHHMM(t), end: toHHMM(t + brk), courseId: "none", type: "pause", task: n % 2 === 1 ? "Grande pause — bouger, s'aérer" : "Pause courte" });
    t += brk; n++;
  }
  if (blocks.length && blocks[blocks.length - 1].type === "pause") blocks.pop();
  if (t + 20 <= end + 30) blocks.push({ start: toHHMM(Math.min(t, end)), end: toHHMM(Math.min(t, end) + 15), courseId: "none", type: "bilan", task: "Bilan : mettre à jour l'état des chapitres" });
  return finish();

  function finish() {
    const next = ups[0];
    const d = daysBetween(date, next.examDate);
    const summary = examToday
      ? `Jour d'examen : ${examToday.name}. Courage ! Le reste de la journée est léger.`
      : d === 1
        ? `Veille de l'examen de ${next.name} : révision générale uniquement, pas de nouvelle matière.`
        : `Prochain examen : ${next.name} dans ${d} jours. Répartition du jour : ` + allocation(date).map((a) => `${a.course.short} ${Math.round(a.share * 100)}%`).join(" · ");
    return { source: "auto", summary, blocks, tips: [] };
  }
}

// Contexte envoyé à l'IA pour le planning.
export function planContext(date, extra = "") {
  const st = get();
  const now = new Date();
  return {
    date,
    jour: fmtDate(date),
    heure_actuelle: date === todayISO() ? toHHMM(now.getHours() * 60 + now.getMinutes()) : null,
    journee: { debut: st.settings.dayStart, fin: st.settings.dayEnd, repas_midi: st.settings.lunch, souper: st.settings.dinner },
    pomodoro: st.settings.pomodoro,
    examens: st.courses.map((c) => ({
      courseId: c.id, cours: c.name, date: c.examDate, heure: c.examTime,
      jours_restants: c.examDate ? daysBetween(date, c.examDate) : null,
      chapitres: c.chapters.map((ch) => ({ titre: ch.title, heures_estimees: ch.hours || 3, statut: STATUS.find((x) => x.id === ch.status)?.label })),
      minutes_etudiees_7_derniers_jours: st.pomodoroLog.filter((l) => l.courseId === c.id && daysBetween(l.date, date) <= 7).reduce((s, l) => s + l.minutes, 0),
      derniers_scores_quiz: st.quizResults.filter((q) => q.courseId === c.id).slice(-3).map((q) => `${q.score}/${q.total}`),
    })),
    priorites_ajoutees_par_l_etudiant: (st.todos?.[date] || []).filter((t) => !t.done).map((t) => t.text),
    flashcards_a_revoir: dueCards().length,
    remarques_etudiant: extra || null,
  };
}

// Leitner : intervalle en jours selon la boîte
const BOX_DAYS = [0, 1, 2, 4, 8, 16];
export function dueCards(deckFilter) {
  const t = todayISO();
  const out = [];
  for (const d of get().decks) { if (d.archived) continue;
    if (deckFilter && !deckFilter(d)) continue;
    for (const c of d.cards) if (!c.due || c.due <= t) out.push({ deck: d, card: c });
  }
  return out;
}
export function grade(card, ok) {
  card.box = ok ? Math.min(5, (card.box || 0) + 1) : 0;
  card.due = addDays(todayISO(), ok ? BOX_DAYS[card.box] : 0);
}
