// Fiches annotées : PDF des slides + colonne de notes à droite, selon la méthode de Matteo.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as FL from "./files.js";
import { esc, toast, modal } from "./ui.js";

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
        <label>Notes Word / PowerPoint / texte (optionnel)<input type="file" name="notes" accept=".docx,.pptx,.txt,.md" multiple></label>
        <label>Audio du cours (optionnel, transcrit avec Gemini)<input type="file" name="audio" accept="audio/*,video/mp4"></label>
        <label>…ou colle la transcription de l'audio<textarea name="transcript" rows="3" placeholder="Transcription du cours (optionnel)"></textarea></label>
        <label class="row" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="external" style="width:auto"> Présentation externe d'un intervenant (résumé concis)</label>
        <button class="btn primary">✨ Créer mes fiches</button>
        <p class="muted small">Rappel de ta méthode : tes notes <b>vertes</b> = instructions pour l'IA (« explique le graph »…) ; tes notes <b>noires</b> sont recopiées en bleu dans la colonne. Surlignages : <mark class="hl-g">vert</mark> titres, définitions, formules · <mark class="hl-y">jaune</mark> mots clés · <mark class="hl-b">bleu</mark> listes, étapes, catégories · <mark class="hl-r">rouge</mark> à retenir, pièges.</p>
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
        const low = nf.name.toLowerCase();
        if (low.endsWith(".docx")) t = await FL.docxText(await nf.arrayBuffer());
        else if (low.endsWith(".pptx")) t = await FL.pptxText(await nf.arrayBuffer());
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
        ${f.status === "done" ? `<button class="btn" id="word">📘 Word par chapitre</button><button class="btn" id="tosrc">📚 Ajouter aux sources</button>` : ""}
        <button class="btn ghost" id="del">Supprimer</button></div></header>
    ${running || f.status !== "done" ? `<div class="card prog"><div class="row"><span class="spin" style="${running ? "" : "display:none"}"></span><b id="pmsg">${esc(running ? j.msg : f.error ? "Interrompu : " + f.error : "En attente")}</b></div>
      <div class="bar"><i id="pbar" style="width:${(f.slides.length / f.pages) * 100}%"></i></div>
      <p class="muted small">Ça prend environ 1 minute par paquet de ${CHUNK} slides. Tu peux changer de page, le travail continue tant que l'onglet reste ouvert.</p></div>` : ""}
    ${f.status === "done" ? reportHtml(f) : ""}
    <section class="fslides">${f.slides.map((s) => `<article class="fslide"><div class="fs-slide"><canvas data-page="${s.page}"></canvas><span class="fs-n">Slide ${s.page}</span></div><div class="fs-col">${columnHtml(s, f)}</div></article>`).join("")}</section>
    ${f.summary ? `<section class="card fsum"><h2>Final Summary · Easy English · Final Review</h2><div class="fsum-in"><ol>${f.summary.points.map((p) => `<li>${rich(p)}</li>`).join("")}</ol><div class="keyidea"><span>KEY IDEA</span><b>${rich(f.summary.key_idea)}</b></div></div></section>` : ""}`);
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
  $("#word")?.addEventListener("click", () => wordModal(f));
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
  const cnt = (k) => f.slides.reduce((n, s) => n + (s[k]?.length || 0), 0);
  const sk = cnt("sketches");
  const li = (arr) => arr.length ? `<ul>${arr.map((a) => `<li><b>Slide ${a.p}</b> — ${esc(a.x)}</li>`).join("")}</ul>` : `<p class="muted small">Aucune.</p>`;
  const r = f.pdfReport;
  return `<section class="card report"><div class="card-h"><h2>Compte rendu</h2></div>
    <p>✓ <b>${f.slides.length} slides</b> traitées. Tes notes ont été réécrites en bleu sur ${notes.length ? `${notes.length} slide(s) (${notes.join(", ")})` : "aucune slide (pas de notes détectées)"}. ${green.length} instruction(s) verte(s) appliquée(s)${sk ? `, ${sk} croquis / graphique(s) redessiné(s)` : ""}.
      Surlignages : <mark class="hl-g">${cnt("highlights_green")} vert</mark> <mark class="hl-y">${cnt("highlights_yellow")} jaune</mark> <mark class="hl-b">${cnt("highlights_blue")} bleu</mark> <mark class="hl-r">${cnt("highlights_red")} rouge</mark>.${f.hasAudio ? " Partie audio ajoutée là où le prof dit plus que les slides." : ""}</p>
    <div class="rep-grid">
      <div><h3>Approfondi à ta demande (notes vertes)</h3>${li(green)}</div>
      <div><h3>Corrections dans tes notes</h3>${li(corr)}</div>
      <div><h3>Erreurs trouvées sur les slides</h3>${li(errs)}</div>
      <div><h3>À vérifier — reformulé [Reformulated – check]</h3>${li(ref)}</div>
    </div>
    ${r ? `<h3>Dans le PDF</h3><ul class="small">
      <li>Écriture au stylo : ${r.removed ? `${r.removed} annotation(s) retirée(s), tes surlignages conservés.` : "aucune annotation détachable : si tes notes sont « aplaties » dans l'image (export GoodNotes / Notability), elles restent visibles."}</li>
      <li>Définitions placées en haut à gauche de la slide : ${r.defsOnSlide} slide(s) · en haut de la colonne (pas de place) : ${r.defsInCol}.</li>
      ${r.contOnSlide ? `<li>Notes trop longues continuées sur la slide (zone vide) : ${r.contOnSlide} slide(s).</li>` : ""}
      ${r.contPages ? `<li>Notes trop longues sans zone vide assez grande : ${r.contPages} page(s) « continued » ajoutée(s) après la slide.</li>` : ""}
      ${r.sketchOnSlide || r.sketchInCol ? `<li>Croquis redessinés : ${r.sketchOnSlide} à leur place sur la slide, ${r.sketchInCol} dans la colonne.</li>` : ""}
      ${r.notFound ? `<li>Surlignages : ${r.notFound} passage(s) introuvable(s) dans le texte du PDF (slide en image ou texte légèrement différent).</li>` : ""}
      ${r.skippedTitle ? `<li>${r.skippedTitle} passage(s) déjà surligné(s) par toi : pas de vert ajouté par-dessus.</li>` : ""}
    </ul>` : `<p class="muted small">Télécharge le PDF pour voir ce qui a été placé sur les slides.</p>`}</section>`;
}
const hasNotes = (n) => n && (n.title || n.formula || n.bullets.length || n.example || n.key_idea || n.table.rows.length);

// ---------- Colonne (HTML) ----------
const rich = (t) => esc(t).replace(/==([gybr]):(.+?)==/g, '<mark class="hl-$1">$2</mark>').replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
const plain = (t) => String(t || "").replace(/==[gybr]:(.+?)==/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
function tableHtml(headers, rows) {
  if (!rows?.length) return "";
  return `<table class="fs-t">${headers?.length ? `<tr>${headers.map((h) => `<th>${rich(h)}</th>`).join("")}</tr>` : ""}${rows.map((r) => `<tr>${r.map((c) => `<td>${rich(c)}</td>`).join("")}</tr>`).join("")}</table>`;
}
const SKC = { black: "#111111", blue: "#1C4FB8", red: "#B3261E", green: "#1E7A3C", orange: "#B35C00", grey: "#6b7280" };
function sketchSvg(k) {
  return `<figure class="fs-sk"><svg viewBox="0 0 ${k.vw || 200} ${k.vh || 120}" xmlns="http://www.w3.org/2000/svg">${k.paths.map((p) => `<path d="${esc(p.d)}" fill="none" stroke="${SKC[p.color] || "#111"}" stroke-width="${p.width || 1.5}" ${p.dashed ? 'stroke-dasharray="4 3"' : ""} stroke-linecap="round" stroke-linejoin="round"/>`).join("")}${k.labels.map((l) => `<text x="${l.x}" y="${l.y}" font-size="8" fill="${SKC[l.color] || "#111"}">${esc(l.text)}</text>`).join("")}</svg><figcaption>${esc(k.title)}</figcaption></figure>`;
}
function columnHtml(s, f) {
  const n = s.your_notes;
  let h = "";
  if (s.definitions.length) h += `<div class="fs-def">${s.definitions.map((d) => `<p><b>${esc(d.term)}:</b> ${rich(d.definition)}</p>`).join("")}</div>`;
  if (hasNotes(n)) h += `<div class="fs-sec blue"><h4>YOUR NOTES</h4>${n.title ? `<p class="fs-title">${rich(n.title)}</p>` : ""}${n.formula ? `<div class="fs-formula">${esc(plain(n.formula))}</div>` : ""}
    ${n.bullets.length ? `<ul>${n.bullets.map((b) => `<li>${rich(b)}</li>`).join("")}</ul>` : ""}${n.example ? `<p><b>Ex:</b> ${rich(n.example)}</p>` : ""}${tableHtml(n.table.headers, n.table.rows)}${n.key_idea ? `<p><b>Key idea:</b> ${rich(n.key_idea)}</p>` : ""}</div>`;
  if (s.claude_points.length) h += `<div class="fs-sec orange"><h4>CLAUDE</h4><ul>${s.claude_points.map((b) => `<li>${rich(b)}</li>`).join("")}</ul></div>`;
  if (s.study_note) h += `<div class="fs-sec brown"><h4>ADDED STUDY NOTE</h4><p>${rich(s.study_note)}</p></div>`;
  if (s.details.length) h += `<div class="fs-sec black">${s.details.map((d, i) => `<p class="fs-title">${i + 1}. ${rich(d.title)}</p>${d.text ? `<p>${rich(d.text)}</p>` : ""}${d.formula ? `<div class="fs-formula">${esc(plain(d.formula))}</div>` : ""}
    ${d.symbols.length ? `<ul class="fs-sym">${d.symbols.map((x) => `<li>- ${esc(x.symbol)} = ${rich(x.meaning)}</li>`).join("")}</ul>` : ""}${d.example ? `<p><b>Example:</b> ${rich(d.example)}</p>` : ""}
    ${d.key_idea_exam ? `<p><b>Key idea for the exam:</b> ${rich(d.key_idea_exam)}</p>` : ""}${d.common_mistake ? `<p><b>Common mistake:</b> ${rich(d.common_mistake)}</p>` : ""}`).join("")}</div>`;
  if (s.sketches?.length) h += `<div class="fs-sec black">${s.sketches.map(sketchSvg).join("")}</div>`;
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
      ...s.claude_points.map((b) => "- " + b), s.study_note, ...s.details.flatMap((d) => [d.title, d.text, d.formula, ...d.symbols.map((x) => `${x.symbol} = ${x.meaning}`), d.example, d.key_idea_exam]), ...s.audio_added.map((a) => "Prof: " + a)].filter(Boolean).map(plain).join("\n");
  }).join("\n\n") + (f.summary ? `\n\n## Final summary\n${f.summary.points.map((p) => "- " + plain(p)).join("\n")}\nKEY IDEA: ${plain(f.summary.key_idea)}` : "");
}

// ---------- Construction du PDF ----------
const hex = (h) => { const n = parseInt(h.slice(1), 16); return window.PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const clean = (t) => String(t || "").replace(/\p{Extended_Pictographic}|️/gu, "").replace(/\t/g, " ");
const KEEP_ANNOTS = new Set(["/Highlight", "/Underline", "/Squiggly", "/StrikeOut", "/Link", "/Widget"]);
// Code couleur à 4 couleurs de Matteo
const HL = { g: [0.45, 0.85, 0.4], y: [1, 0.9, 0.2], b: [0.5, 0.75, 1], r: [1, 0.55, 0.55] };

// Transforme la fiche d'une slide en blocs à mettre en page
function defBlocks(s) { return s.definitions.map((d) => ({ k: "p", t: `**${d.term}:** ${d.definition}`, c: COL.black, sm: 0.92 })); }
function blocksOf(s, { defs = true, sketches = [] } = {}) {
  const B = [];
  const n = s.your_notes;
  if (defs && s.definitions.length) { B.push(...defBlocks(s)); B.push({ k: "gap" }); }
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
  sketches.forEach((k) => { B.push({ k: "sketch", sk: k }); B.push({ k: "gap", s: 0.5 }); });
  if (s.case_lesson) { B.push({ k: "p", t: `**Lesson for the exam:** ${s.case_lesson}`, c: COL.black }); B.push({ k: "gap" }); }
  if (s.abbreviations.length) { B.push({ k: "table", h: ["Abbr.", "Meaning", "Simple explanation"], r: s.abbreviations.map((a) => [a.abbr, a.meaning, a.simple]), c: COL.black }); B.push({ k: "gap" }); }
  if (s.audio_added.length) { B.push({ k: "label", t: "AUDIO – WHAT THE PROFESSOR ADDED", c: COL.green }); s.audio_added.forEach((b) => B.push({ k: "li", t: b, c: COL.green })); B.push({ k: "gap" }); }
  s.errors_on_slide.forEach((e) => B.push({ k: "p", t: `**Error on the slide:** ${e}`, c: COL.red }));
  while (B.length && B[B.length - 1].k === "gap") B.pop();
  return B;
}

// Texte riche : **gras** et ==g:surligné== (g vert, y jaune, b bleu, r rouge)
function parseRuns(text) {
  const out = [];
  clean(text).split(/(==[gybr]:.+?==)/).forEach((seg) => {
    let hl = null;
    const m = seg.match(/^==([gybr]):(.+)==$/);
    if (m) { hl = m[1]; seg = m[2]; }
    seg.split(/(\*\*[^*]+\*\*)/).forEach((p) => { if (!p) return; const bold = /^\*\*.*\*\*$/.test(p); out.push({ t: (bold ? p.slice(2, -2) : p).replace(/\*\*/g, ""), bold, hl }); });
  });
  return out;
}
// Découpe en lignes qui tiennent dans une largeur
function wrapRuns(text, size, width, F) {
  const words = [];
  for (const r of parseRuns(text)) r.t.split(/(\s+)/).forEach((w) => { if (w) words.push({ t: w, bold: r.bold, hl: r.hl }); });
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
      for (const ch of w.t) { if ((w.bold ? F.B : F.R).widthOfTextAtSize(cur + ch, size) > width && cur) { lines.push([{ ...w, t: cur }]); cur = ""; } cur += ch; }
      line = [{ ...w, t: cur }]; lw = wOf(line[0]); continue;
    }
    line.push(w); lw += ww;
  }
  if (line.length) lines.push(line);
  return lines;
}

// Met en page les blocs : opérations positionnées (y depuis le haut) ; ends[i] = bas du bloc i
function layout(B, size, width, F) {
  const ops = [], ends = []; let y = 0;
  const lh = size * 1.28;
  B.forEach((b, bi) => {
    const push = (o) => ops.push({ ...o, bi });
    if (b.k === "gap") { y += size * (b.s ?? 0.8); }
    else if (b.k === "label") { y += size * 0.2; push({ k: "text", y, x: 0, runs: [{ t: b.t, bold: true }], size: size * 0.9, c: b.c }); y += lh; }
    else if (b.k === "p" || b.k === "li") {
      const ind = b.k === "li" ? size * 0.9 : 0;
      const sz = size * (b.sm || 1);
      wrapRuns(b.t, sz, width - ind, F).forEach((ln, i) => {
        if (b.k === "li" && i === 0) push({ k: "text", y, x: 0, runs: [{ t: "•" }], size: sz, c: b.c });
        push({ k: "text", y, x: ind, runs: ln, size: sz, c: b.c }); y += sz * 1.28;
      });
    } else if (b.k === "formula") {
      const lines = wrapRuns(b.t.replace(/==[gybr]:(.+?)==/g, "$1"), size, width - size * 1.2, F);
      const hgt = lines.length * lh + size * 0.6;
      push({ k: "box", y, h: hgt, w: width });
      lines.forEach((ln, i) => push({ k: "text", y: y + size * 0.3 + i * lh, x: size * 0.6, runs: ln.map((r) => ({ ...r, bold: true })), size, c: COL.blue }));
      y += hgt + size * 0.4;
    } else if (b.k === "table") {
      const cols = Math.max(b.h?.length || 0, ...b.r.map((r) => r.length));
      const ts = size * 0.92, cw = width / cols, pad = ts * 0.35;
      const rows = (b.h?.length ? [b.h.map((t) => `**${t}**`)] : []).concat(b.r);
      for (const r of rows) {
        const cells = Array.from({ length: cols }, (_, i) => wrapRuns(r[i] || "", ts, cw - pad * 2, F));
        const hgt = Math.max(...cells.map((c) => c.length)) * ts * 1.25 + pad * 2;
        push({ k: "cell", y, h: hgt, w: width, cols });
        cells.forEach((c, i) => c.forEach((ln, j) => push({ k: "text", y: y + pad + j * ts * 1.25, x: i * cw + pad, runs: ln, size: ts, c: b.c })));
        y += hgt;
      }
      y += size * 0.4;
    } else if (b.k === "sketch") {
      const k = b.sk, vw = k.vw || 200, vh = k.vh || 120, w2 = Math.min(width, size * 26), h2 = w2 * (vh / vw);
      push({ k: "sketch", y, w: w2, h: h2, sk: k });
      y += h2 + size * 0.2;
      wrapRuns(`**${k.title}**`, size * 0.85, width, F).forEach((ln) => { push({ k: "text", y, x: 0, runs: ln, size: size * 0.85, c: COL.grey }); y += size * 1.1; });
    }
    ends[bi] = y;
  });
  return { ops, h: y, ends };
}

function drawSketch(page, k, x, yTop, w, h) {
  const vw = k.vw || 200, vh = k.vh || 120, sc = Math.min(w / vw, h / vh);
  for (const p of k.paths) {
    try { page.drawSvgPath(p.d, { x, y: yTop, scale: sc, borderColor: hex(SKC[p.color] || "#111111"), borderWidth: (p.width || 1.5) * 0.9, borderDashArray: p.dashed ? [4, 3] : undefined, borderLineCap: 1 }); } catch (e) { console.warn("chemin de croquis ignoré", e); }
  }
  for (const l of k.labels) {
    page.drawText(clean(l.text), { x: x + l.x * sc, y: yTop - l.y * sc, size: Math.max(4.5, 8 * sc), font: page.__F.R, color: hex(SKC[l.color] || "#111111") });
  }
}
function drawOps(page, ops, x0, top, F) {
  const { rgb } = window.PDFLib;
  page.__F = F;
  for (const o of ops) {
    if (o.k === "box") page.drawRectangle({ x: x0, y: top - o.y - o.h, width: o.w, height: o.h, color: hex(COL.box), borderColor: hex(COL.blue), borderWidth: 0.4 });
    else if (o.k === "cell") {
      page.drawRectangle({ x: x0, y: top - o.y - o.h, width: o.w, height: o.h, borderColor: rgb(0.7, 0.72, 0.76), borderWidth: 0.4 });
      for (let i = 1; i < o.cols; i++) page.drawLine({ start: { x: x0 + (o.w / o.cols) * i, y: top - o.y }, end: { x: x0 + (o.w / o.cols) * i, y: top - o.y - o.h }, thickness: 0.4, color: rgb(0.7, 0.72, 0.76) });
    } else if (o.k === "sketch") {
      page.drawRectangle({ x: x0, y: top - o.y - o.h, width: o.w, height: o.h, color: rgb(1, 1, 1), borderColor: rgb(0.85, 0.86, 0.88), borderWidth: 0.4 });
      drawSketch(page, o.sk, x0, top - o.y, o.w, o.h);
    } else if (o.k === "text") {
      let x = x0 + o.x;
      const y = top - o.y - o.size; // ligne de base approx.
      for (const r of o.runs) {
        const font = r.bold ? F.B : F.R;
        const wd = font.widthOfTextAtSize(r.t, o.size);
        if (r.hl) page.drawRectangle({ x: x - 0.3, y: y - o.size * 0.22, width: wd + 0.6, height: o.size * 1.12, color: rgb(...HL[r.hl]), opacity: 0.5 });
        if (r.t.trim()) page.drawText(r.t, { x, y, size: o.size, font, color: hex(o.c) });
        x += wd;
      }
    }
  }
}

// Carte des zones occupées de la slide (rendu basse résolution) pour trouver de la place vide
async function occupancy(jspage, lib) {
  const vp0 = jspage.getViewport({ scale: 1 });
  const W = 120, sc = W / vp0.width, vp = jspage.getViewport({ scale: sc });
  const cv = document.createElement("canvas"); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
  await jspage.render({ canvasContext: ctx, viewport: vp, annotationMode: lib.AnnotationMode.DISABLE }).promise;
  const { data } = ctx.getImageData(0, 0, cv.width, cv.height);
  // couleur de fond = la plus fréquente
  const hist = new Map();
  for (let i = 0; i < data.length; i += 4) { const k = (data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4); hist.set(k, (hist.get(k) || 0) + 1); }
  const bg = [...hist.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const br = ((bg >> 8) & 15) * 16 + 8, bgc = ((bg >> 4) & 15) * 16 + 8, bb = (bg & 15) * 16 + 8;
  const C = cv.width, R = cv.height, occ = new Uint8Array(R * C);
  for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
    const i = (y * C + x) * 4;
    occ[y * C + x] = Math.abs(data[i] - br) + Math.abs(data[i + 1] - bgc) + Math.abs(data[i + 2] - bb) > 60 ? 1 : 0;
  }
  // épaissit d'une cellule (marge autour du contenu)
  const dil = new Uint8Array(R * C);
  for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) if (occ[y * C + x]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < R && xx >= 0 && xx < C) dil[yy * C + xx] = 1; }
  const pre = new Int32Array((R + 1) * (C + 1));
  for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) pre[(y + 1) * (C + 1) + x + 1] = dil[y * C + x] + pre[y * (C + 1) + x + 1] + pre[(y + 1) * (C + 1) + x] - pre[y * (C + 1) + x];
  const cell = vp0.width / C; // en points PDF
  return {
    C, R, cell, bgLight: br + bgc + bb > 600,
    // zone libre ? (en points, origine en haut à gauche)
    free(x, y, w, h) {
      const x0 = Math.max(0, Math.floor(x / cell)), y0 = Math.max(0, Math.floor(y / cell)), x1 = Math.min(C, Math.ceil((x + w) / cell)), y1 = Math.min(R, Math.ceil((y + h) / cell));
      if (x1 <= x0 || y1 <= y0) return false;
      return pre[y1 * (C + 1) + x1] - pre[y0 * (C + 1) + x1] - pre[y1 * (C + 1) + x0] + pre[y0 * (C + 1) + x0] === 0;
    },
    // plus grand rectangle vide (algorithme de l'histogramme)
    largest() {
      const hgt = new Int32Array(C); let best = { a: 0 };
      for (let y = 0; y < R; y++) {
        for (let x = 0; x < C; x++) hgt[x] = dil[y * C + x] ? 0 : hgt[x] + 1;
        const stack = [];
        for (let x = 0; x <= C; x++) {
          const hh = x === C ? 0 : hgt[x];
          let start = x;
          while (stack.length && stack[stack.length - 1][1] >= hh) {
            const [sx, sh] = stack.pop();
            const a = sh * (x - sx);
            if (a > best.a) best = { a, x: sx, y: y - sh + 1, w: x - sx, h: sh };
            start = sx;
          }
          stack.push([start, hh]);
        }
      }
      return best.a ? { x: best.x * cell, y: best.y * cell, w: best.w * cell, h: best.h * cell } : null;
    },
  };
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
  const report = { removed: 0, notFound: 0, defsOnSlide: 0, defsInCol: 0, contOnSlide: 0, contPages: 0, sketchOnSlide: 0, sketchInCol: 0, skippedTitle: 0 };
  const bySlide = new Map(f.slides.map((s) => [s.page, s]));
  let lastW = 0, lastH = 0;

  for (let i = 0; i < src.getPageCount(); i++) {
    const s = bySlide.get(i + 1);
    const [pg] = await out.copyPages(src, [i]);
    out.addPage(pg);
    const mb = pg.getMediaBox();
    const w = mb.width, h = mb.height, cw = w * 0.6;
    lastW = w + cw; lastH = h;
    const X = (x) => mb.x + x, Y = (yTop) => mb.y + h - yTop; // conversions (origine en haut à gauche → PDF)
    // 1) retirer l'écriture au stylo (annotations), garder ses surlignages
    const theirHl = [];
    const annots = pg.node.Annots();
    if (annots) {
      const keep = [];
      for (let k = 0; k < annots.size(); k++) {
        const ref = annots.get(k), d = out.context.lookup(ref);
        const sub = d?.get?.(PDFName.of("Subtype"))?.toString();
        if (KEEP_ANNOTS.has(sub)) {
          keep.push(ref);
          if (sub === "/Highlight") { const r = d.get(PDFName.of("Rect"))?.asArray?.().map((n) => n.asNumber?.() ?? +n.toString()); if (r?.length === 4) theirHl.push(r); }
        } else if (sub !== "/Popup") report.removed++;
      }
      pg.node.set(PDFName.of("Annots"), out.context.obj(keep));
    }
    // 2) agrandir la page pour la colonne
    for (const set of ["setMediaBox", "setCropBox", "setTrimBox", "setBleedBox", "setArtBox"]) pg[set](mb.x, mb.y, w + cw, h);
    if (!s) continue;
    const jsp = await jsdoc.getPage(i + 1);
    const occ = await occupancy(jsp, lib).catch(() => null);
    // 3) surlignages 4 couleurs sur la slide (texte trouvé via pdf.js)
    const tc = await jsp.getTextContent();
    const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => ({ ...it, n: norm(it.str) }));
    const overlapsTheirs = (x, y, wd, ht) => theirHl.some(([a, b, c, d]) => Math.min(c, x + wd) - Math.max(a, x) > wd * 0.5 && Math.min(d, y + ht) - Math.max(b, y) > ht * 0.3);
    const hl = (phrases, key) => (phrases || []).forEach((ph) => {
      const p = norm(ph); if (p.length < 2) return;
      let hit = false;
      for (const it of items) {
        const [, b, , d, e, yy] = it.transform;
        const fh = Math.hypot(b, d) || it.height || 10;
        let x = e, wd = it.width;
        const idx = it.n.indexOf(p);
        if (idx >= 0) { const full = mw(it.n); x = e + (mw(it.n.slice(0, idx)) / full) * it.width; wd = (mw(p) / full) * it.width; }
        else if (!(it.n.length >= 4 && p.includes(it.n))) continue;
        hit = true;
        if (overlapsTheirs(x, yy - fh * 0.22, wd, fh * 1.12)) { if (key === "g") report.skippedTitle++; continue; }
        pg.drawRectangle({ x: x - 1, y: yy - fh * 0.22, width: wd + 2, height: fh * 1.12, color: rgb(...HL[key]), opacity: 0.38, blendMode: BlendMode.Multiply });
      }
      if (!hit) report.notFound++;
    });
    hl(s.highlights_green, "g"); hl(s.highlights_yellow, "y"); hl(s.highlights_blue, "b"); hl(s.highlights_red, "r");

    const base = Math.min(10, Math.max(6.5, h / 52)), floor = base * 0.82;
    const m = w * 0.025;
    // 4) croquis à la main redessinés à leur place (si la zone ne contient pas de texte imprimé)
    const colSketches = [];
    for (const k of s.sketches || []) {
      const wh = k.where || {};
      const bx = wh.x * w, by = wh.y * h, bw = wh.w * w, bh = wh.h * h;
      const textInside = items.some((it) => { const px = it.transform[4] - mb.x, py = h - (it.transform[5] - mb.y); return px > bx && px < bx + bw && py > by && py < by + bh; });
      if (bw > w * 0.08 && bh > h * 0.08 && !textInside) {
        pg.drawRectangle({ x: X(bx), y: Y(by + bh), width: bw, height: bh, color: rgb(1, 1, 1) });
        drawSketch(Object.assign(pg, { __F: F }), k, X(bx) + 2, Y(by) - 2, bw - 4, bh - 4);
        pg.drawText(clean(k.title), { x: X(bx) + 3, y: Y(by + bh) + 3, size: Math.max(5, base * 0.75), font: F.R, color: hex(COL.grey) });
        report.sketchOnSlide++;
      } else { colSketches.push(k); report.sketchInCol++; }
    }
    // 5) définitions : en haut à gauche de la slide s'il y a la place, sinon en haut de la colonne
    let defsOnSlide = false;
    if (s.definitions.length && occ) {
      const dsz = base * 0.85;
      for (const frac of [0.42, 0.34, 0.5]) {
        const dw = w * frac, L = layout(defBlocks(s), dsz, dw - 8, F);
        const dh = L.h + 8;
        if (dh < h * 0.4 && occ.free(m, m, dw, dh)) {
          pg.drawRectangle({ x: X(m), y: Y(m + dh), width: dw, height: dh, color: rgb(1, 1, 1), opacity: occ.bgLight ? 0 : 0.92 });
          drawOps(pg, L.ops, X(m) + 4, Y(m) - 4, F);
          defsOnSlide = true; report.defsOnSlide++; break;
        }
      }
    }
    if (s.definitions.length && !defsOnSlide) report.defsInCol++;
    // 6) colonne
    pg.drawRectangle({ x: mb.x + w, y: mb.y, width: cw, height: h, color: hex(COL.bg) });
    pg.drawLine({ start: { x: mb.x + w, y: mb.y }, end: { x: mb.x + w, y: mb.y + h }, thickness: 0.6, color: rgb(0.82, 0.83, 0.86) });
    const pad = Math.max(8, h * 0.03), colW = cw - pad * 2, avail = h - pad * 2;
    const B = blocksOf(s, { defs: !defsOnSlide, sketches: colSketches });
    let size = base, L = layout(B, size, colW, F);
    while (L.h > avail && size > floor) { size -= 0.25; L = layout(B, size, colW, F); }
    if (L.h <= avail) { drawOps(pg, L.ops, mb.x + w + pad, mb.y + h - pad, F); continue; }
    // trop long : on garde les blocs qui tiennent, la suite va sur la slide (zone vide) ou sur une page « continued »
    const room = avail - size * 1.8;
    let nFit = 0; while (nFit < B.length && L.ends[nFit] <= room) nFit++;
    if (nFit === 0) nFit = 1;
    drawOps(pg, L.ops.filter((o) => o.bi < nFit && o.y + (o.h || o.size * 1.3) <= avail), mb.x + w + pad, mb.y + h - pad, F);
    const rest = B.slice(nFit).filter((b, k, a) => !(k === 0 && b.k === "gap"));
    let placed = false;
    const z0 = occ?.largest(), zone = z0 && { x: Math.max(z0.x, m), y: z0.y + 2, w: Math.min(z0.x + z0.w, w - m) - Math.max(z0.x, m), h: Math.min(z0.y + z0.h, h - m) - z0.y - 2 };
    if (zone && zone.w > w * 0.25 && zone.h > h * 0.15) {
      const zp = 4, zw = zone.w - zp * 2;
      let zs = size, ZL = layout(rest, zs, zw, F);
      while (ZL.h > zone.h - zp * 2 && zs > base * 0.7) { zs -= 0.25; ZL = layout(rest, zs, zw, F); }
      if (ZL.h <= zone.h - zp * 2) {
        pg.drawText("(continued on the slide ←)", { x: mb.x + w + pad, y: mb.y + pad, size: size * 0.9, font: F.B, color: hex(COL.grey) });
        pg.drawRectangle({ x: X(zone.x), y: Y(zone.y + ZL.h + zp * 2), width: zone.w, height: ZL.h + zp * 2, color: hex(COL.bg), opacity: 0.85, borderColor: rgb(0.8, 0.81, 0.84), borderWidth: 0.4 });
        drawOps(pg, ZL.ops, X(zone.x) + zp, Y(zone.y) - zp, F);
        placed = true; report.contOnSlide++;
      }
    }
    if (placed) continue;
    pg.drawText("(continued on the next page →)", { x: mb.x + w + pad, y: mb.y + pad, size: size * 0.9, font: F.B, color: hex(COL.grey) });
    const emb = await out.embedPage(src.getPage(i));
    const x0 = w * 0.5 + pad, wide = (w + cw) - x0 - pad;
    const RL = layout(rest, size, wide, F);
    let ops = RL.ops, part = 2;
    while (ops.length && part < 8) {
      const cp = out.addPage([w + cw, h]);
      report.contPages++;
      cp.drawPage(emb, { x: 0, y: h * 0.5, width: w * 0.5, height: h * 0.5 });
      cp.drawText(`Slide ${i + 1} — notes (continued, part ${part})`, { x: pad, y: h * 0.5 - size * 2, size, font: F.B, color: hex(COL.grey) });
      cp.drawRectangle({ x: x0 - pad, y: 0, width: w + cw - x0 + pad, height: h, color: hex(COL.bg) });
      const off = ops[0].y;
      const here = ops.filter((o) => o.y - off + (o.h || o.size * 1.3) <= avail);
      drawOps(cp, here.map((o) => ({ ...o, y: o.y - off })), x0, h - pad, F);
      ops = ops.filter((o) => !here.includes(o));
      part++;
    }
  }
  // 7) dernière page : Final Summary
  if (f.summary) {
    const W = lastW || 1200, H = lastH || 405;
    const pg = out.addPage([W, H]);
    const pad = H * 0.06, size = Math.max(8, H / 30);
    pg.drawText("Final Summary · Easy English · Final Review", { x: pad, y: H - pad - size * 1.6, size: size * 1.6, font: F.B, color: hex(COL.black) });
    const leftW = W * 0.6 - pad * 1.5;
    const B = f.summary.points.map((p, i) => ({ k: "p", t: `**${i + 1}.** ${p}`, c: COL.black }));
    let sz = size, L = layout(B, sz, leftW, F);
    while (L.h > H - pad * 3.5 && sz > 5.5) { sz -= 0.3; L = layout(B, sz, leftW, F); }
    drawOps(pg, L.ops, pad, H - pad * 2.6, F);
    const bx = W * 0.6, bw = W * 0.4 - pad;
    pg.drawRectangle({ x: bx, y: pad, width: bw, height: H - pad * 3.4, color: hex(COL.box), borderColor: hex(COL.blue), borderWidth: 0.8 });
    pg.drawText("KEY IDEA", { x: bx + pad * 0.6, y: H - pad * 2.6 - size, size: size * 1.1, font: F.B, color: hex(COL.blue) });
    const K = layout([{ k: "p", t: `**${f.summary.key_idea}**`, c: COL.black }], size * 1.25, bw - pad * 1.2, F);
    drawOps(pg, K.ops, bx + pad * 0.6, H - pad * 2.6 - size * 2.4, F);
  }
  return { bytes: await out.save(), report };
}
// largeur relative d'un texte (pour placer un surlignage sur une partie de ligne)
let mctx;
const mw = (t) => { mctx ||= Object.assign(document.createElement("canvas").getContext("2d"), { font: "20px Helvetica, Arial, sans-serif" }); return mctx.measureText(t).width || 1; };
const norm = (t) => String(t).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/==[gybr]:|==|\*\*/g, "").replace(/\s+/g, " ").trim();

// ---------- Word par chapitre ----------
async function wordModal(f) {
  const key = st().settings.apiKey;
  const close = modal(`<h2>📘 Word par chapitre</h2><div id="wbody"><p><span class="spin"></span> ${f.chapters ? "" : "L'IA découpe le cours en chapitres…"}</p></div>`);
  const body = document.querySelector("#wbody");
  try {
    if (!f.chapters) {
      if (!key) throw new Error("Ajoute ta clé API Claude dans Réglages.");
      const r = await AI.ficheChapters(key, { courseName: S.course(f.courseId)?.name || "", slides: f.slides.map((s) => ({ page: s.page, title: s.slide_title, points: s.claude_points.map(plain) })) });
      f.chapters = r.chapters; await S.putFiche(f);
    }
    body.innerHTML = `<p class="muted">Un Word par chapitre qui explique tout le cours : introduction, chaque slide avec tes notes et les explications (mêmes couleurs que le PDF), points clés et conseils pour l'examen.</p>
      <ul class="gen">${f.chapters.map((c, i) => `<li><span>${esc(c.title)} <small class="muted">slides ${c.from}–${c.to}</small></span><button class="btn sm" data-w="${i}">⬇️ Word</button></li>`).join("")}</ul>
      <button class="btn primary" id="wall">⬇️ Tous les chapitres</button>`;
    body.addEventListener("click", async (e) => {
      const i = e.target.closest("[data-w]")?.dataset.w;
      if (i !== undefined) await chapterDocx(f, f.chapters[+i], +i);
    });
    document.querySelector("#wall").onclick = async () => { for (let i = 0; i < f.chapters.length; i++) await chapterDocx(f, f.chapters[i], i); };
  } catch (e) { body.innerHTML = `<p class="banner soft">${esc(e.message)}</p>`; }
  return close;
}
async function chapterDocx(f, ch, idx) {
  await loadScript("docx.iife.js");
  const D = window.docx;
  const col = (h) => h.replace("#", "");
  const runs = (text, color, extra = {}) => parseRuns(text).map((r) => new D.TextRun({ text: r.t, bold: r.bold || extra.bold, color: col(color), highlight: r.hl ? { g: "green", y: "yellow", b: "cyan", r: "red" }[r.hl] : undefined, size: extra.size }));
  const P = (text, color = COL.black, o = {}) => new D.Paragraph({ children: runs(text, color, o), bullet: o.bullet ? { level: 0 } : undefined, spacing: { after: 80 } });
  const H = (text, level, color = COL.black) => new D.Paragraph({ heading: level, children: [new D.TextRun({ text: plain(text), color: col(color), bold: true })], spacing: { before: 200, after: 80 } });
  const label = (t, color) => new D.Paragraph({ children: [new D.TextRun({ text: t, bold: true, color: col(color), size: 18 })], spacing: { before: 120, after: 40 } });
  const table = (headers, rows, color) => new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: [...(headers?.length ? [headers] : []), ...rows].map((r, ri) => new D.TableRow({ children: r.map((c) => new D.TableCell({ shading: ri === 0 && headers?.length ? { fill: "E9EBEF" } : undefined, children: [new D.Paragraph({ children: runs(c, color, { bold: ri === 0 && headers?.length }) })] })) })) });
  const kids = [
    new D.Paragraph({ heading: D.HeadingLevel.TITLE, children: [new D.TextRun({ text: `${ch.title}` })] }),
    P(`${S.course(f.courseId)?.name || ""} · ${f.title} · slides ${ch.from}–${ch.to}`, COL.grey),
    H("Overview", D.HeadingLevel.HEADING_1), P(ch.overview),
  ];
  for (const s of f.slides.filter((x) => x.page >= ch.from && x.page <= ch.to)) {
    const n = s.your_notes;
    kids.push(H(`Slide ${s.page} — ${s.slide_title}`, D.HeadingLevel.HEADING_2));
    s.definitions.forEach((d) => kids.push(P(`**${d.term}:** ${d.definition}`)));
    if (hasNotes(n)) {
      kids.push(label("YOUR NOTES", COL.blue));
      if (n.title) kids.push(P(`**${n.title}**`, COL.blue));
      if (n.formula) kids.push(P(`**${plain(n.formula)}**`, COL.blue));
      n.bullets.forEach((b) => kids.push(P(b, COL.blue, { bullet: true })));
      if (n.example) kids.push(P(`**Ex:** ${n.example}`, COL.blue));
      if (n.table.rows.length) kids.push(table(n.table.headers, n.table.rows, COL.blue));
      if (n.key_idea) kids.push(P(`**Key idea:** ${n.key_idea}`, COL.blue));
    }
    if (s.claude_points.length) { kids.push(label("CLAUDE", COL.orange)); s.claude_points.forEach((b) => kids.push(P(b, COL.orange, { bullet: true }))); }
    if (s.study_note) { kids.push(label("ADDED STUDY NOTE", COL.brown)); kids.push(P(s.study_note, COL.grey)); }
    s.details.forEach((d, i) => {
      kids.push(P(`**${i + 1}. ${d.title}**`));
      if (d.text) kids.push(P(d.text));
      if (d.formula) kids.push(P(`**${plain(d.formula)}**`, COL.blue));
      d.symbols.forEach((x) => kids.push(P(`- **${x.symbol}** = ${x.meaning}`)));
      if (d.example) kids.push(P(`**Example:** ${d.example}`));
      if (d.key_idea_exam) kids.push(P(`**Key idea for the exam:** ${d.key_idea_exam}`));
      if (d.common_mistake) kids.push(P(`**Common mistake:** ${d.common_mistake}`));
    });
    if (s.case_lesson) kids.push(P(`**Lesson for the exam:** ${s.case_lesson}`));
    if (s.abbreviations.length) kids.push(table(["Abbr.", "Meaning", "Simple explanation"], s.abbreviations.map((a) => [a.abbr, a.meaning, a.simple]), COL.black));
    if (s.audio_added.length) { kids.push(label("AUDIO – WHAT THE PROFESSOR ADDED", COL.green)); s.audio_added.forEach((b) => kids.push(P(b, COL.green, { bullet: true }))); }
    s.errors_on_slide.forEach((e) => kids.push(P(`**Error on the slide:** ${e}`, COL.red)));
  }
  kids.push(H("Key points of the chapter", D.HeadingLevel.HEADING_1));
  ch.key_points.forEach((p) => kids.push(P(p, COL.black, { bullet: true })));
  if (ch.exam_tips.length) { kids.push(H("For the exam", D.HeadingLevel.HEADING_1)); ch.exam_tips.forEach((p) => kids.push(P(p, COL.red, { bullet: true }))); }
  const doc = new D.Document({ styles: { default: { document: { run: { font: "Calibri", size: 21 } } } }, sections: [{ children: kids }] });
  const blob = await D.Packer.toBlob(doc);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${f.title} – ch${idx + 1} ${plain(ch.title).replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60)}.docx`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
