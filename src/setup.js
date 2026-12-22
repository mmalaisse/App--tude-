// Mes cours : un dossier = un cours.
// Tu ajoutes tes dossiers (un par un, plusieurs d'un coup, ou un dossier parent) → chaque cours apparaît TOUT DE SUITE
// dans la barre de gauche, ses fichiers deviennent ses sources ; l'IA complète ensuite en arrière-plan, cours par cours
// (chapitres, date d'examen, échéances) sans rien bloquer. À chaque quadrimestre : archiver ou supprimer, puis recommencer.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as F from "./files.js";
import { esc, toast } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
let api; // { render, route, go, sidebar }
export const setApi = (a) => { api = a; };

const EXAM_RE = /exam|examen|calend|horaire|schedule|session|timetable|appello|esami|orario/i;
const JUNK = /(^|\/)\.|~\$|desktop\.ini|thumbs\.db|__MACOSX/i;
const COLORS = ["#b4553f", "#3f6f95", "#5f7f48", "#8a5a9b", "#b08a2e", "#3f8a86", "#a0526e", "#6b6f2e", "#4a5fa8"];
const DEFAULT_IDS = ["macro", "bo", "sm"];
const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const pretty = (n) => { const t = String(n).replace(/[_]+/g, " ").replace(/^\s*\d+\s*[-.)]\s*/, "").replace(/\s+/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const shortOf = (n) => (n.length <= 16 ? n : n.split(/\s+/).map((w) => (w.length > 4 ? w.slice(0, 4) + "." : w)).join(" ").slice(0, 16));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Travail en arrière-plan (continue même si tu changes de page) ----------
const jobs = new Map(); // courseId → { step: "import" | "wait" | "ai" | "done" | "error" | "nokey", done, total, msg }
export const jobOf = (id) => jobs.get(id);
const texts = new Map(); // fichier → texte extrait
let chain = Promise.resolve();
let pendingSchedule = null; // calendrier d'examens trouvé à la racine
const refresh = () => { api.sidebar(); if (location.hash.startsWith("#/setup")) api.route(); };
const setJob = (id, j) => { jobs.set(id, { ...(jobs.get(id) || {}), ...j }); refresh(); };
const enqueue = (fn) => (chain = chain.then(fn).catch((e) => console.warn(e)));

async function textOf(f) {
  if (texts.has(f)) return texts.get(f);
  let t = "";
  try { t = String((await F.fileText(f)) || "").replace(/\n{3,}/g, "\n\n"); } catch {}
  texts.set(f, t);
  return t;
}

// ---------- Lecture des dossiers (bouton ou glisser-déposer) ----------
async function readEntry(entry, path = "") {
  if (entry.isFile) { const file = await new Promise((res, rej) => entry.file(res, rej)); return [{ file, path: path + entry.name }]; }
  const reader = entry.createReader(), all = [];
  for (;;) { const batch = await new Promise((res, rej) => reader.readEntries(res, rej)); if (!batch.length) break; all.push(...batch); }
  const out = [];
  for (const e of all) out.push(...(await readEntry(e, path + entry.name + "/")));
  return out;
}
// items : [{ file, path "Dossier/sous/fichier.pdf" }] → groupes { name, items } (un groupe = un cours) + fichiers généraux
function group(items, mode) {
  items = items.filter((x) => !JUNK.test(x.path));
  const tops = new Map();
  for (const x of items) { const top = x.path.split("/")[0]; if (!tops.has(top)) tops.set(top, []); tops.get(top).push(x); }
  const loose = [...tops.entries()].filter(([, xs]) => xs.length === 1 && !xs[0].path.includes("/")).flatMap(([, xs]) => xs); // fichiers déposés seuls
  const dirs = [...tops.entries()].filter(([, xs]) => xs.some((x) => x.path.includes("/")));
  if (dirs.length !== 1 || mode === "one") return { groups: dirs.map(([name, xs]) => ({ name, items: xs })), general: loose };
  // un seul dossier : un cours, ou un dossier parent qui contient un sous-dossier par cours ?
  const [top, xs] = dirs[0];
  const subs = new Map(), root = [];
  for (const x of xs) { const p = x.path.split("/"); if (p.length > 2) { if (!subs.has(p[1])) subs.set(p[1], []); subs.get(p[1]).push(x); } else root.push(x); }
  const parent = mode === "many" || (subs.size >= 2 && root.filter((x) => F.readable(x.file) && !EXAM_RE.test(x.path)).length <= 2);
  if (!parent) return { groups: [{ name: top, items: xs }], general: loose };
  return { groups: [...subs.entries()].map(([name, ys]) => ({ name, items: ys.map((y) => ({ ...y, path: y.path.split("/").slice(1).join("/") })) })), general: [...root, ...loose] };
}

async function untouchedDefaults() {
  const out = [];
  for (const c of st().courses) {
    if (!DEFAULT_IDS.includes(c.id) || c.folder || c.chapters?.length || c.generated?.length || c.chat?.length) continue;
    if ((await S.listSources(c.id)).length) continue;
    if (st().notes.some((n) => n.scope === c.id) || st().decks.some((d) => d.courseId === c.id)) continue;
    out.push(c.id);
  }
  return out;
}
// Retire des plannings à venir ce qui concerne ces cours (sauf ce qui est déjà coché)
function purgeFuture(s, ids) {
  const t = P.todayISO();
  for (const [d, p] of Object.entries(s.plans)) {
    if (d < t) continue;
    p.blocks = (p.blocks || []).filter((b) => b.done || !ids.has(b.courseId));
    if (!p.blocks.some((b) => !["pause", "repas"].includes(b.type))) delete s.plans[d];
  }
}

export async function addFolders(items, mode = "auto") {
  const { groups, general } = group(items, mode);
  if (!groups.length && !general.length) return toast("Aucun fichier trouvé dans ce dossier.", "err");
  // cours d'exemple jamais utilisés : on les enlève au premier vrai cours
  const drop = groups.length ? await untouchedDefaults() : [];
  const ids = [];
  S.update((s) => {
    if (drop.length) { s.courses = s.courses.filter((c) => !drop.includes(c.id)); purgeFuture(s, new Set(drop)); }
    for (const g of groups) {
      let c = s.courses.find((x) => norm(x.folder) === norm(g.name)) || s.courses.find((x) => norm(x.name) === norm(pretty(g.name)));
      if (!c) {
        const used = new Set(s.courses.map((x) => x.color));
        const name = pretty(g.name);
        c = { id: "c" + S.uid().slice(0, 7), name, short: shortOf(name), color: COLORS.find((x) => !used.has(x)) || COLORS[s.courses.length % COLORS.length], examDate: "", examTime: "09:00", chapters: [], chat: [], generated: [], folder: g.name, addedAt: Date.now() };
        s.courses.push(c);
      }
      c.folder ||= g.name;
      ids.push([c.id, g]);
    }
    s.personalizedAt ||= Date.now();
  });
  for (const [id] of ids) setJob(id, { step: "import", done: 0, total: 0, msg: "" });
  api.sidebar();
  toast(groups.length === 1 ? `Cours « ${S.course(ids[0][0]).name} » ajouté ✓` : `${groups.length} cours ajoutés ✓`, "ok");
  for (const [id, g] of ids) enqueue(() => importCourse(id, g.items));
  for (const [id] of ids) enqueue(() => analyse(id));
  const sched = general.find((x) => EXAM_RE.test(x.path) && (F.readable(x.file) || F.isImage(x.file)));
  if (sched) { pendingSchedule = sched.file; enqueue(() => readSchedule(sched.file, true)); }
  refresh();
}

// 1) Import local des fichiers (rapide, sans IA)
const lastFiles = new Map(); // courseId → [{file, path}] (pour l'analyse)
async function importCourse(id, items) {
  const ok = items.filter((x) => F.readable(x.file) && x.file.size <= F.MAX);
  lastFiles.set(id, ok);
  const existing = new Set((await S.listSources(id)).map((s0) => s0.name));
  const fresh = ok.filter((x) => !existing.has(x.file.name.replace(/\.[^.]+$/, "")));
  setJob(id, { step: "import", done: 0, total: fresh.length, skipped: ok.length - fresh.length });
  const errors = [];
  for (let i = 0; i < fresh.length; i++) {
    const x = fresh[i];
    try { const t = await textOf(x.file); await S.putSource(await F.toSource(x.file, id, null, { text: t })); }
    catch (e) { errors.push(x.file.name + " : " + e.message); }
    jobs.get(id).done = i + 1;
    if (i % 2 === 0 || i === fresh.length - 1) refresh();
  }
  S.update(() => { const c = S.course(id); if (c) c.fileCount = (c.fileCount || 0) + fresh.length - errors.length; });
  const c = S.course(id);
  // déjà analysé et rien de nouveau : inutile de redemander à l'IA (on ménage la version gratuite)
  if (c?.aiAt && fresh.length === 0) return setJob(id, { step: "done", msg: "à jour, aucun nouveau fichier", skipAi: true });
  setJob(id, { step: S.aiKey() ? "wait" : "nokey", errors, skipAi: false });
}

// 2) Analyse IA du cours (une petite requête par cours, en texte)
async function analyse(id, force = false) {
  const c = S.course(id); if (!c) return;
  if (!force && jobs.get(id)?.skipAi) return;
  if (!S.aiKey()) return setJob(id, { step: "nokey" });
  setJob(id, { step: "ai", msg: "" });
  try {
    let files = lastFiles.get(id);
    let digest;
    if (files?.length) {
      const per = Math.max(800, Math.min(5000, Math.floor(45000 / files.length)));
      digest = [];
      for (const x of files) digest.push({ path: x.path, excerpt: ((await textOf(x.file)) || "(pas de texte : scan ou images)").slice(0, per) });
    } else { // relance plus tard : on repart des sources enregistrées
      const srcs = await S.listSources(id);
      const per = Math.max(800, Math.min(5000, Math.floor(45000 / Math.max(1, srcs.length))));
      digest = srcs.map((s0) => ({ path: s0.name, excerpt: (s0.text || "(PDF sans texte)").slice(0, per) }));
    }
    const r = await AI.analyzeCourse(S.aiKey(), { name: c.folder || c.name, files: digest, today: P.todayISO() }, { background: true });
    let addedCh = 0;
    S.update((s) => {
      const k = s.courses.find((x) => x.id === id); if (!k) return;
      if (r.name && k.name === pretty(k.folder || "")) { k.name = r.name.trim(); k.short = (r.short || shortOf(k.name)).slice(0, 18); }
      const have = new Set(k.chapters.map((ch) => norm(ch.title)));
      for (const ch of r.chapters || []) if (!have.has(norm(ch.title))) { k.chapters.push({ id: S.uid(), title: ch.title, hours: Math.max(1, Math.min(8, Math.round(ch.hours) || 2)), status: "todo" }); addedCh++; }
      if (r.exam_date && !k.examDate) { k.examDate = r.exam_date; if (r.exam_time) k.examTime = r.exam_time; }
      const info = [r.exam_type, r.info].filter(Boolean).join(" · ");
      if (info && !k.examInfo) k.examInfo = info;
      s.events ||= [];
      for (const d of r.other_dates || []) if (d.date && !s.events.some((e) => e.date === d.date && norm(e.text) === norm(d.text))) s.events.push({ id: S.uid(), date: d.date, time: d.time || "", text: `${k.short} — ${d.text}`, courseId: id });
      k.aiAt = Date.now();
      s.examsConfirmed = s.courses.every((x) => x.examDate);
    });
    setJob(id, { step: "done", msg: `${addedCh} chapitre(s)${r.exam_date ? ` · examen le ${P.fmtDate(r.exam_date, { day: "numeric", month: "long" })}` : ""}` });
  } catch (e) { setJob(id, { step: "error", msg: e.message }); }
  await sleep(1500); // laisse respirer la version gratuite
}

// 3) Calendrier d'examens (optionnel)
async function readSchedule(file, auto = false) {
  if (!S.aiKey()) return;
  if (!st().courses.length) return toast("Ajoute d'abord tes cours.", "err");
  const tid = "__sched"; setJob(tid, { step: "ai", msg: file.name });
  try {
    let doc;
    if (F.isImage(file)) doc = { kind: "image", name: file.name, mime: file.type || "image/png", base64: F.b64(await file.arrayBuffer()) };
    else if (F.extOf(file.name) === "pdf" && file.size < 8 * 1024 * 1024) doc = { kind: "pdf", name: file.name, base64: F.b64(await file.arrayBuffer()) };
    else doc = { kind: "text", name: file.name, text: await textOf(file) };
    const r = await AI.examSchedule(S.aiKey(), { courses: st().courses.map((c) => ({ id: c.id, name: c.name })), doc, today: P.todayISO() });
    let n = 0;
    S.update((s) => {
      for (const x of r.exams || []) { const c = s.courses.find((k) => k.id === x.courseId); if (c && x.date) { c.examDate = x.date; if (x.time) c.examTime = x.time; const info = [x.type, x.room].filter(Boolean).join(" · "); if (info) c.examInfo = info; n++; } }
      s.events ||= [];
      for (const d of r.other_dates || []) if (d.date && !s.events.some((e) => e.date === d.date && norm(e.text) === norm(d.text))) s.events.push({ id: S.uid(), date: d.date, time: d.time || "", text: d.text });
      s.examsConfirmed = s.courses.every((c) => c.examDate);
    });
    setJob(tid, { step: "done", msg: `${n} date(s) d'examen trouvée(s) dans « ${file.name} »` });
    if (!auto) toast(`${n} date(s) d'examen enregistrée(s) ✓`, "ok");
  } catch (e) { setJob(tid, { step: "error", msg: e.message }); }
  pendingSchedule = null;
}

// ---------- Quadrimestres : archiver / supprimer / restaurer ----------
function archiveCourses(ids, label) {
  S.update((s) => {
    const set = new Set(ids);
    const moving = s.courses.filter((c) => set.has(c.id));
    if (!moving.length) return;
    (s.archive ||= []).unshift({ id: S.uid(), label: label || `Quadri archivé le ${P.fmtDate(P.todayISO(), { day: "numeric", month: "long", year: "numeric" })}`, at: Date.now(), courses: moving });
    s.courses = s.courses.filter((c) => !set.has(c.id));
    purgeFuture(s, set);
    s.decks.forEach((d) => { if (set.has(d.courseId)) d.archived = true; });
  });
  ids.forEach((id) => jobs.delete(id));
}
async function deleteCourse(id) {
  for (const s0 of await S.listSources(id)) await S.deleteSource(s0.id);
  S.update((s) => { s.courses = s.courses.filter((c) => c.id !== id); purgeFuture(s, new Set([id])); s.decks = s.decks.filter((d) => d.courseId !== id); s.events = (s.events || []).filter((e) => e.courseId !== id); });
  jobs.delete(id);
}
function restore(aid) {
  S.update((s) => {
    const a = (s.archive || []).find((x) => x.id === aid); if (!a) return;
    for (const c of a.courses) if (!s.courses.some((k) => k.id === c.id)) s.courses.push(c);
    s.decks.forEach((d) => { if (a.courses.some((c) => c.id === d.courseId)) delete d.archived; });
    s.archive = s.archive.filter((x) => x.id !== aid);
  });
}
async function deleteArchive(aid) {
  const a = (st().archive || []).find((x) => x.id === aid); if (!a) return;
  for (const c of a.courses) for (const s0 of await S.listSources(c.id)) await S.deleteSource(s0.id);
  S.update((s) => { const ids = new Set(a.courses.map((c) => c.id)); s.archive = s.archive.filter((x) => x.id !== aid); s.decks = s.decks.filter((d) => !ids.has(d.courseId)); });
}

// ---------- Agenda jusqu'au dernier examen ----------
export function buildAgenda() {
  const today = P.todayISO();
  const last = st().courses.map((c) => c.examDate).filter((d) => d && d >= today).sort().pop();
  if (!last) return 0;
  let n = 0;
  for (let i = 0, d = today; i < 200 && d <= last; i++, d = P.addDays(d, 1)) {
    const cur = st().plans[d];
    const touched = cur && (cur.source !== "auto" || (cur.blocks || []).some((b) => b.done || b.manual));
    if (!touched) { const p = P.autoPlan(d); S.update((s) => { s.plans[d] = { ...p, generatedAt: Date.now() }; }); n++; }
  }
  return n;
}

// ---------- Page ----------
function jobHtml(c) {
  const j = jobs.get(c.id);
  if (!j) return c.aiAt ? `<span class="ok small">✓ analysé</span>` : S.aiKey() ? `<button class="btn xs" data-ai="${c.id}">✨ Analyser avec l'IA</button>` : `<span class="muted small">IA : ajoute ta clé</span>`;
  if (j.step === "import") return `<span class="small"><span class="spin"></span> Import des fichiers ${j.done}/${j.total}</span>`;
  if (j.step === "wait") return `<span class="muted small">⏳ En file pour l'IA…</span>`;
  if (j.step === "ai") return `<span class="small"><span class="spin"></span> L'IA lit le cours…</span>`;
  if (j.step === "done") return `<span class="ok small">✓ ${esc(j.msg)}</span>`;
  if (j.step === "nokey") return `<span class="muted small">Fichiers importés · <a href="#/settings">ajoute ta clé IA</a> pour les chapitres</span>`;
  return `<span class="warn small" title="${esc(j.msg)}">⚠️ IA : ${esc(j.msg.slice(0, 90))}</span> <button class="btn xs" data-ai="${c.id}">Réessayer</button>`;
}

export function viewSetup() {
  const s = st(), cs = s.courses, arch = s.archive || [];
  const busy = [...jobs.values()].some((j) => ["import", "wait", "ai"].includes(j.step));
  const sj = jobs.get("__sched");
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Mes cours</p><h1>${cs.length ? "Ton quadrimestre" : "Ajoute tes cours"}</h1>
      <p class="muted">Un dossier = un cours. Ajoute tes dossiers un par un ou tous d'un coup : chaque cours apparaît <b>tout de suite</b> à gauche, ses fichiers deviennent ses sources, puis l'IA complète les chapitres et la date d'examen en arrière-plan. Au prochain quadri, archive ces cours et ajoute les nouveaux.</p></div></header>
    ${S.aiKey() ? "" : `<div class="banner soft">Sans clé IA, tes cours et leurs fichiers sont quand même ajoutés. Pour que l'IA trouve les chapitres et les dates : <a href="#/settings">Réglages → clé gratuite Gemini</a>.</div>`}
    <section class="card">
      <div id="cdrop" class="drop big"><b>📂 Glisse ici un ou plusieurs dossiers de cours</b><span>ou un dossier qui contient un sous-dossier par cours (ex. « erasmus »). Tu peux aussi glisser ton calendrier d'examens.</span>
        <div class="row mt" style="justify-content:center">
          <label class="btn primary">📁 Ajouter un cours (1 dossier)<input type="file" id="one" webkitdirectory directory multiple hidden></label>
          <label class="btn">🗂️ Dossier avec plusieurs cours<input type="file" id="many" webkitdirectory directory multiple hidden></label>
          <label class="btn ghost">🗓️ Calendrier d'examens<input type="file" id="exf" accept=".pdf,.docx,.xlsx,.txt,.csv,.png,.jpg,.jpeg,.webp" hidden></label>
        </div></div>
      ${sj ? `<p class="small mt">${sj.step === "ai" ? `<span class="spin"></span> L'IA lit le calendrier d'examens « ${esc(sj.msg)} »…` : sj.step === "done" ? `✓ ${esc(sj.msg)}` : `⚠️ Calendrier : ${esc(sj.msg)}`}</p>` : ""}
    </section>
    <section class="card">
      <div class="card-h"><h2>Cours du quadri <span class="pill">${cs.length}</span></h2>
        <div class="row">${cs.length ? `<button class="btn sm" data-a="agenda">🗓️ Construire mon agenda</button><a class="btn sm primary" href="#/plan/semaine">✨ Planning IA →</a>` : ""}</div></div>
      ${busy ? `<p class="small muted">Tu peux continuer à utiliser le site pendant que ça tourne.</p>` : ""}
      ${cs.length ? `<table class="ctable"><tr><th>Cours</th><th>Examen</th><th>Contenu</th><th>IA</th><th></th></tr>
        ${cs.map((c) => `<tr data-c="${c.id}">
          <td><div class="row" style="gap:8px"><input type="color" data-col value="${c.color}"><input data-name value="${esc(c.name)}"></div><small class="muted">${c.folder ? "📁 " + esc(c.folder) : "sans dossier"}</small></td>
          <td><input type="date" data-date value="${c.examDate || ""}"><input type="time" data-time value="${c.examTime || "09:00"}">${c.examDate ? "" : `<small class="warn">à compléter</small>`}</td>
          <td class="small">${c.fileCount ?? "—"} fichier(s) · ${c.chapters.length} chapitre(s)<br><a href="#/course/${c.id}">Ouvrir</a> · <label class="link">+ fichiers<input type="file" data-more="${c.id}" webkitdirectory directory multiple hidden></label></td>
          <td>${jobHtml(c)}</td>
          <td class="nowrap"><button class="btn xs ghost" data-arch="${c.id}" title="Ranger dans les archives (récupérable)">🗄️ Archiver</button><button class="btn xs ghost" data-del="${c.id}" title="Supprimer définitivement">🗑️</button></td></tr>`).join("")}</table>
        <div class="row mt"><button class="btn ghost" data-a="newterm">🔁 Nouveau quadrimestre : archiver tous ces cours</button></div>`
      : `<p class="muted">Aucun cours pour l'instant. Glisse tes dossiers ci-dessus.</p>`}
    </section>
    ${arch.length ? `<section class="card"><div class="card-h"><h2>🗄️ Quadris archivés</h2></div><ul class="archl">${arch.map((a) => `<li><div><b>${esc(a.label)}</b><small class="muted">${a.courses.map((c) => esc(c.name)).join(", ")}</small></div>
      <div class="row"><button class="btn xs" data-restore="${a.id}">Restaurer</button><button class="btn xs ghost" data-delarch="${a.id}">Supprimer définitivement</button></div></li>`).join("")}</ul></section>` : ""}`);

  // glisser-déposer de dossiers
  const drop = $("#cdrop", el);
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", async (e) => {
    e.preventDefault(); drop.classList.remove("over");
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    let items = [];
    if (entries.length) for (const en of entries) items.push(...(await readEntry(en)));
    else items = [...e.dataTransfer.files].map((f) => ({ file: f, path: f.name }));
    addFolders(items);
  });
  const fromInput = (input) => [...input.files].map((f) => ({ file: f, path: f.webkitRelativePath || f.name }));
  $("#one", el).onchange = (e) => { addFolders(fromInput(e.target), "one"); e.target.value = ""; };
  $("#many", el).onchange = (e) => { addFolders(fromInput(e.target), "many"); e.target.value = ""; };
  $("#exf", el).onchange = (e) => { const f = e.target.files[0]; if (f) enqueue(() => readSchedule(f)); e.target.value = ""; refresh(); };

  el.addEventListener("change", (e) => {
    const tr = e.target.closest("[data-c]"); if (!tr) return;
    const id = tr.dataset.c;
    if (e.target.dataset.more !== undefined) { const items = fromInput(e.target); const c = S.course(id); setJob(id, { step: "import", done: 0, total: 0 }); enqueue(() => importCourse(id, items.map((x) => ({ ...x, path: x.path.split("/").slice(1).join("/") })))); enqueue(() => analyse(id)); toast(`Fichiers ajoutés à « ${c.name} »`, "ok"); return; }
    S.update(() => {
      const c = S.course(id);
      if (e.target.matches("[data-name]")) { c.name = e.target.value.trim() || c.name; c.short = shortOf(c.name); }
      if (e.target.matches("[data-col]")) c.color = e.target.value;
      if (e.target.matches("[data-date]")) c.examDate = e.target.value;
      if (e.target.matches("[data-time]")) c.examTime = e.target.value;
      st().examsConfirmed = st().courses.every((x) => x.examDate);
    });
    api.sidebar();
  });
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.ai) { setJob(d.ai, { step: "wait" }); enqueue(() => analyse(d.ai, true)); }
    if (d.arch) { archiveCourses([d.arch]); toast("Cours archivé (récupérable plus bas)", "ok"); refresh(); }
    if (d.del && confirm(`Supprimer définitivement « ${S.course(d.del).name} », ses fichiers et ses flashcards ?`)) { await deleteCourse(d.del); refresh(); }
    if (d.restore) { restore(d.restore); toast("Cours restaurés ✓", "ok"); refresh(); }
    if (d.delarch && confirm("Supprimer définitivement ces cours archivés et leurs fichiers ?")) { await deleteArchive(d.delarch); refresh(); }
    if (d.a === "newterm") {
      const label = prompt("Nom de ce quadrimestre (pour le retrouver dans les archives) :", `Quadri ${new Date().getMonth() < 6 ? 1 : 2} — ${new Date().getFullYear()}`);
      if (label === null) return;
      archiveCourses(st().courses.map((c) => c.id), label);
      toast("Quadri archivé. Ajoute maintenant les cours du nouveau quadri ✓", "ok"); refresh();
    }
    if (d.a === "agenda") { const n = buildAgenda(); toast(n ? `Agenda créé : ${n} jour(s) jusqu'au dernier examen ✓` : "Ajoute au moins une date d'examen pour construire l'agenda.", n ? "ok" : "err"); }
  });
}
