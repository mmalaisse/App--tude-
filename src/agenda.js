// Planning façon « Mon année » : Jour / Semaine / Progression.
// Rien n'est figé : on glisse les blocs (heure et jour), on les étire, on les modifie, on reporte les tâches.
// L'IA propose l'horaire ET des tâches concrètes pour chaque jour ; tout peut partir dans Google Agenda.
import * as S from "./store.js";
import * as P from "./planner.js";
import * as AI from "./ai.js";
import * as T from "./pomodoro.js";
import * as SV from "./suivi.js";
import * as G from "./gcal.js";
import { esc, toast, modal } from "./ui.js";

const st = () => S.get();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let api; // { render, route, go, busy }
export const setApi = (a) => { api = a; };

const TYPES = ["apprendre", "reviser", "exercices", "quiz", "flashcards", "bilan", "pause", "repas", "examen"];
const ICON = { apprendre: "📖", reviser: "🔁", quiz: "❓", flashcards: "🃏", exercices: "✏️", pause: "☕", repas: "🍽️", examen: "🎓", bilan: "✅" };
const SNAP = 15;
let day = null, weekRef = null;
const today = () => P.todayISO();
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const colorOf = (b) => S.course(b.courseId)?.color || (b.courseId === "all" ? "var(--accent)" : "#a1a1aa");
const isWork = (b) => !["pause", "repas", "examen"].includes(b.type);
const range = () => { const s = st().settings; return { from: Math.max(0, Math.floor(P.toMin(s.dayStart) / 60) * 60 - 60), to: Math.min(24 * 60, Math.ceil(P.toMin(s.dayEnd) / 60) * 60 + 60) }; };

// Donne un identifiant stable à chaque bloc (pour Google Agenda et le glisser-déposer)
function ensureIds(days) {
  let need = false;
  for (const d of days) for (const b of st().plans[d]?.blocks || []) if (!b.id) need = true;
  if (need) S.update((s) => { for (const d of days) for (const b of s.plans[d]?.blocks || []) b.id ||= S.uid(); });
}
const plan = (d) => st().plans[d];
const emptyPlan = () => ({ source: "manuel", summary: "Journée composée à la main", blocks: [], tips: [], generatedAt: Date.now() });
const findBlock = (s, id) => { for (const [d, p] of Object.entries(s.plans)) { const i = (p.blocks || []).findIndex((b) => b.id === id); if (i >= 0) return { d, i, b: p.blocks[i] }; } return null; };
const sortBlocks = (p) => p.blocks.sort((x, y) => x.start.localeCompare(y.start));
const todos = (d) => (st().todos[d] || []).filter((t) => !t.dropped);

// ---------- IA ----------
export function applyAI(s, d, r) {
  const prev = s.plans[d];
  const keep = (prev?.blocks || []).filter((b) => b.done || b.manual); // ce que tu as coché ou placé toi-même reste
  const blocks = [...keep, ...(r.blocks || []).filter((b) => !keep.some((k) => k.start < b.end && b.start < k.end)).map((b) => ({ ...b, id: S.uid() }))];
  s.plans[d] = { source: "ia", generatedAt: Date.now(), summary: r.summary || "", tips: r.tips || prev?.tips || [], blocks };
  sortBlocks(s.plans[d]);
  const list = (s.todos[d] ||= []);
  for (const t of r.tasks || []) {
    if (list.some((x) => x.text.trim().toLowerCase() === t.text.trim().toLowerCase())) continue;
    list.push({ id: S.uid(), text: t.text, done: false, courseId: S.course(t.courseId) ? t.courseId : "", minutes: t.minutes || 0, prio: t.priority === "haute", ai: true });
  }
}
async function aiDay(d, btn) {
  if (!S.aiKey()) return toast("Ajoute ta clé IA gratuite (Gemini) dans Réglages.", "err");
  api.busy(btn, true, "L'IA organise ta journée…");
  try {
    const ctx = P.planContext(d, $("#remarks")?.value || "");
    ctx.deja_fixe = (plan(d)?.blocks || []).filter((b) => b.done || b.manual).map((b) => `${b.start}-${b.end} ${b.task}`);
    const r = await AI.planDay(S.aiKey(), ctx);
    if (!Array.isArray(r?.blocks)) throw new Error("Réponse de l'IA inattendue, réessaie.");
    S.update((s) => applyAI(s, d, r));
    toast("Journée planifiée ✨ (horaire + tâches)", "ok"); api.route();
  } catch (e) { toast(e.message, "err"); api.busy(btn, false); }
}
async function aiWeek(days, btn) {
  if (!S.aiKey()) return toast("Ajoute ta clé IA gratuite (Gemini) dans Réglages.", "err");
  const todo = days.filter((d) => d >= today());
  if (!todo.length) return toast("Cette semaine est passée.", "err");
  api.busy(btn, true, "L'IA organise ta semaine… (≈ 1 min)");
  try {
    const ctx = P.planContext(todo[0], $("#remarks")?.value || "");
    ctx.jours_a_planifier = todo.map((d) => ({ date: d, jour: P.fmtDate(d), examens_ce_jour: st().courses.filter((c) => c.examDate === d).map((c) => c.name), deja_fixe: (plan(d)?.blocks || []).filter((b) => b.done || b.manual).map((b) => `${b.start}-${b.end} ${b.task}`), echeances: (st().events || []).filter((e) => e.date === d).map((e) => e.text) }));
    const r = await AI.planWeek(S.aiKey(), ctx);
    let n = 0;
    S.update((s) => { for (const x of r.days || []) if (todo.includes(x.date)) { applyAI(s, x.date, x); n++; } });
    toast(`${n} jour(s) planifié(s) ✨`, "ok"); api.route();
  } catch (e) { toast(e.message, "err"); api.busy(btn, false); }
}

// ---------- Éditeur de bloc ----------
function editBlock(d, id, preset) {
  const cur = id ? plan(d).blocks.find((b) => b.id === id) : { start: preset?.start || "09:00", end: preset?.end || "10:00", task: "", courseId: st().courses[0]?.id || "none", type: "apprendre" };
  modal(`<h2>${id ? "Modifier le bloc" : "Nouveau bloc"}</h2>
    <form class="form" id="bf">
      <label>Tâche<input name="task" value="${esc(cur.task)}" placeholder="Ex. Chapitre 3 — exercices" required></label>
      <div class="row"><label style="flex:1">Jour<input type="date" name="day" value="${d}"></label><label style="flex:1">Début<input type="time" name="start" value="${cur.start}" step="900"></label><label style="flex:1">Fin<input type="time" name="end" value="${cur.end}" step="900"></label></div>
      <div class="row"><label style="flex:1">Cours<select name="courseId"><option value="none">— aucun —</option>${st().courses.map((c) => `<option value="${c.id}" ${c.id === cur.courseId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="all" ${cur.courseId === "all" ? "selected" : ""}>Tous (flashcards)</option></select></label>
      <label style="flex:1">Type<select name="type">${TYPES.map((t) => `<option ${t === cur.type ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
      <div class="row"><button class="btn primary">Enregistrer</button>${id ? `<button type="button" class="btn ghost" id="bdel">Supprimer</button><a class="btn ghost" target="_blank" rel="noopener" id="bgc">📅 Ajouter à Google Agenda</a>` : ""}</div>
    </form>`, (m, close) => {
    if (id) {
      const it = G.items([d]).find((x) => x.key === "b-" + id);
      if (it) $("#bgc", m).href = G.addLink(it); else $("#bgc", m).remove();
      $("#bdel", m).onclick = () => { S.update((s) => { const f = findBlock(s, id); if (f) s.plans[f.d].blocks.splice(f.i, 1); }); close(); api.route(); };
    }
    $("#bf", m).onsubmit = (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      if (P.toMin(f.end) <= P.toMin(f.start)) return toast("La fin doit être après le début.", "err");
      S.update((s) => {
        let b;
        if (id) { const x = findBlock(s, id); b = s.plans[x.d].blocks.splice(x.i, 1)[0]; } else b = { id: S.uid(), done: false };
        Object.assign(b, { task: f.task.trim(), start: f.start, end: f.end, courseId: f.courseId, type: f.type, manual: true });
        (s.plans[f.day] ||= emptyPlan()).blocks.push(b); sortBlocks(s.plans[f.day]);
      });
      close(); api.route();
    };
  });
}

// ---------- Glisser (souris / doigt) : déplacer, étirer, changer de jour ----------
function draggable(root, { pxPerMin, onDrop }) {
  root.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".ablock"); if (!el || e.target.closest("input,button,a")) return;
    const resize = !!e.target.closest(".grip");
    const col0 = el.closest("[data-col]");
    const y0 = e.clientY, top0 = el.offsetTop, h0 = el.offsetHeight;
    let moved = false, col = col0;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dy = ev.clientY - y0;
      if (!moved && Math.abs(dy) < 4 && Math.abs(ev.clientX - e.clientX) < 4) return;
      moved = true; el.classList.add("dragging");
      const snap = (px) => Math.round(px / pxPerMin / SNAP) * SNAP * pxPerMin;
      if (resize) el.style.height = Math.max(SNAP * pxPerMin, h0 + snap(dy)) + "px";
      else {
        el.style.top = top0 + snap(dy) + "px";
        const over = document.elementsFromPoint(ev.clientX, ev.clientY).filter((x) => !el.contains(x)).map((x) => x.closest?.("[data-col]")).find(Boolean);
        if (over && over !== col) { col = over; col.querySelector(".acol-body").appendChild(el); }
      }
    };
    const up = () => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      if (!moved) return; // simple clic → géré par click
      el.dataset.dragged = "1"; setTimeout(() => delete el.dataset.dragged, 50);
      const r = range();
      const start = r.from + Math.round(el.offsetTop / pxPerMin / SNAP) * SNAP;
      const len = Math.round(el.offsetHeight / pxPerMin / SNAP) * SNAP;
      onDrop(el.dataset.id, col.dataset.col, P.toHHMM(Math.max(0, start)), P.toHHMM(Math.min(24 * 60 - 1, start + len)));
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  });
}
function moveBlock(id, toDay, start, end) {
  S.update((s) => {
    const f = findBlock(s, id); if (!f) return;
    const [b] = s.plans[f.d].blocks.splice(f.i, 1);
    Object.assign(b, { start, end, manual: true });
    (s.plans[toDay] ||= emptyPlan()).blocks.push(b); sortBlocks(s.plans[toDay]);
  });
  api.route();
}

function blockHtml(b, r, ppm, compact) {
  const top = (P.toMin(b.start) - r.from) * ppm, h = Math.max(18, (P.toMin(b.end) - P.toMin(b.start)) * ppm - 2);
  const c = S.course(b.courseId);
  return `<div class="ablock t-${b.type} ${b.done ? "done" : ""} ${isWork(b) ? "" : "soft"}" data-id="${b.id}" style="top:${top}px;height:${h}px;--c:${colorOf(b)}" title="${esc(b.start + "–" + b.end + " " + b.task)}">
    <div class="ab-top">${isWork(b) ? `<input type="checkbox" data-done="${b.id}" ${b.done ? "checked" : ""} title="Fait">` : ""}<small>${b.start}–${b.end}</small>${!compact && isWork(b) ? `<button class="icon xs" data-go="${b.id}" title="Lancer un Pomodoro">▶</button>` : ""}</div>
    <div class="ab-t">${ICON[b.type] || ""} ${esc(b.task)}${c && !compact ? ` <span class="muted">· ${esc(c.short)}</span>` : ""}</div>
    <span class="grip" title="Étirer"></span></div>`;
}
function gridHtml(days, ppm, compact) {
  const r = range(), H = (r.to - r.from) * ppm, t = today(), nm = nowMin();
  const hours = []; for (let m = r.from; m < r.to; m += 60) hours.push(m);
  return `<div class="agrid ${compact ? "week" : "day"}" style="--h:${H}px">
    <div class="ahours">${hours.map((m) => `<span style="top:${(m - r.from) * ppm}px">${P.toHHMM(m).slice(0, 2)}h</span>`).join("")}</div>
    ${days.map((d) => `<div class="acol ${d === t ? "today" : ""}" data-col="${d}">
      <div class="acol-body" style="height:${H}px">${hours.map((m) => `<i class="hline" style="top:${(m - r.from) * ppm}px"></i>`).join("")}
        ${d === t && nm >= r.from && nm <= r.to ? `<i class="nowline" style="top:${(nm - r.from) * ppm}px"></i>` : ""}
        ${(plan(d)?.blocks || []).filter((b) => !b.dropped).map((b) => blockHtml(b, r, ppm, compact)).join("")}
      </div></div>`).join("")}
  </div>`;
}
function bindGrid(el, ppm) {
  draggable(el, { pxPerMin: ppm, onDrop: moveBlock });
  el.addEventListener("click", (e) => {
    const cb = e.target.closest("[data-done]");
    if (cb) { S.update((s) => { const f = findBlock(s, cb.dataset.done); if (f) f.b.done = cb.checked; }); api.route(); return; }
    const go = e.target.closest("[data-go]");
    if (go) { const f = findBlock(st(), go.dataset.go); if (f) { if (f.b.type === "flashcards") return api.go("#/cards/review"); T.start({ courseId: S.course(f.b.courseId) ? f.b.courseId : T.timer().courseId, task: f.b.task }); api.go("#/pomo"); } return; }
    const bl = e.target.closest(".ablock");
    if (bl) { if (!bl.dataset.dragged) editBlock(bl.closest("[data-col]").dataset.col, bl.dataset.id); return; }
    const body = e.target.closest(".acol-body");
    if (body) { // clic sur un créneau vide → nouveau bloc à cette heure
      const r = range(), y = e.clientY - body.getBoundingClientRect().top;
      const s = r.from + Math.floor(y / ppm / 30) * 30;
      editBlock(body.closest("[data-col]").dataset.col, null, { start: P.toHHMM(s), end: P.toHHMM(Math.min(24 * 60 - 1, s + 60)) });
    }
  });
}

// ---------- Tâches (proposées par l'IA ou ajoutées) : cocher, reporter, laisser tomber ----------
function tasksHtml(d) {
  const list = todos(d);
  return `<div class="card"><div class="card-h"><h2>Tâches du jour</h2><span class="muted small">${list.filter((t) => t.done).length} / ${list.length} faites</span></div>
    ${list.length ? `<ul class="atasks">${list.map((t) => { const c = S.course(t.courseId); return `<li class="${t.done ? "done" : ""}" data-t="${t.id}">
      <label><input type="checkbox" data-tdone ${t.done ? "checked" : ""}>${c ? `<i class="dot" style="background:${c.color}"></i>` : ""}<span>${esc(t.text)}</span></label>
      <span class="atmeta">${t.prio ? `<span class="pill warn">important</span>` : ""}${t.minutes ? `<small>${SV.hm(t.minutes)}</small>` : ""}${t.ai ? `<small title="Proposée par l'IA">✨</small>` : ""}${t.from ? `<small title="Reportée">↪</small>` : ""}</span>
      ${t.done ? "" : `<span class="atact"><button class="btn xs" data-tmv="1">Demain</button><button class="btn xs" data-tlater>Reporter…</button><button class="btn xs ghost" data-tdrop title="Laisser tomber">✕</button></span>`}</li>`; }).join("")}</ul>`
    : `<p class="muted small">Aucune tâche. Demande à l'IA de planifier ta journée : elle te propose des tâches concrètes, que tu peux cocher ou reporter.</p>`}
    <form class="row mt" id="tadd"><input name="t" placeholder="+ Ajouter une tâche" style="flex:1"><button class="btn sm">Ajouter</button></form></div>`;
}
function bindTasks(el, d) {
  el.addEventListener("submit", (e) => {
    if (e.target.id !== "tadd") return;
    e.preventDefault(); const t = new FormData(e.target).get("t").trim(); if (!t) return;
    S.update((s) => { (s.todos[d] ||= []).push({ id: S.uid(), text: t, done: false }); }); api.route();
  });
  el.addEventListener("click", (e) => {
    const li = e.target.closest("[data-t]"); if (!li) return;
    const id = li.dataset.t;
    const upd = (f) => { S.update((s) => { const t = (s.todos[d] || []).find((x) => x.id === id); if (t) f(s, t); }); api.route(); };
    const report = (to) => upd((s, t) => { t.dropped = true; t.movedTo = to; (s.todos[to] ||= []).push({ ...t, id: S.uid(), dropped: false, movedTo: undefined, from: d }); toast(`Reporté au ${P.fmtDate(to, { weekday: "long", day: "numeric", month: "long" })}`, "ok"); });
    if (e.target.closest("[data-tdone]")) upd((s, t) => { t.done = e.target.checked; });
    else if (e.target.closest("[data-tmv]")) report(P.addDays(d, 1));
    else if (e.target.closest("[data-tdrop]")) upd((s, t) => { t.dropped = true; });
    else if (e.target.closest("[data-tlater]")) {
      const box = li.querySelector(".atact");
      box.innerHTML = `<input type="date" value="${P.addDays(d, 2)}" min="${today()}"><button class="btn xs primary" data-tgo>OK</button>`;
    } else if (e.target.closest("[data-tgo]")) report(li.querySelector("input[type=date]").value);
  });
}

function googleHtml(days, label) {
  return `<div class="gcal"><b>📅 Google Agenda</b>
    ${G.syncReady() ? `<button class="btn sm primary" data-g="sync">🔄 Synchroniser ${label}</button>` : ""}
    <button class="btn sm" data-g="ics">⬇️ Fichier ${label} (.ics)</button>
    ${G.syncReady() ? "" : `<a class="small" href="#/settings">Activer la synchro automatique</a>`}
    ${st().gcalSyncedAt ? `<small class="muted">dernière synchro ${new Date(st().gcalSyncedAt).toLocaleString("fr-BE", { dateStyle: "short", timeStyle: "short" })}</small>` : ""}</div>`;
}
function bindGoogle(el, days, name) {
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-g]"); if (!b) return;
    ensureIds(days);
    if (b.dataset.g === "ics") { G.downloadIcs(days, name); toast("Fichier prêt : dans Google Agenda › Paramètres › Importer et exporter › Importer.", "ok"); }
    if (b.dataset.g === "sync") {
      api.busy(b, true, "Synchronisation…");
      try { const r = await G.sync(days); toast(`Google Agenda à jour ✓ (${r.created} ajouté(s), ${r.updated} modifié(s), ${r.removed} retiré(s))`, "ok"); }
      catch (err) { toast(err.message, "err"); }
      api.busy(b, false);
    }
  });
}

// ---------- Page ----------
export const tabsHtml = (tab) => `<nav class="tabs">${[["jour", "Journée"], ["semaine", "Semaine"], ["progression", "Progression"], ["dates", "Blocus & dates d'examen"]].map(([k, l]) => `<a href="#/plan/${k}" class="${k === tab ? "on" : ""}">${l}</a>`).join("")}</nav>`;
export function viewAgenda(tab = "jour") {
  const el = api.render(`
    <header class="page-h"><div><p class="eyebrow">Planning</p><h1>${st().motto ? esc(st().motto) : "Ton blocus, une case à la fois."}</h1>
      <p class="muted">Rien n'est figé : glisse, étire, modifie, reporte. Seules les séances cochées comptent dans ta progression.</p></div></header>
    ${tabsHtml(tab)}
    <div id="abox"></div>`);
  const box = $("#abox", el);
  if (tab === "semaine") tabWeek(box); else if (tab === "progression") tabProgress(box); else tabDay(box);
}

function tabDay(box) {
  const d = day || today(), t = today();
  ensureIds([d]);
  const p = plan(d), blocks = (p?.blocks || []).filter((b) => !b.dropped);
  const work = blocks.filter(isWork), list = todos(d);
  const planned = work.reduce((s, b) => s + SV.mins(b), 0), done = work.filter((b) => b.done).reduce((s, b) => s + SV.mins(b), 0);
  const taskPct = list.length ? Math.round((list.filter((x) => x.done).length / list.length) * 100) : SV.pct(done, planned);
  const nm = nowMin(), cur = d === t ? blocks.find((b) => P.toMin(b.start) <= nm && P.toMin(b.end) > nm) : null, next = d === t ? blocks.find((b) => P.toMin(b.start) > nm) : null;
  const PPM = 1.1;
  box.innerHTML = `
    <section class="card"><div class="day-nav"><button class="icon" data-a="prev">‹</button>
      <h2>${P.fmtDate(d)}${d === t ? " <span class='pill'>aujourd'hui</span>" : ""}</h2><button class="icon" data-a="next">›</button>${d !== t ? `<button class="btn sm ghost" data-a="today">Aujourd'hui</button>` : ""}</div>
      <div class="akpi"><b>${taskPct} %</b><div><span>${list.length ? `${list.filter((x) => x.done).length} sur ${list.length} tâches faites` : "de ton planning effectué"}</span><small>${SV.hm(done)} effectuées sur ${SV.hm(planned)} prévues</small></div>
        ${d === t ? `<div class="anow"><small>MAINTENANT</small><b>${cur ? esc(cur.task) : "Temps libre"}</b></div><div class="anow"><small>${next ? "ENSUITE À " + next.start.replace(":", "h") : "ENSUITE"}</small><b>${next ? esc(next.task) : "—"}</b></div>` : ""}</div>
      <div class="plan-actions"><textarea id="remarks" data-draft="remarks" rows="2" placeholder="Pour l'IA (optionnel) : « je commence à 10h », « j'ai du mal avec le chapitre 3 », « soirée libre »…"></textarea>
        <div class="row"><button class="btn primary" data-a="ai">✨ Planifier ma journée avec l'IA</button><button class="btn" data-a="auto">⚡ Plan automatique</button><button class="btn" data-a="add">+ Bloc</button>${p ? `<button class="btn ghost" data-a="clear">Effacer</button>` : ""}</div></div>
      ${p?.summary ? `<p class="plan-sum">${p.source === "ia" ? "✨ " : ""}${esc(p.summary)}</p>` : ""}
    </section>
    <section class="aday">
      <div class="card"><div class="card-h"><h2>Ma journée</h2><span class="muted small">Glisse un bloc pour changer l'heure, tire le bas pour l'allonger, clique pour le modifier</span></div>
        ${blocks.length ? "" : `<p class="muted small">Rien de prévu : clique dans la grille pour ajouter un bloc, ou demande à l'IA.</p>`}
        ${gridHtml([d], PPM, false)}
        ${googleHtml([d], "la journée")}
        ${p?.tips?.length ? `<div class="tips"><h3>Conseils du coach</h3><ul>${p.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}</div>
      <div class="aside">${tasksHtml(d)}${d === t ? SV.suspendedHtml() : ""}${SV.remindersHtml()}</div>
    </section>`;
  bindGrid(box, PPM); bindTasks(box, d); SV.bindSuspended(box); bindGoogle(box, [d], `blocus-${d}.ics`);
  box.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
    if (a === "prev") { day = P.addDays(d, -1); api.route(); }
    if (a === "next") { day = P.addDays(d, 1); api.route(); }
    if (a === "today") { day = null; api.route(); }
    if (a === "auto") { S.update((s) => { s.plans[d] = { ...P.autoPlan(d), generatedAt: Date.now() }; }); toast("Planning généré ✓", "ok"); api.route(); }
    if (a === "clear" && confirm("Effacer le planning de ce jour ?")) { S.update((s) => delete s.plans[d]); api.route(); }
    if (a === "add") editBlock(d, null, { start: P.toHHMM(Math.ceil(Math.max(nowMin(), P.toMin(st().settings.dayStart)) / 30) * 30 % (24 * 60)), end: P.toHHMM(Math.min(24 * 60 - 1, Math.ceil(Math.max(nowMin(), P.toMin(st().settings.dayStart)) / 30) * 30 + 60)) });
    if (a === "ai") aiDay(d, e.target.closest("button"));
  });
}

function tabWeek(box) {
  const t = today(), days = SV.weekDays(weekRef || t);
  ensureIds(days);
  const PPM = 0.75;
  const s = SV.stats(days);
  box.innerHTML = `
    <section class="card"><div class="day-nav"><button class="icon" data-w="-7">‹</button>
      <h2>${P.fmtDate(days[0], { day: "numeric", month: "short" })} — ${P.fmtDate(days[6], { day: "numeric", month: "long", year: "numeric" })}${days.includes(t) ? " <span class='pill'>cette semaine</span>" : ""}</h2><button class="icon" data-w="7">›</button></div>
      <div class="plan-actions"><textarea id="remarks" data-draft="remarks-week" rows="2" placeholder="Pour l'IA (optionnel) : « mercredi après-midi je ne suis pas là », « plus de temps pour la macro »…"></textarea>
        <div class="row"><button class="btn primary" data-a="aiw">✨ Planifier ma semaine avec l'IA</button><button class="btn" data-a="fill">⚡ Remplir les jours vides</button></div></div>
      <h3>Objectifs de la semaine</h3>
      <div class="wgoals">${st().courses.map((c) => { const x = s.byCourse[c.id], g = SV.goalOf(c) * 60; return `<div class="wgoal"><span><i class="dot" style="background:${c.color}"></i>${esc(c.short)}</span><b>${SV.hm(x.done)} / ${SV.hm(g)}</b><div class="mini-bar" style="--c:${c.color}"><i style="width:${Math.min(100, SV.pct(x.done, g))}%"></i></div><small>${SV.pct(x.done, g)} %</small></div>`; }).join("")}</div>
    </section>
    <section class="card">
      <div class="card-h"><h2>Planning</h2><span class="muted small">Glisse un bloc vers une autre heure ou un autre jour · clique dans une case vide pour ajouter</span></div>
      <div class="anotime ahead"><span></span>${days.map((d) => `<div class="acol-h ${d === t ? "today" : ""}"><span>${P.fmtDate(d, { weekday: "short" })}</span><b>${P.fmtDate(d, { day: "numeric" })}</b></div>`).join("")}</div>
      <div class="anotime"><span>Tâches</span>${days.map((d) => `<div class="ant" data-tday="${d}">${st().courses.filter((c) => c.examDate === d).map((c) => `<div class="wexam" style="--c:${c.color}">🎓 ${esc(c.short)}</div>`).join("")}${todos(d).map((x) => `<label class="wtodo ${x.done ? "done" : ""}" draggable="true" data-todo="${d}|${x.id}"><input type="checkbox" data-td="${d}|${x.id}" ${x.done ? "checked" : ""}>${esc(x.text)}</label>`).join("")}</div>`).join("")}</div>
      ${gridHtml(days, PPM, true)}
      ${googleHtml(days, "la semaine")}
    </section>`;
  bindGrid(box, PPM); bindGoogle(box, days, `blocus-semaine-${days[0]}.ics`);
  box.addEventListener("click", (e) => {
    const w = e.target.closest("[data-w]"); if (w) { weekRef = P.addDays(days[0], +w.dataset.w); api.route(); return; }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "aiw") aiWeek(days, e.target.closest("button"));
    if (a === "fill") { let n = 0; S.update((s) => { for (const d of days) if (d >= t && !s.plans[d]) { s.plans[d] = { ...P.autoPlan(d), generatedAt: Date.now() }; n++; } }); toast(n ? `${n} jour(s) planifié(s) ✓` : "Tous les jours sont déjà planifiés", "ok"); api.route(); }
  });
  box.addEventListener("change", (e) => {
    const td = e.target.dataset.td; if (!td) return;
    const [d, id] = td.split("|"); S.update((s) => { s.todos[d].find((x) => x.id === id).done = e.target.checked; }); api.route();
  });
  // tâches sans heure : glisser vers un autre jour = reporter
  box.addEventListener("dragstart", (e) => { const x = e.target.closest("[data-todo]"); if (x) e.dataTransfer.setData("text/todo", x.dataset.todo); });
  box.addEventListener("dragover", (e) => { if (e.target.closest("[data-tday]")) e.preventDefault(); });
  box.addEventListener("drop", (e) => {
    const col = e.target.closest("[data-tday]"); const v = e.dataTransfer.getData("text/todo"); if (!col || !v) return;
    e.preventDefault(); const [from, id] = v.split("|"), to = col.dataset.tday; if (from === to) return;
    S.update((s) => { const i = s.todos[from].findIndex((x) => x.id === id); const [x] = s.todos[from].splice(i, 1); (s.todos[to] ||= []).push({ ...x, from }); });
    toast(`Tâche reportée au ${P.fmtDate(to, { weekday: "long", day: "numeric" })}`, "ok"); api.route();
  });
}

function tabProgress(box) {
  const t = today(), days = SV.weekDays(t), s = SV.stats(days);
  const past = Array.from({ length: 14 }, (_, i) => P.addDays(t, i - 13));
  const series = past.map((d) => { const x = SV.stats([d]); const tl = st().todos[d] || []; return { d, planned: x.planned, done: x.done, tasks: tl.filter((y) => !y.dropped).length, tdone: tl.filter((y) => y.done).length }; });
  const max = Math.max(60, ...series.map((x) => x.planned));
  const allT = days.flatMap((d) => todos(d)), doneT = allT.filter((x) => x.done).length;
  const ST = P.STATUS || [];
  box.innerHTML = `
    <section class="card"><div class="card-h"><h2>Bilan de la semaine</h2><span class="muted small">Seules les séances cochées comptent</span></div>
      <div class="kpis"><div><span>Prévu</span><b>${SV.hm(s.planned)}</b></div><div><span>Effectué</span><b>${SV.hm(s.done)}</b></div><div class="hl"><span>Réalisation</span><b>${s.rate} %</b></div>
        <div><span>Tâches faites</span><b>${doneT} / ${allT.length}</b></div><div><span>Focus Pomodoro</span><b>${SV.hm(s.focus)}</b></div></div></section>
    <section class="card"><div class="card-h"><h2>14 derniers jours</h2><span class="muted small">gris = prévu · couleur = effectué</span></div>
      <div class="pchart">${series.map((x) => `<div class="pc ${x.d === t ? "today" : ""}" title="${P.fmtDate(x.d)} : ${SV.hm(x.done)} / ${SV.hm(x.planned)} · tâches ${x.tdone}/${x.tasks}"><div class="pcb"><i class="pl" style="height:${(x.planned / max) * 100}%"></i><i class="dn" style="height:${(x.done / max) * 100}%"></i></div><small>${P.fmtDate(x.d, { weekday: "narrow" })}${P.fmtDate(x.d, { day: "numeric" })}</small></div>`).join("")}</div></section>
    <section class="card"><div class="card-h"><h2>Avancement par cours</h2></div>
      ${st().courses.map((c) => {
        const ch = c.chapters || [], n = ch.length || 1, cnt = (id) => ch.filter((x) => x.status === id).length;
        const ok = ch.length ? Math.round(((cnt("vu") * 0.4 + cnt("revu") * 0.75 + cnt("ok")) / n) * 100) : 0;
        const left = c.examDate ? P.daysBetween(t, c.examDate) : null;
        return `<div class="pcourse"><div class="row" style="justify-content:space-between"><b><i class="dot" style="background:${c.color}"></i>${esc(c.name)}</b><span class="muted small">${left != null ? (left >= 0 ? `examen dans ${left} j` : "examen passé") : "pas de date"}</span></div>
          <div class="stack">${["ok", "revu", "vu", "todo"].map((id) => `<i class="st-${id}" style="flex:${cnt(id) || 0}"></i>`).join("")}</div>
          <small class="muted">${ch.length ? `${ok} % maîtrisé · ${ST.map((x) => `${x.label} ${cnt(x.id)}`).join(" · ")}` : "Aucun chapitre : ajoute-les dans le cours ou via Personnaliser"} · cette semaine ${SV.hm(s.byCourse[c.id].done)}</small></div>`;
      }).join("")}
      <p class="small"><a href="#/suivi">Voir le suivi complet (feuille de route, objectifs) →</a></p></section>`;
}
