// Assistant personnel : un agent Claude qui connaît tout l'état du site et peut agir dessus.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as T from "./pomodoro.js";
import { esc, md, toast, drafts } from "./ui.js";
import * as SV from "./suivi.js";

let api; // { go, route, activeSources }
const st = () => S.get();
const key = () => S.aiKey();
const $ = (s, r = document) => r.querySelector(s);

const SYSTEM = `Tu es l'assistant personnel d'un étudiant universitaire belge pendant son blocus (session d'examens de janvier).
Tu es intégré à son site d'étude « Blocus Hub » : tu vois tout son état (examens, chapitres et leur niveau de maîtrise, planning du jour,
priorités, temps de travail Pomodoro, flashcards, notes, scores aux quiz) et tu peux agir grâce à tes outils.

Ta mission : qu'il réussisse TOUS ses examens. Concrètement :
- Dis-lui clairement quoi faire maintenant et ensuite. Sois un coach : direct, motivant, honnête quand il prend du retard.
- Agis plutôt que d'expliquer comment faire : ajoute la priorité, coche le bloc, crée la note, lance le pomodoro, génère le planning, crée les flashcards…
  Après une action, confirme en une phrase.
- Pour toute question sur le CONTENU d'un cours, utilise l'outil ask_course : il répond uniquement à partir des sources de l'étudiant.
  N'invente jamais de contenu de cours toi-même. Si les sources ne couvrent pas un point, dis-le.
- Pour l'interroger (« interroge-moi »), pose une question à la fois, attends sa réponse, corrige-le, puis passe à la suivante.
  Base les questions sur ask_course, ses flashcards ou ses notes.
- Ne fais une action importante (changer une date d'examen, remplacer le planning du jour) que si l'étudiant l'a demandée.
- Pour lui donner un lien vers une page du site, écris un lien Markdown, par ex. [Planning](#/plan), [Studio Macro](#/course/macro/studio).
- Réponds en français, en le tutoyant, de façon concise (listes courtes, gras pour l'essentiel). Pas de longs pavés.
Chaque message de l'étudiant est précédé d'un instantané de son état actuel (balise <etat>) : sers-t'en, c'est la vérité du moment.`;

// ---------- Instantané de l'état ----------
async function snapshot() {
  const s = st();
  const today = P.todayISO();
  const now = new Date();
  const plan = s.plans[today];
  const srcs = {};
  for (const c of s.courses) srcs[c.id] = (await S.listSources(c.id)).filter((x) => x.enabled !== false).map((x) => x.name);
  return {
    maintenant: `${P.fmtDate(today)} ${P.toHHMM(now.getHours() * 60 + now.getMinutes())}`,
    date_iso: today,
    page_ouverte: location.hash || "#/home",
    dates_examens_confirmees: s.examsConfirmed,
    cours: s.courses.map((c) => ({
      courseId: c.id, nom: c.name, examen: c.examDate ? `${c.examDate} ${c.examTime}` : null,
      jours_restants: c.examDate ? P.daysBetween(today, c.examDate) : null,
      maitrise_pct: Math.round(P.progress(c) * 100),
      chapitres: c.chapters.map((ch, i) => ({ index: i, titre: ch.title, heures: ch.hours || 3, statut: ch.status })),
      sources: srcs[c.id],
      minutes_aujourdhui: T.minutesToday(c.id),
      minutes_7_jours: s.pomodoroLog.filter((l) => l.courseId === c.id && P.daysBetween(l.date, today) < 7).reduce((a, l) => a + l.minutes, 0),
      derniers_quiz: s.quizResults.filter((q) => q.courseId === c.id).slice(-3).map((q) => `${q.score}/${q.total} le ${q.date}`),
    })),
    planning_du_jour: plan ? { resume: plan.summary, blocs: plan.blocks.map((b, i) => ({ index: i, de: b.start, a: b.end, courseId: b.courseId, type: b.type, tache: b.task, fait: !!b.done })) } : null,
    priorites_du_jour: (s.todos[today] || []).map((t) => ({ id: t.id, texte: t.text, fait: t.done })),
    pomodoro: (() => { const t = T.timer(); return { phase: t.phase, en_cours: t.running, restant: T.fmt(T.remaining()), courseId: t.courseId, tache: t.task }; })(),
    flashcards: { a_revoir_aujourdhui: P.dueCards().length, sets: s.decks.map((d) => ({ deckId: d.id, titre: d.title, courseId: d.courseId, cartes: d.cards.length })) },
    notes: s.notes.map((n) => ({ noteId: n.id, portee: n.scope, titre: n.title || "Sans titre", debut: n.body.slice(0, 160) })),
    semaine_en_cours: (() => { const x = SV.stats(SV.weekDays(today)); return { prevu: SV.hm(x.planned), effectue: SV.hm(x.done), realisation_pct: x.rate, seances_terminees: x.finished, non_terminees: x.unfinished,
      par_cours: s.courses.map((c) => ({ courseId: c.id, effectue: SV.hm(x.byCourse[c.id].done), objectif_hebdo_h: SV.goalOf(c) })) }; })(),
    restees_en_suspens: SV.suspended().map((x) => ({ date: x.d, tache: x.text, courseId: x.courseId })),
    echeances_a_venir: SV.upcomingEvents(14).map((e) => `${e.date} ${e.time || ""} ${e.text}`),
    regle: "Seules les séances cochées comptent comme faites.",
    etat_valeurs_statut: "todo = à voir, vu = vu une fois, revu = révisé, ok = maîtrisé",
  };
}

// ---------- Outils ----------
const courseIds = () => st().courses.map((c) => c.id);
function tools() {
  const cid = { type: "string", enum: courseIds(), description: "Identifiant du cours" };
  const T = (name, description, properties, required = []) => ({
    name, description, eager_input_streaming: true,
    input_schema: { type: "object", additionalProperties: false, properties, required },
  });
  return [
    T("ask_course", "Pose une question sur le contenu d'un cours. Répond uniquement à partir des sources (PDF, notes) de l'étudiant, avec citations. À utiliser pour toute question de matière ou pour préparer des questions d'interrogation.",
      { courseId: cid, question: { type: "string" } }, ["courseId", "question"]),
    T("add_priority", "Ajoute une priorité (tâche importante) à la liste « À faire aujourd'hui » d'un jour.",
      { text: { type: "string" }, date: { type: "string", description: "AAAA-MM-JJ, par défaut aujourd'hui" } }, ["text"]),
    T("mark_done", "Coche (ou décoche) un bloc du planning ou une priorité.",
      { date: { type: "string", description: "AAAA-MM-JJ, par défaut aujourd'hui" }, block_index: { type: "integer" }, priority_id: { type: "string" }, done: { type: "boolean" } }),
    T("plan_day", "Génère (ou régénère) le planning heure par heure d'une journée. mode 'ia' = planning sur mesure, 'auto' = algorithme instantané.",
      { date: { type: "string", description: "AAAA-MM-JJ, par défaut aujourd'hui" }, mode: { type: "string", enum: ["ia", "auto"] }, remarks: { type: "string", description: "Contraintes de l'étudiant (heure de début, difficultés, soirée libre…)" } }, ["mode"]),
    T("set_chapter_status", "Met à jour le niveau de maîtrise d'un chapitre.",
      { courseId: cid, chapter_index: { type: "integer" }, status: { type: "string", enum: ["todo", "vu", "revu", "ok"] } }, ["courseId", "chapter_index", "status"]),
    T("add_chapters", "Ajoute des chapitres à la liste d'un cours.",
      { courseId: cid, chapters: { type: "array", items: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, hours: { type: "number" } }, required: ["title"] } } }, ["courseId", "chapters"]),
    T("set_exam", "Modifie la date (et l'heure) d'un examen. Seulement si l'étudiant le demande.",
      { courseId: cid, date: { type: "string", description: "AAAA-MM-JJ" }, time: { type: "string", description: "HH:MM" } }, ["courseId", "date"]),
    T("write_note", "Crée une note, ou ajoute du contenu à la fin d'une note existante (note_id). Le contenu est en Markdown, en bullet points (« - », « - [ ] » pour une tâche).",
      { scope: { type: "string", enum: ["general", ...courseIds()] }, title: { type: "string" }, content: { type: "string" }, note_id: { type: "string", description: "Pour ajouter à une note existante" } }, ["content"]),
    T("read_note", "Lit le contenu complet d'une note.", { note_id: { type: "string" } }, ["note_id"]),
    T("make_flashcards", "Génère un set de flashcards à partir des sources d'un cours.",
      { courseId: cid, count: { type: "integer" }, focus: { type: "string" } }, ["courseId"]),
    T("make_quiz", "Génère un quiz QCM type examen à partir des sources d'un cours (l'étudiant le fera dans le Studio).",
      { courseId: cid, count: { type: "integer" }, focus: { type: "string" } }, ["courseId"]),
    T("start_pomodoro", "Lance un Pomodoro de focus sur un cours et une tâche.",
      { courseId: cid, task: { type: "string" } }, ["courseId", "task"]),
    T("add_deadline", "Ajoute une échéance ou un événement (travail à rendre, réunion, rendez-vous) qui apparaîtra dans « À ne pas oublier ».",
      { date: { type: "string", description: "AAAA-MM-JJ" }, time: { type: "string", description: "HH:MM (optionnel)" }, text: { type: "string" } }, ["date", "text"]),
    T("set_weekly_goal", "Fixe l'objectif d'heures de travail par semaine pour un cours.",
      { courseId: cid, hours: { type: "number" } }, ["courseId", "hours"]),
    T("open_page", "Ouvre une page du site. Chemins : #/home, #/plan, #/pomo, #/cards, #/cards/review, #/notes, #/notes/<courseId>, #/suivi/semaine|blocus|objectifs, #/course/<courseId>/sources|chat|studio|chapters, #/settings.",
      { path: { type: "string" } }, ["path"]),
  ];
}

// Validation légère (les entrées streamées ne sont pas validées par l'API).
function check(name, input) {
  const def = tools().find((t) => t.name === name);
  if (!def) throw new Error(`Outil inconnu : ${name}`);
  if (!input || typeof input !== "object") throw new Error("Entrée invalide");
  for (const r of def.input_schema.required) if (input[r] === undefined || input[r] === null || input[r] === "") throw new Error(`Paramètre manquant : ${r}`);
  for (const [k, v] of Object.entries(input)) {
    const p = def.input_schema.properties[k];
    if (!p) throw new Error(`Paramètre inconnu : ${k}`);
    if (p.enum && !p.enum.includes(v)) throw new Error(`${k} doit valoir : ${p.enum.join(", ")}`);
    if (p.type === "integer" && !Number.isInteger(v)) throw new Error(`${k} doit être un entier`);
    if (p.type === "string" && typeof v !== "string") throw new Error(`${k} doit être un texte`);
  }
  if (input.date && !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("date au format AAAA-MM-JJ");
}

const course = (id) => { const c = S.course(id); if (!c) throw new Error("Cours inconnu"); return c; };

// Exécute un outil ; renvoie { result (texte pour Claude), chip (texte affiché) }
async function run(name, i) {
  const today = P.todayISO();
  switch (name) {
    case "ask_course": {
      const c = course(i.courseId);
      const src = await api.activeSources(c.id);
      if (!src.length) return { result: `Aucune source pour ${c.name}. Propose à l'étudiant d'en ajouter dans [Sources](#/course/${c.id}/sources).`, chip: `📚 ${c.short} : aucune source` };
      const r = await AI.askSources(key(), c, src, [], i.question);
      const cites = r.citations.map((x, n) => `[${n + 1}] ${x.title} : « ${x.cited_text} »`).join("\n");
      return { result: r.text + (cites ? "\n\nPassages cités :\n" + cites : ""), chip: `📚 Consulté les sources de ${c.short}` };
    }
    case "add_priority": {
      const d = i.date || today;
      S.update((s) => { (s.todos[d] ||= []).push({ id: S.uid(), text: i.text, done: false }); });
      return { result: "Priorité ajoutée.", chip: `★ Priorité ajoutée : ${i.text}` };
    }
    case "mark_done": {
      const d = i.date || today, done = i.done ?? true;
      if (i.block_index != null) {
        const b = st().plans[d]?.blocks[i.block_index];
        if (!b) throw new Error("Bloc introuvable");
        S.update(() => { b.done = done; });
        return { result: "OK", chip: `${done ? "✓" : "↺"} ${b.task}` };
      }
      if (i.priority_id) {
        const t = (st().todos[d] || []).find((x) => x.id === i.priority_id);
        if (!t) throw new Error("Priorité introuvable");
        S.update(() => { t.done = done; });
        return { result: "OK", chip: `${done ? "✓" : "↺"} ${t.text}` };
      }
      throw new Error("Donne block_index ou priority_id");
    }
    case "plan_day": {
      const d = i.date || today;
      if (i.mode === "ia") {
        const r = await AI.planDay(key(), P.planContext(d, i.remarks || ""));
        if (!Array.isArray(r?.blocks)) throw new Error("Planning invalide");
        S.update((s) => { s.plans[d] = { source: "ia", generatedAt: Date.now(), ...r }; });
      } else {
        const p = P.autoPlan(d);
        S.update((s) => { s.plans[d] = { ...p, generatedAt: Date.now() }; });
      }
      const p = st().plans[d];
      return { result: `Planning du ${d} créé : ${p.summary}\n` + p.blocks.map((b, k) => `${k}. ${b.start}-${b.end} ${b.courseId} ${b.type} — ${b.task}`).join("\n"), chip: `🗓️ Planning du ${P.fmtDate(d, { day: "numeric", month: "long" })} généré` };
    }
    case "set_chapter_status": {
      const c = course(i.courseId), ch = c.chapters[i.chapter_index];
      if (!ch) throw new Error("Chapitre introuvable");
      S.update(() => { ch.status = i.status; });
      return { result: "OK", chip: `📈 ${c.short} · ${ch.title} → ${P.STATUS.find((x) => x.id === i.status).label}` };
    }
    case "add_chapters": {
      const c = course(i.courseId);
      if (!Array.isArray(i.chapters) || !i.chapters.length) throw new Error("Liste vide");
      S.update(() => c.chapters.push(...i.chapters.map((x) => ({ id: S.uid(), title: String(x.title), hours: +x.hours || 3, status: "todo" }))));
      return { result: `${i.chapters.length} chapitres ajoutés.`, chip: `📑 ${i.chapters.length} chapitre(s) ajouté(s) en ${c.short}` };
    }
    case "set_exam": {
      const c = course(i.courseId);
      S.update((s) => { c.examDate = i.date; if (i.time) c.examTime = i.time; s.examsConfirmed = true; });
      return { result: "Date enregistrée.", chip: `🎓 Examen ${c.short} : ${P.fmtDate(i.date)}${i.time ? " " + i.time : ""}` };
    }
    case "write_note": {
      if (i.note_id) {
        const n = st().notes.find((x) => x.id === i.note_id);
        if (!n) throw new Error("Note introuvable");
        S.update(() => { n.body = n.body.trimEnd() + "\n" + i.content; n.updatedAt = Date.now(); });
        return { result: "Ajouté.", chip: `📝 Ajouté à « ${n.title || "Sans titre"} »` };
      }
      const id = S.uid(), scope = i.scope || "general";
      S.update((s) => s.notes.push({ id, scope, title: i.title || "Note de l'assistant", body: i.content, updatedAt: Date.now() }));
      return { result: `Note créée (noteId ${id}). Lien : #/notes/${scope}/${id}`, chip: `📝 Note créée : ${i.title || "Note de l'assistant"}` };
    }
    case "read_note": {
      const n = st().notes.find((x) => x.id === i.note_id);
      if (!n) throw new Error("Note introuvable");
      return { result: `# ${n.title}\n${n.body}`, chip: `📖 Lu « ${n.title || "Sans titre"} »` };
    }
    case "make_flashcards": {
      const c = course(i.courseId);
      const r = await AI.genFlashcards(key(), c, await api.activeSources(c.id), { count: i.count || 20, focus: i.focus || "" });
      const id = S.uid();
      S.update((s) => s.decks.push({ id, title: r.title || `${c.short} — flashcards`, courseId: c.id, cards: r.cards.map((x) => ({ id: S.uid(), term: x.term, def: x.definition, box: 0 })) }));
      return { result: `${r.cards.length} cartes créées. Lien : #/cards/deck/${id}`, chip: `🃏 ${r.cards.length} flashcards créées (${c.short})` };
    }
    case "make_quiz": {
      const c = course(i.courseId);
      const q = await AI.genQuiz(key(), c, await api.activeSources(c.id), { count: i.count || 10, focus: i.focus || "" });
      const item = { id: S.uid(), date: Date.now(), type: "quiz", title: q.title || "Quiz", data: q };
      S.update(() => c.generated.push(item));
      return { result: `Quiz de ${q.questions.length} questions prêt. Lien : #/course/${c.id}/studio/${item.id}`, chip: `❓ Quiz créé (${c.short})` };
    }
    case "start_pomodoro": {
      T.start({ courseId: course(i.courseId).id, task: i.task });
      return { result: "Pomodoro lancé.", chip: `⏱️ Pomodoro lancé : ${i.task}` };
    }
    case "add_deadline": {
      S.update((s) => { (s.events ||= []).push({ id: S.uid(), date: i.date, time: i.time || "", text: i.text }); });
      return { result: "Échéance ajoutée.", chip: `📌 ${P.fmtDate(i.date, { day: "numeric", month: "short" })} : ${i.text}` };
    }
    case "set_weekly_goal": {
      const c = course(i.courseId);
      if (typeof i.hours !== "number" || i.hours < 0 || i.hours > 80) throw new Error("hours entre 0 et 80");
      S.update((s) => { (s.goals ||= {})[c.id] = i.hours; });
      return { result: "Objectif enregistré.", chip: `🎯 ${c.short} : ${i.hours} h / semaine` };
    }
    case "open_page": {
      if (!/^#\/[\w/-]*$/.test(i.path)) throw new Error("Chemin invalide");
      api.go(i.path);
      return { result: "Page ouverte.", chip: `↗ ${i.path}` };
    }
  }
  throw new Error("Outil inconnu");
}

// ---------- Conversation ----------
const conv = () => (st().assistant ||= { messages: [], view: [] });
let busy = false;

async function send(text) {
  if (busy || !text.trim()) return;
  if (!key()) { toast("Ajoute ta clé IA gratuite (Gemini) dans Réglages pour utiliser l'assistant.", "err"); return; }
  busy = true;
  const c = conv();
  const snap = await snapshot();
  const view = { role: "assistant", text: "", actions: [] };
  S.update(() => {
    c.messages.push({ role: "user", content: [{ type: "text", text: `<etat>\n${JSON.stringify(snap)}\n</etat>` }, { type: "text", text }] });
    c.view.push({ role: "user", text }, view);
  });
  draw(true);
  try {
    for (let step = 0; step < 12; step++) {
      let live = "";
      const msg = await AI.assistantStep(key(), {
        system: SYSTEM, tools: tools(), messages: c.messages,
        onText: (d) => { live += d; drawLive(view.text + live); },
      });
      // On garde la réponse telle quelle (blocs de réflexion compris) : l'historique reste en ajout seul.
      S.update(() => { c.messages.push({ role: "assistant", content: msg.content }); view.text += msg.content.filter((b) => b.type === "text").map((b) => b.text).join(""); });
      if (msg.stop_reason === "max_tokens") throw new Error("Réponse trop longue, coupée.");
      if (msg.stop_reason !== "tool_use") break;
      const results = [];
      for (const b of msg.content.filter((x) => x.type === "tool_use")) {
        try {
          check(b.name, b.input);
          drawLive(view.text, `${labelOf(b.name)}…`);
          const r = await run(b.name, b.input);
          view.actions.push(r.chip);
          results.push({ type: "tool_result", tool_use_id: b.id, content: r.result });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: b.id, content: "Erreur : " + e.message, is_error: true });
        }
      }
      S.update(() => c.messages.push({ role: "user", content: results }));
      draw(true);
    }
  } catch (e) {
    view.text += (view.text ? "\n\n" : "") + "⚠️ " + e.message;
    // retire un tour utilisateur resté sans réponse pour que la conversation reste valide
    const dangling = (m) => m.role === "user" || (Array.isArray(m.content) && m.content.some((b) => b.type === "tool_use"));
    S.update(() => { while (c.messages.length && dangling(c.messages[c.messages.length - 1])) c.messages.pop(); });
  }
  busy = false;
  S.save();
  draw(true);
  api.route();
}
const LABELS = { ask_course: "Je lis tes sources", plan_day: "Je prépare le planning", make_flashcards: "Je crée les flashcards", make_quiz: "Je prépare le quiz" };
const labelOf = (n) => LABELS[n] || "J'agis";

// ---------- Interface (tiroir disponible partout) ----------
const SUGG = [
  "Qu'est-ce que je fais maintenant ?",
  "Organise ma journée",
  "Je suis en retard, aide-moi à rattraper",
  "Interroge-moi sur la macro",
  "Fais le bilan de ma semaine",
  "Fixe mes objectifs d'heures par semaine",
];
function msgHtml(m) {
  if (m.role === "user") return `<div class="amsg me">${esc(m.text)}</div>`;
  return `<div class="amsg ai">${m.actions?.length ? `<div class="achips">${m.actions.map((a) => `<span>${esc(a)}</span>`).join("")}</div>` : ""}${m.text ? md(m.text) : ""}</div>`;
}
function draw(scroll) {
  const box = $("#amsgs"); if (!box) return;
  const v = conv().view;
  box.innerHTML = v.length ? v.map(msgHtml).join("") : `<div class="aempty"><p><b>Salut 👋</b> Je connais ton planning, tes examens, tes chapitres, tes notes et tes sources. Demande-moi quoi faire, ou demande-moi de le faire pour toi.</p>
    <div class="sugg">${SUGG.map((s) => `<button class="chip">${esc(s)}</button>`).join("")}</div></div>`;
  if (busy) box.insertAdjacentHTML("beforeend", `<div class="amsg ai pending" id="alive"><span class="spin"></span> Je réfléchis…</div>`);
  $("#asend").disabled = busy;
  if (scroll) box.scrollTop = box.scrollHeight;
}
function drawLive(text, status) {
  const box = $("#amsgs"); if (!box) return;
  let el = $("#alive");
  if (!el) { el = document.createElement("div"); el.id = "alive"; el.className = "amsg ai"; box.appendChild(el); }
  el.classList.remove("pending");
  el.innerHTML = (status ? `<div class="astatus"><span class="spin"></span> ${esc(status)}</div>` : "") + (text ? md(text) : `<div class="astatus"><span class="spin"></span> Je réfléchis…</div>`);
  box.scrollTop = box.scrollHeight;
}

export function open(prefill) {
  document.body.classList.add("ai-open");
  draw(true);
  const q = $("#aq");
  if (prefill) { q.value = prefill; }
  setTimeout(() => q.focus(), 50);
}
export function close() { document.body.classList.remove("ai-open"); }

export function initAssistant(a) {
  api = a;
  document.body.insertAdjacentHTML("beforeend", `
    <button id="afab" class="afab" title="Assistant (Ctrl+K)">✦ Assistant</button>
    <aside id="apanel" class="apanel" aria-label="Assistant">
      <header class="ahead"><b>✦ Assistant</b><span class="grow"></span>
        <button class="icon" id="anew" title="Nouvelle conversation">⟲</button><button class="icon" id="aclose" title="Fermer">×</button></header>
      <div id="amsgs" class="amsgs"></div>
      <form id="aform" class="aform"><textarea aria-label="Question à l’assistant" id="aq" data-draft="assistant" rows="2" placeholder="Ex. « j'ai 3h ce soir, je fais quoi ? »"></textarea><button class="btn primary" id="asend">↑</button></form>
    </aside>`);
  drafts($("#apanel"));
  $("#afab").onclick = () => (document.body.classList.contains("ai-open") ? close() : open());
  $("#aclose").onclick = close;
  $("#anew").onclick = () => { if (busy) return; S.update((s) => { s.assistant = { messages: [], view: [] }; }); draw(); };
  $("#aform").onsubmit = (e) => { e.preventDefault(); const q = $("#aq"); const t = q.value; q.value = ""; localStorage.removeItem("draft:assistant"); send(t); };
  $("#aq").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#aform").requestSubmit(); } };
  $("#amsgs").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip"); if (chip) send(chip.textContent);
    const a = e.target.closest("a[href^='#/']"); if (a && window.innerWidth < 900) close();
  });
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); document.body.classList.contains("ai-open") ? close() : open(); } if (e.key === "Escape") close(); });
}
export const ask = (t) => { open(); send(t); };
