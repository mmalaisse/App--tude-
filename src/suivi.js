// Suivi façon « Mon année » : objectifs en heures, bilan (seules les séances cochées comptent),
// tâches restées en suspens, planning de la semaine, feuille de route du blocus et jalons.
import * as S from "./store.js";
import * as P from "./planner.js";
import { esc, toast } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let api; // { render, route, go }
export const setApi = (a) => { api = a; };

// ---------- Calculs ----------
const NOT_STUDY = ["pause", "repas", "examen"];
export const isWork = (b) => !NOT_STUDY.includes(b.type);
export const mins = (b) => Math.max(0, P.toMin(b.end) - P.toMin(b.start));
export const hm = (m) => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? `${h} h${r ? " " + String(r).padStart(2, "0") : ""}` : `${r} min`; };
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export function weekStart(iso) { const d = new Date(iso + "T12:00:00"); const k = (d.getDay() + 6) % 7; return P.addDays(iso, -k); }
export const weekDays = (iso) => Array.from({ length: 7 }, (_, i) => P.addDays(weekStart(iso), i));

// Blocs de travail d'une liste de jours (hors blocs abandonnés / déplacés)
export function workBlocks(days) {
  const out = [];
  for (const d of days) (st().plans[d]?.blocks || []).forEach((b, i) => { if (isWork(b) && !b.dropped) out.push({ d, i, b }); });
  return out;
}
export function stats(days) {
  const ws = workBlocks(days);
  const byCourse = {};
  for (const c of [...st().courses.map((c) => c.id), "all"]) byCourse[c] = { planned: 0, done: 0, sessions: 0, doneSessions: 0 };
  for (const { b } of ws) {
    const k = byCourse[b.courseId] ? b.courseId : "all";
    byCourse[k].planned += mins(b); byCourse[k].sessions++;
    if (b.done) { byCourse[k].done += mins(b); byCourse[k].doneSessions++; }
  }
  const planned = ws.reduce((s, x) => s + mins(x.b), 0), done = ws.filter((x) => x.b.done).reduce((s, x) => s + mins(x.b), 0);
  const focus = st().pomodoroLog.filter((l) => days.includes(l.date)).reduce((s, l) => s + l.minutes, 0);
  return { planned, done, rate: pct(done, planned), finished: ws.filter((x) => x.b.done).length, unfinished: ws.filter((x) => !x.b.done).length, byCourse, focus };
}

// Objectif hebdomadaire : choisi par l'étudiant, sinon suggéré (charge restante / semaines avant l'examen)
export function suggestedGoal(c) {
  // temps de travail réaliste par jour (journée type moins repas et pauses), réparti selon l'urgence de chaque cours
  const set = st().settings;
  const daily = Math.max(120, (P.toMin(set.dayEnd) - P.toMin(set.dayStart) - 105) * 0.8);
  let m = 0;
  const start = P.todayISO();
  for (let k = 0; k < 7; k++) { const a = P.allocation(P.addDays(start, k)).find((x) => x.course.id === c.id); if (a) m += a.share * daily; }
  return Math.max(1, Math.round((m / 60) * 2) / 2);
}
export const goalOf = (c) => st().goals?.[c.id] ?? suggestedGoal(c);

// Ce qui est resté en suspens (14 derniers jours + blocs d'aujourd'hui déjà terminés)
export function suspended() {
  const today = P.todayISO(), now = new Date(), m = now.getHours() * 60 + now.getMinutes();
  const out = [];
  for (let k = 14; k >= 0; k--) {
    const d = P.addDays(today, -k);
    (st().plans[d]?.blocks || []).forEach((b, i) => {
      if (!isWork(b) || b.done || b.dropped) return;
      if (d < today || P.toMin(b.end) <= m) out.push({ kind: "block", d, i, text: b.task, courseId: b.courseId, min: mins(b) });
    });
    if (d < today) (st().todos[d] || []).forEach((t) => { if (!t.done && !t.dropped) out.push({ kind: "todo", d, id: t.id, text: t.text, courseId: t.courseId }); });
  }
  return out;
}
function resolve(item, action, target) {
  S.update((s) => {
    const ref = item.kind === "block" ? s.plans[item.d].blocks[item.i] : s.todos[item.d].find((t) => t.id === item.id);
    if (action === "done") ref.done = true;
    else if (action === "drop") ref.dropped = true;
    else if (action === "move") {
      ref.dropped = true; ref.movedTo = target;
      (s.todos[target] ||= []).push({ id: S.uid(), text: item.text, done: false, courseId: item.courseId, from: item.d });
    }
  });
}

// Échéances et événements à venir (examens compris)
export function upcomingEvents(n = 7) {
  const today = P.todayISO(), lim = P.addDays(today, n);
  const ev = (st().events || []).filter((e) => e.date >= today && e.date <= lim).map((e) => ({ ...e, kind: "event" }));
  for (const c of st().courses) if (c.examDate && c.examDate >= today && c.examDate <= lim) ev.push({ date: c.examDate, time: c.examTime, text: `Examen — ${c.name}`, kind: "exam", courseId: c.id });
  return ev.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
}

// ---------- Morceaux réutilisés sur l'accueil ----------
export function suspendedHtml() {
  const items = suspended();
  if (!items.length) return "";
  return `<div class="card suspens"><div class="card-h"><h2>Restées en suspens <span class="pill">${items.length}</span></h2>${items.length > 3 ? `<button class="btn sm ghost" data-r="dropall">Tout laisser tomber</button>` : ""}</div>
    <p class="muted small">Ce que tu n'as pas coché. Décide pour chaque tâche : rien ne doit traîner sans décision.</p>
    <ul class="susp">${items.slice(0, 8).map((x, k) => { const c = S.course(x.courseId); return `<li data-k="${k}">
      <div class="susp-t">${c ? `<i class="dot" style="background:${c.color}"></i>` : ""}<b>${esc(x.text)}</b><small>${x.d === P.todayISO() ? "aujourd'hui" : P.fmtDate(x.d, { weekday: "short", day: "numeric", month: "short" })}${x.min ? " · " + hm(x.min) : ""}</small></div>
      <div class="row"><button class="btn sm primary" data-r="done">Je l'ai faite</button>${x.d !== P.todayISO() ? `<button class="btn sm" data-r="today">À aujourd'hui</button>` : ""}<button class="btn sm" data-r="later">Reporter…</button><button class="btn sm ghost" data-r="drop">Laisser tomber</button></div></li>`; }).join("")}</ul>
    ${items.length > 8 ? `<p class="muted small">+ ${items.length - 8} autre(s)</p>` : ""}</div>`;
}
export function bindSuspended(el) {
  const box = el.querySelector(".suspens"); if (!box) return;
  const items = suspended();
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-r]"); if (!b) return;
    if (b.dataset.r === "dropall") { if (confirm(`Laisser tomber les ${items.length} tâches en suspens ?`)) { items.forEach((x) => resolve(x, "drop")); api.route(); } return; }
    const x = items[+b.closest("[data-k]").dataset.k];
    const r = b.dataset.r;
    if (r === "later") {
      const li = b.closest("li");
      li.querySelector(".row").innerHTML = `<input type="date" value="${P.addDays(P.todayISO(), 1)}" min="${P.todayISO()}" style="max-width:170px"><button class="btn sm primary" data-r="go">Reporter</button>`;
      return;
    }
    if (r === "go") { const d = b.previousElementSibling.value; resolve(x, "move", d); toast(`Reporté au ${P.fmtDate(d, { day: "numeric", month: "long" })}`, "ok"); }
    if (r === "done") resolve(x, "done");
    if (r === "today") resolve(x, "move", P.todayISO());
    if (r === "drop") resolve(x, "drop");
    api.route();
  });
}
export function remindersHtml() {
  const ev = upcomingEvents(7);
  return `<div class="card"><div class="card-h"><h2>À ne pas oublier</h2><a class="link" href="#/suivi/objectifs">+ Échéance</a></div>
    ${ev.length ? `<ul class="remind">${ev.map((e) => `<li class="${e.kind}"><span>${P.fmtDate(e.date, { weekday: "short", day: "numeric", month: "short" })}${e.time ? " · " + e.time : ""}</span><b>${esc(e.text)}</b></li>`).join("")}</ul>` : `<p class="muted">Rien dans les 7 prochains jours. Ajoute tes échéances (travaux, réunions, rendez-vous) dans Objectifs.</p>`}</div>`;
}

// ---------- Page Suivi ----------
let weekRef = null;
export function viewSuivi(tab = "semaine") {
  const tabs = [["semaine", "Semaine"], ["blocus", "Blocus"], ["objectifs", "Objectifs"]];
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Suivi</p><h1>${esc(st().motto || "Mon blocus")}</h1>
      <p class="muted">Seules les séances cochées comptent. Une séance seulement programmée ne compte jamais comme faite.</p></div></header>
    <nav class="tabs">${tabs.map(([t, l]) => `<a href="#/suivi/${t}" class="${t === tab ? "on" : ""}">${l}</a>`).join("")}</nav>
    <div id="sv"></div>`);
  const box = $("#sv", el);
  ({ semaine: tabWeek, blocus: tabBlocus, objectifs: tabGoals }[tab] || tabWeek)(box);
}

function goalBars(days, scale = 1) {
  const s = stats(days);
  return `<div class="goals">${st().courses.map((c) => {
    const g = goalOf(c) * 60 * scale, d = s.byCourse[c.id].done;
    return `<div class="goal"><div class="goal-h"><span><i class="dot" style="background:${c.color}"></i>${esc(c.name)}</span><b>${hm(d)} / ${hm(g)} · ${pct(d, g)} %</b></div>
      <div class="bar" style="--c:${c.color}"><i style="width:${Math.min(100, pct(d, g))}%"></i></div></div>`;
  }).join("")}</div>`;
}

function tabWeek(box) {
  const today = P.todayISO();
  const ref = weekRef || today;
  const days = weekDays(ref);
  const s = stats(days);
  const thisWeek = days.includes(today);
  box.innerHTML = `
    <div class="card"><div class="day-nav"><button class="icon" data-w="-7">‹</button>
      <h2>${P.fmtDate(days[0], { day: "numeric", month: "short" })} — ${P.fmtDate(days[6], { day: "numeric", month: "long", year: "numeric" })}${thisWeek ? " <span class='pill'>cette semaine</span>" : ""}</h2>
      <button class="icon" data-w="7">›</button></div>
      <h3>Objectifs de la semaine</h3>${goalBars(days)}</div>

    <div class="card"><div class="card-h"><h2>Planning de la semaine</h2>
      <div class="row"><span class="muted small">Glisse un bloc vers un autre jour pour le déplacer</span><button class="btn sm" data-a="fill">⚡ Planifier les jours vides</button></div></div>
      <div class="wgrid">${days.map((d) => {
        const plan = st().plans[d];
        const ex = st().courses.filter((c) => c.examDate === d);
        const todos = st().todos[d] || [];
        return `<div class="wcol ${d === today ? "today" : ""}" data-day="${d}">
          <div class="wcol-h"><span>${P.fmtDate(d, { weekday: "short" })}</span><b>${P.fmtDate(d, { day: "numeric" })}</b></div>
          ${ex.map((c) => `<div class="wexam" style="--c:${c.color}">🎓 ${esc(c.short)}</div>`).join("")}
          ${todos.filter((t) => !t.dropped).map((t) => `<label class="wtodo ${t.done ? "done" : ""}"><input type="checkbox" data-td="${d}|${t.id}" ${t.done ? "checked" : ""}>★ ${esc(t.text)}</label>`).join("")}
          ${(plan?.blocks || []).map((b, i) => (!isWork(b) || b.dropped) ? "" : `<div class="wblock ${b.done ? "done" : ""}" draggable="true" data-b="${d}|${i}" style="--c:${S.course(b.courseId)?.color || "var(--ink-3)"}">
            <label><input type="checkbox" data-wb="${d}|${i}" ${b.done ? "checked" : ""}><small>${b.start}–${b.end}</small></label><span title="${esc(b.task)}">${esc(b.task)}</span></div>`).join("")}
          ${!plan && !ex.length ? `<button class="wempty" data-plan="${d}">+ planifier</button>` : ""}
        </div>`;
      }).join("")}</div></div>

    <div class="card"><div class="card-h"><h2>Bilan de la semaine</h2><span class="muted small">Calculé en direct à partir de tes séances cochées</span></div>
      <div class="kpis">
        <div><span>Prévu</span><b>${hm(s.planned)}</b></div>
        <div><span>Effectué</span><b>${hm(s.done)}</b></div>
        <div class="hl"><span>Réalisation</span><b>${s.rate} %</b></div>
        <div><span>Terminées</span><b>${s.finished}</b></div>
        <div><span>Non terminées</span><b>${s.unfinished}</b></div>
        <div><span>Focus Pomodoro</span><b>${hm(s.focus)}</b></div>
      </div>
      <table class="btable"><thead><tr><th>Cours</th><th>Prévu</th><th>Effectué</th><th>Réalisation</th><th>Objectif</th></tr></thead><tbody>
        ${st().courses.map((c) => { const x = s.byCourse[c.id]; return `<tr><td><i class="dot" style="background:${c.color}"></i>${esc(c.name)}<small>${x.sessions - x.doneSessions ? `${x.sessions - x.doneSessions} séance(s) non effectuée(s)` : ""}</small></td><td>${hm(x.planned)}</td><td>${hm(x.done)}</td>
          <td><div class="mini-bar" style="--c:${c.color}"><i style="width:${pct(x.done, x.planned)}%"></i></div>${pct(x.done, x.planned)} %</td><td>${hm(goalOf(c) * 60)}</td></tr>`; }).join("")}
      </tbody></table>
      <h3 class="mt">Où sont passées tes heures effectuées</h3>
      ${s.done ? `<div class="stack">${st().courses.map((c) => `<i style="flex:${s.byCourse[c.id].done};background:${c.color}"></i>`).join("")}<i style="flex:${s.byCourse.all.done};background:var(--ink-3)"></i></div>
        <div class="legend">${st().courses.map((c) => `<span><i style="background:${c.color}"></i>${esc(c.short)} ${hm(s.byCourse[c.id].done)}</span>`).join("")}${s.byCourse.all.done ? `<span><i style="background:var(--ink-3)"></i>Flashcards ${hm(s.byCourse.all.done)}</span>` : ""}</div>`
      : `<p class="muted">Aucune séance cochée cette semaine pour l'instant.</p>`}
    </div>`;

  box.addEventListener("click", (e) => {
    const w = e.target.closest("[data-w]"); if (w) { weekRef = P.addDays(ref, +w.dataset.w); api.route(); }
    const p = e.target.closest("[data-plan]");
    if (p) { const d = p.dataset.plan; S.update((s) => { s.plans[d] = { ...P.autoPlan(d), generatedAt: Date.now() }; }); api.route(); }
    if (e.target.closest("[data-a=fill]")) {
      let n = 0;
      S.update((s) => { for (const d of days) if (d >= today && !s.plans[d]) { s.plans[d] = { ...P.autoPlan(d), generatedAt: Date.now() }; n++; } });
      toast(n ? `${n} jour(s) planifié(s) ✓` : "Tous les jours sont déjà planifiés", "ok"); api.route();
    }
  });
  box.addEventListener("change", (e) => {
    const wb = e.target.dataset.wb, td = e.target.dataset.td;
    if (wb) { const [d, i] = wb.split("|"); S.update((s) => { s.plans[d].blocks[+i].done = e.target.checked; }); api.route(); }
    if (td) { const [d, id] = td.split("|"); S.update((s) => { s.todos[d].find((t) => t.id === id).done = e.target.checked; }); api.route(); }
  });
  // Glisser-déposer d'un jour à l'autre
  box.addEventListener("dragstart", (e) => { const b = e.target.closest("[data-b]"); if (b) { e.dataTransfer.setData("text/plain", b.dataset.b); b.classList.add("dragging"); } });
  box.addEventListener("dragover", (e) => { const c = e.target.closest(".wcol"); if (c) { e.preventDefault(); $$(".wcol.over", box).forEach((x) => x !== c && x.classList.remove("over")); c.classList.add("over"); } });
  box.addEventListener("drop", (e) => {
    const col = e.target.closest(".wcol"); if (!col) return;
    e.preventDefault();
    const [from, i] = e.dataTransfer.getData("text/plain").split("|"); const to = col.dataset.day;
    if (!from || from === to) { api.route(); return; }
    S.update((s) => {
      const [b] = s.plans[from].blocks.splice(+i, 1);
      s.plans[to] ||= { source: "auto", summary: "Journée composée à la main", blocks: [], tips: [], generatedAt: Date.now() };
      s.plans[to].blocks.push(b);
      s.plans[to].blocks.sort((x, y) => x.start.localeCompare(y.start));
    });
    toast(`Déplacé au ${P.fmtDate(to, { weekday: "long", day: "numeric" })}`, "ok"); api.route();
  });
}

// Feuille de route du blocus en phases + jour par jour + jalons
function phases() {
  const today = P.todayISO();
  const ex = st().courses.filter((c) => c.examDate).sort((a, b) => a.examDate.localeCompare(b.examDate));
  if (!ex.length) return [];
  const start = Object.keys(st().plans).sort()[0] < today ? Object.keys(st().plans).sort()[0] : today;
  const out = [];
  const firstRev = P.addDays(ex[0].examDate, -6);
  if (firstRev > start) out.push({ from: start, to: P.addDays(firstRev, -1), title: "Tout voir une première fois", desc: "Avancer dans les 3 cours, fiches + flashcards au fur et à mesure" });
  ex.forEach((c, k) => {
    const from = k === 0 ? (firstRev > start ? firstRev : start) : P.addDays(ex[k - 1].examDate, 1);
    out.push({ from, to: c.examDate, title: `Objectif ${c.short}`, desc: k === 0 ? "Révisions finales, quiz, exercices types" : "Récupérer, puis révision intensive", color: c.color });
  });
  out.push({ from: P.addDays(ex[ex.length - 1].examDate, 1), to: null, title: "Libre 🎉", desc: "Fin du blocus" });
  return out.map((p) => ({ ...p, now: today >= p.from && (!p.to || today <= p.to), past: p.to && today > p.to }));
}
function autoMilestones(c, srcCount) {
  const g = c.generated || [];
  const quizzes = st().quizResults.filter((q) => q.courseId === c.id);
  return [
    ["Date d'examen confirmée", st().examsConfirmed && !!c.examDate],
    ["Sources ajoutées", srcCount > 0],
    ["Chapitres encodés", c.chapters.length > 0],
    ["Toute la matière vue une fois", c.chapters.length > 0 && c.chapters.every((x) => x.status !== "todo")],
    ["Fiche de synthèse faite", g.some((x) => x.type === "summary")],
    ["Flashcards créées", st().decks.some((d) => d.courseId === c.id && d.cards.length)],
    ["Tout révisé", c.chapters.length > 0 && c.chapters.every((x) => x.status === "revu" || x.status === "ok")],
    ["Un quiz réussi à 80 % ou plus", quizzes.some((q) => q.score / q.total >= 0.8)],
    ["Examen passé", c.examDate && c.examDate < P.todayISO()],
  ];
}
async function tabBlocus(box) {
  const today = P.todayISO();
  const ph = phases();
  const planDays = Object.keys(st().plans).sort();
  const lastExam = st().courses.map((c) => c.examDate).filter(Boolean).sort().pop() || today;
  const from = planDays[0] && planDays[0] < today ? planDays[0] : today;
  const span = Math.min(60, Math.max(0, P.daysBetween(from, lastExam)));
  const days = Array.from({ length: span + 1 }, (_, i) => P.addDays(from, i));
  const max = Math.max(60, ...days.map((d) => stats([d]).planned));
  const all = stats(days);
  const srcCounts = {};
  for (const c of st().courses) srcCounts[c.id] = (await S.listSources(c.id)).length;
  box.innerHTML = `
    <div class="card"><div class="card-h"><h2>Feuille de route</h2><span class="muted small">Calculée à partir de tes dates d'examen</span></div>
      <ol class="phases">${ph.map((p, k) => `<li class="${p.now ? "now" : ""} ${p.past ? "past" : ""}" style="--c:${p.color || "var(--ink)"}">
        <span class="ph-n">${k + 1}</span><div><small>${P.fmtDate(p.from, { day: "numeric", month: "short" })}${p.to ? " — " + P.fmtDate(p.to, { day: "numeric", month: "short" }) : " →"}</small><b>${esc(p.title)}</b><span>${esc(p.desc)}</span></div>${p.now ? `<em>En cours</em>` : p.past ? `<em class="ok">✓</em>` : ""}</li>`).join("")}</ol></div>

    <div class="card"><div class="card-h"><h2>Ton blocus, jour par jour</h2><span class="muted small">${hm(all.done)} effectuées sur ${hm(all.planned)} prévues · ${all.rate} %</span></div>
      <div class="dayrows">${days.map((d) => { const s = stats([d]); const ex = st().courses.find((c) => c.examDate === d); return `<a class="dayrow ${d === today ? "today" : ""}" href="#/plan" data-day="${d}">
        <span>${P.fmtDate(d, { weekday: "short", day: "numeric", month: "short" })}</span>
        <span class="dr-bar">${ex ? `<i class="exam" style="background:${ex.color};width:100%">🎓 ${esc(ex.short)}</i>` : `<i class="pl" style="width:${(s.planned / max) * 100}%"></i><i class="dn" style="width:${(s.done / max) * 100}%"></i>`}</span>
        <small>${ex ? "" : s.planned ? `${hm(s.done)} / ${hm(s.planned)}` : "—"}</small></a>`; }).join("")}</div></div>

    <div class="grid3">${st().courses.map((c) => {
      const auto = autoMilestones(c, srcCounts[c.id]);
      const mine = st().milestones?.[c.id] || [];
      const done = auto.filter((x) => x[1]).length + mine.filter((x) => x.done).length, tot = auto.length + mine.length;
      return `<div class="card ms" data-c="${c.id}"><div class="card-h"><h2><i class="dot" style="background:${c.color}"></i>${esc(c.short)}</h2><span class="count">${done}/${tot}</span></div>
        <ul class="checklist">${auto.map(([t, ok]) => `<li class="${ok ? "done" : ""}"><label><input type="checkbox" disabled ${ok ? "checked" : ""}><span>${t}</span></label></li>`).join("")}
        ${mine.map((m) => `<li class="${m.done ? "done" : ""}"><label><input type="checkbox" data-ms="${m.id}" ${m.done ? "checked" : ""}><span>${esc(m.text)}</span></label><button class="icon" data-rmms="${m.id}">×</button></li>`).join("")}</ul>
        <form class="addtodo"><input name="t" placeholder="+ Mon propre jalon" autocomplete="off"></form></div>`;
    }).join("")}</div>`;
  box.addEventListener("click", (e) => {
    const r = e.target.closest("[data-day]"); if (r) { api.setPlanDate(r.dataset.day); }
    const rm = e.target.closest("[data-rmms]");
    if (rm) { const cid = rm.closest("[data-c]").dataset.c; S.update((s) => { s.milestones[cid] = s.milestones[cid].filter((m) => m.id !== rm.dataset.rmms); }); api.route(); }
  });
  box.addEventListener("change", (e) => {
    const id = e.target.dataset.ms; if (!id) return;
    const cid = e.target.closest("[data-c]").dataset.c;
    S.update((s) => { s.milestones[cid].find((m) => m.id === id).done = e.target.checked; }); api.route();
  });
  $$(".ms .addtodo", box).forEach((f) => (f.onsubmit = (e) => {
    e.preventDefault(); const v = f.t.value.trim(); if (!v) return;
    const cid = f.closest("[data-c]").dataset.c;
    S.update((s) => { ((s.milestones ||= {})[cid] ||= []).push({ id: S.uid(), text: v, done: false }); }); api.route();
  }));
}

function tabGoals(box) {
  const ev = (st().events || []).slice().sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  box.innerHTML = `
    <div class="two">
      <div class="card"><div class="card-h"><h2>Heures par semaine</h2></div>
        <p class="muted small">Ton objectif de travail hebdomadaire par cours. Laisse vide pour garder la suggestion, calculée sur ce qu'il te reste à voir et le temps avant l'examen.</p>
        <form id="gf" class="form">${st().courses.map((c) => `<label class="goal-in"><span><i class="dot" style="background:${c.color}"></i>${esc(c.name)}</span>
          <input type="number" min="0" max="80" step="0.5" name="${c.id}" value="${st().goals?.[c.id] ?? ""}" placeholder="${suggestedGoal(c)} (suggéré)"><em>h / sem.</em></label>`).join("")}
          <label>Ma phrase de motivation<input name="motto" value="${esc(st().motto || "")}" placeholder="Ex. Une case à la fois. Trois examens, trois victoires."></label>
          <button class="btn primary">Enregistrer</button></form></div>
      <div class="card"><div class="card-h"><h2>Échéances & événements</h2></div>
        <p class="muted small">Travaux à rendre, réunions de groupe, rendez-vous… Ils apparaissent dans « À ne pas oublier » et l'assistant en tient compte.</p>
        <form id="ef" class="addc"><input type="date" name="date" required value="${P.todayISO()}" style="max-width:160px"><input type="time" name="time" style="max-width:110px"><input name="text" placeholder="Ex. Rendre le travail de groupe" required><button class="btn primary">Ajouter</button></form>
        <ul class="remind">${ev.map((e) => `<li class="${e.date < P.todayISO() ? "past" : ""}"><span>${P.fmtDate(e.date, { weekday: "short", day: "numeric", month: "short" })}${e.time ? " · " + e.time : ""}</span><b>${esc(e.text)}</b><button class="icon" data-rmev="${e.id}">×</button></li>`).join("") || `<li class="muted">Aucune échéance.</li>`}</ul></div>
    </div>`;
  $("#gf", box).onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { s.goals ||= {}; for (const c of s.courses) { const v = f.get(c.id); if (v === "") delete s.goals[c.id]; else s.goals[c.id] = +v; } s.motto = f.get("motto").trim(); });
    toast("Objectifs enregistrés ✓", "ok"); api.route();
  };
  $("#ef", box).onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    S.update((s) => { (s.events ||= []).push({ id: S.uid(), date: f.get("date"), time: f.get("time") || "", text: f.get("text") }); }); api.route();
  };
  box.addEventListener("click", (e) => { const r = e.target.closest("[data-rmev]"); if (r) { S.update((s) => { s.events = s.events.filter((x) => x.id !== r.dataset.rmev); }); api.route(); } });
}
