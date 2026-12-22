// Page QCM (façon NotebookLM) : générer, jouer, corriger, refaire ses erreurs.
import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as F from "./files.js";
import { esc, toast, shuffle } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let api; // { render, route, go, activeSources, ask }
export const setApi = (a) => { api = a; };
let job = null; // message pendant la génération
let session = null; // partie en cours { qcmId, order, i, answers, mode, hints, startedAt }

const list = () => (st().qcms ||= []);
const byId = (id) => list().find((q) => q.id === id);

export function viewQCM(a, id) {
  if (a === "play" && byId(id)) return play(byId(id));
  if (a === "result" && byId(id)) return result(byId(id));
  return home();
}

async function home() {
  if (!st().courses.length) {
    api.render(`<header class="page-h"><div><p class="eyebrow">QCM</p><h1>Entraîne-toi comme à l'examen</h1></div></header>
      <div class="card"><p>Ajoute d'abord tes cours : <a class="btn sm primary" href="#/setup">🎓 Mes cours</a></p></div>`);
    return;
  }
  const cid = localStorage.getItem("qcm-course") || st().courses[0].id;
  const c = S.course(cid) || st().courses[0];
  const sources = await api.activeSources(c.id);
  const mine = list().slice().sort((x, y) => y.createdAt - x.createdAt);
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">QCM</p><h1>Entraîne-toi comme à l'examen</h1>
      <p class="muted">Questions générées <b>uniquement à partir de tes sources</b>, avec un indice, la justification de chaque réponse et le passage exact du cours.</p></div></header>
    <section class="two">
      <form class="card form" id="qf">
        <div class="card-h"><h2>Nouveau QCM</h2></div>
        ${job ? `<div class="row"><span class="spin"></span><b>${esc(job)}</b></div><p class="muted small">Tu peux changer de page, le QCM s'ouvrira dans la liste.</p>` : `
        <label>Cours<select name="course" id="qc">${st().courses.map((x) => `<option value="${x.id}" ${x.id === c.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <fieldset class="srcpick"><legend>Sources utilisées</legend>
          ${sources.map((s, i) => `<label><input type="checkbox" name="src" value="${i}" checked> ${esc(s.name)}</label>`).join("") || `<p class="muted small">Aucune source dans ce cours. Ajoute un fichier ci-dessous ou dans <a href="#/course/${c.id}/sources">Sources</a>.</p>`}
          <label class="drop sm" id="qd"><input type="file" id="qx" multiple accept="${F.ACCEPT}" hidden><b>+ Ajouter un fichier</b><span id="qxn">PDF, Word, PowerPoint… (gardé dans les sources du cours)</span></label>
        </fieldset>
        <div class="row">
          <label>Questions<select name="count">${[5, 10, 15, 20, 30].map((n) => `<option ${n === 10 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
          <label>Difficulté<select name="diff"><option value="mixte">Mixte</option><option value="facile">Facile</option><option value="moyenne">Moyenne</option><option value="difficile (niveau examen exigeant)">Difficile</option></select></label>
          <label>Type<select name="kinds"><option value="qcm">QCM (4 choix)</option><option value="mix">QCM + Vrai/Faux</option><option value="vf">Vrai / Faux</option></select></label>
        </div>
        <label>Sujet précis (optionnel)<input name="focus" list="chaps" placeholder="Ex. chapitre 3, IS-LM, les 4P…"><datalist id="chaps">${c.chapters.map((ch) => `<option value="${esc(ch.title)}">`).join("")}</datalist></label>
        <label>Mode<select name="mode"><option value="train">Entraînement : correction après chaque question</option><option value="exam">Examen : chrono, correction à la fin</option></select></label>
        <button class="btn primary">✨ Générer le QCM</button>`}
      </form>
      <div class="card"><div class="card-h"><h2>Mes QCM</h2></div>
        <ul class="qlist">${mine.map((q) => { const co = S.course(q.courseId); const last = q.runs?.[q.runs.length - 1];
          return `<li><i class="dot" style="background:${co?.color}"></i><a href="#/qcm/play/${q.id}"><b>${esc(q.title)}</b><small>${esc(co?.short || "")} · ${q.questions.length} questions · ${new Date(q.createdAt).toLocaleDateString("fr-BE", { day: "numeric", month: "short" })}</small></a>
            <span class="qscore ${last ? (last.score / last.total >= 0.8 ? "good" : last.score / last.total >= 0.5 ? "mid" : "bad") : ""}">${last ? `${last.score}/${last.total}` : "—"}</span>
            ${last ? `<a class="btn sm" href="#/qcm/result/${q.id}">Bilan</a>` : ""}<button class="icon" data-del="${q.id}" title="Supprimer">×</button></li>`; }).join("") || `<li class="muted">Aucun QCM pour l'instant.</li>`}</ul></div>
    </section>`);
  el.addEventListener("click", (e) => {
    const d = e.target.closest("[data-del]")?.dataset.del;
    if (d && confirm("Supprimer ce QCM ?")) { S.update((s) => { s.qcms = s.qcms.filter((q) => q.id !== d); }); api.route(); }
  });
  if (job) return;
  $("#qc").onchange = (e) => { localStorage.setItem("qcm-course", e.target.value); api.route(); };
  let extra = [];
  $("#qx").onchange = (e) => { extra = [...e.target.files]; $("#qxn").textContent = extra.map((f) => f.name).join(", "); };
  $("#qf").onsubmit = async (e) => {
    e.preventDefault();
    if (!S.aiKey()) return toast("Ajoute ta clé IA gratuite (Gemini) dans Réglages.", "err");
    const f = new FormData(e.target);
    const chosen = f.getAll("src").map((i) => sources[+i]);
    try {
      for (const file of extra) { const s0 = await F.toSource(file, c.id); await S.putSource(s0); chosen.push(s0); }
    } catch (err) { return toast(err.message, "err"); }
    if (!chosen.length) return toast("Choisis au moins une source ou ajoute un fichier.", "err");
    generate(c, chosen, { count: +f.get("count"), difficulty: f.get("diff"), kinds: f.get("kinds"), focus: f.get("focus").trim() }, f.get("mode"));
  };
}

async function generate(c, sources, opts, mode) {
  job = `Création de ${opts.count} questions sur ${c.short}… (≈ 1 min)`;
  api.route();
  try {
    const r = await AI.genQCM(S.aiKey(), c, sources, opts);
    const qs = r.questions.filter((q) => q.choices.length >= 2 && q.answer >= 0 && q.answer < q.choices.length);
    if (!qs.length) throw new Error("Aucune question valide générée, réessaie.");
    const q = { id: S.uid(), courseId: c.id, title: r.title || "QCM " + c.short, createdAt: Date.now(), opts, mode, questions: qs, runs: [] };
    S.update((s) => { (s.qcms ||= []).push(q); });
    job = null;
    toast(`QCM prêt : ${qs.length} questions ✓`, "ok");
    if (location.hash.startsWith("#/qcm")) start(q, mode);
    else api.route();
  } catch (err) { job = null; toast(err.message, "err"); if (location.hash.startsWith("#/qcm")) api.route(); }
}

function start(q, mode = q.mode || "train", only = null) {
  const order = only || q.questions.map((_, i) => i);
  session = { qcmId: q.id, order, i: 0, answers: {}, hints: {}, mode, startedAt: Date.now(), shuffle: Object.fromEntries(order.map((k) => [k, shuffle(q.questions[k].choices.map((_, j) => j))])) };
  api.go(`#/qcm/play/${q.id}`);
}

let tick = null;
function play(q) {
  if (!session || session.qcmId !== q.id) { session = null; start(q); return; }
  clearInterval(tick);
  const s = session, total = s.order.length;
  if (s.i >= total) return finish(q);
  const k = s.order[s.i], Q = q.questions[k], perm = s.shuffle[k], given = s.answers[k];
  const answered = given !== undefined && s.mode === "train";
  const co = S.course(q.courseId);
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow"><a href="#/qcm">QCM</a> · ${esc(co?.name || "")}</p><h1>${esc(q.title)}</h1></div>
      <div class="row">${s.mode === "exam" ? `<span class="chip" id="chrono">⏱ 0:00</span>` : ""}<button class="btn ghost" id="quit">Quitter</button></div></header>
    <div class="qprog"><i style="width:${(s.i / total) * 100}%"></i></div>
    <section class="card q-card">
      <p class="eyebrow">Question ${s.i + 1} / ${total}${Q.chapter ? " · " + esc(Q.chapter) : ""}</p>
      <h2>${esc(Q.question)}</h2>
      <div class="choices">${perm.map((j, n) => {
        const cls = answered ? (j === Q.answer ? "right" : j === given ? "wrong" : "") : given === j ? "picked" : "";
        return `<button class="choice ${cls}" data-j="${j}" ${answered ? "disabled" : ""}><span class="ck">${"ABCD"[n] || n + 1}</span><span>${esc(Q.choices[j].text)}${answered && (j === Q.answer || j === given) ? `<small class="why">${esc(Q.choices[j].why)}</small>` : ""}</span></button>`;
      }).join("")}</div>
      ${!answered && s.hints[k] ? `<div class="hint">💡 ${esc(Q.hint)}</div>` : ""}
      ${answered ? `<div class="expl ${given === Q.answer ? "ok" : "ko"}"><p><b>${given === Q.answer ? "✓ Correct" : "✗ Raté"}</b> — ${esc(Q.explanation)}</p>
        ${Q.quote ? `<blockquote>« ${esc(Q.quote)} »<cite>${esc(Q.source)}</cite></blockquote>` : ""}</div>` : ""}
      <div class="row qnav">
        ${!answered && s.mode === "train" && !s.hints[k] ? `<button class="btn" id="hint">💡 Indice</button>` : ""}
        ${s.i > 0 && s.mode === "exam" ? `<button class="btn" id="prev">← Précédente</button>` : ""}
        <span class="grow"></span>
        ${answered ? `<button class="btn" id="more">💬 M'expliquer davantage</button>` : ""}
        ${answered || (s.mode === "exam" && given !== undefined) ? `<button class="btn primary" id="next">${s.i + 1 < total ? "Suivante →" : "Voir le résultat"}</button>` : ""}
        ${s.mode === "exam" && given === undefined ? `<button class="btn ghost" id="skip">Passer</button>` : ""}
      </div>
    </section>
    <p class="muted small center">Raccourcis : touches 1–4 pour répondre · Entrée pour continuer</p>`);
  const choose = (j) => { if (answered) return; s.answers[k] = j; if (s.mode === "exam") { s.i++; } api.route(); };
  $$(".choice", el).forEach((b) => (b.onclick = () => choose(+b.dataset.j)));
  $("#hint")?.addEventListener("click", () => { s.hints[k] = true; api.route(); });
  $("#next")?.addEventListener("click", () => { s.i++; api.route(); });
  $("#skip")?.addEventListener("click", () => { s.i++; api.route(); });
  $("#prev")?.addEventListener("click", () => { s.i--; api.route(); });
  $("#quit").onclick = () => { session = null; api.go("#/qcm"); };
  $("#more")?.addEventListener("click", () => api.ask(`Explique-moi plus en détail cette question de ${co?.name} (en te basant sur mes sources) : « ${Q.question} ». La bonne réponse est « ${Q.choices[Q.answer].text} »${given !== Q.answer ? ` et j'avais répondu « ${Q.choices[given].text} »` : ""}.`));
  if (s.mode === "exam") {
    const up = () => { const c = $("#chrono"); if (!c || !c.isConnected) return clearInterval(tick); const t = Math.floor((Date.now() - s.startedAt) / 1000); c.textContent = `⏱ ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
    up(); tick = setInterval(up, 1000);
  }
  const onKey = (e) => {
    if (!el.isConnected) return document.removeEventListener("keydown", onKey);
    if (e.target.closest("input, textarea")) return;
    const n = +e.key;
    if (n >= 1 && n <= perm.length) { document.removeEventListener("keydown", onKey); choose(perm[n - 1]); }
    if (e.key === "Enter" && $("#next")) { document.removeEventListener("keydown", onKey); $("#next").click(); }
  };
  document.addEventListener("keydown", onKey);
}

function finish(q) {
  const s = session; clearInterval(tick);
  const score = s.order.filter((k) => s.answers[k] === q.questions[k].answer).length;
  const run = { date: P.todayISO(), at: Date.now(), score, total: s.order.length, secs: Math.round((Date.now() - s.startedAt) / 1000), answers: { ...s.answers }, order: s.order, hints: Object.keys(s.hints).length };
  S.update((st0) => {
    q.runs.push(run);
    st0.quizResults.push({ courseId: q.courseId, quizId: q.id, score, total: s.order.length, date: run.date });
  });
  session = null;
  api.go(`#/qcm/result/${q.id}`);
}

function result(q) {
  const run = q.runs[q.runs.length - 1];
  if (!run) return api.go(`#/qcm/play/${q.id}`);
  const co = S.course(q.courseId);
  const wrong = run.order.filter((k) => run.answers[k] !== q.questions[k].answer);
  const pct = Math.round((run.score / run.total) * 100);
  const chap = {};
  run.order.forEach((k) => { const c = q.questions[k].chapter || "Général"; chap[c] ||= [0, 0]; chap[c][1]++; if (run.answers[k] === q.questions[k].answer) chap[c][0]++; });
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow"><a href="#/qcm">QCM</a> · ${esc(co?.name || "")}</p><h1>${esc(q.title)}</h1></div></header>
    <section class="card result">
      <h2>${run.score} / ${run.total} <span class="muted">· ${pct} %</span></h2>
      <p>${pct >= 80 ? "Excellent, c'est maîtrisé ! 🎉" : pct >= 50 ? "Pas mal — revois les explications de tes erreurs ci-dessous." : "À retravailler : relis les passages cités puis refais tes erreurs."}
        <span class="muted">${run.secs >= 60 ? Math.round(run.secs / 60) + " min" : run.secs + " s"}${run.hints ? ` · ${run.hints} indice(s)` : ""}${q.runs.length > 1 ? ` · essai n°${q.runs.length} (meilleur : ${Math.max(...q.runs.map((r) => r.score))}/${run.total})` : ""}</span></p>
      <div class="row center">
        ${wrong.length ? `<button class="btn primary" id="redo-wrong">🔁 Refaire mes ${wrong.length} erreur(s)</button><button class="btn" id="to-cards">🃏 Mes erreurs en flashcards</button>` : ""}
        <button class="btn" id="redo">Recommencer tout</button><a class="btn ghost" href="#/qcm">Nouveau QCM</a></div>
    </section>
    <section class="card"><div class="card-h"><h2>Par thème</h2></div>
      <div class="chapbars">${Object.entries(chap).map(([n, [a, t]]) => `<div><span>${esc(n)}</span><div class="bar"><i style="width:${(a / t) * 100}%;background:${a / t >= 0.8 ? "#3f7f4f" : a / t >= 0.5 ? "#c08a2b" : "#b4553f"}"></i></div><b>${a}/${t}</b></div>`).join("")}</div></section>
    <section class="card"><div class="card-h"><h2>Correction</h2></div>
      <ol class="corr">${run.order.map((k) => { const Q = q.questions[k], g = run.answers[k], ok = g === Q.answer;
        return `<li class="${ok ? "ok" : "ko"}"><b>${esc(Q.question)}</b>
          <p>${ok ? "✓" : "✗"} Ta réponse : ${g === undefined ? "<i>pas de réponse</i>" : esc(Q.choices[g].text)}${ok ? "" : `<br>✓ Bonne réponse : <b>${esc(Q.choices[Q.answer].text)}</b>`}</p>
          ${!ok && g !== undefined ? `<p class="small muted">Pourquoi ta réponse est fausse : ${esc(Q.choices[g].why)}</p>` : ""}
          <p class="small">${esc(Q.explanation)}</p>${Q.quote ? `<blockquote>« ${esc(Q.quote)} »<cite>${esc(Q.source)}</cite></blockquote>` : ""}</li>`; }).join("")}</ol></section>`);
  $("#redo").onclick = () => start(q);
  $("#redo-wrong")?.addEventListener("click", () => start(q, "train", wrong));
  $("#to-cards")?.addEventListener("click", () => {
    const id = S.uid();
    S.update((s) => s.decks.push({ id, title: "Erreurs — " + q.title, courseId: q.courseId, cards: wrong.map((k) => ({ id: S.uid(), term: q.questions[k].question, def: q.questions[k].choices[q.questions[k].answer].text + " — " + q.questions[k].explanation, box: 0 })) }));
    toast("Set de flashcards créé ✓", "ok"); api.go(`#/cards/deck/${id}`);
  });
}
