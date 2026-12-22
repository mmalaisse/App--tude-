// Personnalisation : l'étudiant choisit son dossier d'études (ex. « erasmus »).
// Le site lit TOUS les fichiers de chaque cours, l'IA trouve les cours, les examens, les chapitres et les échéances,
// puis on crée les cours, les sources, les chapitres, les échéances et l'agenda jusqu'au dernier examen.
// On peut relancer à tout moment : les cours sont retrouvés par leur dossier et seuls les nouveaux fichiers sont ajoutés.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as F from "./files.js";
import { esc, toast } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
let api; // { render, route, go, sidebar }
export const setApi = (a) => { api = a; };

let files = null;   // fichiers du dossier choisi
let result = null;  // proposition de l'IA
let busy = "";      // message pendant le travail
let progress = 0;   // 0..1
let log = [];
const texts = new Map(); // fichier → texte extrait (réutilisé à l'import)

const EXAM_RE = /exam|examen|calend|horaire|planning|schedule|session|timetable|dates|appello|esami|orario|syllabus|programme|course.?info|guide/i;
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " Mo" : Math.max(1, Math.round(n / 1024)) + " Ko");
const rel = (f) => f.webkitRelativePath || f.name;
const COLORS = ["#b4553f", "#3f6f95", "#5f7f48", "#8a5a9b", "#b08a2e", "#3f8a86", "#a0526e"];
const DIGEST_BUDGET = 160000; // caractères d'aperçu envoyés en tout (reste dans la limite gratuite de Gemini)
const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export function viewSetup() {
  const root = files?.length ? rel(files[0]).split("/")[0] : "";
  const s = st();
  const done = s.personalizedAt;
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Personnaliser mon espace</p><h1>${done ? "Mettre à jour mon espace" : "Configure ton espace avec ton dossier"}</h1>
      <p class="muted">Choisis ton dossier d'études (par ex. <b>OneDrive - ICHEC › erasmus</b>) avec un sous-dossier par cours. Le site lit <b>tous les fichiers de chaque cours</b> dans ton navigateur, puis l'IA crée tes cours, leurs chapitres, tes dates d'examen, tes échéances et ton agenda jusqu'au dernier examen. Tu vérifies avant que quoi que ce soit change.</p>
      ${done ? `<p class="small">Dernière personnalisation : <b>${new Date(done).toLocaleString("fr-BE", { dateStyle: "long", timeStyle: "short" })}</b>${s.setupRoot ? ` · dossier « ${esc(s.setupRoot)} »` : ""}. Relance quand tu veux (nouveau cours, nouveaux fichiers, nouvelles dates) : rien n'est dupliqué.</p>` : ""}</div></header>
    ${S.aiKey() ? "" : `<div class="banner">Il faut d'abord ta clé IA <b>gratuite</b> (Gemini) : <a href="#/settings">Réglages → Clé IA gratuite</a> (2 minutes, juste un compte Google).</div>`}
    <section class="card">
      <div class="card-h"><h2>1. Ton dossier</h2>${root ? `<span class="pill ok">📁 ${esc(root)} · ${files.length} fichiers</span>` : ""}</div>
      <label class="drop" id="sdrop"><input type="file" id="sdir" webkitdirectory directory multiple hidden>
        <b>📁 ${root ? "Choisir un autre dossier" : "Choisir mon dossier « erasmus »"}</b><span>Un sous-dossier par cours (slides, syllabus, exercices…) + ton calendrier d'examens où tu veux (PDF, Word, Excel, PowerPoint, capture d'écran…).</span></label>
      ${root ? `<div class="tree">${treeHtml()}</div>` : ""}
      ${root && !result && !busy ? `<div class="row mt"><button class="btn primary" id="analyse" ${S.aiKey() ? "" : "disabled"}>✨ Analyser tout mon dossier</button><span class="muted small">Le texte de chaque fichier est lu ; les documents de type calendrier / examens sont envoyés en entier à l'IA, les autres en aperçu.</span></div>` : ""}
    </section>
    ${busy ? `<section class="card"><div class="row"><span class="spin"></span><b>${esc(busy)}</b></div><div class="bar mt"><i style="width:${Math.round(progress * 100)}%"></i></div>${log.length ? `<ul class="small muted">${log.slice(-8).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}</section>` : ""}
    ${result && !busy ? proposalHtml() : ""}
    ${!busy && log.length && !result ? `<section class="card"><h3>✓ Ton espace est configuré</h3><ul class="small">${log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><div class="row"><a class="btn primary" href="#/plan">Voir mon agenda →</a><a class="btn" href="#/home">Accueil</a></div></section>` : ""}`);
  $("#sdir", el).onchange = (e) => { files = [...e.target.files].filter((f) => !/(^|\/)\.|~\$|desktop\.ini|thumbs\.db/i.test(rel(f))); texts.clear(); result = null; log = []; api.route(); };
  $("#analyse")?.addEventListener("click", analyse);
  $("#apply")?.addEventListener("click", apply);
  $("#reset")?.addEventListener("click", () => { result = null; api.route(); });
}

function folders() {
  const m = new Map();
  for (const f of files || []) {
    const parts = rel(f).split("/");
    const key = parts.length > 2 ? parts.slice(0, 2).join("/") : "(racine)";
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(f);
  }
  return m;
}
function treeHtml() {
  return [...folders().entries()].map(([k, fs]) => `<details><summary>${k === "(racine)" ? "📄 Fichiers à la racine" : "📁 " + esc(k.split("/")[1])} <span class="muted small">${fs.length} fichier(s) · ${kb(fs.reduce((a, f) => a + f.size, 0))}</span></summary>
    <ul class="small">${fs.slice(0, 80).map((f) => `<li class="${EXAM_RE.test(f.name) ? "ex" : ""}">${esc(rel(f).split("/").slice(k === "(racine)" ? 1 : 2).join("/"))} <span class="muted">${kb(f.size)}</span></li>`).join("")}${fs.length > 80 ? `<li class="muted">… ${fs.length - 80} de plus</li>` : ""}</ul></details>`).join("");
}

async function readText(f) {
  if (texts.has(f)) return texts.get(f);
  let t = "";
  try { t = await F.fileText(f); } catch { t = ""; }
  t = String(t || "").replace(/\n{3,}/g, "\n\n");
  texts.set(f, t);
  return t;
}

async function analyse() {
  const key = S.aiKey();
  if (!key) return toast("Ajoute d'abord ta clé IA gratuite (Gemini) dans Réglages.", "err");
  log = []; progress = 0;
  try {
    // 1) Documents « examens / calendrier » : envoyés en entier
    const isDoc = (f) => (F.readable(f) || F.isImage(f)) && f.size <= 15 * 1024 * 1024;
    let cand = files.filter((f) => EXAM_RE.test(rel(f)) && isDoc(f));
    cand = cand.sort((a, b) => (EXAM_RE.test(b.name) - EXAM_RE.test(a.name)) || a.size - b.size).slice(0, 6);
    if (!cand.length) cand = files.filter((f) => rel(f).split("/").length === 2 && isDoc(f)).slice(0, 4);
    const docs = [];
    busy = "Lecture des documents d'examens…"; api.route();
    for (const f of cand) {
      const path = rel(f);
      if (F.isImage(f)) docs.push({ kind: "image", path, mime: f.type || "image/png", base64: F.b64(await f.arrayBuffer()) });
      else if (F.extOf(f.name) === "pdf" && f.size <= 6 * 1024 * 1024) docs.push({ kind: "pdf", path, base64: F.b64(await f.arrayBuffer()) });
      else docs.push({ kind: "text", path, text: (await readText(f)).slice(0, 60000) || "(vide)" });
      log.push(`Calendrier / infos : ${path}`);
    }
    // 2) TOUS les fichiers lisibles de chaque cours : texte extrait, aperçu envoyé
    const all = files.filter((f) => F.readable(f) && f.size <= F.MAX && !cand.includes(f));
    const per = Math.max(600, Math.min(4000, Math.floor(DIGEST_BUDGET / Math.max(1, all.length))));
    const digests = [];
    for (let i = 0; i < all.length; i++) {
      const f = all[i];
      busy = `Lecture des fichiers de cours… ${i + 1} / ${all.length} — ${f.name}`; progress = (i + 1) / all.length;
      if (i % 3 === 0) api.route();
      const t = await readText(f);
      digests.push({ path: rel(f), excerpt: t ? t.slice(0, per) : "(pas de texte lisible : sans doute des images ou un scan)" });
    }
    log.push(`${all.length} fichier(s) de cours lus.`);
    const tree = files.slice(0, 1500).map((f) => `${rel(f)} — ${kb(f.size)}`).join("\n");
    busy = "L'IA analyse tes cours, tes examens et tes échéances… (1 à 3 min)"; progress = 1; api.route();
    result = await AI.personalize(key, { tree, docs, digests, courses: st().courses.map((c) => ({ id: c.id, name: c.name + (c.folder ? ` (dossier : ${c.folder})` : "") })), today: P.todayISO() });
    // Mise à jour : retrouver un cours existant par son dossier
    const taken = new Set();
    for (const c of result.courses) {
      const byFolder = c.folder && st().courses.find((x) => x.folder && norm(x.folder) === norm(c.folder));
      if (byFolder) c.replaces = byFolder.id;
      if (!st().courses.some((x) => x.id === c.replaces) || taken.has(c.replaces)) c.replaces = "new";
      if (c.replaces !== "new") taken.add(c.replaces);
    }
    busy = ""; api.route();
  } catch (e) { busy = ""; toast(e.message, "err"); api.route(); }
}

function proposalHtml() {
  const first = !st().personalizedAt;
  const lastExam = result.courses.map((c) => c.exam_date).filter(Boolean).sort().pop();
  return `<section class="card">
    <div class="card-h"><h2>2. Vérifie ce que l'IA a trouvé</h2></div>
    <p>${esc(result.summary)}</p>
    <form id="pf" class="form">
      <table class="ptable"><tr><th>Cours</th><th>Nom court</th><th>Examen</th><th>Heure</th><th>Infos</th><th>Dans le site</th><th>Contenu</th></tr>
      ${result.courses.map((c, i) => {
        const fs = c.folder ? files.filter((f) => rel(f).startsWith(c.folder + "/")) : [];
        const ok = fs.filter((f) => F.readable(f) && f.size <= F.MAX);
        return `<tr><td><input name="name-${i}" value="${esc(c.name)}"><small class="muted">${c.folder ? "📁 " + esc(c.folder.split("/").pop()) : "pas de dossier"}</small></td>
          <td><input name="short-${i}" value="${esc(c.short)}"></td>
          <td><input type="date" name="date-${i}" value="${esc(c.exam_date)}">${c.exam_date ? "" : `<small class="warn">non trouvée : ajoute-la</small>`}</td>
          <td><input type="time" name="time-${i}" value="${esc(c.exam_time || "09:00")}"></td>
          <td class="small">${esc([c.exam_type, c.room, c.info].filter(Boolean).join(" · ")) || "—"}${c.workload ? `<br><span class="muted">≈ ${Math.round(c.workload)} h de travail</span>` : ""}</td>
          <td><select name="slot-${i}"><option value="new">➕ Nouveau cours</option>${st().courses.map((x) => `<option value="${x.id}" ${c.replaces === x.id ? "selected" : ""}>${x.folder && norm(x.folder) === norm(c.folder) ? "Met à jour" : "Remplace"} « ${esc(x.name)} »</option>`).join("")}<option value="skip">Ignorer</option></select></td>
          <td class="small">
            ${c.chapters?.length ? `<details><summary><label class="row" style="gap:6px;display:inline-flex"><input type="checkbox" name="chap-${i}" checked style="width:auto"> ${c.chapters.length} chapitres</label></summary><ol>${c.chapters.map((ch) => `<li>${esc(ch.title)} <span class="muted">${ch.hours} h</span></li>`).join("")}</ol></details>` : ""}
            ${ok.length ? `<label class="row" style="gap:6px"><input type="checkbox" name="imp-${i}" checked style="width:auto"> ${ok.length} fichier(s) comme sources</label>` : `<span class="muted">aucun fichier lisible</span>`}</td></tr>`;
      }).join("")}</table>
      ${result.other_dates.length ? `<h3>Autres échéances trouvées</h3><ul class="small">${result.other_dates.map((d, i) => `<li><label class="row" style="gap:6px"><input type="checkbox" name="ev-${i}" checked style="width:auto"> ${esc(d.date)} ${esc(d.time)} — ${esc(d.text)}</label></li>`).join("")}</ul>` : ""}
      <label class="row small" style="gap:6px"><input type="checkbox" name="agenda" checked style="width:auto"> 🗓️ Créer mon agenda jour par jour, d'aujourd'hui ${lastExam ? `jusqu'au dernier examen (${new Date(lastExam + "T12:00").toLocaleDateString("fr-BE", { day: "numeric", month: "long" })})` : "jusqu'au dernier examen"} <span class="muted">(tes plannings faits à la main ou par l'IA sont gardés)</span></label>
      <label class="row small" style="gap:6px"><input type="checkbox" name="drop" ${first ? "checked" : ""} style="width:auto"> Supprimer les cours du site qui ne sont pas dans cette liste${first ? " (les cours d'exemple)" : ""}</label>
      <div class="row"><button type="button" class="btn primary" id="apply">✓ Configurer mon espace</button><button type="button" class="btn ghost" id="reset">Recommencer l'analyse</button></div>
      <p class="muted small">Les fichiers PDF, Word, PowerPoint et Excel de chaque dossier deviennent les sources du cours (comme NotebookLM). Un fichier déjà importé n'est pas ajouté deux fois. Rien n'est modifié avant de cliquer.</p>
    </form></section>`;
}

// Agenda : un planning automatique pour chaque jour jusqu'au dernier examen (sans écraser les plannings IA ou modifiés)
export function buildAgenda() {
  const today = P.todayISO();
  const last = st().courses.map((c) => c.examDate).filter((d) => d && d >= today).sort().pop();
  if (!last) return 0;
  let n = 0;
  const d = new Date(today + "T12:00");
  for (let i = 0; i < 200; i++) {
    const iso = d.toISOString().slice(0, 10);
    if (iso > last) break;
    const cur = st().plans[iso];
    const touched = cur && (cur.source !== "auto" || (cur.blocks || []).some((b) => b.done));
    if (!touched) {
      const p = P.autoPlan(iso);
      S.update((s) => { s.plans[iso] = { ...p, generatedAt: Date.now() }; });
      n++;
    }
    d.setDate(d.getDate() + 1);
  }
  return n;
}

async function apply() {
  const fd = new FormData($("#pf"));
  const plan = result.courses.map((c, i) => ({ c, name: fd.get("name-" + i).trim() || c.name, short: fd.get("short-" + i).trim() || c.short, date: fd.get("date-" + i), time: fd.get("time-" + i) || "09:00", slot: fd.get("slot-" + i), imp: !!fd.get("imp-" + i), chap: !!fd.get("chap-" + i) })).filter((x) => x.slot !== "skip");
  const keepIds = new Set();
  const root = files?.length ? rel(files[0]).split("/")[0] : "";
  let addedCh = 0, addedEv = 0;
  // 1) cours, dates, chapitres, échéances
  S.update((s) => {
    plan.forEach((x, k) => {
      let c = x.slot !== "new" ? s.courses.find((y) => y.id === x.slot) : null;
      if (!c) { c = { id: "c" + S.uid().slice(0, 6), color: COLORS[(s.courses.length + k) % COLORS.length], chapters: [], chat: [], generated: [] }; s.courses.push(c); }
      Object.assign(c, { name: x.name, short: x.short.slice(0, 18), examDate: x.date || c.examDate || "", examTime: x.time, examInfo: [x.c.exam_type, x.c.room, x.c.info].filter(Boolean).join(" · "), folder: x.c.folder });
      if (x.chap && x.c.chapters?.length) {
        c.chapters ||= [];
        // ancien cours d'exemple sans travail commencé → on remplace ; sinon on ajoute seulement les nouveaux chapitres
        if (x.slot !== "new" && !c.folder0 && c.chapters.every((ch) => ch.status === "todo")) c.chapters = [];
        const have = new Set(c.chapters.map((ch) => norm(ch.title)));
        for (const ch of x.c.chapters) if (!have.has(norm(ch.title))) { c.chapters.push({ id: S.uid(), title: ch.title, hours: Math.max(1, Math.min(8, Math.round(ch.hours) || 2)), status: "todo" }); addedCh++; }
      }
      c.folder0 = true;
      x.id = c.id; keepIds.add(c.id);
    });
    if (fd.get("drop")) s.courses = s.courses.filter((c) => keepIds.has(c.id));
    s.events ||= [];
    result.other_dates.forEach((d, i) => {
      if (!fd.get("ev-" + i) || !d.date) return;
      if (s.events.some((e) => e.date === d.date && norm(e.text) === norm(d.text))) return;
      s.events.push({ id: S.uid(), date: d.date, time: d.time || "", text: d.text }); addedEv++;
    });
    s.examsConfirmed = plan.every((x) => x.date);
    s.personalizedAt = Date.now();
    s.setupRoot = root;
  });
  api.sidebar();
  const wantAgenda = !!fd.get("agenda");
  result = null;
  log = [`✓ ${plan.length} cours${plan.filter((x) => x.date).length ? `, ${plan.filter((x) => x.date).length} date(s) d'examen` : ""}, ${addedCh} chapitre(s) ajouté(s), ${addedEv} échéance(s).`];
  // 2) sources (tous les fichiers lisibles du dossier de chaque cours)
  const work = plan.filter((x) => x.imp && x.c.folder);
  for (let w = 0; w < work.length; w++) {
    const x = work[w];
    const fs = files.filter((f) => rel(f).startsWith(x.c.folder + "/") && F.readable(f));
    const existing = new Set((await S.listSources(x.id)).map((s0) => s0.name));
    const fresh = fs.filter((f) => !existing.has(f.name.replace(/\.[^.]+$/, "")));
    let added = 0; const errors = [];
    for (let i = 0; i < fresh.length; i++) {
      const f = fresh[i];
      busy = `Import des fichiers de « ${x.short} »… ${i + 1} / ${fresh.length}`; progress = (w + (i + 1) / fresh.length) / work.length; api.route();
      try {
        const known = texts.has(f) ? { text: texts.get(f) } : {};
        const src = await F.toSource(f, x.id, null, known);
        await S.putSource(src); added++;
      } catch (e) { errors.push(e.message); }
    }
    log.push(`${x.short} : ${added} nouvelle(s) source(s)${fs.length - fresh.length ? `, ${fs.length - fresh.length} déjà là` : ""}${errors.length ? `, ${errors.length} ignorée(s) (${errors.slice(0, 2).join(" ; ")})` : ""}.`);
    // pas de chapitres trouvés → on demande à l'IA à partir des sources
    if (x.chap !== false && !S.course(x.id).chapters?.length && S.aiKey()) {
      busy = `L'IA découpe « ${x.short} » en chapitres…`; api.route();
      try {
        const srcs = (await S.listSources(x.id)).filter((s0) => s0.enabled !== false).slice(0, 12);
        const r = await AI.genChapters(S.aiKey(), S.course(x.id), srcs);
        S.update(() => { const c = S.course(x.id); if (!c.chapters.length) c.chapters = r.chapters.map((ch) => ({ id: S.uid(), title: ch.title, hours: ch.hours, status: "todo" })); });
        log.push(`${x.short} : ${r.chapters.length} chapitres créés.`);
      } catch (e) { log.push(`${x.short} : chapitres non créés (${e.message}).`); }
    }
  }
  // 3) agenda
  if (wantAgenda) {
    busy = "Création de ton agenda…"; api.route();
    const n = buildAgenda();
    log.push(n ? `🗓️ Agenda créé : ${n} jour(s) planifié(s) jusqu'au dernier examen.` : "🗓️ Agenda : aucune date d'examen à venir, ajoute-les pour que je planifie tes journées.");
  }
  busy = ""; progress = 0; api.sidebar(); api.route();
  toast("Espace configuré ✓", "ok");
}
