// Google Agenda, sans compte payant :
//  1) lien « Ajouter à Google Agenda » pour un bloc (rien à configurer) ;
//  2) export .ics de la semaine → Google Agenda › Paramètres › Importer (tout d'un coup) ;
//  3) synchronisation automatique (option) : identifiant client OAuth Google gratuit, le site écrit directement dans ton agenda
//     et met à jour les blocs que tu déplaces.
import * as S from "./store.js";
import * as P from "./planner.js";

const st = () => S.get();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Brussels";
const NOT_STUDY = ["pause", "repas"];
const pad = (n) => String(n).padStart(2, "0");
const stamp = (d, hhmm) => d.replace(/-/g, "") + "T" + hhmm.replace(":", "") + "00";

// Les éléments de l'agenda d'une liste de jours : blocs de travail, examens, échéances
export function items(days) {
  const out = [];
  for (const d of days) {
    (st().plans[d]?.blocks || []).forEach((b) => {
      if (NOT_STUDY.includes(b.type) || b.dropped || !b.id) return;
      const c = S.course(b.courseId);
      out.push({ key: "b-" + b.id, date: d, start: b.start, end: b.end, title: `${c ? c.short + " · " : ""}${b.task}`, details: `${b.type}${c ? " — " + c.name : ""}\nCréé par Blocus Hub`, done: !!b.done });
    });
    for (const c of st().courses) if (c.examDate === d) {
      const s = c.examTime || "09:00";
      out.push({ key: "x-" + c.id + "-" + d, date: d, start: s, end: P.toHHMM(Math.min(23 * 60 + 59, P.toMin(s) + 180)), title: `🎓 EXAMEN — ${c.name}`, details: c.examInfo || "" });
    }
    for (const e of st().events || []) if (e.date === d) {
      out.push(e.time ? { key: "e-" + e.id, date: d, start: e.time, end: P.toHHMM(Math.min(23 * 60 + 59, P.toMin(e.time) + 60)), title: "📌 " + e.text, details: "" } : { key: "e-" + e.id, date: d, allDay: true, title: "📌 " + e.text, details: "" });
    }
  }
  return out;
}

// 1) Lien direct (ouvre Google Agenda pré-rempli dans le compte connecté au navigateur)
export function addLink(it) {
  const dates = it.allDay ? `${it.date.replace(/-/g, "")}/${P.addDays(it.date, 1).replace(/-/g, "")}` : `${stamp(it.date, it.start)}/${stamp(it.date, it.end)}`;
  const q = new URLSearchParams({ action: "TEMPLATE", text: it.title, dates, details: it.details || "", ctz: TZ });
  return "https://calendar.google.com/calendar/render?" + q.toString();
}

// 2) Fichier .ics
const icsEsc = (t) => String(t || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
export function ics(list) {
  const now = new Date(), dt = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const ev = list.map((it) => [
    "BEGIN:VEVENT", `UID:${it.key}@blocus-hub`, `DTSTAMP:${dt}`,
    it.allDay ? `DTSTART;VALUE=DATE:${it.date.replace(/-/g, "")}` : `DTSTART;TZID=${TZ}:${stamp(it.date, it.start)}`,
    it.allDay ? `DTEND;VALUE=DATE:${P.addDays(it.date, 1).replace(/-/g, "")}` : `DTEND;TZID=${TZ}:${stamp(it.date, it.end)}`,
    `SUMMARY:${icsEsc(it.title)}`, `DESCRIPTION:${icsEsc(it.details)}`, "END:VEVENT",
  ].join("\r\n"));
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Blocus Hub//FR", "CALSCALE:GREGORIAN", ...ev, "END:VCALENDAR"].join("\r\n");
}
export function downloadIcs(days, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics(items(days))], { type: "text/calendar" }));
  a.download = name; a.click();
}

// 3) Synchronisation automatique (Google Identity Services + API Google Agenda)
let token = null, tokenExp = 0, gisP = null;
const clientId = () => st().settings.gClientId || "";
export const syncReady = () => !!clientId();
function gis() {
  return (gisP ||= new Promise((res, rej) => {
    if (window.google?.accounts?.oauth2) return res();
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => res(); s.onerror = () => { gisP = null; rej(new Error("Impossible de charger la connexion Google (internet ?)")); };
    document.head.appendChild(s);
  }));
}
async function auth() {
  if (token && Date.now() < tokenExp - 60000) return token;
  await gis();
  return new Promise((res, rej) => {
    const c = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: "https://www.googleapis.com/auth/calendar.events",
      callback: (r) => { if (r.error) return rej(new Error("Connexion Google refusée : " + r.error)); token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000; res(token); },
      error_callback: (e) => rej(new Error("Connexion Google annulée" + (e?.type ? " (" + e.type + ")" : ""))),
    });
    c.requestAccessToken({ prompt: token ? "" : "consent" });
  });
}
const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
async function g(method, url, body) {
  const t = await auth();
  const r = await fetch(url, { method, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { token = null; throw new Error("Session Google expirée, réessaie."); }
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`Google Agenda : ${r.status} ${(await r.text()).slice(0, 150)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const toEvent = (it) => ({
  summary: it.title + (it.done ? " ✓" : ""), description: it.details,
  start: it.allDay ? { date: it.date } : { dateTime: `${it.date}T${it.start}:00`, timeZone: TZ },
  end: it.allDay ? { date: P.addDays(it.date, 1) } : { dateTime: `${it.date}T${it.end}:00`, timeZone: TZ },
  colorId: it.key.startsWith("x-") ? "11" : it.done ? "8" : "9",
  extendedProperties: { private: { blocus: "1", blocusKey: it.key } },
  reminders: { useDefault: !it.key.startsWith("b-") },
});
// Met Google Agenda à jour pour ces jours : crée, modifie (bloc déplacé) et supprime (bloc retiré)
export async function sync(days) {
  if (!syncReady()) throw new Error("Ajoute d'abord ton identifiant client Google dans Réglages.");
  const list = items(days);
  const tMin = `${days[0]}T00:00:00Z`, tMax = `${P.addDays(days[days.length - 1], 1)}T23:59:59Z`;
  const q = new URLSearchParams({ privateExtendedProperty: "blocus=1", timeMin: new Date(new Date(tMin).getTime() - 864e5).toISOString(), timeMax: new Date(tMax).toISOString(), maxResults: "2500", singleEvents: "true" });
  const existing = (await g("GET", API + "?" + q))?.items || [];
  const byKey = new Map(existing.map((e) => [e.extendedProperties?.private?.blocusKey, e]));
  let created = 0, updated = 0, removed = 0;
  for (const it of list) {
    const ev = toEvent(it), cur = byKey.get(it.key);
    if (!cur) { await g("POST", API, ev); created++; }
    else {
      byKey.delete(it.key);
      const same = cur.summary === ev.summary && (cur.start?.dateTime || cur.start?.date || "").slice(0, 16) === (ev.start.dateTime || ev.start.date).slice(0, 16) && (cur.end?.dateTime || cur.end?.date || "").slice(0, 16) === (ev.end.dateTime || ev.end.date).slice(0, 16);
      if (!same) { await g("PATCH", `${API}/${cur.id}`, ev); updated++; }
    }
  }
  const inRange = (e) => { const d = (e.start?.dateTime || e.start?.date || "").slice(0, 10); return d >= days[0] && d <= days[days.length - 1]; };
  for (const e of byKey.values()) if (inRange(e)) { await g("DELETE", `${API}/${e.id}`); removed++; }
  S.update((s) => { s.gcalSyncedAt = Date.now(); });
  return { created, updated, removed };
}
