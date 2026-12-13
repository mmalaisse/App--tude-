// Fiches annotées : PDF des slides + colonne de notes à droite, selon la méthode de Matteo.
import * as S from "./store.js";
import * as AI from "./ai.js";
import { esc, toast } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
let api; // { render, route, go }
export const setApi = (a) => { api = a; };

const COL = { blue: "#1C4FB8", orange: "#B35C00", brown: "#B45E00", grey: "#344354", green: "#1E7A3C", black: "#111111", red: "#B3261E", bg: "#F4F5F7", box: "#E3ECFB" };
const CHUNK = 5;

// ---------- Chargement paresseux des bibliothèques ----------
const vendor = (f) => new URL("vendor/" + f, location.href).href;
const scripts = {};
const loadScript = (f) => (scripts[f] ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = vendor(f); s.onload = res; s.onerror = () => rej(new Error("Chargement impossible : " + f + " (ouvre le site via son lien en ligne, pas en fichier local)")); document.head.appendChild(s); }));
let pdfjsP;
function pdfjs() {
  return (pdfjsP ||= import(/* @vite-ignore */ vendor("pdf.min.mjs")).then((m) => { m.GlobalWorkerOptions.workerSrc = vendor("pdf.worker.min.mjs"); return m; }));
}
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

// ---------- Traitement ----------
const jobs = {}; // id -> { status, msg, done, total }
export async function process(id) {
  if (jobs[id]?.status === "running") return;
  const f = await S.getFiche(id);
  const job = (jobs[id] = { status: "running", done: f.slides.length, total: f.pages, msg: "Préparation…" });
  const tick = () => document.dispatchEvent(new CustomEvent("fiche-progress", { detail: id }));
  try {
    const key = st().settings.apiKey;
    if (!key) throw new Error("Ajoute ta clé API Claude dans Réglages.");
    const pdfBase64 = b64(f.pdf);
    const course = S.course(f.courseId);
    const have = new Set(f.slides.map((s) => s.page));
    const todo = Array.from({ length: f.pages }, (_, i) => i + 1).filter((p) => !have.has(p));
    const groups = [];
    for (let i = 0; i < todo.length; i += CHUNK) groups.push(todo.slice(i, i + CHUNK));
    for (const g of groups) {
      const run = async (from, to) => {
        job.msg = `Slides ${from} à ${to} sur ${f.pages}…`; tick();
        return AI.ficheChunk(key, { pdfBase64, from, to, total: f.pages, extraText: f.extraText, external: f.external, courseName: course?.name || "", onProgress: (n) => { job.chars = n; tick(); } });
      };
      let res;
      try { res = await run(g[0], g[g.length - 1]); }
      catch (e) {
        if (g.length === 1) throw e;
        const mid = Math.ceil(g.length / 2);
        res = [...(await run(g[0], g[mid - 1])), ...(await run(g[mid], g[g.length - 1]))];
      }
      for (const s of res) if (s.page >= g[0] && s.page <= g[g.length - 1] && !f.slides.some((x) => x.page === s.page)) f.slides.push(s);
      f.slides.sort((a, b) => a.page - b.page);
      job.done = f.slides.length; f.error = null;
      await S.putFiche(f); tick();
    }
    job.msg = "Page finale (Final Summary)…"; tick();
    f.summary = await AI.ficheSummary(key, { courseName: course?.name || "", notes: f.slides.map((s) => ({ page: s.page, title: s.slide_title, points: s.claude_points, note: s.study_note })) });
    f.status = "done"; await S.putFiche(f);
    job.status = "done"; job.msg = "Terminé ✓"; tick();
    toast(`Fiche « ${f.title} » prête ✓`, "ok");
  } catch (e) {
    f.status = "paused"; f.error = e.message; await S.putFiche(f);
    job.status = "error"; job.msg = e.message; tick();
    toast(e.message, "err");
  }
}

// ---------- Pages ----------
export async function viewFiches(id) {
  if (id) return viewFiche(id);
  const list = await S.listFiches();
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Fiches annotées</p><h1>Tes slides, avec les notes à côté</h1>
      <p class="muted">Envoie le PDF d'un cours (annoté ou non). Claude refait tes fiches selon ta méthode : la slide à gauche, une colonne de notes en anglais simple à droite, puis un PDF à télécharger.</p></div></header>
    <section class="two">
      <form class="card form" id="nf">
        <div class="card-h"><h2>Nouvelle fiche</h2></div>
        <label>Cours<select name="courseId">${st().courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
        <label>PDF des slides <b>(obligatoire)</b><input type="file" name="pdf" accept="application/pdf,.pdf" required></label>
        <label>Titre<input name="title" placeholder="Par défaut : le nom du fichier"></label>
        <label>Notes Word / texte (optionnel)<input type="file" name="notes" accept=".docx,.txt,.md" multiple></label>
        <label>Audio du cours (optionnel, transcrit avec Gemini)<input type="file" name="audio" accept="audio/*,video/mp4"></label>
        <label>…ou colle la transcription de l'audio<textarea name="transcript" rows="3" placeholder="Transcription du cours (optionnel)"></textarea></label>
        <label class="row" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="external" style="width:auto"> Présentation externe d'un intervenant (résumé concis)</label>
        <button class="btn primary">✨ Créer mes fiches</button>
        <p class="muted small">Rappel de ta méthode : tes notes <b>vertes</b> = instructions pour l'IA (« explique le graph »…) ; tes notes <b>noires</b> sont recopiées en bleu dans la colonne.</p>
      </form>
      <div class="card"><div class="card-h"><h2>Mes fiches</h2></div>
        <ul class="gen">${list.map((f) => { const c = S.course(f.courseId); const j = jobs[f.id]; return `<li><a href="#/fiches/${f.id}"><i class="dot" style="background:${c?.color}"></i>${esc(f.title)}</a>
          <span class="muted small">${f.pages} slides · ${j?.status === "running" ? "en cours…" : f.status === "done" ? "prête" : f.status === "paused" ? "à reprendre" : "en attente"}</span></li>`; }).join("") || `<li class="muted">Aucune fiche pour l'instant.</li>`}</ul></div>
    </section>`);
  $("#nf", el).onsubmit = async (e) => {
    e.preventDefault();
    if (!st().settings.apiKey) return toast("Ajoute ta clé API Claude dans Réglages.", "err");
    const btn = e.target.querySelector("button.primary");
    const fd = new FormData(e.target);
    const pdfFile = fd.get("pdf");
    if (pdfFile.size > 30 * 1024 * 1024) return toast("PDF trop lourd (max 30 Mo). Compresse-le ou coupe-le en deux.", "err");
    btn.disabled = true; btn.innerHTML = `<span class="spin"></span> Préparation…`;
    try {
      const pdf = await pdfFile.arrayBuffer();
      const lib = await pdfjs();
      const doc = await lib.getDocument({ data: pdf.slice(0) }).promise;
      let extra = "";
      for (const nf of fd.getAll("notes").filter((x) => x.size)) {
        let t;
        if (nf.name.toLowerCase().endsWith(".docx")) { await loadScript("mammoth.browser.min.js"); t = (await window.mammoth.extractRawText({ arrayBuffer: await nf.arrayBuffer() })).value; }
        else t = await nf.text();
        extra += `\n\nNOTES DE L'ÉTUDIANT (${nf.name}) :\n${t}`;
      }
      const audio = fd.get("audio");
      let transcript = fd.get("transcript").trim();
      if (audio && audio.size) {
        if (audio.size > 18 * 1024 * 1024) throw new Error("Audio trop lourd pour la transcription directe (max ~18 Mo). Colle plutôt la transcription.");
        btn.innerHTML = `<span class="spin"></span> Transcription de l'audio (Gemini)…`;
        transcript = (transcript ? transcript + "\n\n" : "") + await AI.transcribeGemini(st().settings.geminiKey, b64(await audio.arrayBuffer()), audio.type || "audio/mpeg");
      }
      if (transcript) extra += `\n\nTRANSCRIPTION AUDIO DU COURS (pour la partie AUDIO – WHAT THE PROFESSOR ADDED, uniquement ce que le prof ajoute aux slides) :\n${transcript}`;
      const f = { id: S.uid(), courseId: fd.get("courseId"), title: fd.get("title").trim() || pdfFile.name.replace(/\.pdf$/i, ""), pdf, pages: doc.numPages, slides: [], summary: null, extraText: extra.trim(), hasAudio: !!transcript, external: !!fd.get("external"), status: "pending", createdAt: Date.now() };
      await S.putFiche(f);
      process(f.id);
      api.go(`#/fiches/${f.id}`);
    } catch (err) { toast(err.message, "err"); btn.disabled = false; btn.textContent = "✨ Créer mes fiches"; }
  };
}

async function viewFiche(id) {
  const f = await S.getFiche(id);
  if (!f) return api.go("#/fiches");
  const c = S.course(f.courseId);
  const j = jobs[id];
  const running = j?.status === "running";
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow"><a href="#/fiches">Fiches annotées</a> · ${esc(c?.name || "")}</p><h1>${esc(f.title)}</h1>
      <p class="muted">${f.pages} slides · ${f.slides.length} traitée(s)${f.hasAudio ? " · avec audio" : ""}</p></div>
      <div class="row">
        ${f.slides.length ? `<button class="btn primary" id="dl">⬇️ Télécharger le PDF annoté</button>` : ""}
        ${f.status !== "done" && !running ? `<button class="btn" id="resume">▶ ${f.slides.length ? "Reprendre" : "Lancer"}</button>` : ""}
        ${f.status === "done" ? `<button class="btn" id="tosrc">📚 Ajouter aux sources du cours</button>` : ""}
        <button class="btn ghost" id="del">Supprimer</button></div></header>
    ${running || f.status !== "done" ? `<div class="card prog"><div class="row"><span class="spin" style="${running ? "" : "display:none"}"></span><b id="pmsg">${esc(running ? j.msg : f.error ? "Interrompu : " + f.error : "En attente")}</b></div>
      <div class="bar"><i id="pbar" style="width:${(f.slides.length / f.pages) * 100}%"></i></div>
      <p class="muted small">Ça prend environ 1 minute par paquet de ${CHUNK} slides. Tu peux changer de page, le travail continue tant que l'onglet reste ouvert.</p></div>` : ""}
    ${f.status === "done" ? reportHtml(f) : ""}
    <section class="fslides">${f.slides.map((s) => `<article class="fslide"><div class="fs-slide"><canvas data-page="${s.page}"></canvas><span class="fs-n">Slide ${s.page}</span></div><div class="fs-col">${columnHtml(s, f)}</div></article>`).join("")}</section>
    ${f.summary ? `<section class="card fsum"><h2>Final Summary · Easy English · Final Review</h2><div class="fsum-in"><ol>${f.summary.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ol><div class="keyidea"><span>KEY IDEA</span><b>${esc(f.summary.key_idea)}</b></div></div></section>` : ""}`);
  // rendu des slides (paresseux)
  const lib = await pdfjs().catch((e) => { toast(e.message, "err"); return null; });
  if (lib) {
    const doc = await lib.getDocument({ data: f.pdf.slice(0) }).promise;
    const io = new IntersectionObserver(async (ents) => {
      for (const en of ents) if (en.isIntersecting) {
        io.unobserve(en.target);
        const page = await doc.getPage(+en.target.dataset.page);
        const vp0 = page.getViewport({ scale: 1 });
        const scale = (en.target.parentElement.clientWidth * (window.devicePixelRatio || 1)) / vp0.width;
        const vp = page.getViewport({ scale });
        en.target.width = vp.width; en.target.height = vp.height;
        await page.render({ canvasContext: en.target.getContext("2d"), viewport: vp, annotationMode: lib.AnnotationMode.ENABLE }).promise;
      }
    }, { rootMargin: "400px" });
    el.querySelectorAll("canvas[data-page]").forEach((cv) => io.observe(cv));
  }
  const onProg = (e) => {
    if (!el.isConnected) return document.removeEventListener("fiche-progress", onProg);
    if (e.detail !== id || !$("#pmsg")) return;
    const jj = jobs[id];
    if (jj.status !== "running" || jj.done !== f.slides.length) { api.route(); return; }
    $("#pmsg").textContent = jj.msg + (jj.chars ? ` (${Math.round(jj.chars / 1000)} k caractères écrits)` : "");
  };
  document.addEventListener("fiche-progress", onProg);
  $("#resume")?.addEventListener("click", () => { process(id); api.route(); });
  $("#del").onclick = async () => { if (confirm("Supprimer cette fiche ?")) { await S.deleteFiche(id); api.go("#/fiches"); } };
  $("#dl")?.addEventListener("click", async (e) => {
    const b = e.target; b.disabled = true; b.innerHTML = `<span class="spin"></span> Création du PDF…`;
    try { const r = await buildPdf(f); download(r.bytes, `${f.title} – notes.pdf`); f.pdfReport = r.report; await S.putFiche(f); api.route(); }
    catch (err) { console.error(err); toast("PDF impossible : " + err.message, "err"); }
    b.disabled = false; b.textContent = "⬇️ Télécharger le PDF annoté";
  });
  $("#tosrc")?.addEventListener("click", async () => {
    await S.putSource({ id: S.uid(), courseId: f.courseId, name: "Fiche — " + f.title, kind: "text", text: ficheText(f), size: 0, addedAt: Date.now(), enabled: true });
    toast("Ajoutée aux sources du cours ✓", "ok");
  });
}

function download(bytes, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- Compte rendu (en français) ----------
function reportHtml(f) {
  const all = (k) => f.slides.flatMap((s) => (s[k] || []).map((x) => ({ p: s.page, x })));
  const notes = f.slides.filter((s) => hasNotes(s.your_notes)).map((s) => s.page);
  const green = all("green_instructions_applied"), corr = all("corrections_to_notes"), errs = all("errors_on_slide"), ref = all("reformulated");
  const hl = f.slides.reduce((n, s) => n + s.highlights_green.length + s.highlights_yellow.length, 0);
  const li = (arr) => arr.length ? `<ul>${arr.map((a) => `<li><b>Slide ${a.p}</b> — ${esc(a.x)}</li>`).join("")}</ul>` : `<p class="muted small">Aucune.</p>`;
  const r = f.pdfReport;
  return `<section class="card report"><div class="card-h"><h2>Compte rendu</h2></div>
    <p>✓ <b>${f.slides.length} slides</b> traitées. Tes notes ont été réécrites en bleu sur ${notes.length ? `${notes.length} slide(s) (${notes.join(", ")})` : "aucune slide (pas de notes détectées)"}. ${green.length} instruction(s) verte(s) appliquée(s). ${hl} passage(s) à surligner (vert = titres, définitions, formules · jaune = mots clés).${f.hasAudio ? " Partie audio ajoutée là où le prof dit plus que les slides." : ""}</p>
    <div class="rep-grid">
      <div><h3>Approfondi à ta demande (notes vertes)</h3>${li(green)}</div>
      <div><h3>Corrections dans tes notes</h3>${li(corr)}</div>
      <div><h3>Erreurs trouvées sur les slides</h3>${li(errs)}</div>
      <div><h3>À vérifier — reformulé [Reformulated – check]</h3>${li(ref)}</div>
    </div>
    <h3>Ce qui n'a pas pu être fait automatiquement</h3>
    <ul class="small">
      <li>Écriture au stylo : ${r ? (r.removed ? `${r.removed} annotation(s) stylo / texte retirée(s) du PDF, surlignages conservés.` : "aucune annotation détachable trouvée : si tes notes ont été « aplaties » dans le PDF (export GoodNotes / Notability), elles restent visibles sur la slide.") : "elles seront retirées au téléchargement du PDF si ce sont des annotations PDF (pas si elles sont aplaties dans l'image)."}</li>
      <li>Graphiques et croquis à la main : ils ne sont pas redessinés, mais décrits dans l'explication détaillée.</li>
      <li>Définitions : placées en haut de la colonne (et non sur la slide), pour ne rien cacher.</li>
      <li>Notes trop longues : elles continuent sur une page « (continued) » juste après la slide, au lieu d'une zone vide de la slide.</li>
      ${r?.notFound ? `<li>Surlignages : ${r.notFound} passage(s) introuvable(s) dans le texte du PDF (slide en image ou texte légèrement différent).</li>` : ""}
    </ul></section>`;
}
const hasNotes = (n) => n && (n.title || n.formula || n.bullets.length || n.example || n.key_idea || n.table.rows.length);

// ---------- Colonne (HTML) ----------
const rich = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
function tableHtml(headers, rows) {
  if (!rows?.length) return "";
  return `<table class="fs-t">${headers?.length ? `<tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>` : ""}${rows.map((r) => `<tr>${r.map((c) => `<td>${rich(c)}</td>`).join("")}</tr>`).join("")}</table>`;
}
function columnHtml(s, f) {
  const n = s.your_notes;
  let h = "";
  if (s.definitions.length) h += `<div class="fs-def">${s.definitions.map((d) => `<p><b>${esc(d.term)}:</b> ${rich(d.definition)}</p>`).join("")}</div>`;
  if (hasNotes(n)) h += `<div class="fs-sec blue"><h4>YOUR NOTES</h4>${n.title ? `<p class="fs-title">${rich(n.title)}</p>` : ""}${n.formula ? `<div class="fs-formula">${esc(n.formula)}</div>` : ""}
    ${n.bullets.length ? `<ul>${n.bullets.map((b) => `<li>${rich(b)}</li>`).join("")}</ul>` : ""}${n.example ? `<p><b>Ex:</b> ${rich(n.example)}</p>` : ""}${tableHtml(n.table.headers, n.table.rows)}${n.key_idea ? `<p><b>Key idea:</b> ${rich(n.key_idea)}</p>` : ""}</div>`;
  if (s.claude_points.length) h += `<div class="fs-sec orange"><h4>CLAUDE</h4><ul>${s.claude_points.map((b) => `<li>${rich(b)}</li>`).join("")}</ul></div>`;
  if (s.study_note) h += `<div class="fs-sec brown"><h4>ADDED STUDY NOTE</h4><p>${rich(s.study_note)}</p></div>`;
  if (s.details.length) h += `<div class="fs-sec black">${s.details.map((d, i) => `<p class="fs-title">${i + 1}. ${rich(d.title)}</p>${d.text ? `<p>${rich(d.text)}</p>` : ""}${d.formula ? `<div class="fs-formula">${esc(d.formula)}</div>` : ""}
    ${d.symbols.length ? `<ul class="fs-sym">${d.symbols.map((x) => `<li>- ${esc(x.symbol)} = ${rich(x.meaning)}</li>`).join("")}</ul>` : ""}${d.example ? `<p><b>Example:</b> ${rich(d.example)}</p>` : ""}
    ${d.key_idea_exam ? `<p><b>Key idea for the exam:</b> ${rich(d.key_idea_exam)}</p>` : ""}${d.common_mistake ? `<p><b>Common mistake:</b> ${rich(d.common_mistake)}</p>` : ""}`).join("")}</div>`;
  if (s.case_lesson) h += `<div class="fs-sec black"><p><b>Lesson for the exam:</b> ${rich(s.case_lesson)}</p></div>`;
  if (s.abbreviations.length) h += `<div class="fs-sec black">${tableHtml(["Abbr.", "Meaning", "Simple explanation"], s.abbreviations.map((a) => [a.abbr, a.meaning, a.simple]))}</div>`;
  if (s.audio_added.length) h += `<div class="fs-sec green"><h4>AUDIO – WHAT THE PROFESSOR ADDED</h4><ul>${s.audio_added.map((b) => `<li>${rich(b)}</li>`).join("")}</ul></div>`;
  if (s.errors_on_slide.length) h += `<div class="fs-sec red">${s.errors_on_slide.map((e) => `<p><b>Error on the slide:</b> ${rich(e)}</p>`).join("")}</div>`;
  return h || `<p class="muted">Rien à ajouter sur cette slide.</p>`;
}
function ficheText(f) {
  return f.slides.map((s) => {
    const n = s.your_notes;
    return [`## Slide ${s.page} — ${s.slide_title}`, ...s.definitions.map((d) => `${d.term}: ${d.definition}`), n.title, n.formula, ...n.bullets.map((b) => "- " + b), n.example && "Ex: " + n.example, n.key_idea && "Key idea: " + n.key_idea,
      ...s.claude_points.map((b) => "- " + b), s.study_note, ...s.details.flatMap((d) => [d.title, d.text, d.formula, ...d.symbols.map((x) => `${x.symbol} = ${x.meaning}`), d.example, d.key_idea_exam]), ...s.audio_added.map((a) => "Prof: " + a)].filter(Boolean).join("\n");
  }).join("\n\n") + (f.summary ? `\n\n## Final summary\n${f.summary.points.map((p) => "- " + p).join("\n")}\nKEY IDEA: ${f.summary.key_idea}` : "");
}

// ---------- Construction du PDF ----------
const hex = (h) => { const n = parseInt(h.slice(1), 16); return window.PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const clean = (t) => String(t || "").replace(/\p{Extended_Pictographic}|️/gu, "").replace(/\t/g, " ");
const KEEP_ANNOTS = new Set(["/Highlight", "/Underline", "/Squiggly", "/StrikeOut", "/Link", "/Widget"]);

// Transforme la fiche d'une slide en blocs à mettre en page
function blocksOf(s) {
  const B = [];
  const n = s.your_notes;
  if (s.definitions.length) { s.definitions.forEach((d) => B.push({ k: "p", t: `**${d.term}:** ${d.definition}`, c: COL.black, sm: 0.92 })); B.push({ k: "gap" }); }
  if (hasNotes(n)) {
    B.push({ k: "label", t: "YOUR NOTES", c: COL.blue });
    if (n.title) B.push({ k: "p", t: `**${n.title}**`, c: COL.blue });
    if (n.formula) B.push({ k: "formula", t: n.formula });
    n.bullets.forEach((b) => B.push({ k: "li", t: b, c: COL.blue }));
    if (n.example) B.push({ k: "p", t: `**Ex:** ${n.example}`, c: COL.blue });
    if (n.table.rows.length) B.push({ k: "table", h: n.table.headers, r: n.table.rows, c: COL.blue });
    if (n.key_idea) B.push({ k: "p", t: `**Key idea:** ${n.key_idea}`, c: COL.blue });
    B.push({ k: "gap" });
  }
  if (s.claude_points.length) { B.push({ k: "label", t: "CLAUDE", c: COL.orange }); s.claude_points.forEach((b) => B.push({ k: "li", t: b, c: COL.orange })); B.push({ k: "gap" }); }
  if (s.study_note) { B.push({ k: "label", t: "ADDED STUDY NOTE", c: COL.brown }); B.push({ k: "p", t: s.study_note, c: COL.grey }); B.push({ k: "gap" }); }
  s.details.forEach((d, i) => {
    B.push({ k: "p", t: `**${i + 1}. ${d.title}**`, c: COL.black });
    if (d.text) B.push({ k: "p", t: d.text, c: COL.black });
    if (d.formula) B.push({ k: "formula", t: d.formula });
    d.symbols.forEach((x) => B.push({ k: "p", t: `- **${x.symbol}** = ${x.meaning}`, c: COL.black }));
    if (d.example) B.push({ k: "p", t: `**Example:** ${d.example}`, c: COL.black });
    if (d.key_idea_exam) B.push({ k: "p", t: `**Key idea for the exam:** ${d.key_idea_exam}`, c: COL.black });
    if (d.common_mistake) B.push({ k: "p", t: `**Common mistake:** ${d.common_mistake}`, c: COL.black });
    B.push({ k: "gap", s: 0.5 });
  });
  if (s.case_lesson) { B.push({ k: "p", t: `**Lesson for the exam:** ${s.case_lesson}`, c: COL.black }); B.push({ k: "gap" }); }
  if (s.abbreviations.length) { B.push({ k: "table", h: ["Abbr.", "Meaning", "Simple explanation"], r: s.abbreviations.map((a) => [a.abbr, a.meaning, a.simple]), c: COL.black }); B.push({ k: "gap" }); }
  if (s.audio_added.length) { B.push({ k: "label", t: "AUDIO – WHAT THE PROFESSOR ADDED", c: COL.green }); s.audio_added.forEach((b) => B.push({ k: "li", t: b, c: COL.green })); B.push({ k: "gap" }); }
  s.errors_on_slide.forEach((e) => B.push({ k: "p", t: `**Error on the slide:** ${e}`, c: COL.red }));
  while (B.length && B[B.length - 1].k === "gap") B.pop();
  return B;
}

// Découpe un texte riche (**gras**) en lignes qui tiennent dans une largeur
function wrapRuns(text, size, width, F) {
  const runs = [];
  clean(text).split(/(\*\*[^*]+\*\*)/).forEach((p) => { if (!p) return; const bold = /^\*\*.*\*\*$/.test(p); runs.push({ t: bold ? p.slice(2, -2) : p, bold }); });
  const words = [];
  for (const r of runs) r.t.split(/(\s+)/).forEach((w) => { if (w) words.push({ t: w, bold: r.bold }); });
  const lines = []; let line = [], lw = 0;
  const wOf = (w) => (w.bold ? F.B : F.R).widthOfTextAtSize(w.t, size);
  for (const w of words) {
    const ww = wOf(w);
    if (/^\s+$/.test(w.t)) { if (line.length) { line.push(w); lw += ww; } continue; }
    if (lw + ww > width && line.length) {
      while (line.length && /^\s+$/.test(line[line.length - 1].t)) line.pop();
      lines.push(line); line = []; lw = 0;
    }
    if (ww > width) { // mot trop long : on le coupe
      let cur = "";
      for (const ch of w.t) { if ((w.bold ? F.B : F.R).widthOfTextAtSize(cur + ch, size) > width && cur) { lines.push([{ t: cur, bold: w.bold }]); cur = ""; } cur += ch; }
      line = [{ t: cur, bold: w.bold }]; lw = wOf(line[0]); continue;
    }
    line.push(w); lw += ww;
  }
  if (line.length) lines.push(line);
  return lines;
}

// Met en page les blocs : renvoie une liste d'opérations positionnées (y depuis le haut) et la hauteur totale
function layout(B, size, width, F) {
  const ops = []; let y = 0;
  const lh = size * 1.28;
  for (const b of B) {
    if (b.k === "gap") { y += size * (b.s ?? 0.8); continue; }
    if (b.k === "label") { y += size * 0.2; ops.push({ k: "text", y, x: 0, runs: [{ t: b.t, bold: true }], size: size * 0.9, c: b.c }); y += lh; continue; }
    if (b.k === "p" || b.k === "li") {
      const ind = b.k === "li" ? size * 0.9 : 0;
      const sz = size * (b.sm || 1);
      const lines = wrapRuns(b.t, sz, width - ind, F);
      lines.forEach((ln, i) => {
        if (b.k === "li" && i === 0) ops.push({ k: "text", y, x: 0, runs: [{ t: "•", bold: false }], size: sz, c: b.c });
        ops.push({ k: "text", y, x: ind, runs: ln, size: sz, c: b.c }); y += sz * 1.28;
      });
      continue;
    }
    if (b.k === "formula") {
      const lines = wrapRuns(b.t, size, width - size * 1.2, F);
      const hgt = lines.length * lh + size * 0.6;
      ops.push({ k: "box", y, h: hgt, w: width });
      lines.forEach((ln, i) => ops.push({ k: "text", y: y + size * 0.3 + i * lh, x: size * 0.6, runs: ln.map((r) => ({ ...r, bold: true })), size, c: COL.blue }));
      y += hgt + size * 0.4; continue;
    }
    if (b.k === "table") {
      const cols = Math.max(b.h?.length || 0, ...b.r.map((r) => r.length));
      const ts = size * 0.92, cw = width / cols, pad = ts * 0.35;
      const rows = (b.h?.length ? [b.h.map((t) => `**${t}**`)] : []).concat(b.r);
      for (const r of rows) {
        const cells = Array.from({ length: cols }, (_, i) => wrapRuns(r[i] || "", ts, cw - pad * 2, F));
        const hgt = Math.max(...cells.map((c) => c.length)) * ts * 1.25 + pad * 2;
        ops.push({ k: "cell", y, h: hgt, w: width, cols });
        cells.forEach((c, i) => c.forEach((ln, j) => ops.push({ k: "text", y: y + pad + j * ts * 1.25, x: i * cw + pad, runs: ln, size: ts, c: b.c })));
        y += hgt;
      }
      y += size * 0.4; continue;
    }
  }
  return { ops, h: y };
}

function drawOps(page, ops, x0, top, F, width) {
  const { rgb } = window.PDFLib;
  for (const o of ops) {
    if (o.k === "box") page.drawRectangle({ x: x0, y: top - o.y - o.h, width: o.w, height: o.h, color: hex(COL.box), borderColor: hex(COL.blue), borderWidth: 0.4 });
    else if (o.k === "cell") {
      page.drawRectangle({ x: x0, y: top - o.y - o.h, width: o.w, height: o.h, borderColor: rgb(0.7, 0.72, 0.76), borderWidth: 0.4 });
      for (let i = 1; i < o.cols; i++) page.drawLine({ start: { x: x0 + (o.w / o.cols) * i, y: top - o.y }, end: { x: x0 + (o.w / o.cols) * i, y: top - o.y - o.h }, thickness: 0.4, color: rgb(0.7, 0.72, 0.76) });
    } else if (o.k === "text") {
      let x = x0 + o.x;
      const y = top - o.y - o.size; // ligne de base approx.
      for (const r of o.runs) {
        const font = r.bold ? F.B : F.R;
        const t = r.t;
        if (t.trim()) page.drawText(t, { x, y, size: o.size, font, color: hex(o.c) });
        x += font.widthOfTextAtSize(t, o.size);
      }
    }
  }
}

async function buildPdf(f) {
  await loadScript("pdf-lib.min.js"); await loadScript("fontkit.umd.min.js");
  const { PDFDocument, PDFName, BlendMode, rgb } = window.PDFLib;
  const [reg, bold] = await Promise.all(["DejaVuSansCondensed.ttf", "DejaVuSansCondensed-Bold.ttf"].map((x) => fetch(vendor(x)).then((r) => { if (!r.ok) throw new Error("police introuvable"); return r.arrayBuffer(); })));
  const src = await PDFDocument.load(f.pdf.slice(0), { ignoreEncryption: true });
  const out = await PDFDocument.create();
  out.registerFontkit(window.fontkit);
  const F = { R: await out.embedFont(reg, { subset: true }), B: await out.embedFont(bold, { subset: true }) };
  const lib = await pdfjs();
  const jsdoc = await lib.getDocument({ data: f.pdf.slice(0) }).promise;
  const report = { removed: 0, notFound: 0 };
  const bySlide = new Map(f.slides.map((s) => [s.page, s]));
  let lastW = 0, lastH = 0;

  for (let i = 0; i < src.getPageCount(); i++) {
    const s = bySlide.get(i + 1);
    const [pg] = await out.copyPages(src, [i]);
    out.addPage(pg);
    const mb = pg.getMediaBox();
    const w = mb.width, h = mb.height, cw = w * 0.6;
    lastW = w + cw; lastH = h;
    // 1) retirer l'écriture au stylo et les notes tapées (annotations), garder les surlignages
    const annots = pg.node.Annots();
    if (annots) {
      const keep = [];
      for (let k = 0; k < annots.size(); k++) {
        const ref = annots.get(k), d = out.context.lookup(ref);
        const sub = d?.get?.(PDFName.of("Subtype"))?.toString();
        if (KEEP_ANNOTS.has(sub)) keep.push(ref); else if (sub !== "/Popup") report.removed++;
      }
      pg.node.set(PDFName.of("Annots"), out.context.obj(keep));
    }
    // 2) agrandir la page pour la colonne
    for (const set of ["setMediaBox", "setCropBox", "setTrimBox", "setBleedBox", "setArtBox"]) pg[set](mb.x, mb.y, w + cw, h);
    if (!s) continue;
    // 3) surlignages (vert = titres, définitions, formules ; jaune = mots clés)
    const tc = await (await jsdoc.getPage(i + 1)).getTextContent();
    const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => ({ ...it, n: norm(it.str) }));
    const hl = (phrases, color) => phrases.forEach((ph) => {
      const p = norm(ph); if (p.length < 2) return;
      let hit = false;
      for (const it of items) {
        const [a, b, , d, e, yy] = it.transform;
        const fh = Math.hypot(b, d) || it.height || 10;
        let x = e, wd = it.width;
        const idx = it.n.indexOf(p);
        if (idx >= 0) { x = e + (idx / it.n.length) * it.width; wd = (p.length / it.n.length) * it.width; }
        else if (!(it.n.length >= 4 && p.includes(it.n))) continue;
        hit = true;
        pg.drawRectangle({ x: x - 1, y: yy - fh * 0.22, width: wd + 2, height: fh * 1.12, color, opacity: 0.38, blendMode: BlendMode.Multiply });
      }
      if (!hit) report.notFound++;
    });
    hl(s.highlights_green, rgb(0.45, 0.85, 0.4));
    hl(s.highlights_yellow, rgb(1, 0.9, 0.2));
    // 4) colonne
    pg.drawRectangle({ x: mb.x + w, y: mb.y, width: cw, height: h, color: hex(COL.bg) });
    pg.drawLine({ start: { x: mb.x + w, y: mb.y }, end: { x: mb.x + w, y: mb.y + h }, thickness: 0.6, color: rgb(0.82, 0.83, 0.86) });
    const pad = Math.max(8, h * 0.03), colW = cw - pad * 2, avail = h - pad * 2;
    const B = blocksOf(s);
    const base = Math.min(10, Math.max(6.5, h / 52)), floor = base * 0.82;
    let size = base, L = layout(B, size, colW, F);
    while (L.h > avail && size > floor) { size -= 0.25; L = layout(B, size, colW, F); }
    let ops = L.ops;
    const fits = (o) => o.y + (o.h || o.size * 1.3) <= avail - size * 1.6;
    if (L.h > avail) {
      const first = ops.filter(fits), rest = ops.filter((o) => !fits(o));
      drawOps(pg, first, mb.x + w + pad, mb.y + h - pad, F, colW);
      pg.drawText("(continued on the next page →)", { x: mb.x + w + pad, y: mb.y + pad, size: size * 0.9, font: F.B, color: hex(COL.grey) });
      // pages de suite : la slide en petit + la suite des notes
      const emb = await out.embedPage(src.getPage(i));
      let remaining = rest, part = 2;
      while (remaining.length) {
        const cp = out.addPage([w + cw, h]);
        cp.drawPage(emb, { x: 0, y: h * 0.5, width: w * 0.5, height: h * 0.5 });
        cp.drawText(`Slide ${i + 1} — notes (continued, part ${part})`, { x: pad, y: h * 0.5 - size * 2, size, font: F.B, color: hex(COL.grey) });
        const offset = remaining[0].y;
        const shifted = remaining.map((o) => ({ ...o, y: o.y - offset }));
        const x0 = w * 0.5 + pad, wide = (w + cw) - x0 - pad;
        const fit2 = shifted.filter((o) => o.y + (o.h || o.size * 1.3) <= avail);
        cp.drawRectangle({ x: x0 - pad, y: 0, width: w + cw - x0 + pad, height: h, color: hex(COL.bg) });
        drawOps(cp, fit2, x0, h - pad, F, wide);
        remaining = shifted.filter((o) => !fit2.includes(o)).map((o) => ({ ...o, y: o.y + offset }));
        part++;
        if (part > 6) break;
      }
    } else drawOps(pg, ops, mb.x + w + pad, mb.y + h - pad, F, colW);
  }
  // 5) dernière page : Final Summary
  if (f.summary) {
    const W = lastW || 1200, H = lastH || 405;
    const pg = out.addPage([W, H]);
    const pad = H * 0.06, size = Math.max(8, H / 30);
    pg.drawText("Final Summary · Easy English · Final Review", { x: pad, y: H - pad - size * 1.6, size: size * 1.6, font: F.B, color: hex(COL.black) });
    const leftW = W * 0.6 - pad * 1.5;
    const B = f.summary.points.map((p, i) => ({ k: "p", t: `**${i + 1}.** ${p}`, c: COL.black }));
    let sz = size, L = layout(B, sz, leftW, F);
    while (L.h > H - pad * 3.5 && sz > 5.5) { sz -= 0.3; L = layout(B, sz, leftW, F); }
    drawOps(pg, L.ops, pad, H - pad * 2.6, F, leftW);
    const bx = W * 0.6, bw = W * 0.4 - pad;
    pg.drawRectangle({ x: bx, y: pad, width: bw, height: H - pad * 3.4, color: hex(COL.box), borderColor: hex(COL.blue), borderWidth: 0.8 });
    pg.drawText("KEY IDEA", { x: bx + pad * 0.6, y: H - pad * 2.6 - size, size: size * 1.1, font: F.B, color: hex(COL.blue) });
    const K = layout([{ k: "p", t: `**${f.summary.key_idea}**`, c: COL.black }], size * 1.25, bw - pad * 1.2, F);
    drawOps(pg, K.ops, bx + pad * 0.6, H - pad * 2.6 - size * 2.4, F, bw);
  }
  return { bytes: await out.save(), report };
}
const norm = (t) => String(t).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
