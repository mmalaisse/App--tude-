// Personnalisation : l'étudiant choisit son dossier d'études (ex. « erasmus »), l'IA y trouve ses cours et ses dates d'examen.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as F from "./files.js";
import { esc, toast } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let api; // { render, route, go, sidebar }
export const setApi = (a) => { api = a; };

let files = null;   // fichiers du dossier choisi
let result = null;  // proposition de l'IA
let busy = "";      // message pendant le travail
let log = [];

const EXAM_RE = /exam|examen|calend|horaire|planning|schedule|session|timetable|dates|appello|esami|orario/i;
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " Mo" : Math.max(1, Math.round(n / 1024)) + " Ko");
const rel = (f) => f.webkitRelativePath || f.name;
const COLORS = ["#b4553f", "#3f6f95", "#5f7f48", "#8a5a9b", "#b08a2e", "#3f8a86", "#a0526e"];

export function viewSetup() {
  const root = files?.length ? rel(files[0]).split("/")[0] : "";
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Personnalisation</p><h1>Ton site, avec tes vrais cours et tes examens</h1>
      <p class="muted">Choisis ton dossier d'études (par ex. <b>C:\\Users\\hp\\OneDrive - ICHEC\\erasmus</b>). Le site lit tes fichiers <b>dans ton navigateur</b>, l'IA y trouve tes cours et tes dates d'examen, puis tu valides avant que quoi que ce soit change.</p></div></header>
    <section class="card">
      <div class="card-h"><h2>1. Ton dossier</h2>${root ? `<span class="pill ok">📁 ${esc(root)} · ${files.length} fichiers</span>` : ""}</div>
      <label class="drop" id="sdrop"><input type="file" id="sdir" webkitdirectory directory multiple hidden>
        <b>📁 ${root ? "Choisir un autre dossier" : "Choisir mon dossier « erasmus »"}</b><span>Il doit contenir un sous-dossier par cours, et ton calendrier d'examens (PDF, Word, Excel, capture d'écran…).</span></label>
      ${root ? `<div class="tree">${treeHtml()}</div>` : ""}
      ${root && !result && !busy ? `<div class="row mt"><button class="btn primary" id="analyse">✨ Analyser avec l'IA</button><span class="muted small">Seuls les fichiers « examens / calendrier / horaire » et la liste des noms de fichiers sont envoyés à l'IA pour cette étape.</span></div>` : ""}
    </section>
    ${busy ? `<section class="card"><div class="row"><span class="spin"></span><b>${esc(busy)}</b></div>${log.length ? `<ul class="small muted">${log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}</section>` : ""}
    ${result && !busy ? proposalHtml() : ""}
    ${!busy && log.length && !result ? `<section class="card"><h3>Terminé</h3><ul class="small">${log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><a class="btn primary" href="#/plan">Voir mon planning →</a></section>` : ""}`);
  $("#sdir", el).onchange = (e) => { files = [...e.target.files].filter((f) => !/(^|\/)\.|~\$|desktop\.ini|thumbs\.db/i.test(rel(f))); result = null; log = []; api.route(); };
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
    <ul class="small">${fs.slice(0, 60).map((f) => `<li class="${EXAM_RE.test(f.name) ? "ex" : ""}">${esc(rel(f).split("/").slice(k === "(racine)" ? 1 : 2).join("/"))} <span class="muted">${kb(f.size)}</span></li>`).join("")}${fs.length > 60 ? `<li class="muted">… ${fs.length - 60} de plus</li>` : ""}</ul></details>`).join("");
}

async function analyse() {
  const key = st().settings.apiKey;
  if (!key) return toast("Ajoute d'abord ta clé API Claude dans Réglages.", "err");
  busy = "Lecture des fichiers d'examens…"; log = []; api.route();
  try {
    // fichiers qui ressemblent à un calendrier d'examens (sinon ceux de la racine)
    let cand = files.filter((f) => EXAM_RE.test(rel(f)) && (F.readable(f) || F.isImage(f)));
    if (!cand.length) cand = files.filter((f) => rel(f).split("/").length === 2 && (F.readable(f) || F.isImage(f)));
    cand = cand.sort((a, b) => (EXAM_RE.test(b.name) - EXAM_RE.test(a.name)) || a.size - b.size).slice(0, 6);
    const docs = [];
    for (const f of cand) {
      if (f.size > 15 * 1024 * 1024) { log.push(`Ignoré (trop lourd) : ${f.name}`); continue; }
      const path = rel(f);
      if (F.isImage(f)) docs.push({ kind: "image", path, mime: f.type || "image/png", base64: F.b64(await f.arrayBuffer()) });
      else { const s0 = await F.toSource(f, ""); docs.push(s0.kind === "pdf" ? { kind: "pdf", path, base64: s0.base64 } : { kind: "text", path, text: s0.text }); }
      log.push(`Lu : ${path}`);
    }
    const tree = files.slice(0, 400).map((f) => `${rel(f)} — ${kb(f.size)}`).join("\n");
    busy = "L'IA cherche tes cours et tes dates d'examen… (≈ 1 min)"; api.route();
    result = await AI.personalize(key, { tree, docs, courses: st().courses, today: P.todayISO() });
    result.courses.forEach((c) => { c.importFiles = !!c.folder; c.makeChapters = !!c.folder; });
    busy = ""; api.route();
  } catch (e) { busy = ""; toast(e.message, "err"); api.route(); }
}

function proposalHtml() {
  const used = new Set();
  return `<section class="card">
    <div class="card-h"><h2>2. Vérifie ce que l'IA a trouvé</h2></div>
    <p>${esc(result.summary)}</p>
    <form id="pf" class="form">
      <table class="ptable"><tr><th>Cours</th><th>Nom court</th><th>Examen</th><th>Heure</th><th>Infos</th><th>Dans le site</th><th>Importer le dossier</th></tr>
      ${result.courses.map((c, i) => {
        const fs = c.folder ? files.filter((f) => rel(f).startsWith(c.folder + "/")) : [];
        const ok = fs.filter((f) => F.readable(f) && f.size <= F.MAX);
        return `<tr><td><input name="name-${i}" value="${esc(c.name)}"><small class="muted">${c.folder ? "📁 " + esc(c.folder.split("/").pop()) : "pas de dossier"}</small></td>
          <td><input name="short-${i}" value="${esc(c.short)}"></td>
          <td><input type="date" name="date-${i}" value="${esc(c.exam_date)}">${c.exam_date ? "" : `<small class="warn">non trouvée</small>`}</td>
          <td><input type="time" name="time-${i}" value="${esc(c.exam_time || "09:00")}"></td>
          <td class="small">${esc([c.exam_type, c.room, c.info].filter(Boolean).join(" · ")) || "—"}</td>
          <td><select name="slot-${i}"><option value="new">➕ Nouveau cours</option>${st().courses.map((x) => `<option value="${x.id}" ${c.replaces === x.id ? "selected" : ""}>Remplace « ${esc(x.name)} »</option>`).join("")}<option value="skip">Ignorer</option></select></td>
          <td class="small">${ok.length ? `<label class="row" style="gap:6px"><input type="checkbox" name="imp-${i}" checked style="width:auto"> ${ok.length} fichier(s) comme sources</label><label class="row" style="gap:6px"><input type="checkbox" name="chap-${i}" checked style="width:auto"> créer les chapitres</label>` : `<span class="muted">aucun fichier lisible</span>`}</td></tr>`;
      }).join("")}</table>
      ${result.other_dates.length ? `<h3>Autres échéances trouvées</h3><ul class="small">${result.other_dates.map((d, i) => `<li><label class="row" style="gap:6px"><input type="checkbox" name="ev-${i}" checked style="width:auto"> ${esc(d.date)} ${esc(d.time)} — ${esc(d.text)}</label></li>`).join("")}</ul>` : ""}
      <label class="row small" style="gap:6px"><input type="checkbox" name="drop" style="width:auto"> Supprimer les cours du site qui ne sont pas dans cette liste</label>
      <div class="row"><button type="button" class="btn primary" id="apply">✓ Appliquer à mon site</button><button type="button" class="btn ghost" id="reset">Recommencer l'analyse</button></div>
      <p class="muted small">Les fichiers PDF, Word, PowerPoint et Excel de chaque dossier deviennent les sources du cours (comme NotebookLM). Rien n'est modifié avant de cliquer sur « Appliquer ».</p>
    </form></section>`;
}

async function apply() {
  const fd = new FormData($("#pf"));
  const plan = result.courses.map((c, i) => ({ c, name: fd.get("name-" + i).trim() || c.name, short: fd.get("short-" + i).trim() || c.short, date: fd.get("date-" + i), time: fd.get("time-" + i) || "09:00", slot: fd.get("slot-" + i), imp: !!fd.get("imp-" + i), chap: !!fd.get("chap-" + i) })).filter((x) => x.slot !== "skip");
  const keepIds = new Set();
  // 1) cours et dates
  S.update((s) => {
    plan.forEach((x, k) => {
      let c = x.slot !== "new" ? s.courses.find((y) => y.id === x.slot) : null;
      if (!c) { c = { id: "c" + S.uid().slice(0, 6), color: COLORS[(s.courses.length + k) % COLORS.length], chapters: [], chat: [], generated: [] }; s.courses.push(c); }
      Object.assign(c, { name: x.name, short: x.short.slice(0, 18), examDate: x.date || c.examDate || "", examTime: x.time, examInfo: [x.c.exam_type, x.c.room, x.c.info].filter(Boolean).join(" · "), folder: x.c.folder });
      x.id = c.id; keepIds.add(c.id);
    });
    if (fd.get("drop")) s.courses = s.courses.filter((c) => keepIds.has(c.id));
    result.other_dates.forEach((d, i) => { if (fd.get("ev-" + i) && d.date) (s.events ||= []).push({ id: S.uid(), date: d.date, time: d.time || "", text: d.text }); });
    s.examsConfirmed = plan.every((x) => x.date);
    s.personalizedAt = Date.now();
  });
  api.sidebar();
  // 2) sources et chapitres (peut prendre quelques minutes)
  const work = plan.filter((x) => x.imp && x.c.folder);
  result = null; log = [`✓ ${plan.length} cours enregistrés${plan.filter((x) => x.date).length ? `, ${plan.filter((x) => x.date).length} date(s) d'examen` : ""}.`];
  for (const x of work) {
    const fs = files.filter((f) => rel(f).startsWith(x.c.folder + "/") && F.readable(f));
    busy = `Import des fichiers de « ${x.short} »…`; api.route();
    const existing = new Set((await S.listSources(x.id)).map((s0) => s0.name));
    const fresh = fs.filter((f) => !existing.has(f.name.replace(/\.[^.]+$/, "")));
    const { added, errors } = await F.addSources(fresh, x.id);
    log.push(`${x.short} : ${added.length} source(s) ajoutée(s)${errors.length ? `, ${errors.length} ignorée(s) (${errors.slice(0, 2).join(" ; ")})` : ""}.`);
    if (x.chap && st().settings.apiKey) {
      busy = `L'IA découpe « ${x.short} » en chapitres…`; api.route();
      try {
        const srcs = (await S.listSources(x.id)).filter((s0) => s0.enabled !== false).slice(0, 12);
        const r = await AI.genChapters(st().settings.apiKey, S.course(x.id), srcs);
        S.update(() => { const c = S.course(x.id); if (!c.chapters.length) c.chapters = r.chapters.map((ch) => ({ id: S.uid(), title: ch.title, hours: ch.hours, status: "todo" })); });
        log.push(`${x.short} : ${r.chapters.length} chapitres créés.`);
      } catch (e) { log.push(`${x.short} : chapitres non créés (${e.message}).`); }
    }
  }
  busy = ""; api.sidebar(); api.route();
  toast("Site personnalisé ✓", "ok");
}
