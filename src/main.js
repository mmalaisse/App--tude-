import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as T from "./pomodoro.js";
import { esc, md, toast, modal, shuffle, speak, similar } from "./ui.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const st = () => S.get();
const key = () => st().settings.apiKey;
const main = () => $("#main");
const TYPE_ICON = { apprendre: "📖", reviser: "🔁", quiz: "❓", flashcards: "🃏", exercices: "✏️", pause: "☕", repas: "🍽️", examen: "🎓", bilan: "✅" };

// ===================== Routeur =====================
const routes = { home: viewHome, plan: viewPlan, pomo: viewPomo, cards: viewCards, course: viewCourse, settings: viewSettings };
let cleanup = [];
function route() {
  cleanup.forEach((f) => f()); cleanup = [];
  const [name = "home", ...args] = location.hash.replace(/^#\/?/, "").split("/");
  (routes[name] || viewHome)(...args.map(decodeURIComponent));
  $$(".nav a").forEach((a) => a.classList.toggle("active", location.hash.startsWith(a.getAttribute("href")) || (!location.hash && a.getAttribute("href") === "#/home")));
  main().scrollTop = 0;
}
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
window.addEventListener("hashchange", route);

function render(html) { main().innerHTML = html; return main(); }
const color = (id) => S.course(id)?.color || "var(--ink-3)";
const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.l = btn.innerHTML; btn.innerHTML = `<span class="spin"></span> ${label || "L'IA travaille…"}`; } else btn.innerHTML = btn.dataset.l; };
function aiGuard() { if (!key()) { toast("Ajoute ta clé API Claude dans Réglages pour utiliser l'IA.", "err"); return false; } return true; }

// ===================== Sidebar =====================
function sidebar() {
  $("#courseNav").innerHTML = st().courses.map((c) => `<a href="#/course/${c.id}"><i style="background:${c.color}"></i>${esc(c.name)}</a>`).join("");
}
function miniTimer() {
  const t = T.timer();
  const el = $("#mini");
  el.classList.toggle("running", t.running);
  el.innerHTML = `<div class="mini-phase">${T.phaseLabel(t.phase)}${t.running ? "" : " · en pause"}</div><div class="mini-time">${T.fmt(T.remaining())}</div><div class="mini-course" style="color:${color(t.courseId)}">${esc(S.course(t.courseId)?.short || "")}</div>`;
  document.title = t.running ? `${T.fmt(T.remaining())} · ${T.phaseLabel(t.phase)} — Blocus Hub` : "Blocus Hub";
}

// ===================== Accueil =====================
function viewHome() {
  const today = P.todayISO();
  const ups = P.upcoming(today);
  const next = ups[0];
  const plan = st().plans[today];
  const due = P.dueCards().length;
  const now = new Date(); const nowM = now.getHours() * 60 + now.getMinutes();
  const nextBlocks = plan ? plan.blocks.filter((b) => P.toMin(b.end) > nowM && b.type !== "pause").slice(0, 4) : [];
  const el = render(`
    ${!st().examsConfirmed ? `<div class="banner">⚠️ Je n'ai pas accès à tes dates d'examen depuis ce site : j'ai mis des dates <b>provisoires</b> (janvier 2027). <a href="#/plan">Vérifie-les dans Planning → Examens</a> pour que le planning soit juste.</div>` : ""}
    <header class="hero">
      <div>
        <p class="eyebrow">${P.fmtDate(today)}</p>
        <h1>${next ? `J-${P.daysBetween(today, next.examDate)} <span>avant ${esc(next.name)}</span>` : "Blocus terminé 🎉"}</h1>
        <p class="muted">${ups.length} examen${ups.length > 1 ? "s" : ""} restant${ups.length > 1 ? "s" : ""} · ${T.minutesToday()} min de focus aujourd'hui · ${due} carte${due > 1 ? "s" : ""} à revoir</p>
      </div>
      <div class="hero-actions">
        <button class="btn primary" data-a="ai-plan">✨ Planifier ma journée (IA)</button>
        <button class="btn" data-a="auto-plan">⚡ Plan automatique</button>
      </div>
    </header>

    <section class="grid3">
      ${st().courses.map((c) => {
        const d = c.examDate ? P.daysBetween(today, c.examDate) : null;
        const pr = Math.round(P.progress(c) * 100);
        const week = st().pomodoroLog.filter((l) => l.courseId === c.id && P.daysBetween(l.date, today) < 7).reduce((s, l) => s + l.minutes, 0);
        return `<a class="card course-card" href="#/course/${c.id}" style="--c:${c.color}">
          <div class="cc-top"><span class="dot"></span><span class="cc-date">${c.examDate ? P.fmtDate(c.examDate, { day: "numeric", month: "short" }) : "date ?"}</span></div>
          <h3>${esc(c.name)}</h3>
          <div class="cc-count">${d === null ? "—" : d < 0 ? "Passé ✓" : d === 0 ? "Aujourd'hui" : `J-${d}`}</div>
          <div class="bar"><i style="width:${pr}%"></i></div>
          <div class="cc-meta"><span>${c.chapters.length ? `${pr}% maîtrisé` : "Chapitres à encoder"}</span><span>${Math.round(week / 60 * 10) / 10} h cette semaine</span></div>
        </a>`;
      }).join("")}
    </section>

    <section class="two">
      <div class="card">
        <div class="card-h"><h2>Aujourd'hui</h2><a href="#/plan" class="link">Planning complet →</a></div>
        ${plan ? (nextBlocks.length ? `<ul class="tl compact">${nextBlocks.map(blockRow).join("")}</ul>` : `<p class="muted">Journée terminée. Bien joué !</p>`) : `<p class="muted">Pas encore de planning pour aujourd'hui. Appuie sur <b>✨ Planifier ma journée</b>.</p>`}
      </div>
      <div class="card">
        <div class="card-h"><h2>Raccourcis</h2></div>
        <div class="quick">
          <a class="q" href="#/pomo"><b>⏱️</b>Pomodoro</a>
          <a class="q" href="#/cards/review"><b>🃏</b>Réviser ${due} carte${due > 1 ? "s" : ""}</a>
          ${st().courses.map((c) => `<a class="q" href="#/course/${c.id}/chat" style="--c:${c.color}"><b>💬</b>Questions ${esc(c.short)}</a>`).join("")}
        </div>
      </div>
    </section>`);
  bindBlocks(el, today);
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "auto-plan") { makeAutoPlan(today); go("#/plan"); }
    if (a === "ai-plan") aiPlan(today, e.target.closest("button"));
  });
}

// ===================== Planning =====================
let planDate = null;
function makeAutoPlan(date) {
  const p = P.autoPlan(date);
  S.update((s) => { s.plans[date] = { ...p, generatedAt: Date.now() }; });
  toast("Planning généré ✓", "ok");
}
async function aiPlan(date, btn, remarks = "") {
  if (!aiGuard()) return;
  busy(btn, true, "L'IA organise ta journée…");
  try {
    const r = await AI.planDay(key(), P.planContext(date, remarks));
    if (!Array.isArray(r?.blocks)) throw new Error("Réponse de l'IA inattendue, réessaie.");
    S.update((s) => { s.plans[date] = { source: "ia", generatedAt: Date.now(), ...r, blocks: r.blocks.map((b) => ({ ...b, courseId: b.courseId === "none" ? "none" : b.courseId })) }; });
    toast("Planning IA prêt ✨", "ok");
    planDate = date; go("#/plan");
  } catch (e) { toast(e.message, "err"); busy(btn, false); }
}
function blockRow(b, i) {
  const c = S.course(b.courseId);
  const study = !["pause", "repas", "examen"].includes(b.type);
  return `<li class="tl-row ${b.done ? "done" : ""} t-${b.type}" style="--c:${c ? c.color : b.courseId === "all" ? "var(--accent)" : "var(--line)"}" data-i="${i}">
    <span class="tl-time">${b.start}<small>${b.end}</small></span>
    <span class="tl-body"><span class="tl-tag">${TYPE_ICON[b.type] || "•"} ${esc(b.type)}${c ? ` · ${esc(c.short)}` : ""}</span><span class="tl-task">${esc(b.task)}</span></span>
    ${study ? `<span class="tl-act"><button class="icon" data-b="go" title="Lancer un Pomodoro">▶</button><button class="icon" data-b="done" title="Fait">${b.done ? "↺" : "✓"}</button></span>` : ""}
  </li>`;
}
function bindBlocks(el, date) {
  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-b]"); if (!btn) return;
    const i = +btn.closest("[data-i]").dataset.i;
    const plan = st().plans[date];
    const nowM = new Date().getHours() * 60 + new Date().getMinutes();
    const list = el.querySelector(".tl.compact") ? plan.blocks.filter((b) => P.toMin(b.end) > nowM && b.type !== "pause") : plan.blocks;
    const b = list[i];
    if (btn.dataset.b === "done") { S.update(() => { b.done = !b.done; }); route(); }
    if (btn.dataset.b === "go") {
      if (b.type === "flashcards") { go(b.courseId && b.courseId !== "all" ? `#/cards/review/${b.courseId}` : "#/cards/review"); return; }
      T.start({ courseId: S.course(b.courseId) ? b.courseId : T.timer().courseId, task: b.task }); go("#/pomo");
    }
  });
}

function viewPlan() {
  const today = P.todayISO();
  const date = planDate || today;
  const plan = st().plans[date];
  const ups = P.upcoming(today);
  const last = ups.length ? ups[ups.length - 1].examDate : today;
  const span = Math.max(0, P.daysBetween(today, last));
  const days = Array.from({ length: Math.min(span + 1, 60) }, (_, i) => P.addDays(today, i));
  const s = st().settings;
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Planning</p><h1>Ta journée, calculée pour réussir le blocus</h1></div></header>
    <section class="card">
      <div class="day-nav">
        <button class="icon" data-a="prev">‹</button>
        <h2>${P.fmtDate(date)}${date === today ? " <span class='pill'>aujourd'hui</span>" : ""}</h2>
        <button class="icon" data-a="next">›</button>
      </div>
      <div class="plan-actions">
        <textarea id="remarks" rows="2" placeholder="Optionnel pour l'IA : « je commence à 10h », « j'ai du mal avec l'IS-LM », « soirée libre »…"></textarea>
        <div class="row">
          <button class="btn primary" data-a="ai">✨ Planifier avec l'IA</button>
          <button class="btn" data-a="auto">⚡ Plan automatique</button>
          ${plan ? `<button class="btn ghost" data-a="clear">Effacer</button>` : ""}
        </div>
      </div>
      ${plan ? `
        <p class="plan-sum">${plan.source === "ia" ? "✨ " : "⚡ "}${esc(plan.summary)}</p>
        <ul class="tl">${plan.blocks.map(blockRow).join("")}</ul>
        ${plan.tips?.length ? `<div class="tips"><h3>Conseils du coach</h3><ul>${plan.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
      ` : `<p class="empty">Aucun planning pour ce jour. Choisis <b>✨ Planifier avec l'IA</b> (horaire sur mesure selon tes chapitres, tes scores et tes remarques) ou <b>⚡ Plan automatique</b> (instantané, sans IA).</p>`}
    </section>

    <section class="card">
      <div class="card-h"><h2>Vue d'ensemble du blocus</h2><span class="muted">Répartition conseillée du temps, jour par jour</span></div>
      <div class="overview">${days.map((d) => {
        const ex = st().courses.filter((c) => c.examDate === d);
        const al = P.allocation(d);
        return `<button class="ov-day ${d === date ? "sel" : ""} ${ex.length ? "exam" : ""}" data-day="${d}" title="${P.fmtDate(d)}">
          <span class="ov-d">${P.fmtDate(d, { weekday: "short" })}<b>${P.fmtDate(d, { day: "numeric" })}</b></span>
          <span class="ov-bar">${ex.length ? ex.map((c) => `<i style="flex:1;background:${c.color}" class="ex">🎓</i>`).join("") : al.map((a) => `<i style="flex:${a.share};background:${a.course.color}"></i>`).join("")}</span>
        </button>`;
      }).join("")}</div>
      <div class="legend">${st().courses.map((c) => `<span><i style="background:${c.color}"></i>${esc(c.short)}</span>`).join("")}</div>
    </section>

    <section class="two">
      <div class="card">
        <div class="card-h"><h2>Examens</h2>${st().examsConfirmed ? "<span class='pill ok'>confirmées</span>" : "<span class='pill warn'>à vérifier</span>"}</div>
        <form id="exams" class="form">
          ${st().courses.map((c) => `<label class="exam-row"><span><i class="dot" style="background:${c.color}"></i>${esc(c.name)}</span>
            <input type="date" name="d-${c.id}" value="${c.examDate || ""}"><input type="time" name="t-${c.id}" value="${c.examTime || "09:00"}"></label>`).join("")}
          <button class="btn primary">Enregistrer les dates</button>
        </form>
      </div>
      <div class="card">
        <div class="card-h"><h2>Ma journée type</h2></div>
        <form id="dayset" class="form grid2f">
          <label>Début<input type="time" name="dayStart" value="${s.dayStart}"></label>
          <label>Fin<input type="time" name="dayEnd" value="${s.dayEnd}"></label>
          <label>Repas de midi<input type="time" name="lunch" value="${s.lunch}"></label>
          <label>Souper<input type="time" name="dinner" value="${s.dinner}"></label>
          <button class="btn">Enregistrer</button>
        </form>
      </div>
    </section>`);
  bindBlocks(el, date);
  el.addEventListener("click", (e) => {
    const day = e.target.closest("[data-day]"); if (day) { planDate = day.dataset.day; route(); return; }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "prev") { planDate = P.addDays(date, -1); route(); }
    if (a === "next") { planDate = P.addDays(date, 1); route(); }
    if (a === "auto") { makeAutoPlan(date); route(); }
    if (a === "clear") { S.update((s) => delete s.plans[date]); route(); }
    if (a === "ai") aiPlan(date, e.target.closest("button"), $("#remarks").value);
  });
  $("#exams").addEventListener("submit", (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { s.courses.forEach((c) => { c.examDate = f.get("d-" + c.id); c.examTime = f.get("t-" + c.id); }); s.examsConfirmed = true; });
    toast("Dates d'examen enregistrées ✓", "ok"); route();
  });
  $("#dayset").addEventListener("submit", (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { for (const [k, v] of f) s.settings[k] = v; }); toast("Enregistré ✓", "ok");
  });
}

// ===================== Pomodoro =====================
function viewPomo() {
  const p = st().settings.pomodoro;
  const draw = () => {
    const t = T.timer();
    const total = p[t.phase === "work" ? "work" : t.phase] * 60;
    const frac = 1 - T.remaining() / total;
    const ring = $("#ring"); if (!ring) return;
    ring.style.setProperty("--p", frac);
    ring.style.setProperty("--c", t.phase === "work" ? color(t.courseId) : "var(--rest)");
    $("#rtime").textContent = T.fmt(T.remaining());
    $("#rphase").textContent = T.phaseLabel(t.phase);
    $("#startBtn").textContent = t.running ? "Pause" : "Démarrer";
    $$(".phase-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.p === t.phase));
    $("#count").textContent = `Pomodoro n°${t.count + (t.phase === "work" ? 1 : 0)} · cycle de ${p.longEvery}`;
  };
  const t = T.timer();
  const logs = st().pomodoroLog.filter((l) => l.date === P.todayISO());
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Pomodoro</p><h1>Focus.</h1></div></header>
    <section class="pomo">
      <div class="card pomo-main">
        <div class="phase-tabs"><button data-p="work">Focus</button><button data-p="short">Pause courte</button><button data-p="long">Grande pause</button></div>
        <div id="ring" class="ring"><div class="ring-in"><div id="rtime" class="rtime"></div><div id="rphase" class="muted"></div></div></div>
        <div class="row center">
          <button class="btn primary big" id="startBtn"></button>
          <button class="btn" data-a="reset">Réinitialiser</button>
          <button class="btn ghost" data-a="skip">Passer ›</button>
        </div>
        <p id="count" class="muted center"></p>
        <div class="form pomo-meta">
          <label>Cours<select id="pcourse">${st().courses.map((c) => `<option value="${c.id}" ${c.id === t.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
          <label>Tâche<input id="ptask" value="${esc(t.task)}" placeholder="Ex. Chapitre 3 — le modèle IS-LM"></label>
        </div>
      </div>
      <div class="card">
        <div class="card-h"><h2>Aujourd'hui</h2></div>
        ${st().courses.map((c) => { const m = T.minutesToday(c.id); return `<div class="stat"><span><i class="dot" style="background:${c.color}"></i>${esc(c.short)}</span><b>${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}</b></div>`; }).join("")}
        <div class="stat total"><span>Total</span><b>${logs.length} 🍅 · ${T.minutesToday()} min</b></div>
        <h3 class="mt">Historique</h3>
        <ul class="log">${logs.slice().reverse().slice(0, 12).map((l) => `<li><i class="dot" style="background:${color(l.courseId)}"></i>${new Date(l.at).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" })} · ${esc(l.task || S.course(l.courseId)?.short)}</li>`).join("") || "<li class='muted'>Rien encore — lance ton premier pomodoro !</li>"}</ul>
        <h3 class="mt">Durées (min)</h3>
        <form id="pset" class="form grid2f">
          <label>Focus<input type="number" min="5" max="90" name="work" value="${p.work}"></label>
          <label>Pause courte<input type="number" min="1" max="30" name="short" value="${p.short}"></label>
          <label>Grande pause<input type="number" min="5" max="60" name="long" value="${p.long}"></label>
          <label>Grande pause tous les<input type="number" min="2" max="8" name="longEvery" value="${p.longEvery}"></label>
          <button class="btn">Enregistrer</button>
        </form>
      </div>
    </section>`);
  draw();
  cleanup.push(T.onTick(draw));
  $("#startBtn").onclick = () => { T.timer().running ? T.pause() : T.start(); draw(); };
  el.addEventListener("click", (e) => {
    const ph = e.target.closest("[data-p]")?.dataset.p; if (ph) { T.setPhase(ph); draw(); }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "reset") { T.reset(); draw(); }
    if (a === "skip") { T.skip(); draw(); }
  });
  $("#pcourse").onchange = (e) => { T.setMeta({ courseId: e.target.value }); draw(); };
  $("#ptask").onchange = (e) => T.setMeta({ task: e.target.value });
  $("#pset").onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { for (const [k, v] of f) s.settings.pomodoro[k] = +v; });
    if (!T.timer().running) T.reset();
    toast("Durées enregistrées ✓", "ok"); route();
  };
}

// ===================== Quizlet (sets de cartes) =====================
function viewCards(a, b, c) {
  if (a === "review") return studyCards(P.dueCards(b ? (d) => d.courseId === b : null).map((x) => x.card), "Révision du jour" + (b ? " — " + S.course(b)?.short : ""), "flash", true);
  if (a === "deck" && b) return viewDeck(b, c);
  const decks = st().decks;
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Quizlet</p><h1>Tes sets de révision</h1></div>
      <div class="row"><a class="btn primary" href="#/cards/review">Réviser les cartes du jour (${P.dueCards().length})</a><button class="btn" data-a="new">+ Nouveau set</button></div></header>
    ${st().courses.map((co) => {
      const ds = decks.filter((d) => d.courseId === co.id);
      return `<section class="deck-group"><h2><i class="dot" style="background:${co.color}"></i>${esc(co.name)}</h2>
        <div class="decks">${ds.map((d) => {
          const due = d.cards.filter((x) => !x.due || x.due <= P.todayISO()).length;
          const mastered = d.cards.filter((x) => (x.box || 0) >= 4).length;
          return `<a class="card deck" href="#/cards/deck/${d.id}" style="--c:${co.color}"><h3>${esc(d.title)}</h3><p class="muted">${d.cards.length} cartes · ${due} à revoir</p><div class="bar"><i style="width:${d.cards.length ? (mastered / d.cards.length) * 100 : 0}%"></i></div></a>`;
        }).join("") || `<p class="muted">Aucun set. Crée-en un, ou génère-le depuis le <a href="#/course/${co.id}/studio">Studio du cours</a>.</p>`}</div></section>`;
    }).join("")}`);
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-a]")?.dataset.a === "new") newDeckModal();
  });
}
function newDeckModal(courseId) {
  modal(`<h2>Nouveau set</h2><form class="form" id="nd">
    <label>Titre<input name="title" required placeholder="Ex. Macro — chapitre 2"></label>
    <label>Cours<select name="courseId">${st().courses.map((c) => `<option value="${c.id}" ${c.id === courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
    <label>Cartes (optionnel) — une par ligne : <code>terme — définition</code> ou copier-coller d'un export Quizlet (tabulation)
      <textarea name="bulk" rows="8" placeholder="PIB — valeur de tous les biens et services finaux produits..."></textarea></label>
    <button class="btn primary">Créer</button></form>`, (m, close) => {
    $("#nd", m).onsubmit = (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      const id = S.uid();
      S.update((s) => s.decks.push({ id, title: f.get("title"), courseId: f.get("courseId"), cards: parseBulk(f.get("bulk")) }));
      close(); go(`#/cards/deck/${id}`);
    };
  });
}
function parseBulk(txt) {
  return String(txt || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.split(/\t| — | - | : |;/);
    return m.length >= 2 ? { id: S.uid(), term: m[0].trim(), def: m.slice(1).join(" — ").trim(), box: 0 } : null;
  }).filter(Boolean);
}
function viewDeck(id, mode) {
  const d = st().decks.find((x) => x.id === id);
  if (!d) return go("#/cards");
  if (mode) return studyCards(d.cards, d.title, mode, false, d);
  const co = S.course(d.courseId);
  const el = render(`
    <header class="page-h"><div><p class="eyebrow"><a href="#/cards">Quizlet</a> · ${esc(co?.name)}</p><h1>${esc(d.title)}</h1></div>
      <div class="row"><button class="btn ghost" data-a="del">Supprimer le set</button></div></header>
    <section class="modes">
      <a class="card mode" href="#/cards/deck/${id}/flash"><b>🃏</b>Cartes<span>Retourne et évalue-toi</span></a>
      <a class="card mode" href="#/cards/deck/${id}/learn"><b>🧠</b>Apprendre<span>QCM à partir des cartes</span></a>
      <a class="card mode" href="#/cards/deck/${id}/write"><b>⌨️</b>Écrire<span>Tape la bonne réponse</span></a>
      <a class="card mode" href="#/cards/deck/${id}/match"><b>🧩</b>Associer<span>Relie termes et définitions</span></a>
    </section>
    <section class="card">
      <div class="card-h"><h2>${d.cards.length} cartes</h2><button class="btn" data-a="bulk">Importer des cartes</button></div>
      <form id="addc" class="addc"><input name="term" placeholder="Terme" required><input name="def" placeholder="Définition" required><button class="btn primary">Ajouter</button></form>
      <ul class="cardlist">${d.cards.map((c, i) => `<li data-i="${i}"><span class="ct" contenteditable="true" data-f="term">${esc(c.term)}</span><span class="cd" contenteditable="true" data-f="def">${esc(c.def)}</span><span class="box" title="Niveau de maîtrise">${"●".repeat(c.box || 0)}${"○".repeat(5 - (c.box || 0))}</span><button class="icon" data-a="rm">×</button></li>`).join("")}</ul>
    </section>`);
  $("#addc").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); S.update(() => d.cards.push({ id: S.uid(), term: f.get("term"), def: f.get("def"), box: 0 })); route(); setTimeout(() => $("#addc input")?.focus()); };
  el.addEventListener("focusout", (e) => {
    const f = e.target.dataset?.f; if (!f) return;
    const i = +e.target.closest("[data-i]").dataset.i;
    S.update(() => { d.cards[i][f] = e.target.textContent.trim(); });
  });
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "rm") { const i = +e.target.closest("[data-i]").dataset.i; S.update(() => d.cards.splice(i, 1)); route(); }
    if (a === "del" && confirm("Supprimer ce set ?")) { S.update((s) => { s.decks = s.decks.filter((x) => x.id !== id); }); go("#/cards"); }
    if (a === "bulk") modal(`<h2>Importer</h2><form class="form" id="bk"><label>Une carte par ligne : <code>terme — définition</code> (ou export Quizlet)<textarea name="bulk" rows="10"></textarea></label><button class="btn primary">Importer</button></form>`, (m, close) => {
      $("#bk", m).onsubmit = (ev) => { ev.preventDefault(); const cs = parseBulk(new FormData(ev.target).get("bulk")); S.update(() => d.cards.push(...cs)); close(); toast(`${cs.length} cartes ajoutées`, "ok"); route(); };
    });
  });
}

function studyCards(cards, title, mode, srs, deck) {
  if (!cards.length) {
    render(`<header class="page-h"><div><p class="eyebrow"><a href="#/cards">Quizlet</a></p><h1>${esc(title)}</h1></div></header><div class="card empty">${srs ? "Aucune carte à revoir aujourd'hui. 🎉" : "Ce set est vide."}</div>`);
    return;
  }
  const back = deck ? `#/cards/deck/${deck.id}` : "#/cards";
  if (mode === "match") return matchGame(cards, title, back);
  let queue = shuffle(cards), i = 0, ok = 0, wrong = [];
  const all = st().decks.flatMap((d) => d.cards);
  const el = render(`<header class="page-h"><div><p class="eyebrow"><a href="${back}">← ${esc(deck ? deck.title : "Quizlet")}</a></p><h1>${esc(title)}</h1></div><div class="muted" id="prog"></div></header><section id="stage"></section>`);
  const stage = $("#stage", el);
  const next = (good) => {
    const c = queue[i];
    if (!c || !stage.isConnected) return;
    S.update(() => P.grade(c, good));
    if (good) ok++; else wrong.push(c);
    i++; show();
  };
  function show() {
    if (!stage.isConnected) return;
    $("#prog").textContent = `${Math.min(i + 1, queue.length)} / ${queue.length}`;
    if (i >= queue.length) {
      stage.innerHTML = `<div class="card result"><h2>${ok} / ${queue.length}</h2><p>${ok === queue.length ? "Parfait ! 🎉" : `${wrong.length} carte(s) à retravailler.`}</p>
        <div class="row center">${wrong.length ? `<button class="btn primary" id="again">Revoir les erreurs</button>` : ""}<a class="btn" href="${back}">Terminer</a></div></div>`;
      $("#again")?.addEventListener("click", () => { queue = shuffle(wrong); wrong = []; i = 0; ok = 0; show(); });
      return;
    }
    const c = queue[i];
    if (mode === "flash") {
      stage.innerHTML = `<div class="flip" tabindex="0"><div class="flip-in"><div class="face front">${esc(c.term)}</div><div class="face back">${esc(c.def)}</div></div></div>
        <p class="muted center">Clique (ou Espace) pour retourner</p>
        <div class="row center"><button class="btn bad" data-g="0">✗ À revoir</button><button class="btn good" data-g="1">✓ Je savais</button></div>`;
      const f = $(".flip", stage); f.onclick = () => f.classList.toggle("on"); f.focus();
      f.onkeydown = (e) => { if (e.key === " ") { e.preventDefault(); f.classList.toggle("on"); } if (e.key === "ArrowRight") next(true); if (e.key === "ArrowLeft") next(false); };
      $$("[data-g]", stage).forEach((b) => (b.onclick = () => next(b.dataset.g === "1")));
    } else if (mode === "learn") {
      const pool = shuffle(all.filter((x) => x.id !== c.id && x.term !== c.term)).slice(0, 3);
      const opts = shuffle([c, ...pool]);
      stage.innerHTML = `<div class="card q-card"><p class="eyebrow">Définition</p><h2>${esc(c.def)}</h2><div class="choices">${opts.map((o) => `<button class="choice" data-id="${o.id}">${esc(o.term)}</button>`).join("")}</div></div>`;
      $$(".choice", stage).forEach((b) => (b.onclick = () => {
        const good = b.dataset.id === c.id;
        $$(".choice", stage).forEach((x) => { x.disabled = true; if (x.dataset.id === c.id) x.classList.add("right"); });
        if (!good) b.classList.add("wrong");
        setTimeout(() => next(good), good ? 600 : 1500);
      }));
    } else if (mode === "write") {
      stage.innerHTML = `<div class="card q-card"><p class="eyebrow">Définition</p><h2>${esc(c.def)}</h2><form id="wf" class="row"><input id="wa" autocomplete="off" placeholder="Tape le terme…" style="flex:1"><button class="btn primary">Vérifier</button></form><div id="fb"></div></div>`;
      $("#wa").focus();
      $("#wf").onsubmit = (e) => {
        e.preventDefault();
        const good = similar($("#wa").value, c.term);
        $("#fb").innerHTML = good ? `<p class="okmsg">✓ Correct !</p>` : `<p class="errmsg">✗ Réponse : <b>${esc(c.term)}</b></p><button class="btn ghost" id="over">J'avais bon (compter juste)</button>`;
        $("#wa").disabled = true;
        let fired = false; const fire = (g) => { if (!fired) { fired = true; next(g); } };
        $("#over")?.addEventListener("click", () => fire(true));
        setTimeout(() => fire(good), good ? 700 : 2600);
      };
    }
  }
  show();
}
function matchGame(cards, title, back) {
  const set = shuffle(cards).slice(0, 6);
  const tiles = shuffle([...set.map((c) => ({ id: c.id, t: c.term })), ...set.map((c) => ({ id: c.id, t: c.def }))]);
  const t0 = Date.now(); let sel = null, left = set.length;
  const el = render(`<header class="page-h"><div><p class="eyebrow"><a href="${back}">← Retour</a></p><h1>Associer — ${esc(title)}</h1></div><div class="muted" id="clock">0,0 s</div></header><section class="match">${tiles.map((x, i) => `<button class="tile" data-id="${x.id}" data-i="${i}">${esc(x.t)}</button>`).join("")}</section>`);
  const iv = setInterval(() => { const c = $("#clock"); if (c) c.textContent = ((Date.now() - t0) / 1000).toFixed(1).replace(".", ",") + " s"; }, 100);
  cleanup.push(() => clearInterval(iv));
  el.addEventListener("click", (e) => {
    const b = e.target.closest(".tile"); if (!b || b.classList.contains("gone")) return;
    if (!sel) { sel = b; b.classList.add("sel"); return; }
    if (sel === b) { b.classList.remove("sel"); sel = null; return; }
    if (sel.dataset.id === b.dataset.id) { sel.classList.add("gone"); b.classList.add("gone"); left--; }
    else { [sel, b].forEach((x) => { x.classList.add("shake"); setTimeout(() => x.classList.remove("shake", "sel"), 400); }); }
    sel.classList.remove("sel"); sel = null;
    if (!left) { clearInterval(iv); setTimeout(() => toast(`Bravo ! ${((Date.now() - t0) / 1000).toFixed(1)} s`, "ok"), 200); }
  });
}

// ===================== Espaces de cours (façon NotebookLM) =====================
async function activeSources(cid) { return (await S.listSources(cid)).filter((s) => s.enabled !== false); }

async function viewCourse(id, tab = "sources", itemId) {
  const c = S.course(id);
  if (!c) return go("#/home");
  const sources = await S.listSources(id);
  const tabs = [["sources", `Sources (${sources.length})`], ["chat", "Discussion"], ["studio", "Studio"], ["chapters", "Chapitres"]];
  const el = render(`
    <header class="page-h course-h" style="--c:${c.color}"><div><p class="eyebrow">Espace de cours · examen ${c.examDate ? P.fmtDate(c.examDate, { day: "numeric", month: "long" }) : "?"}</p><h1>${esc(c.name)}</h1></div>
      <div class="cc-count big">${c.examDate ? `J-${Math.max(0, P.daysBetween(P.todayISO(), c.examDate))}` : ""}</div></header>
    <nav class="tabs">${tabs.map(([t, l]) => `<a href="#/course/${id}/${t}" class="${t === tab ? "on" : ""}">${l}</a>`).join("")}</nav>
    <section id="tab"></section>`);
  const box = $("#tab", el);
  if (!key() && tab !== "chapters") box.insertAdjacentHTML("beforebegin", `<div class="banner soft">Pour discuter avec tes sources et générer quiz/fiches, ajoute ta clé API Claude dans <a href="#/settings">Réglages</a>.</div>`);
  ({ sources: tabSources, chat: tabChat, studio: tabStudio, chapters: tabChapters }[tab] || tabSources)(box, c, sources, itemId);
}

function tabSources(box, c, sources) {
  const totalKB = Math.round(sources.reduce((s, x) => s + (x.size || 0), 0) / 1024);
  box.innerHTML = `
    <div class="two">
      <div class="card">
        <div class="card-h"><h2>Ajouter des sources</h2></div>
        <p class="muted">Tout ce que l'IA dit pour ce cours se base <b>uniquement</b> sur ces sources : slides, syllabus, notes, transcriptions…</p>
        <label class="drop" id="drop"><input type="file" id="file" multiple accept=".pdf,.txt,.md,.csv,text/plain,application/pdf" hidden>
          <b>📄 Dépose tes PDF / fichiers texte ici</b><span>ou clique pour choisir</span></label>
        <form id="paste" class="form mt"><label>Ou colle du texte (notes, transcription de vidéo…)<input name="name" placeholder="Titre de la source" required></label>
          <textarea name="text" rows="6" placeholder="Colle ici…" required></textarea><button class="btn">Ajouter le texte</button></form>
      </div>
      <div class="card">
        <div class="card-h"><h2>Sources du cours</h2><span class="muted">${totalKB} Ko</span></div>
        <ul class="sources">${sources.map((s) => `<li data-id="${s.id}"><label class="sw"><input type="checkbox" ${s.enabled !== false ? "checked" : ""} data-a="tog"><span></span></label>
          <span class="s-ic">${s.kind === "pdf" ? "PDF" : "TXT"}</span><span class="s-n">${esc(s.name)}<small>${Math.max(1, Math.round((s.size || 0) / 1024))} Ko · ${new Date(s.addedAt).toLocaleDateString("fr-BE")}</small></span>
          ${s.kind !== "pdf" ? `<button class="icon" data-a="view" title="Voir">👁</button>` : ""}<button class="icon" data-a="del" title="Supprimer">×</button></li>`).join("") || `<li class="muted">Aucune source pour l'instant.</li>`}</ul>
        <p class="muted small">Décoche une source pour l'exclure temporairement des réponses de l'IA.</p>
      </div>
    </div>`;
  const add = async (files) => {
    for (const f of files) {
      if (f.size > 30 * 1024 * 1024) { toast(`${f.name} : trop lourd (max 30 Mo)`, "err"); continue; }
      const isPdf = f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
      const s = { id: S.uid(), courseId: c.id, name: f.name.replace(/\.[^.]+$/, ""), kind: isPdf ? "pdf" : "text", size: f.size, addedAt: Date.now(), enabled: true };
      if (isPdf) s.base64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(",")[1]); fr.readAsDataURL(f); });
      else s.text = await f.text();
      await S.putSource(s);
    }
    toast("Source(s) ajoutée(s) ✓", "ok"); route();
  };
  $("#file", box).onchange = (e) => add([...e.target.files]);
  const drop = $("#drop", box);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("hover"); };
  drop.ondragleave = () => drop.classList.remove("hover");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("hover"); add([...e.dataTransfer.files]); };
  $("#paste", box).onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    await S.putSource({ id: S.uid(), courseId: c.id, name: f.get("name"), kind: "text", text: f.get("text"), size: new Blob([f.get("text")]).size, addedAt: Date.now(), enabled: true });
    toast("Texte ajouté ✓", "ok"); route();
  };
  box.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
    const s = sources.find((x) => x.id === e.target.closest("[data-id]").dataset.id);
    if (a === "tog") { s.enabled = e.target.checked; await S.putSource(s); }
    if (a === "del" && confirm(`Supprimer « ${s.name} » ?`)) { await S.deleteSource(s.id); route(); }
    if (a === "view") modal(`<h2>${esc(s.name)}</h2><pre class="srcview">${esc(s.text)}</pre>`);
  });
}

function tabChat(box, c, sources) {
  const hist = c.chat;
  const sugg = ["Fais-moi un résumé des grandes idées du cours", "Quelles sont les notions les plus susceptibles de tomber à l'examen ?", "Explique-moi le concept le plus difficile simplement, avec un exemple", "Pose-moi 3 questions ouvertes pour vérifier ma compréhension"];
  box.innerHTML = `<div class="card chat">
    <div class="msgs" id="msgs">${hist.length ? hist.map(msgHtml).join("") : `<div class="empty"><p>Pose une question : je réponds uniquement à partir de tes ${sources.filter((s) => s.enabled !== false).length} source(s), avec les passages cités.</p><div class="sugg">${sugg.map((s) => `<button class="chip">${esc(s)}</button>`).join("")}</div></div>`}</div>
    <form id="ask" class="ask"><textarea id="q" rows="2" placeholder="Pose ta question sur ${esc(c.name)}…"></textarea><button class="btn primary">Envoyer</button></form>
    ${hist.length ? `<button class="link small" id="clearchat">Effacer la conversation</button>` : ""}</div>`;
  const msgs = $("#msgs", box);
  msgs.scrollTop = msgs.scrollHeight;
  const send = async (q) => {
    if (!q.trim() || !aiGuard()) return;
    const btn = $("#ask button", box);
    const past = [...c.chat];
    S.update(() => c.chat.push({ role: "user", content: q }));
    msgs.querySelector(".empty")?.remove();
    msgs.insertAdjacentHTML("beforeend", msgHtml({ role: "user", content: q }) + `<div class="msg ai pending"><span class="spin"></span> Je lis tes sources…</div>`);
    msgs.scrollTop = msgs.scrollHeight;
    busy(btn, true, "…");
    try {
      const r = await AI.askSources(key(), c, await activeSources(c.id), past, q);
      S.update(() => c.chat.push({ role: "assistant", content: r.text, citations: r.citations }));
    } catch (e) { S.update(() => c.chat.pop()); toast(e.message, "err"); }
    route();
  };
  $("#ask", box).onsubmit = (e) => { e.preventDefault(); send($("#q", box).value); };
  $("#q", box).onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(e.target.value); } };
  $$(".chip", box).forEach((b) => (b.onclick = () => send(b.textContent)));
  $("#clearchat", box)?.addEventListener("click", () => { S.update(() => { c.chat = []; }); route(); });
  box.addEventListener("click", (e) => {
    const sup = e.target.closest(".cite"); if (!sup) return;
    const m = c.chat[+sup.closest("[data-k]")?.dataset.k];
    const ct = m?.citations?.[+sup.dataset.cite - 1];
    if (ct) modal(`<p class="eyebrow">Source : ${esc(ct.title)}</p><blockquote class="quote">${esc(ct.cited_text)}</blockquote>`);
  });
  function msgHtml(m, k) {
    return m.role === "user" ? `<div class="msg me">${esc(m.content)}</div>`
      : `<div class="msg ai" data-k="${k}">${md(m.content)}${m.citations?.length ? `<div class="cites">${m.citations.map((x, i) => `<span class="cite" data-cite="${i + 1}">${i + 1}</span> ${esc(x.title)}`).join(" · ")}</div>` : ""}</div>`;
  }
}

const STUDIO = [
  { id: "summary", ic: "📝", t: "Fiche de synthèse", d: "Résumé structuré + à retenir + pièges" },
  { id: "quiz", ic: "❓", t: "Quiz", d: "QCM type examen, corrigé et expliqué" },
  { id: "cards", ic: "🃏", t: "Flashcards", d: "Crée un set Quizlet à partir des sources" },
  { id: "videos", ic: "🎬", t: "Vidéos conseillées", d: "Les notions à voir en vidéo + recherches YouTube" },
  { id: "audio", ic: "🎧", t: "Résumé audio", d: "Écoute ta dernière fiche de synthèse" },
];
function tabStudio(box, c, sources, itemId) {
  if (itemId) return showItem(box, c, itemId);
  box.innerHTML = `
    <div class="studio">${STUDIO.map((x) => `<button class="card tool" data-t="${x.id}"><b>${x.ic}</b><span class="tool-t">${x.t}</span><span class="tool-d">${x.d}</span></button>`).join("")}</div>
    <div class="card form mt"><label>Cibler (optionnel) : un chapitre, un thème…<input id="focus" placeholder="Ex. politique monétaire, matrice BCG, théorie des parties prenantes…"></label></div>
    <div class="card mt"><div class="card-h"><h2>Généré pour ce cours</h2></div>
      <ul class="gen">${c.generated.slice().reverse().map((g) => `<li><a href="#/course/${c.id}/studio/${g.id}">${{ summary: "📝", quiz: "❓", videos: "🎬" }[g.type] || "•"} ${esc(g.title)}</a><span class="muted small">${new Date(g.date).toLocaleDateString("fr-BE")}${g.type === "quiz" && g.best != null ? ` · meilleur score ${g.best}/${g.data.questions.length}` : ""}</span><button class="icon" data-del="${g.id}">×</button></li>`).join("") || `<li class="muted">Rien encore. Clique sur un outil ci-dessus.</li>`}</ul></div>`;
  box.addEventListener("click", async (e) => {
    const del = e.target.closest("[data-del]")?.dataset.del;
    if (del) { S.update(() => { c.generated = c.generated.filter((g) => g.id !== del); }); route(); return; }
    const btn = e.target.closest("[data-t]"); if (!btn) return;
    const t = btn.dataset.t;
    const focus = $("#focus", box).value.trim();
    if (t === "audio") {
      const s = c.generated.slice().reverse().find((g) => g.type === "summary");
      if (!s) return toast("Génère d'abord une fiche de synthèse.", "err");
      return go(`#/course/${c.id}/studio/${s.id}`);
    }
    if (!aiGuard()) return;
    busy(btn, true, "Génération…");
    try {
      const src = await activeSources(c.id);
      let item;
      if (t === "summary") { const text = await AI.genSummary(key(), c, src); item = { type: "summary", title: (text.match(/^#\s+(.+)/m)?.[1] || "Fiche de synthèse"), data: text }; }
      if (t === "quiz") { const q = await AI.genQuiz(key(), c, src, { count: 10, focus }); item = { type: "quiz", title: q.title || "Quiz", data: q }; }
      if (t === "videos") { const v = await AI.genVideos(key(), c, src); item = { type: "videos", title: "Vidéos conseillées" + (focus ? " — " + focus : ""), data: v }; }
      if (t === "cards") {
        const r = await AI.genFlashcards(key(), c, src, { count: 25, focus });
        const id = S.uid();
        S.update((s) => s.decks.push({ id, title: r.title || `${c.short} — flashcards`, courseId: c.id, cards: r.cards.map((x) => ({ id: S.uid(), term: x.term, def: x.definition, box: 0 })) }));
        toast(`${r.cards.length} flashcards créées ✓`, "ok"); return go(`#/cards/deck/${id}`);
      }
      item = { id: S.uid(), date: Date.now(), ...item };
      S.update(() => c.generated.push(item));
      go(`#/course/${c.id}/studio/${item.id}`);
    } catch (err) { toast(err.message, "err"); busy(btn, false); }
  });
}
function showItem(box, c, id) {
  const g = c.generated.find((x) => x.id === id);
  if (!g) return go(`#/course/${c.id}/studio`);
  const backLink = `<a class="link" href="#/course/${c.id}/studio">← Studio</a>`;
  if (g.type === "summary") {
    box.innerHTML = `<div class="card doc">${backLink}<div class="row right"><button class="btn" id="listen">🎧 Écouter</button><button class="btn ghost" id="stop">⏹</button><button class="btn ghost" id="print">🖨️ Imprimer</button></div><article class="md">${md(g.data)}</article></div>`;
    $("#listen", box).onclick = () => { if (!speak(g.data)) toast("Synthèse vocale non disponible sur ce navigateur", "err"); };
    $("#stop", box).onclick = () => speechSynthesis.cancel();
    $("#print", box).onclick = () => window.print();
    cleanup.push(() => window.speechSynthesis?.cancel());
  }
  if (g.type === "videos") {
    box.innerHTML = `<div class="card">${backLink}<h2>${esc(g.title)}</h2><p class="muted">Notions repérées dans tes sources. Les liens ouvrent une recherche YouTube.</p>
      <div class="vids">${g.data.items.map((v) => `<a class="vid" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(v.query)}"><b>▶ ${esc(v.concept)}</b><span>${esc(v.why)}</span><small>🔎 ${esc(v.query)}</small></a>`).join("")}</div></div>`;
  }
  if (g.type === "quiz") playQuiz(box, c, g, backLink);
}
function playQuiz(box, c, g, backLink) {
  const qs = g.data.questions;
  let i = 0, score = 0;
  const show = () => {
    if (i >= qs.length) {
      S.update((s) => { s.quizResults.push({ courseId: c.id, quizId: g.id, score, total: qs.length, date: P.todayISO() }); g.best = Math.max(g.best ?? 0, score); });
      box.innerHTML = `<div class="card result">${backLink}<h2>${score} / ${qs.length}</h2><p>${score / qs.length >= 0.8 ? "Excellent, c'est maîtrisé ! 🎉" : score / qs.length >= 0.5 ? "Pas mal — relis les explications des erreurs." : "À retravailler : relance la discussion sur les points ratés."}</p><div class="row center"><button class="btn primary" id="redo">Recommencer</button><a class="btn" href="#/course/${c.id}/chat">Poser des questions</a></div></div>`;
      $("#redo", box).onclick = () => { i = 0; score = 0; show(); };
      return;
    }
    const q = qs[i];
    box.innerHTML = `<div class="card q-card">${backLink}<p class="eyebrow">Question ${i + 1} / ${qs.length} · score ${score}</p><h2>${esc(q.question)}</h2>
      <div class="choices">${q.choices.map((ch, k) => `<button class="choice" data-k="${k}">${esc(ch)}</button>`).join("")}</div><div id="expl"></div></div>`;
    $$(".choice", box).forEach((b) => (b.onclick = () => {
      const k = +b.dataset.k, good = k === q.answer;
      if (good) score++;
      $$(".choice", box).forEach((x) => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add("right"); });
      if (!good) b.classList.add("wrong");
      $("#expl", box).innerHTML = `<div class="expl ${good ? "ok" : "ko"}"><b>${good ? "✓ Correct" : "✗ Raté"}</b> — ${esc(q.explanation)}<small>Source : ${esc(q.source)}</small></div><button class="btn primary" id="nx">${i + 1 < qs.length ? "Question suivante →" : "Voir le score"}</button>`;
      $("#nx", box).onclick = () => { i++; show(); };
    }));
  };
  show();
}

function tabChapters(box, c) {
  box.innerHTML = `<div class="card">
    <div class="card-h"><h2>Chapitres & avancement</h2><button class="btn" id="extract">✨ Extraire des sources (IA)</button></div>
    <p class="muted">Le planning s'appuie sur cette liste : mets à jour le statut au fur et à mesure.</p>
    <ul class="chapters">${c.chapters.map((ch, i) => `<li data-i="${i}"><span class="ch-n">${i + 1}</span><span class="ch-t" contenteditable="true">${esc(ch.title)}</span>
      <label class="ch-h"><input type="number" min="0.5" max="20" step="0.5" value="${ch.hours || 3}" data-f="hours">h</label>
      <div class="seg">${P.STATUS.map((s) => `<button class="${ch.status === s.id ? "on s-" + s.id : ""}" data-s="${s.id}">${s.label}</button>`).join("")}</div>
      <button class="icon" data-a="rm">×</button></li>`).join("") || `<li class="muted">Aucun chapitre. Ajoute-les ou extrais-les de tes sources.</li>`}</ul>
    <form id="addch" class="addc"><input name="t" placeholder="Nouveau chapitre (ex. Ch. 4 — Le marché du travail)" required><input name="h" type="number" min="0.5" step="0.5" value="3" style="max-width:90px" title="Heures estimées"><button class="btn primary">Ajouter</button></form>
  </div>`;
  $("#addch", box).onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); S.update(() => c.chapters.push({ id: S.uid(), title: f.get("t"), hours: +f.get("h") || 3, status: "todo" })); route(); };
  box.addEventListener("click", async (e) => {
    const li = e.target.closest("[data-i]");
    const s = e.target.closest("[data-s]")?.dataset.s;
    if (s && li) { S.update(() => { c.chapters[+li.dataset.i].status = s; }); route(); }
    if (e.target.closest("[data-a=rm]") && li) { S.update(() => c.chapters.splice(+li.dataset.i, 1)); route(); }
    if (e.target.id === "extract") {
      if (!aiGuard()) return;
      busy(e.target, true, "Analyse des sources…");
      try {
        const r = await AI.genChapters(key(), c, await activeSources(c.id));
        if (c.chapters.length && !confirm(`Remplacer les ${c.chapters.length} chapitres actuels par les ${r.chapters.length} trouvés ?`)) { busy(e.target, false); return; }
        S.update(() => { c.chapters = r.chapters.map((x) => ({ id: S.uid(), title: x.title, hours: x.hours, status: "todo" })); });
        route();
      } catch (err) { toast(err.message, "err"); busy(e.target, false); }
    }
  });
  box.addEventListener("focusout", (e) => {
    const li = e.target.closest("[data-i]"); if (!li) return;
    const ch = c.chapters[+li.dataset.i];
    if (e.target.classList.contains("ch-t")) S.update(() => { ch.title = e.target.textContent.trim(); });
    if (e.target.dataset.f === "hours") S.update(() => { ch.hours = +e.target.value || 3; });
  });
}

// ===================== Réglages =====================
function viewSettings() {
  const s = st().settings;
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Réglages</p><h1>Configuration</h1></div></header>
    <section class="two">
      <div class="card">
        <div class="card-h"><h2>Clé API Claude</h2></div>
        <p class="muted">Nécessaire pour l'IA (discussion avec les sources, quiz, fiches, planning IA). Crée une clé sur <b>console.anthropic.com</b> → API Keys.
        Elle reste <b>uniquement dans ce navigateur</b> et est envoyée directement à l'API d'Anthropic. N'utilise ce site que sur ton propre appareil.</p>
        <form id="kf" class="form"><input type="password" name="k" value="${esc(s.apiKey)}" placeholder="sk-ant-…" autocomplete="off">
          <div class="row"><button class="btn primary">Enregistrer</button><button type="button" class="btn" id="test">Tester</button>${s.apiKey ? `<button type="button" class="btn ghost" id="rmk">Retirer</button>` : ""}</div></form>
      </div>
      <div class="card">
        <div class="card-h"><h2>Mes données</h2></div>
        <p class="muted">Tout est sauvegardé localement dans ce navigateur. Exporte régulièrement pour garder une copie (les fichiers PDF ne sont pas inclus dans l'export).</p>
        <div class="row"><button class="btn" id="exp">⬇️ Exporter</button><label class="btn">⬆️ Importer<input type="file" id="imp" accept=".json" hidden></label><button class="btn ghost" id="rst">Tout réinitialiser</button></div>
      </div>
    </section>
    <section class="card"><div class="card-h"><h2>Noms & couleurs des cours</h2></div>
      <form id="cf" class="form">${st().courses.map((c) => `<div class="row"><input type="color" name="col-${c.id}" value="${c.color}"><input name="name-${c.id}" value="${esc(c.name)}" style="flex:2"><input name="short-${c.id}" value="${esc(c.short)}" style="flex:1"></div>`).join("")}<button class="btn">Enregistrer</button></form></section>`);
  $("#kf").onsubmit = (e) => { e.preventDefault(); S.update((x) => { x.settings.apiKey = new FormData(e.target).get("k").trim(); }); toast("Clé enregistrée ✓", "ok"); route(); };
  $("#rmk")?.addEventListener("click", () => { S.update((x) => { x.settings.apiKey = ""; }); route(); });
  $("#test").onclick = async (e) => {
    const k = $("#kf input").value.trim(); busy(e.target, true, "Test…");
    try { await AI.testKey(k); toast("La clé fonctionne ✓", "ok"); } catch (err) { toast("Échec : " + err.message, "err"); }
    busy(e.target, false);
  };
  $("#exp").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([S.exportAll()], { type: "application/json" })); a.download = `blocus-hub-${P.todayISO()}.json`; a.click(); };
  $("#imp").onchange = async (e) => { try { S.importAll(await e.target.files[0].text()); toast("Données importées ✓", "ok"); sidebar(); route(); } catch { toast("Fichier invalide", "err"); } };
  $("#rst").onclick = () => { if (confirm("Effacer toutes les données (hors sources) ?")) { S.resetAll(); sidebar(); go("#/home"); } };
  $("#cf").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); S.update((x) => x.courses.forEach((c) => { c.color = f.get("col-" + c.id); c.name = f.get("name-" + c.id); c.short = f.get("short-" + c.id); })); sidebar(); toast("Enregistré ✓", "ok"); };
}

// ===================== Démarrage =====================
sidebar();
miniTimer();
T.onTick(miniTimer);
$("#mini").onclick = () => go("#/pomo");
$("#menu").onclick = () => document.body.classList.toggle("nav-open");
main().addEventListener("click", () => document.body.classList.remove("nav-open"));
route();
