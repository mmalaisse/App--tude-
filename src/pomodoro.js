// Minuteur Pomodoro global (survit aux changements de page et au rechargement).
import { get, update, course } from "./store.js";
import { todayISO } from "./planner.js";
import { beep, toast } from "./ui.js";

const LABEL = { work: "Focus", short: "Pause courte", long: "Grande pause" };
export const phaseLabel = (p) => LABEL[p];

export function timer() {
  const t = get().timer;
  if (t) return t;
  return { phase: "work", running: false, remaining: get().settings.pomodoro.work * 60, count: 0, courseId: get().courses[0]?.id || "", task: "" };
}

export function remaining() {
  const t = timer();
  if (t.running) return Math.max(0, Math.round((t.endsAt - Date.now()) / 1000));
  return t.remaining;
}

const dur = (phase) => get().settings.pomodoro[phase === "work" ? "work" : phase] * 60;

export function start(opts = {}) {
  update((s) => {
    const t = { ...timer(), ...opts };
    if (opts.courseId || opts.task !== undefined) { t.phase = "work"; t.remaining = dur("work"); }
    t.running = true;
    if (t.phase === "work" && !t.workId) t.workId = Date.now();
    if (t.countDate !== todayISO()) { t.count = 0; t.countDate = todayISO(); }
    t.endsAt = Date.now() + t.remaining * 1000;
    s.timer = t;
  });
  if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
}
export function pause() {
  update((s) => { const t = timer(); t.remaining = remaining(); t.running = false; s.timer = t; });
}
export function reset() {
  update((s) => { const t = timer(); t.running = false; t.remaining = dur(t.phase); t.workId = null; s.timer = t; });
}
export function setPhase(phase) {
  update((s) => { const t = timer(); t.phase = phase; t.running = false; t.remaining = dur(phase); t.workId = null; s.timer = t; });
}
export function setMeta(meta) {
  update((s) => { s.timer = { ...timer(), ...meta }; });
}
export function skip() { complete(true); }
let extras = () => null;
export const setLogExtras = (f) => { extras = f; };
// Sessions terminées aujourd'hui / un jour donné
export const sessions = (date = todayISO()) => get().pomodoroLog.filter((l) => l.date === date);
export const cyclePos = () => { const t = timer(); return t.countDate === todayISO() ? t.count % get().settings.pomodoro.longEvery : 0; };

function complete(skipped = false) {
  const t = timer();
  const p = get().settings.pomodoro;
  update((s) => {
    if (t.phase === "work" && !skipped) {
      s.pomodoroLog.push({ date: todayISO(), courseId: t.courseId, minutes: p.work, task: t.task, at: Date.now(), ...(extras(t.workId) || {}) });
    }
    let next, count = t.count;
    if (t.phase === "work") { if (!skipped) count++; next = !skipped && count % p.longEvery === 0 ? "long" : "short"; }
    else next = "work";
    s.timer = { ...t, workId: null, phase: next, count, running: !skipped && next !== "work" ? true : false, remaining: dur(next) };
    if (s.timer.running) s.timer.endsAt = Date.now() + s.timer.remaining * 1000;
  });
  if (!skipped) {
    beep();
    const msg = t.phase === "work" ? `Pomodoro terminé (${course(t.courseId)?.short || ""}) ! Pause.` : "Pause finie, on s'y remet 💪";
    toast(msg, "ok");
    if ("Notification" in window && Notification.permission === "granted") new Notification("Blocus Hub", { body: msg });
  }
}

export function fmt(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

const tickers = new Set();
export const onTick = (f) => { tickers.add(f); return () => tickers.delete(f); };
setInterval(() => {
  const t = get().timer;
  if (t?.running && Date.now() >= t.endsAt) complete();
  tickers.forEach((f) => f());
}, 500);

export function minutesToday(courseId) {
  const d = todayISO();
  return get().pomodoroLog.filter((l) => l.date === d && (!courseId || l.courseId === courseId)).reduce((s, l) => s + l.minutes, 0);
}
