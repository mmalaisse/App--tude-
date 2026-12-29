import * as S from "./store.js";
import * as AI from "./ai.js";
import * as P from "./planner.js";
import * as T from "./pomodoro.js";
import { esc, md, toast, modal, shuffle, speak, similar, drafts, alarm } from "./ui.js";
import * as A from "./assistant.js";
import * as AG from "./agenda.js";
import * as SV from "./suivi.js";
import * as FI from "./fiches.js";
import * as BK from "./backup.js";
import * as F from "./files.js";
import * as Q from "./qcm.js";
import * as FC from "./focuscam.js";
import * as SU from "./setup.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const st = () => S.get();
const key = () => S.aiKey();
const main = () => $("#main");
const TYPE_ICON = { apprendre: "📖", reviser: "🔁", quiz: "❓", flashcards: "🃏", exercices: "✏️", pause: "☕", repas: "🍽️", examen: "🎓", bilan: "✅" };

// ===================== Routeur =====================
const routes = { setup: () => SU.viewSetup(), qcm: (a, id) => Q.viewQCM(a, id), fiches: (id) => FI.viewFiches(id), suivi: (t) => SV.viewSuivi(t), notes: viewNotes, home: viewHome, plan: (t) => (t === "dates" ? viewPlan() : AG.viewAgenda(t)), pomo: viewPomo, cards: viewCards, course: viewCourse, settings: viewSettings };
let cleanup = [];
function route() {
  cleanup.forEach((f) => f()); cleanup = [];
  const [name = "home", ...args] = location.hash.replace(/^#\/?/, "").split("/");
  (routes[name] || viewHome)(...args.map(decodeURIComponent));
  $$(".nav a").forEach((a) => a.classList.toggle("active", location.hash.startsWith(a.getAttribute("href")) || (!location.hash && a.getAttribute("href") === "#/home")));
  $("#setupbtn")?.classList.toggle("active", location.hash.startsWith("#/setup"));
  main().scrollTop = 0;
}
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
window.addEventListener("hashchange", route);

function render(html) {
  // nouvel élément à chaque rendu : les anciens écouteurs d'événements disparaissent
  const old = main(), el = old.cloneNode(false);
  old.replaceWith(el);
  el.innerHTML = html;
  drafts(el);
  return el;
}
const color = (id) => S.course(id)?.color || "var(--ink-3)";
const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.l = btn.innerHTML; btn.innerHTML = `<span class="spin"></span> ${label || "L'IA travaille…"}`; } else btn.innerHTML = btn.dataset.l; };
function aiGuard() { if (!key()) { toast("Ajoute ta clé IA gratuite (Gemini) dans Réglages pour utiliser l'IA.", "err"); return false; } return true; }

// ===================== Sidebar =====================
function sidebar() {
  $("#courseNav").innerHTML = st().courses.map((c, i) => { const j = SU.jobOf(c.id); const w = j && ["import", "wait", "ai"].includes(j.step); return `<a href="#/course/${c.id}"><i style="background:${c.color}"></i><span class="grow">${esc(c.name)}</span>${w ? `<span class="spin xs" title="${j.step === "import" ? "Import des fichiers" : "L'IA complète le cours"}"></span>` : ""}</a>`; }).join("")
    + `<a href="#/setup" class="addc">＋ Ajouter un cours</a>`;
}
function backupBanner() {
  const b = BK.status(), box = $("#bkbox");
  if (!box) return;
  box.innerHTML = b.dir && b.perm !== "granted" ? `<button class="bkwarn" id="bkre">💾 Clique pour reprendre la sauvegarde sur ton PC (« ${esc(b.dir)} »)</button>` : "";
  $("#bkre")?.addEventListener("click", () => BK.reconnect().catch((e) => toast(e.message, "err")));
}
function miniTimer() {
  const t = T.timer();
  const el = $("#mini");
  el.classList.toggle("running", t.running);
  const cur = currentBlock(P.todayISO());
  const { done, total, todos } = todayItems(P.todayISO());
  const prio = todos.find((t) => !t.done);
  const label = cur ? esc(cur.b.task) : prio ? "★ " + esc(prio.text) : "Journée bouclée 🎉";
  $("#nowbox").innerHTML = total ? `<a href="#/home" class="nowbox"><span class="eyebrow">Maintenant · ${done}/${total} fait${done > 1 ? "s" : ""}</span><b>${label}</b>${cur ? `<small>${cur.b.start} – ${cur.b.end}</small>` : ""}</a>` : "";
  el.innerHTML = `<div class="mini-phase">${T.phaseLabel(t.phase)}${t.running ? "" : " · en pause"}</div><div class="mini-time">${T.fmt(T.remaining())}</div><div class="mini-course"><span style="color:${color(t.courseId)}">${esc(S.course(t.courseId)?.short || "")}</span><span class="mini-n">🍅 ${T.sessions().length}${FC.state.on ? ` <i class="fcdot ${FC.state.status}" title="${esc(FC.state.label)}"></i>` : ""}</span></div>`;
  document.title = t.running ? `${T.fmt(T.remaining())} · ${T.phaseLabel(t.phase)} — Blocus Hub` : "Blocus Hub";
}

// ===================== Aujourd'hui (priorités) =====================
const isStudy = (b) => !["pause", "repas"].includes(b.type);
function todayItems(date) {
  const plan = st().plans[date];
  const todos = (st().todos[date] || []).filter((t) => !t.dropped);
  const blocks = plan ? plan.blocks.map((b, i) => ({ b, i })).filter(({ b }) => isStudy(b) && !b.dropped) : [];
  return { plan, todos, blocks, done: todos.filter((t) => t.done).length + blocks.filter(({ b }) => b.done).length, total: todos.length + blocks.length };
}
function currentBlock(date) {
  const { blocks } = todayItems(date);
  if (date !== P.todayISO()) return blocks.find(({ b }) => !b.done);
  const now = new Date(); const m = now.getHours() * 60 + now.getMinutes();
  return blocks.find(({ b }) => !b.done && P.toMin(b.start) <= m && P.toMin(b.end) > m) || blocks.find(({ b }) => !b.done && P.toMin(b.start) > m) || blocks.find(({ b }) => !b.done);
}
function todayPanel(date) {
  const { plan, todos, blocks, done, total } = todayItems(date);
  const cur = currentBlock(date);
  const cc = cur && S.course(cur.b.courseId);
  return `<section class="focus">
    <div class="now">
      <p class="eyebrow">${date === P.todayISO() ? "En ce moment" : "Premier bloc"}</p>
      ${cur ? `<div class="now-time">${cur.b.start} – ${cur.b.end}</div>
        <h2 class="now-task">${esc(cur.b.task)}</h2>
        <p class="now-meta">${cc ? `<i class="dot" style="background:${cc.color}"></i>${esc(cc.name)} · ` : ""}${TYPE_ICON[cur.b.type] || ""} ${esc(cur.b.type)}</p>
        ${(() => { const n = blocks.find(({ b, i }) => i > cur.i && !b.done); return n ? `<p class="now-next">Ensuite à ${n.b.start} · ${esc(n.b.task)}</p>` : ""; })()}
        <div class="row"><button class="btn primary" data-go="${cur.i}">▶ Commencer</button><button class="btn" data-bi="${cur.i}" data-check>✓ Fait</button></div>`
      : plan ? `<h2 class="now-task">Tout est fait pour aujourd'hui 🎉</h2>` : `<h2 class="now-task">Pas encore de planning</h2><p class="muted">Génère ta journée pour savoir quoi faire et quand.</p>
        <div class="row"><button class="btn primary" data-a="ai-plan">✨ Planifier avec l'IA</button><button class="btn" data-a="auto-plan">⚡ Plan automatique</button></div>`}
    </div>
    <div class="todo">
      <div class="kpi-day"><b>${total ? Math.round((done / total) * 100) : 0}<small>%</small></b><div><strong>${done} sur ${total} tâche${total > 1 ? "s" : ""} faite${done > 1 ? "s" : ""}</strong>
        <span class="muted small">${(() => { const x = SV.stats([date]); return `${SV.hm(x.done)} effectuées sur ${SV.hm(x.planned)} prévues`; })()}</span></div></div>
      <div class="bar thin"><i style="width:${total ? (done / total) * 100 : 0}%"></i></div>
      <h2 class="todo-h">À faire aujourd'hui</h2>
      <ul class="checklist">
        ${todos.map((t) => `<li class="prio ${t.done ? "done" : ""}"><label><input type="checkbox" data-todo="${t.id}" ${t.done ? "checked" : ""}><span>★ ${esc(t.text)}</span></label><button class="icon" data-rmtodo="${t.id}" title="Retirer">×</button></li>`).join("")}
        ${blocks.map(({ b, i }) => { const c = S.course(b.courseId); return `<li class="${b.done ? "done" : ""} ${cur && cur.i === i ? "cur" : ""}"><label><input type="checkbox" data-bi="${i}" data-check ${b.done ? "checked" : ""}><span><small>${b.start}</small>${c ? `<i class="dot" style="background:${c.color}"></i>` : ""}${esc(b.task)}</span></label></li>`; }).join("")}
        ${!total ? `<li class="muted">Ajoute tes priorités ci-dessous ou génère un planning.</li>` : ""}
      </ul>
      <form class="addtodo"><input aria-label="Nouvelle priorité" name="t" placeholder="+ Ajouter une priorité (ex. rendre le travail de groupe)" autocomplete="off"></form>
    </div>
  </section>`;
}
function bindToday(el, date) {
  const list = el.querySelector(".checklist"), cur = list?.querySelector("li.cur");
  if (cur) list.scrollTop = cur.offsetTop - list.offsetTop - 60;
  el.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.todo) { S.update((s) => { const x = s.todos[date].find((y) => y.id === t.dataset.todo); x.done = t.checked; }); route(); }
    else if (t.dataset.bi !== undefined && t.type === "checkbox") { S.update((s) => { s.plans[date].blocks[+t.dataset.bi].done = t.checked; }); route(); }
  });
  el.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-rmtodo]");
    if (rm) { S.update((s) => { s.todos[date] = s.todos[date].filter((y) => y.id !== rm.dataset.rmtodo); }); route(); }
    const ck = e.target.closest("button[data-check]");
    if (ck) { S.update((s) => { s.plans[date].blocks[+ck.dataset.bi].done = true; }); route(); }
    const g = e.target.closest("[data-go]");
    if (g) {
      const b = st().plans[date].blocks[+g.dataset.go];
      if (b.type === "flashcards") return go(S.course(b.courseId) ? `#/cards/review/${b.courseId}` : "#/cards/review");
      T.start({ courseId: S.course(b.courseId) ? b.courseId : T.timer().courseId, task: b.task }); go("#/pomo");
    }
  });
  el.querySelector(".addtodo")?.addEventListener("submit", (e) => {
    e.preventDefault(); const v = e.target.t.value.trim(); if (!v) return;
    S.update((s) => { (s.todos[date] ||= []).push({ id: S.uid(), text: v, done: false }); }); route();
    setTimeout(() => $(".addtodo input")?.focus());
  });
}

// ===================== Accueil =====================
function viewHome() {
  const today = P.todayISO();
  const ups = P.upcoming(today);
  const next = ups[0];
  const due = P.dueCards().length;
  const el = render(`
    ${!st().personalizedAt ? `<div class="banner setupban"><b>🎓 Ajoute tes cours</b> : glisse le dossier de chaque cours (ou ton dossier « erasmus ») : chaque dossier devient un cours, avec ses fichiers comme sources. <a class="btn sm primary" href="#/setup">Commencer</a></div>` : !st().examsConfirmed ? `<div class="banner">Certaines dates d'examen manquent : <a href="#/plan">complète-les dans Planning → Examens</a>.</div>` : ""}
    <header class="hero">
      <div>
        <p class="eyebrow">${P.fmtDate(today)}</p>
        <h1>${next ? `${esc(next.name)} dans ${P.daysBetween(today, next.examDate)} jours` : "Blocus terminé 🎉"}</h1>
        <p class="muted">${T.minutesToday()} min de focus aujourd'hui · ${due} carte${due > 1 ? "s" : ""} à revoir</p>
      </div>
      <div class="hero-actions">
        <button class="btn" data-a="ai-plan">✨ Replanifier (IA)</button>
        <button class="btn" data-a="auto-plan">⚡ Plan auto</button>
      </div>
    </header>
    <form id="askbar" class="askbar"><span>✦</span><input aria-label="Demander à l’assistant" name="q" placeholder="Demande à ton assistant : « je fais quoi maintenant ? », « interroge-moi sur le marketing mix »…" autocomplete="off"><kbd>Ctrl K</kbd></form>
    ${todayPanel(today)}
    ${SV.suspendedHtml() ? `<section class="two">${SV.suspendedHtml()}${SV.remindersHtml()}</section>` : ""}
    <section class="grid3">
      ${st().courses.map((c) => {
        const d = c.examDate ? P.daysBetween(today, c.examDate) : null;
        const pr = Math.round(P.progress(c) * 100);
        return `<a class="card course-card" href="#/course/${c.id}" style="--c:${c.color}">
          <div class="cc-top"><span><i class="dot"></i>${esc(c.name)}</span><span>${c.examDate ? P.fmtDate(c.examDate, { day: "numeric", month: "short" }) : "date ?"}</span></div>
          <div class="cc-count">${d === null ? "—" : d < 0 ? "Passé ✓" : d === 0 ? "Aujourd'hui" : `J-${d}`}</div>
          <div class="bar"><i style="width:${pr}%"></i></div>
          <div class="cc-meta"><span>${c.chapters.length ? `${pr}% maîtrisé` : "Chapitres à encoder"}</span></div>
        </a>`;
      }).join("")}
    </section>
    <section class="two">
      <div class="card">
        <div class="card-h"><h2>Note rapide</h2><a class="link" href="#/notes">Toutes les notes →</a></div>
        <div class="form" id="qn"><div class="row"><select aria-label="Cours de la note" name="scope" id="qscope"><option value="general">Général</option>${st().courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select><span class="muted small" id="qsaved"></span></div>
          <textarea aria-label="Note rapide" id="qtext" rows="4" placeholder="- Une idée, une question pour le prof, un truc à ne pas oublier…&#10;(enregistré automatiquement dans « Note du jour »)"></textarea></div>
      </div>
      ${SV.suspended().length ? "" : SV.remindersHtml()}
      <div class="card">
        <div class="card-h"><h2>Raccourcis</h2></div>
        <div class="quick">
          <a class="q" href="#/pomo">⏱️ Pomodoro</a>
          <a class="q" href="#/cards/review">🃏 Réviser ${due} carte${due > 1 ? "s" : ""}</a>
          ${st().courses.map((c) => `<a class="q" href="#/course/${c.id}/chat" style="--c:${c.color}">💬 ${esc(c.short)}</a>`).join("")}
          <a class="q" href="#/notes">📝 Notes</a>
        </div>
      </div>
    </section>`);
  bindToday(el, today);
  SV.bindSuspended(el);
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "auto-plan") { makeAutoPlan(today); route(); }
    if (a === "ai-plan") aiPlan(today, e.target.closest("button"), "", true);
  });
  $("#askbar").onsubmit = (e) => { e.preventDefault(); const q = e.target.q.value.trim(); if (q) A.ask(q); else A.open(); };
  // Note du jour : chaque frappe est enregistrée directement dans tes notes
  const qs = $("#qscope"), qt = $("#qtext");
  qs.value = localStorage.getItem("qscope") || "general";
  const dayNote = (create) => {
    const sc = qs.value, d = P.todayISO();
    let n = st().notes.find((x) => x.scope === sc && x.daily === d);
    if (!n && create) { n = { id: S.uid(), scope: sc, daily: d, title: "Note du jour — " + new Date().toLocaleDateString("fr-BE", { day: "numeric", month: "long" }), body: "", updatedAt: Date.now() }; S.update((s) => s.notes.unshift(n)); }
    return n;
  };
  const loadQ = () => { const n = dayNote(false); qt.value = n?.body || ""; $("#qsaved").innerHTML = n ? `<a href="#/notes/${n.scope}/${n.id}">Ouvrir la note →</a>` : ""; };
  loadQ();
  qs.onchange = () => { localStorage.setItem("qscope", qs.value); loadQ(); };
  qt.oninput = () => { const n = dayNote(true); S.update(() => { n.body = qt.value; n.updatedAt = Date.now(); }); $("#qsaved").innerHTML = `✓ Enregistré à ${new Date().toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · <a href="#/notes/${n.scope}/${n.id}">ouvrir</a>`; };
  qt.onkeydown = (e) => listKeys(e, qt, () => qt.oninput());
}
function quickNote(scope, text) {
  S.update((s) => {
    let n = s.notes.find((x) => x.scope === scope && x.quick);
    if (!n) { n = { id: S.uid(), scope, quick: true, title: "Notes rapides", body: "", updatedAt: Date.now() }; s.notes.unshift(n); }
    n.body = (n.body.trim() ? n.body.trimEnd() + "\n" : "") + text.split("\n").filter(Boolean).map((l) => (/^\s*[-*]/.test(l) ? l : "- " + l)).join("\n");
    n.updatedAt = Date.now();
  });
}

// ===================== Planning =====================
let planDate = null;
function makeAutoPlan(date) {
  const p = P.autoPlan(date);
  S.update((s) => { s.plans[date] = { ...p, generatedAt: Date.now() }; });
  toast("Planning généré ✓", "ok");
}
async function aiPlan(date, btn, remarks = "", stay = false) {
  if (!aiGuard()) return;
  busy(btn, true, "L'IA organise ta journée…");
  try {
    const r = await AI.planDay(key(), P.planContext(date, remarks));
    if (!Array.isArray(r?.blocks)) throw new Error("Réponse de l'IA inattendue, réessaie.");
    S.update((s) => AG.applyAI(s, date, r));
    toast("Planning IA prêt ✨", "ok");
    if (stay) route(); else { planDate = date; go("#/plan/jour"); }
  } catch (e) { toast(e.message, "err"); busy(btn, false); }
}
function blockRow(b, i) {
  const c = S.course(b.courseId);
  const study = !["pause", "repas", "examen"].includes(b.type);
  return `<li class="tl-row ${b.done ? "done" : ""} ${b.dropped ? "dropped" : ""} t-${b.type}" style="--c:${c ? c.color : b.courseId === "all" ? "var(--accent)" : "var(--line)"}" data-i="${i}">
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
    <header class="page-h"><div><p class="eyebrow">Planning</p><h1>Blocus & dates d'examen</h1></div></header>
    ${AG.tabsHtml("dates")}
    <section class="card">
      <div class="day-nav">
        <button class="icon" data-a="prev">‹</button>
        <h2>${P.fmtDate(date)}${date === today ? " <span class='pill'>aujourd'hui</span>" : ""}</h2>
        <button class="icon" data-a="next">›</button>
      </div>
      <div class="plan-actions">
        <textarea id="remarks" data-draft="remarks" rows="2" placeholder="Optionnel pour l'IA : « je commence à 10h », « j'ai du mal avec l'IS-LM », « soirée libre »…"></textarea>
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
// Calendrier du mois des pomodoros : fait / pas fait, et combien de sessions chaque jour
let pmRef = null;
function pomoMonthHtml(goal) {
  const t = P.todayISO(), ym = pmRef || t.slice(0, 7);
  const [y, m] = ym.split("-").map(Number), n = new Date(y, m, 0).getDate();
  const ds = Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`);
  const lead = (new Date(ds[0] + "T12:00").getDay() + 6) % 7;
  const past = ds.filter((d) => d <= t);
  const per = Object.fromEntries(ds.map((d) => [d, T.sessions(d)]));
  const worked = past.filter((d) => per[d].length > 0).length, total = ds.reduce((a, d) => a + per[d].length, 0);
  const mins = ds.reduce((a, d) => a + per[d].reduce((x, l) => x + l.minutes, 0), 0);
  const reached = past.filter((d) => per[d].length >= goal).length;
  // série : jours d'affilée avec au moins une session (aujourd'hui compte s'il y en a déjà une)
  let streak = 0, d0 = T.sessions(t).length ? t : P.addDays(t, -1);
  while (T.sessions(d0).length && streak < 1000) { streak++; d0 = P.addDays(d0, -1); }
  const label = new Date(ds[0] + "T12:00").toLocaleDateString("fr-BE", { month: "long", year: "numeric" });
  return `<section class="card" id="pmonth">
    <div class="day-nav"><button class="icon" data-pm="-1">‹</button><h2>Mes pomodoros · ${label}</h2><button class="icon" data-pm="1">›</button></div>
    <div class="kpis small"><div><b>${worked}</b><span>jour(s) travaillé(s) / ${past.length}</span></div><div><b>${total}</b><span>sessions 🍅</span></div><div><b>${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}</b><span>de focus</span></div><div><b>${reached}</b><span>jour(s) objectif atteint (${goal})</span></div><div><b>${streak}</b><span>jour(s) d'affilée 🔥</span></div></div>
    <div class="pmgrid"><span>lun.</span><span>mar.</span><span>mer.</span><span>jeu.</span><span>ven.</span><span>sam.</span><span>dim.</span>
      ${"<div class='pmday out'></div>".repeat(lead)}
      ${ds.map((d) => { const l = per[d], k = l.length, fut = d > t, cls = fut ? "fut" : k === 0 ? (d === t ? "todo" : "none") : k >= goal ? "full" : "some";
        const min = l.reduce((a, x) => a + x.minutes, 0);
        return `<div class="pmday ${cls} ${d === t ? "today" : ""}" title="${P.fmtDate(d)} : ${k} session(s), ${min} min">
          <span class="pmn">${+d.slice(8)}</span>
          <b>${fut ? "" : k === 0 ? (d === t ? "—" : "✗") : k}</b>
          <small>${fut ? "" : k === 0 ? (d === t ? "pas encore" : "pas fait") : `🍅 · ${min} min`}</small>
          ${k ? `<div class="pmbar"><i style="width:${Math.min(100, (k / goal) * 100)}%"></i></div>` : ""}
        </div>`; }).join("")}
    </div>
    <div class="mleg small mt"><span><i style="background:#3f7f4f"></i>objectif atteint</span><span><i style="background:#9cc5a4"></i>fait (sous l'objectif)</span><span><i style="background:#e9b4ad"></i>pas fait</span></div>
  </section>`;
}

function viewPomo() {
  const p = st().settings.pomodoro;
  const goal = p.goal || 8;
  const draw = () => {
    const t = T.timer();
    const total = p[t.phase === "work" ? "work" : t.phase] * 60;
    const frac = 1 - T.remaining() / total;
    const ring = $("#ring"); if (!ring) return;
    if (T.sessions().length !== logs.length) return route(); // session terminée : on met à jour les compteurs
    ring.style.setProperty("--p", frac);
    ring.style.setProperty("--c", t.phase === "work" ? color(t.courseId) : "var(--rest)");
    $("#rtime").textContent = T.fmt(T.remaining());
    $("#rphase").textContent = T.phaseLabel(t.phase);
    $("#startBtn").textContent = t.running ? "Pause" : "Démarrer";
    $$(".phase-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.p === t.phase));
    const pos = T.cyclePos(), n = T.sessions().length;
    $("#count").innerHTML = `Session <b>${n + (t.phase === "work" ? 1 : 0)}</b> du jour · cycle ${Array.from({ length: p.longEvery }, (_, i) => `<i class="cdot ${i < pos ? "on" : ""}"></i>`).join("")} · grande pause après ${p.longEvery}`;
  };
  const t = T.timer();
  const logs = T.sessions();
  const week = Array.from({ length: 7 }, (_, i) => P.addDays(P.todayISO(), i - 6));
  const wmax = Math.max(goal, ...week.map((d) => T.sessions(d).length));
  const fpct = logs.filter((l) => l.focusPct != null);
  const avgFocus = fpct.length ? Math.round(fpct.reduce((a, l) => a + l.focusPct, 0) / fpct.length) : null;
  const ICON = { phone: "📵", absent: "🚶" };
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
        <div class="fc" id="fcbox"></div>
      </div>
      <div class="pomo-side">
        <div class="card">
          <div class="card-h"><h2>Sessions</h2><span class="muted small">objectif ${goal} / jour</span></div>
          <div class="sess-big"><b>${logs.length}</b><span>/ ${goal} sessions aujourd'hui</span></div>
          <div class="tomatoes">${Array.from({ length: Math.max(goal, logs.length) }, (_, i) => `<span class="${i < logs.length ? "on" : ""}">🍅</span>`).join("")}</div>
          <p class="muted small">${logs.length >= goal ? "Objectif atteint, bravo ! 🎉" : `Encore ${goal - logs.length} session(s)`} · ${T.minutesToday()} min de focus${avgFocus != null ? ` · concentration moyenne ${avgFocus} %` : ""}</p>
          <div class="weekbars">${week.map((d) => { const n = T.sessions(d).length; return `<div title="${n} session(s)"><b>${n || ""}</b><i style="height:${Math.max(2, (n / wmax) * 100)}%" class="${d === P.todayISO() ? "today" : ""}"></i><span>${new Date(d + "T12:00").toLocaleDateString("fr-BE", { weekday: "short" }).slice(0, 2)}</span></div>`; }).join("")}</div>
          ${st().courses.map((c) => { const m = T.minutesToday(c.id), n = logs.filter((l) => l.courseId === c.id).length; return `<div class="stat"><span><i class="dot" style="background:${c.color}"></i>${esc(c.short)}</span><b>${n} 🍅 · ${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}</b></div>`; }).join("")}
          <h3 class="mt">Historique</h3>
          <ul class="log">${logs.slice().reverse().slice(0, 12).map((l) => `<li><i class="dot" style="background:${color(l.courseId)}"></i>${new Date(l.at).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" })} · ${esc(l.task || S.course(l.courseId)?.short)}${l.focusPct != null ? `<span class="fpct ${l.focusPct >= 80 ? "good" : l.focusPct >= 60 ? "mid" : "bad"}">${l.focusPct} %${Object.entries(l.distractions || {}).filter(([, v]) => v).map(([k, v]) => ` ${ICON[k]}${v}`).join("")}</span>` : ""}</li>`).join("") || "<li class='muted'>Rien encore — lance ton premier pomodoro !</li>"}</ul>
        </div>
        <div class="card">
          <h3>Réglages (min)</h3>
          <form id="pset" class="form grid2f">
            <label>Focus<input type="number" min="5" max="90" name="work" value="${p.work}"></label>
            <label>Pause courte<input type="number" min="1" max="30" name="short" value="${p.short}"></label>
            <label>Grande pause<input type="number" min="5" max="60" name="long" value="${p.long}"></label>
            <label>Grande pause tous les<input type="number" min="2" max="8" name="longEvery" value="${p.longEvery}"></label>
            <label>Objectif de sessions / jour<input type="number" min="1" max="20" name="goal" value="${goal}"></label>
            <button class="btn">Enregistrer</button>
          </form>
        </div>
      </div>
    </section>
    ${pomoMonthHtml(goal)}`);
  draw();
  el.querySelector("#pmonth")?.addEventListener("click", (e) => { const b = e.target.closest("[data-pm]"); if (!b) return; const [y, m] = (pmRef || P.todayISO().slice(0, 7)).split("-").map(Number); const d = new Date(y, m - 1 + +b.dataset.pm, 1); pmRef = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; route(); });
  cleanup.push(T.onTick(draw));
  // --- tracker webcam ---
  const MAIN = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
  const fcDraw = () => {
    const box = $("#fcbox"); if (!box) return;
    const f = FC.state, s = f.session && T.timer().workId === f.session.key ? f.session : null;
    if (!f.on) {
      box.innerHTML = `<h3>📷 Capteur de concentration</h3><p class="muted small">Pendant tes sessions de focus, la caméra comprend ce que tu fais et ne réagit qu'à <b>deux choses</b> (alarme forte après ${f.alarmSec} s de téléphone, réglable) : quand tu es <b>sur ton téléphone</b> 📵 et quand tu <b>quittes la pièce</b> 🚶. Regarder ailleurs, écrire sur ta feuille ou lire tes notes, c'est du travail : aucune alerte.<br>Il suit ton visage, tes doigts et ton téléphone avec des points, plusieurs fois par seconde, et confirme avant d'alerter. Place la caméra pour qu'on voie ton visage et tes mains. Tout est analysé sur ton ordinateur : aucune image n’est enregistrée (sauf si tu actives la vérification par Gemini).</p>
        ${f.error ? `<p class="banner soft">${esc(f.error)}</p>` : ""}
        <button class="btn" id="fcon" ${f.loading ? "disabled" : ""}>${f.loading ? `<span class="spin"></span> Chargement des modèles…` : "📷 Activer le capteur"}</button>`;
      $("#fcon")?.addEventListener("click", () => FC.start());
      return;
    }
    if (!$("#fccv")) {
      box.innerHTML = `<h3>📷 Capteur de concentration</h3><div class="fcrow"><div class="fcview"><canvas id="fccv" width="640" height="480"></canvas><span id="fcst" class="fcst"></span></div>
        <div class="fcside"><div id="fcgauges" class="fcg"></div><div id="fcstats" class="small"></div>
        <div class="row small" style="gap:6px"><span class="muted">Il s'est trompé ?</span><button class="btn ghost sm" id="fcnon">Ce n'est pas mon téléphone</button><button class="btn ghost sm" id="fcoui">J'étais sur mon téléphone</button></div>
        <details class="fcopt"><summary>Réglages du capteur</summary><label class="row small" style="gap:6px"><input type="checkbox" id="fca" ${f.alerts ? "checked" : ""} style="width:auto"> 🔊 Alarme forte si je reste sur mon téléphone plus de</label>
        <div class="row small" style="gap:8px"><input type="range" id="fcsec" min="5" max="10" step="1" value="${f.alarmSec}" style="flex:1"><b id="fcsecv">${f.alarmSec} s</b><button class="btn ghost sm" id="fctest" title="Écouter l'alarme">▶ Tester</button></div>
        <label class="row small" style="gap:6px" title="Plus précis : en cas de doute, une petite image de ta webcam est envoyée à Gemini (avec ta clé gratuite) pour vérifier. Rien n'est enregistré par le site."><input type="checkbox" id="fcg" ${f.gemini ? "checked" : ""} style="width:auto"> 🔍 Vérifier les doutes avec Gemini <span class="muted">(envoie une image)</span></label>
        <label class="row small" style="gap:6px"><input type="checkbox" id="fcp" ${f.autoPause ? "checked" : ""} style="width:auto"> Pause auto si je pars plus d'1 min</label>
        <label class="row small" style="gap:6px"><input type="checkbox" id="fcpp" ${f.phonePause ? "checked" : ""} style="width:auto"> Pause auto après 30 s de téléphone</label>
        <label class="row small" style="gap:6px"><input type="checkbox" id="fcov" ${f.overlay ? "checked" : ""} style="width:auto"> Montrer ce que le capteur voit</label>
        </details>
        <div class="row"><button class="btn ghost sm" id="fccal" title="À faire si tu changes de position ou de caméra">🎯 Recalibrer</button><button class="btn ghost sm" id="fcoff">Éteindre</button></div></div></div>`;
      $("#fca").onchange = (e) => FC.setPref("alerts", e.target.checked);
      $("#fcsec").oninput = (e) => { $("#fcsecv").textContent = e.target.value + " s"; FC.setPref("alarmSec", +e.target.value); };
      $("#fctest").onclick = () => alarm(3, "Pose ton téléphone. Retour au travail.");
      $("#fcg").onchange = (e) => { if (e.target.checked && !S.aiKey()) { e.target.checked = false; return toast("Ajoute ta clé Gemini gratuite dans Réglages.", "err"); } FC.setPref("gemini", e.target.checked); };
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      $("#fcp").onchange = (e) => FC.setPref("autoPause", e.target.checked);
      $("#fcpp").onchange = (e) => FC.setPref("phonePause", e.target.checked);
      $("#fcov").onchange = (e) => FC.setPref("overlay", e.target.checked);
      $("#fccal").onclick = () => FC.recalibrate();
      $("#fcoff").onclick = () => FC.stop();
      $("#fcnon").onclick = () => FC.corriger(false); $("#fcoui").onclick = () => FC.corriger(true);
      const cv = $("#fccv"), ctx = cv.getContext("2d");
      const frame = () => {
        if (!cv.isConnected || !FC.state.on) return;
        const v = FC.videoEl();
        if (v?.readyState >= 2) {
          if (v.videoWidth && cv.height !== Math.round(640 * v.videoHeight / v.videoWidth)) cv.height = Math.round(640 * v.videoHeight / v.videoWidth);
          const W = cv.width, H = cv.height;
          ctx.save(); ctx.scale(-1, 1); ctx.drawImage(v, -W, 0, W, H); ctx.restore();
          const L = FC.state.live, G = L?.sig;
          if (G && FC.state.overlay) {
            const X = (x) => W - x * W, tel = FC.state.status === "phone", c0 = tel ? "#ff8a5c" : "#ffffff"; // image en miroir
            const pt = (x, y, r, c, a) => { ctx.globalAlpha = a; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(X(x), y * H, r, 0, 7); ctx.fill(); };
            ctx.shadowColor = "#000"; ctx.shadowBlur = 3;
            for (const p of G.facePts || []) pt(p[0], p[1], 1.7, c0, 0.9);
            for (const h of G.hands) for (const [a, b] of MAIN) { const p = h.pts[a], q = h.pts[b]; for (let i = 0; i < 4; i++) pt(p[0] + (q[0] - p[0]) * i / 4, p[1] + (q[1] - p[1]) * i / 4, i ? 1.5 : 3, h.prise > 0.55 ? "#ffd34d" : "#9fe0ff", 0.95); }
            ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.lineWidth = 3; ctx.font = "600 17px system-ui";
            for (const p of L.tel || []) if (p.score > 0.18) { const c = p.decor ? "#b9b9b9" : "#ff8a5c", x = X(p.box.x + p.box.w), y = p.box.y * H; ctx.strokeStyle = c; ctx.strokeRect(x, y, p.box.w * W, p.box.h * H); ctx.fillStyle = c; ctx.fillText(p.decor ? "objet ignoré" : "téléphone " + Math.round(p.score * 100) + " %", x, Math.max(16, y - 6)); }
          }
        }
        requestAnimationFrame(frame);
      };
      frame();
    }
    $("#fcst").className = "fcst " + f.status; $("#fcst").textContent = f.label;
    const L = f.live, gauge = (lbl, v, bad) => `<div class="fcgi"><span>${lbl}</span><div class="bar"><i style="width:${Math.round(v * 100)}%;--c:${bad ? "#b4553f" : "#3f7f4f"}"></i></div></div>`;
    $("#fcgauges").innerHTML = L ? gauge("Présence", L.presentConf, L.presentConf < 0.5) + gauge("Téléphone", L.phoneConf, L.phoneConf > 0.5) + gauge("Tête baissée", L.lookingDown, false)
      + (f.gemini && f.gLast ? `<p class="muted small">🔍 Gemini : ${f.gLast.error ? "indisponible" : f.gLast.phone ? "téléphone confirmé" : "pas de téléphone"}${f.gLast.what ? " — " + esc(f.gLast.what) : ""}</p>` : "")
      + `<p class="muted small">Je vois : ${[L.sig.face && "ton visage", L.sig.person && "ton corps", L.sig.hands.length && `${L.sig.hands.length} main(s)`, L.tel.some((p) => p.score > 0.25 && !p.decor) && "un téléphone"].filter(Boolean).join(", ") || "personne"}${L.calibrated ? "" : " · calibrage en cours"}</p>` : "";
    $("#fcstats").innerHTML = s ? `Session : <b>${Math.round((s.focus / Math.max(1, s.total)) * 100)} %</b> de concentration · ${Math.round(s.total / 60)} min suivies<br>📵 ${s.distractions.phone} fois (${Math.round(s.phoneSec / 60)} min) · 🚶 ${s.distractions.absent} fois (${Math.round(s.absentSec / 60)} min)` : `<span class="muted">Lance un focus : le suivi démarre avec le minuteur.</span>`;
  };
  fcDraw();
  cleanup.push(FC.onUpdate(fcDraw));
  $("#startBtn").onclick = () => { T.timer().running ? T.pause() : T.start(); draw(); };
  el.addEventListener("click", (e) => {
    const ph = e.target.closest("[data-p]")?.dataset.p; if (ph) { T.setPhase(ph); draw(); }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "reset") { T.reset(); draw(); }
    if (a === "skip") { T.skip(); route(); }
  });
  $("#pcourse").onchange = (e) => { T.setMeta({ courseId: e.target.value }); draw(); };
  $("#ptask").onchange = (e) => T.setMeta({ task: e.target.value });
  $("#pset").onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { for (const [k, v] of f) s.settings.pomodoro[k] = +v; });
    if (!T.timer().running) T.reset();
    toast("Réglages enregistrés ✓", "ok"); route();
  };
}

// ===================== Quizlet (sets de cartes) =====================
function viewCards(a, b, c) {
  if (a === "review") return studyCards(P.dueCards(b ? (d) => d.courseId === b : null).map((x) => x.card), "Révision du jour" + (b ? " — " + S.course(b)?.short : ""), "flash", true);
  if (a === "deck" && b) return viewDeck(b, c);
  const decks = st().decks.filter((d) => !d.archived);
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Quizlet</p><h1>Tes sets de révision</h1></div>
      <div class="row"><a class="btn primary" href="#/cards/review">Réviser les cartes du jour (${P.dueCards().length})</a><button class="btn" data-a="new">+ Nouveau set à la main</button></div></header>
    <section class="card qgen">
      <div class="card-h"><h2>✨ Crée un Quizlet depuis ton cours</h2></div>
      ${qJob ? `<div class="row"><span class="spin"></span><b>${esc(qJob)}</b></div><p class="muted small">Tu peux changer de page, le set apparaîtra ici quand il sera prêt.</p>` : `
      <p class="muted">Dépose ton cours (PDF, Word, PowerPoint…) : l'IA trouve <b>toutes les définitions et notions clés</b> et en fait un set de flashcards.</p>
      <div class="row"><label>Cours <select id="qcourse">${st().courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
        <label class="row small" style="gap:6px"><input type="checkbox" id="qkeep" checked style="width:auto"> Garder aussi le fichier dans les sources du cours</label></div>
      <label class="drop mt" id="qdrop"><input type="file" id="qfile" multiple accept="${F.ACCEPT}" hidden><b>📄 Dépose ton cours ici</b><span>ou clique pour choisir</span></label>
      <p class="small mt"><a href="#" data-a="fromsrc">…ou utiliser les sources déjà ajoutées à ce cours</a></p>`}
    </section>
    ${st().courses.map((co) => {
      const ds = decks.filter((d) => d.courseId === co.id);
      return `<section class="deck-group"><h2><i class="dot" style="background:${co.color}"></i>${esc(co.name)}</h2>
        <div class="decks">${ds.map((d) => {
          const due = d.cards.filter((x) => !x.due || x.due <= P.todayISO()).length;
          const mastered = d.cards.filter((x) => (x.box || 0) >= 4).length;
          return `<a class="card deck" href="#/cards/deck/${d.id}" style="--c:${co.color}"><h3>${esc(d.title)}</h3><p class="muted">${d.cards.length} cartes · ${due} à revoir</p><div class="bar"><i style="width:${d.cards.length ? (mastered / d.cards.length) * 100 : 0}%"></i></div></a>`;
        }).join("") || `<p class="muted">Aucun set. Crée-en un, ou génère-le depuis le <a href="#/course/${co.id}/studio">Studio du cours</a>.</p>`}</div></section>`;
    }).join("")}`);
  el.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "new") newDeckModal();
    if (a === "fromsrc") { e.preventDefault(); const cid = $("#qcourse").value; defsDeck(cid, await activeSources(cid), "Sources du cours"); }
  });
  if (!qJob) {
    const run = async (files) => {
      if (!aiGuard() || !files.length) return;
      const cid = $("#qcourse").value, keep = $("#qkeep").checked;
      try {
        qJob = "Lecture du fichier…"; route();
        const srcs = [];
        for (const f of files) { const s0 = await F.toSource(f, cid); srcs.push(s0); if (keep) await S.putSource(s0); }
        defsDeck(cid, srcs, files.map((f) => f.name.replace(/\.[^.]+$/, "")).join(", "));
      } catch (err) { qJob = null; toast(err.message, "err"); route(); }
    };
    $("#qfile").onchange = (e) => run([...e.target.files]);
    const d = $("#qdrop");
    d.ondragover = (e) => { e.preventDefault(); d.classList.add("hover"); };
    d.ondragleave = () => d.classList.remove("hover");
    d.ondrop = (e) => { e.preventDefault(); d.classList.remove("hover"); run([...e.dataTransfer.files]); };
  }
}
let qJob = null;
async function defsDeck(cid, sources, label) {
  if (!aiGuard()) return;
  const c = S.course(cid);
  qJob = `L'IA cherche les définitions de « ${label} »… (1 à 2 min)`;
  if (location.hash.startsWith("#/cards")) route();
  try {
    const r = await AI.genDefinitions(key(), c, sources);
    const id = S.uid();
    S.update((s) => s.decks.push({ id, title: r.title || label, courseId: cid, auto: true, cards: r.cards.map((x) => ({ id: S.uid(), term: x.term, def: x.definition, chapter: x.chapter, box: 0 })) }));
    toast(`Quizlet « ${r.title || label} » prêt : ${r.cards.length} cartes ✓`, "ok");
    qJob = null;
    if (location.hash.startsWith("#/cards")) go(`#/cards/deck/${id}`);
  } catch (err) { qJob = null; toast(err.message, "err"); if (location.hash.startsWith("#/cards")) route(); }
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
async function activeSources(cid) {
  const files = (await S.listSources(cid)).filter((s) => s.enabled !== false);
  const notes = st().notes.filter((n) => n.scope === cid && n.asSource && n.body.trim()).map((n) => ({ kind: "text", name: "Note perso — " + (n.title || "sans titre"), text: n.body }));
  return [...files, ...notes];
}

async function viewCourse(id, tab = "sources", itemId) {
  const c = S.course(id);
  if (!c) return go("#/home");
  const sources = await S.listSources(id);
  const tabs = [["sources", `Sources (${sources.length})`], ["chat", "Discussion"], ["studio", "Studio"], ["chapters", "Chapitres"], ["notes", `Notes (${st().notes.filter((n) => n.scope === id).length})`]];
  const el = render(`
    <header class="page-h course-h" style="--c:${c.color}"><div><p class="eyebrow">Espace de cours · examen ${c.examDate ? P.fmtDate(c.examDate, { day: "numeric", month: "long" }) : "?"}</p><h1>${esc(c.name)}</h1></div>
      <div class="cc-count big">${c.examDate ? `J-${Math.max(0, P.daysBetween(P.todayISO(), c.examDate))}` : ""}</div></header>
    <nav class="tabs">${tabs.map(([t, l]) => `<a href="${t === "notes" ? `#/notes/${id}` : `#/course/${id}/${t}`}" class="${t === tab ? "on" : ""}">${l}</a>`).join("")}</nav>
    <section id="tab"></section>`);
  const box = $("#tab", el);
  if (!key() && tab !== "chapters") box.insertAdjacentHTML("beforebegin", `<div class="banner soft">Pour discuter avec tes sources et générer quiz/fiches, ajoute ta clé IA gratuite (Gemini) dans <a href="#/settings">Réglages</a>.</div>`);
  ({ sources: tabSources, chat: tabChat, studio: tabStudio, chapters: tabChapters }[tab] || tabSources)(box, c, sources, itemId);
}

function tabSources(box, c, sources) {
  const totalKB = Math.round(sources.reduce((s, x) => s + (x.size || 0), 0) / 1024);
  box.innerHTML = `
    <div class="two">
      <div class="card">
        <div class="card-h"><h2>Ajouter des sources</h2></div>
        <p class="muted">Tout ce que l'IA dit pour ce cours se base <b>uniquement</b> sur ces sources : slides, syllabus, notes, transcriptions…</p>
        <label class="drop" id="drop"><input type="file" id="file" multiple accept="${F.ACCEPT}" hidden>
          <b>📄 Dépose tes PDF, Word, PowerPoint ou fichiers texte ici</b><span>ou clique pour choisir</span></label>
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
    const { added, errors } = await F.addSources(files, c.id);
    errors.forEach((m) => toast(m, "err"));
    if (added.length) toast(`${added.length} source(s) ajoutée(s) ✓`, "ok");
    route();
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
    <form id="ask" class="ask"><textarea id="q" data-draft="chat-${c.id}" rows="2" placeholder="Pose ta question sur ${esc(c.name)}…"></textarea><button class="btn primary">Envoyer</button></form>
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

// ===================== Notes =====================
function viewNotes(scope = "general", noteId) {
  const scopes = [["general", "Général", "var(--ink-3)"], ...st().courses.map((c) => [c.id, c.name, c.color])];
  if (!scopes.some(([id]) => id === scope)) scope = "general";
  const notes = st().notes.filter((n) => n.scope === scope).sort((a, b) => b.updatedAt - a.updatedAt);
  let note = notes.find((n) => n.id === noteId) || notes[0];
  const isCourse = scope !== "general";
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Notes</p><h1>Notes & bullet points</h1></div>
      <button class="btn primary" data-a="new">+ Nouvelle note</button></header>
    <nav class="tabs">${scopes.map(([id, name, col]) => `<a href="#/notes/${id}" class="${id === scope ? "on" : ""}"><i class="dot" style="background:${col}"></i>${esc(name)} <small>${st().notes.filter((n) => n.scope === id).length}</small></a>`).join("")}</nav>
    <section class="notes">
      <aside class="note-list">
        <input id="nsearch" placeholder="Rechercher…">
        <ul>${notes.map((n) => `<li><a href="#/notes/${scope}/${n.id}" class="${note && n.id === note.id ? "on" : ""}"><b>${esc(n.title || "Sans titre")}</b><span>${esc(n.body.replace(/^[-*\s[\]x]+/gm, "").slice(0, 70)) || "Vide"}</span><small>${new Date(n.updatedAt).toLocaleDateString("fr-BE", { day: "numeric", month: "short" })}${n.asSource ? " · source IA" : ""}</small></a></li>`).join("") || `<li class="muted small">Aucune note ici.</li>`}</ul>
      </aside>
      <div class="card editor">${note ? `
        <input id="ntitle" class="ntitle" value="${esc(note.title)}" placeholder="Titre">
        <div class="toolbar">
          <button class="btn sm" data-ins="- ">• Puce</button>
          <button class="btn sm" data-ins="- [ ] ">☐ Case à cocher</button>
          <button class="btn sm" data-ins="## ">Titre</button>
          <button class="btn sm" data-ins="**important** ">Gras</button>
          <span class="grow"></span>
          ${isCourse ? `<label class="srctog" title="L'IA du cours pourra s'appuyer sur cette note"><span class="sw"><input type="checkbox" id="nsrc" ${note.asSource ? "checked" : ""}><span></span></span>Source IA</label>` : ""}
          <button class="btn sm" id="nview">${noteMode === "edit" ? "👁 Aperçu" : "✏️ Éditer"}</button>
          <button class="icon" id="ndel" title="Supprimer">🗑</button>
        </div>
        ${noteMode === "edit"
          ? `<textarea id="nbody" class="nbody" placeholder="- Une idée par ligne&#10;- [ ] Une chose à faire&#10;  - sous-point (2 espaces)">${esc(note.body)}</textarea>`
          : `<article class="md nprev">${md(note.body, true) || "<p class='muted'>Note vide.</p>"}</article>`}
        <p class="muted small"><span id="nsaved">✓ Enregistré automatiquement à chaque frappe</span> · Entrée continue la liste · Tab / Maj+Tab pour indenter ${BK.supported() ? `· ${BK.status().dir ? `copie sur ton PC : « ${esc(BK.status().dir)} »` : `<a href="#/settings">copie automatique sur ton PC</a>`}` : ""}</p>`
      : `<div class="empty">Crée ta première note ${isCourse ? "pour ce cours" : ""} avec « + Nouvelle note ».</div>`}</div>
    </section>`);
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "new") {
      const id = S.uid();
      S.update((s) => s.notes.push({ id, scope, title: "", body: "- ", updatedAt: Date.now() }));
      noteMode = "edit"; go(`#/notes/${scope}/${id}`); setTimeout(() => $("#ntitle")?.focus(), 50);
    }
    const ins = e.target.closest("[data-ins]")?.dataset.ins;
    if (ins) { noteMode = "edit"; const ta = $("#nbody"); if (!ta) { route(); return; } insertLine(ta, ins); }
  });
  $("#nsearch").oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$(".note-list li").forEach((li) => { li.style.display = li.textContent.toLowerCase().includes(q) ? "" : "none"; });
  };
  if (!note) return;
  const saveNote = (patch) => {
    // toujours la note actuelle : l'état a pu être rechargé depuis un autre onglet ou appareil
    S.update((s) => { let n = s.notes.find((x) => x.id === note.id); if (!n) { n = { ...note }; s.notes.push(n); } Object.assign(n, patch, { updatedAt: Date.now() }); note = n; });
    const sv = $("#nsaved"); if (sv) sv.textContent = "✓ Enregistré à " + new Date().toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  };
  $("#ntitle").oninput = (e) => saveNote({ title: e.target.value });
  $("#nview").onclick = () => { noteMode = noteMode === "edit" ? "view" : "edit"; route(); };
  $("#ndel").onclick = () => { if (confirm("Supprimer cette note ?")) { S.update((s) => { s.notes = s.notes.filter((n) => n.id !== note.id); }); go(`#/notes/${scope}`); } };
  $("#nsrc")?.addEventListener("change", (e) => saveNote({ asSource: e.target.checked }));
  const ta = $("#nbody");
  if (ta) {
    const fit = () => { ta.style.height = "auto"; ta.style.height = Math.max(320, ta.scrollHeight) + "px"; };
    fit();
    ta.oninput = () => { saveNote({ body: ta.value }); fit(); };
    ta.onkeydown = (e) => listKeys(e, ta, () => { saveNote({ body: ta.value }); fit(); });
  }
  // cases à cocher cliquables en aperçu
  el.addEventListener("change", (e) => {
    const ln = e.target.dataset.line; if (ln === undefined) return;
    const lines = note.body.split("\n");
    lines[+ln] = lines[+ln].replace(/\[( |x)\]/, e.target.checked ? "[x]" : "[ ]");
    saveNote({ body: lines.join("\n") });
  });
}
let noteMode = "edit";
function insertLine(ta, prefix) {
  const v = ta.value, pos = ta.selectionStart;
  const ls = v.lastIndexOf("\n", pos - 1) + 1;
  const line = v.slice(ls, v.indexOf("\n", pos) === -1 ? v.length : v.indexOf("\n", pos));
  let out, caret;
  if (!line.trim() || /^\s*-\s*$/.test(line)) { out = v.slice(0, ls) + prefix + v.slice(ls + line.length); caret = ls + prefix.length; }
  else { const le = ls + line.length; out = v.slice(0, le) + "\n" + prefix + v.slice(le); caret = le + 1 + prefix.length; }
  ta.value = out; ta.focus(); ta.setSelectionRange(caret, caret); ta.dispatchEvent(new Event("input"));
}
function listKeys(e, ta, changed) {
  const v = ta.value, pos = ta.selectionStart;
  const ls = v.lastIndexOf("\n", pos - 1) + 1;
  const line = v.slice(ls, pos);
  if (e.key === "Enter" && !e.shiftKey) {
    const m = line.match(/^(\s*)(- \[[ x]\] |[-*] |\d+\. )/);
    if (!m) return;
    e.preventDefault();
    if (line.trim() === m[2].trim()) { ta.value = v.slice(0, ls) + v.slice(pos); ta.setSelectionRange(ls, ls); }
    else {
      let mark = m[2].startsWith("- [") ? "- [ ] " : /\d/.test(m[2]) ? `${parseInt(m[2]) + 1}. ` : m[2];
      const ins = "\n" + m[1] + mark;
      ta.value = v.slice(0, pos) + ins + v.slice(ta.selectionEnd);
      ta.setSelectionRange(pos + ins.length, pos + ins.length);
    }
    changed();
  }
  if (e.key === "Tab") {
    e.preventDefault();
    if (e.shiftKey) { if (v.slice(ls, ls + 2) === "  ") { ta.value = v.slice(0, ls) + v.slice(ls + 2); ta.setSelectionRange(Math.max(ls, pos - 2), Math.max(ls, pos - 2)); } }
    else { ta.value = v.slice(0, ls) + "  " + v.slice(ls); ta.setSelectionRange(pos + 2, pos + 2); }
    changed();
  }
}

// ===================== Réglages =====================
function viewSettings() {
  const s = st().settings;
  const el = render(`
    <header class="page-h"><div><p class="eyebrow">Réglages</p><h1>Configuration</h1></div></header>
    <section class="two">
      <div class="card keycard">
        <div class="card-h"><h2>🔑 Clé IA gratuite (Gemini)</h2>${s.geminiKey ? `<span class="pill ok">active</span>` : `<span class="pill warn">à ajouter</span>`}</div>
        <p class="muted">Toute l'IA du site (assistant, QCM, Quizlet, fiches, planning, personnalisation) fonctionne avec une clé <b>gratuite</b> de Google. Il te faut juste un compte Google (ton Gmail).</p>
        <ol class="steps small">
          <li>Va sur <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener"><b>aistudio.google.com/apikey</b></a> et connecte-toi avec ton compte Google.</li>
          <li>Clique sur <b>« Create API key »</b> (accepte les conditions si on te les demande).</li>
          <li>Copie la clé (elle commence par <code>AIza</code>) et colle-la ci-dessous, puis <b>Enregistrer</b>.</li>
        </ol>
        <form id="gf" class="form"><input type="password" name="k" value="${esc(s.geminiKey || "")}" placeholder="AIza…" autocomplete="off">
          <div class="row"><button class="btn primary">Enregistrer</button><button type="button" class="btn" id="gtest">Tester</button>${s.geminiKey ? `<button type="button" class="btn ghost" id="rmg">Retirer</button>` : ""}</div></form>
        <p class="muted small">Gratuit, avec des limites par minute et par jour : si tu les atteins, le site attend et réessaie tout seul. La clé reste <b>uniquement dans ce navigateur</b>. Avec la version gratuite, Google peut utiliser ce que tu envoies pour améliorer ses modèles : n'y mets rien de confidentiel.</p>
        <details class="small mt"><summary>Option avancée : clé Claude (payante)</summary>
          <p class="muted">Si tu as une clé Claude (console.anthropic.com), elle n'est utilisée que si aucune clé Gemini n'est enregistrée.</p>
          <form id="kf" class="form"><input type="password" name="k" value="${esc(s.apiKey)}" placeholder="sk-ant-…" autocomplete="off">
            <div class="row"><button class="btn">Enregistrer</button><button type="button" class="btn" id="test">Tester</button>${s.apiKey ? `<button type="button" class="btn ghost" id="rmk">Retirer</button>` : ""}</div></form>
        </details>
      </div>
      <div class="card keycard">
        <div class="card-h"><h2>📅 Google Agenda</h2>${s.gClientId ? `<span class="pill ok">synchro activée</span>` : ""}</div>
        <p class="muted">Sans rien configurer, chaque bloc a un bouton <b>« Ajouter à Google Agenda »</b>, et tu peux télécharger ta journée ou ta semaine en fichier <b>.ics</b> (Google Agenda › Paramètres › Importer et exporter › Importer).</p>
        <details class="small"><summary><b>Synchro automatique</b> (gratuit, ~10 min à installer une seule fois)</summary>
          <ol class="steps">
            <li>Va sur <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">console.cloud.google.com</a> avec ton compte Google (celui de ton agenda) et crée un projet « Blocus Hub ».</li>
            <li>Menu <b>API et services › Bibliothèque</b> : cherche <b>Google Calendar API</b> → <b>Activer</b>.</li>
            <li><b>API et services › Écran de consentement OAuth</b> : type <b>Externe</b>, nom « Blocus Hub », ton e-mail ; dans <b>Utilisateurs test</b>, ajoute ton adresse Gmail.</li>
            <li><b>API et services › Identifiants › Créer des identifiants › ID client OAuth</b> : type <b>Application Web</b>, et dans <b>Origines JavaScript autorisées</b> ajoute <code>${esc(location.origin)}</code>.</li>
            <li>Copie l'<b>ID client</b> (il finit par <code>.apps.googleusercontent.com</code>) et colle-le ici.</li>
          </ol>
          <form id="gcf" class="form"><input name="k" value="${esc(s.gClientId || "")}" placeholder="1234…-abc.apps.googleusercontent.com" autocomplete="off">
            <div class="row"><button class="btn">Enregistrer</button>${s.gClientId ? `<button type="button" class="btn ghost" id="rmgc">Retirer</button>` : ""}</div></form>
          <p class="muted">Ensuite, dans Planning, le bouton <b>🔄 Synchroniser</b> écrit tes blocs, examens et échéances dans ton agenda, et met à jour ceux que tu déplaces ou supprimes. Google te demande l'autorisation la première fois (« application non validée » : clique sur Continuer, c'est ton propre projet).</p>
        </details>
      </div>
      <div class="card">
        <div class="card-h"><h2>🎓 Mes cours & examens</h2></div>
        <p class="muted">Importe ton dossier d'études : l'IA y trouve tes cours, tes dates d'examen et transforme tes fichiers en sources pour chaque cours.</p>
        <a class="btn primary" href="#/setup">📁 Personnaliser depuis mon dossier</a>
      </div>
      <div class="card">
        <div class="card-h"><h2>💾 Sauvegarde automatique sur ton PC</h2></div>
        <p class="muted">Tout est déjà enregistré dans ce navigateur à chaque frappe. En plus, choisis un dossier (ex. ton OneDrive) : chaque note y est copiée en fichier <b>.md</b>, avec une sauvegarde complète <b>.json</b>, automatiquement quelques secondes après chaque modification.</p>
        ${BK.supported() ? `<p id="bkst" class="small">${BK.status().dir ? `Dossier : <b>${esc(BK.status().dir)}</b> → sous-dossier « Blocus Hub » ${BK.status().perm === "granted" ? "· ✓ actif" : "· ⚠️ à reconnecter"}${BK.status().lastWrite ? " · dernière copie " + new Date(BK.status().lastWrite).toLocaleTimeString("fr-BE") : ""}` : "Aucun dossier choisi."}</p>
        <div class="row"><button class="btn primary" id="bkch">📁 ${BK.status().dir ? "Changer de dossier" : "Choisir un dossier"}</button>${BK.status().dir && BK.status().perm !== "granted" ? `<button class="btn" id="bkrc">Reconnecter</button>` : ""}${BK.status().dir ? `<button class="btn ghost" id="bkoff">Désactiver</button>` : ""}</div>`
        : `<p class="banner soft">Ton navigateur ne permet pas cette copie automatique : utilise <b>Chrome</b> ou <b>Edge</b>, ou exporte régulièrement ci-dessous.</p>`}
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
  $("#bkch")?.addEventListener("click", () => BK.choose().then(route).catch((e) => e.name !== "AbortError" && toast(e.message, "err")));
  $("#bkrc")?.addEventListener("click", () => BK.reconnect().then(route));
  $("#bkoff")?.addEventListener("click", () => BK.forget().then(route));
  $("#gf").onsubmit = (e) => { e.preventDefault(); S.update((x) => { x.settings.geminiKey = new FormData(e.target).get("k").trim(); }); toast(st().settings.geminiKey ? "Clé enregistrée ✓ — l'IA est prête" : "Clé retirée", "ok"); route(); };
  $("#gcf").onsubmit = (e) => { e.preventDefault(); S.update((x) => { x.settings.gClientId = new FormData(e.target).get("k").trim(); }); toast("Enregistré ✓", "ok"); route(); };
  $("#rmgc")?.addEventListener("click", () => { S.update((x) => { x.settings.gClientId = ""; }); route(); });
  $("#rmg")?.addEventListener("click", () => { S.update((x) => { x.settings.geminiKey = ""; }); route(); });
  $("#rmk")?.addEventListener("click", () => { S.update((x) => { x.settings.apiKey = ""; }); route(); });
  $("#test").onclick = async (e) => {
    const k = $("#kf input").value.trim(); busy(e.target, true, "Test…");
    try { await AI.testKey(k, "claude"); toast("La clé fonctionne ✓", "ok"); } catch (err) { toast("Échec : " + err.message, "err"); }
    busy(e.target, false);
  };
  $("#gtest").onclick = async (e) => {
    const k = $("#gf input").value.trim(); if (!k) return toast("Colle d'abord ta clé.", "err");
    busy(e.target, true, "Test…");
    try { await AI.testKey(k, "gemini"); toast("La clé Gemini fonctionne ✓", "ok"); } catch (err) { toast("Échec : " + err.message, "err"); }
    busy(e.target, false);
  };
  $("#exp").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([S.exportAll()], { type: "application/json" })); a.download = `blocus-hub-${P.todayISO()}.json`; a.click(); };
  $("#imp").onchange = async (e) => { try { S.importAll(await e.target.files[0].text()); toast("Données importées ✓", "ok"); sidebar(); route(); } catch { toast("Fichier invalide", "err"); } };
  $("#rst").onclick = () => { if (confirm("Effacer toutes les données (hors sources) ?")) { S.resetAll(); sidebar(); go("#/home"); } };
  $("#cf").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); S.update((x) => x.courses.forEach((c) => { c.color = f.get("col-" + c.id); c.name = f.get("name-" + c.id); c.short = f.get("short-" + c.id); })); sidebar(); toast("Enregistré ✓", "ok"); };
}

// ===================== Démarrage =====================
S.init().then(() => {
  AI.setKeys(() => ({ gemini: st().settings.geminiKey || "", claude: st().settings.apiKey || "" }));
  AI.setNotice((m) => toast(m));
  BK.init().then(() => backupBanner());
  BK.onStatus(backupBanner);
  // données reçues d'ailleurs : on réaffiche, jamais pendant que tu écris
  let rt; const refresh = () => { clearTimeout(rt); const a = document.activeElement; if ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || document.querySelector("dialog[open], .modal")) { rt = setTimeout(refresh, 3000); return; } sidebar(); route(); };
  S.onRemote(refresh);
  sidebar();
  AG.setApi({ render, route, go, busy });
  SV.setApi({ render, route, go, setPlanDate: (d) => { planDate = d; } });
  FI.setApi({ render, route, go });
  SU.setApi({ render, route, go, sidebar });
  Q.setApi({ render, route, go, activeSources, ask: (t) => A.ask(t) });
  A.initAssistant({ go, route, activeSources });
  miniTimer();
  T.onTick(miniTimer);
  T.setLogExtras((id) => FC.sessionStats(id));
  $("#mini").onclick = () => go("#/pomo");
  $("#menu").onclick = () => document.body.classList.toggle("nav-open");
  document.addEventListener("click", (e) => { if (!e.target.closest(".side, #menu")) document.body.classList.remove("nav-open"); });
  route();
});
