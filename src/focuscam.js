// Capteur de concentration par webcam, 100 % local : l'image ne quitte jamais ton ordinateur et rien n'est enregistré.
// Il ne réagit qu'à deux situations : tu es sur ton TÉLÉPHONE, ou tu as QUITTÉ LA PIÈCE.
// Regarder ailleurs, écrire sur ta feuille, lire tes notes, réfléchir les yeux mi-clos… = tu travailles.
// Signaux : capteur.js (visage, mains, téléphone, corps) dans un worker, plusieurs fois par seconde → fusion dans focusfusion.js.
import * as T from "./pomodoro.js";
import { createFusion, CFG } from "./focusfusion.js";
import { Capteur } from "./capteur.js";
import { toast, alarm, unlockAudio } from "./ui.js";
import * as AI from "./ai.js";

let stream, video, worker = null, local = null, garde = null, fusion = null, essais = 0, partie = 0;
const listeners = new Set();
export const onUpdate = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = () => listeners.forEach((f) => f(state));

// état public
export const state = {
  on: false, loading: false, status: "off", label: "Caméra éteinte", error: "", session: null,
  alerts: true, autoPause: true, phonePause: false, alarmSec: 8, gemini: false,
  phoneFor: 0,     // secondes d'affilée sur le téléphone
  live: null,      // derniers signaux, pour l'affichage (confiances, ce que le capteur voit)
  away: null,      // { since } quand tu es parti
  overlay: true,
};
const LABELS = {
  off: "Caméra éteinte", focus: "Tu travailles ✓", writing: "Tu écris / lis tes notes ✓", phone: "Téléphone 📵",
  absent: "Tu as quitté la pièce 🚶", idle: "En attente d'une session de focus", calib: "Calibrage : regarde ton écran comme quand tu travailles…",
};
let pref = {}; try { pref = JSON.parse(localStorage.getItem("focuscam") || "{}") || {}; } catch { /* réglages illisibles : on repart des valeurs par défaut */ }
const PREFS = ["alerts", "autoPause", "phonePause", "overlay", "alarmSec", "gemini"];
Object.assign(state, { alerts: pref.alerts ?? true, autoPause: pref.autoPause ?? true, phonePause: pref.phonePause ?? false, overlay: pref.overlay ?? true, alarmSec: pref.alarmSec ?? 8, gemini: pref.gemini ?? false });
export function setPref(k, v) {
  state[k] = v;
  sauver(); emit();
}
// ce que le capteur a appris de toi : ta position de travail, ta sensibilité, les objets du décor à ignorer
const appris = { base: pref.base || null, seuil: Math.max(0.45, Math.min(0.8, pref.seuil || CFG.phoneOn)), decor: Array.isArray(pref.decor) ? pref.decor : [] };
function sauver() { try { localStorage.setItem("focuscam", JSON.stringify({ ...Object.fromEntries(PREFS.map((x) => [x, state[x]])), ...appris })); } catch { /* stockage plein : le capteur marche quand même */ } }

export async function start() {
  if (state.on || state.loading) return;
  const moi = ++partie;
  state.loading = true; state.error = ""; emit();
  unlockAudio();
  try {
    // image large : un téléphone tenu à un mètre ne fait que quelques dizaines de pixels en 640
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 }, facingMode: "user" }, audio: false });
    if (moi !== partie) { stream.getTracks().forEach((t) => t.stop()); return; }
    video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.srcObject = stream; video.className = "fc-video";
    document.body.appendChild(video);
    await video.play();
    stream.getVideoTracks()[0].addEventListener("ended", () => { if (state.on) { stop(); state.error = "La caméra s'est coupée (débranchée ou prise par une autre application). Rallume le capteur."; emit(); } });
    fusion = createFusion({ base: appris.base, phoneOn: appris.seuil, decor: appris.decor }); derSig = null;
    await brancher();
    if (moi !== partie) return;
    state.on = true; state.loading = false; state.status = "idle"; state.label = LABELS.calib; dernier = performance.now(); essais = 0;
    garde = setInterval(surveiller, 2000);
    toast("Capteur activé : l'image reste sur ton ordinateur.", "ok");
  } catch (e) {
    if (moi !== partie) return;
    stop();
    state.error = e.name === "NotAllowedError" ? "Accès à la caméra refusé. Autorise-la dans la barre d'adresse (icône 🎥)." : e.name === "NotFoundError" ? "Aucune caméra trouvée." : e.name === "NotReadableError" ? "La caméra est déjà utilisée par une autre application. Ferme-la, puis réessaie." : "Impossible de lancer le capteur : " + e.message;
  }
  emit();
}
let derSig = null, dernier = 0, emis = 0;
// Le worker lit la caméra lui-même quand le navigateur le permet (Chrome, Edge) : le suivi continue onglet caché.
async function brancher() {
  debrancher();
  try {
    const w = new Worker(new URL("capteur.js", location.href)); worker = w;
    await new Promise((ok, ko) => {
      const fini = setTimeout(() => ko(new Error("chargement trop long")), 45000);
      w.onmessage = ({ data }) => { if (data.type === "pret") { clearTimeout(fini); ok(); } else if (data.type === "echec") { clearTimeout(fini); ko(new Error(data.message)); } };
      w.onerror = (e) => { clearTimeout(fini); ko(new Error(e.message || "worker")); };
      w.postMessage({ type: "init", base: location.href.split("#")[0] });
    });
    if (worker !== w || !stream) return w.terminate();
    w.onerror = null; w.onmessage = ({ data }) => { if (worker === w) recu(data); };
    const piste = stream.getVideoTracks()[0];
    if ("MediaStreamTrackProcessor" in window) { const p = new MediaStreamTrackProcessor({ track: piste, maxBufferSize: 1 }); w.postMessage({ type: "flux", readable: p.readable }, [p.readable]); }
    else w.postMessage({ type: "tic" });
  } catch (e) { // pas de worker possible : tout se fait dans la page, plus lentement
    console.warn("Capteur : worker indisponible,", e.message); worker?.terminate(); worker = null;
    const c = new Capteur(); await c.init(location.href.split("#")[0]); const t0 = performance.now(); let err = 0; clearInterval(local);
    local = setInterval(() => { if (!video || video.readyState < 2) return; try { recu({ type: "sig", sig: c.lire(video, video.videoWidth, video.videoHeight, (performance.now() - t0) / 1000), ms: 0 }); err = 0; } catch (x) { if (++err > 5) recu({ type: "panne", message: x.message }); } }, 220);
  }
}
function debrancher() { clearInterval(local); local = null; if (worker) { const w = worker; worker = null; w.onmessage = w.onerror = null; w.postMessage({ type: "stop" }); setTimeout(() => w.terminate(), 1500); } }
async function recu(d) {
  if (d.type === "sig") { dernier = performance.now(); state.ms = d.ms; step(d.sig); }
  else if (d.type === "image?") { const w = worker; let image = null; try { image = await createImageBitmap(video); } catch { /* pas encore d'image */ } if (worker === w && w) w.postMessage({ type: "image", image }, image ? [image] : []); else image?.close(); }
  else if (d.type === "panne" || d.type === "fin") relancer(d.message || "la caméra ne donne plus d'image");
}
function surveiller() { if (state.on && performance.now() - dernier > 7000) relancer("plus d'image depuis 7 s"); }
// une panne n'est plus silencieuse : on relance deux fois, puis on le dit
async function relancer(pourquoi) {
  if (!state.on || state.relance) return;
  if (++essais > 2) { stop(); state.error = "Le capteur s'est arrêté (" + pourquoi + "). Rallume-le."; toast("Le capteur de concentration s'est arrêté. Rallume-le.", "err"); return emit(); }
  state.relance = true; dernier = performance.now() + 40000; try { await brancher(); } catch (e) { console.error(e); } dernier = performance.now(); state.relance = false;
}
export function stop() {
  partie++; clearInterval(garde); garde = null; debrancher();
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  video?.remove(); video = null;
  hideBig(); state.phoneFor = 0; alarmAt = 0;
  state.on = false; state.loading = false; state.status = "off"; state.label = LABELS.off; state.live = null; state.away = null; emit();
}
export const videoEl = () => video;
export const recalibrate = () => { fusion?.recalibrate(); appris.base = null; appris.decor = []; if (fusion) fusion.memory.decor = []; sauver(); toast("Recalibrage : regarde ton écran normalement quelques secondes.", "ok"); };

// Tes corrections règlent le capteur pour toi (gardées sur cet appareil)
export function corriger(phone) {
  if (!fusion) return;
  if (phone) { appris.seuil = Math.max(0.45, appris.seuil - 0.05); fusion.external(true, 6); toast("Noté : je serai plus attentif au téléphone.", "ok"); }
  else { appris.seuil = Math.min(0.8, appris.seuil + 0.05); appris.decor = fusion.pasTelephone(); state.phoneFor = 0; hideBig(); toast("Noté : je ne réagirai plus à ça.", "ok"); }
  sauver(); const m = fusion.memory; const b = fusion; fusion = createFusion({ base: m.base, phoneOn: appris.seuil, decor: appris.decor }); Object.assign(fusion.memory, { faceAt: m.faceAt, t: m.t, vetoUntil: m.vetoUntil, boostUntil: m.boostUntil, phoneConf: phone ? m.phoneConf : 0 }); void b;
}

// ---- compteurs de la session de focus en cours ----
let warned = {}, alarmAt = 0, gAt = 0, gN = 0, gBusy = false;
function sessionFor(key) {
  if (!state.session || state.session.key !== key) state.session = { key, focus: 0, total: 0, distractions: { absent: 0, phone: 0 }, phoneSec: 0, absentSec: 0, timeline: [] };
  return state.session;
}
// Stats à joindre au pomodoro terminé
export function sessionStats(workId) {
  const s = state.session;
  if (!s || s.key !== workId || s.total < 30) return null;
  return { focusPct: Math.round((s.focus / s.total) * 100), distractions: { ...s.distractions }, phoneMin: Math.round(s.phoneSec / 6) / 10, absentMin: Math.round(s.absentSec / 6) / 10 };
}

// Alarme téléphone : pas de bip au début (le capteur confirme), puis une sirène forte et longue
// si tu restes sur ton téléphone plus de « alarmSec » secondes (8 s par défaut), répétée tant que tu ne le poses pas.
function phoneAlarm(r, now, dt) {
  state.phoneFor = r.status === "phone" ? state.phoneFor + dt : 0;
  if (!state.alerts || r.status !== "phone") { if (r.status !== "phone") { alarmAt = 0; hideBig(); } return; }
  if (state.phoneFor >= state.alarmSec && now - alarmAt > 15000) {
    alarmAt = now;
    alarm(3, "Pose ton téléphone. Retour au travail.");
    showBig();
    if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification("📵 Pose ton téléphone", { body: "Tu es sur ton téléphone depuis plus de " + state.alarmSec + " s." });
  }
}
function showBig() {
  let el = document.getElementById("fcbig");
  if (!el) { el = document.createElement("div"); el.id = "fcbig"; el.className = "fcbig"; el.innerHTML = `<div><b>📵 Pose ton téléphone</b><span>Tu es dessus depuis plus de ${state.alarmSec} secondes. Retour au travail 💪</span></div>`; el.onclick = hideBig; document.body.appendChild(el); }
}
function hideBig() { document.getElementById("fcbig")?.remove(); }

// Vérification par Gemini (option) : en cas de doute, une petite image part à Gemini, qui confirme ou non.
async function geminiCheck(r, now) {
  if (!state.gemini || gBusy || !AI.provider()) return;
  const doubt = r.status !== "phone" ? r.phoneConf > 0.25 || r.doute > 0.3 : state.phoneFor > 2 && state.phoneFor < state.alarmSec;
  if (!doubt || now - gAt < 9000 || gN > 400) return;
  gBusy = true; gAt = now; gN++;
  try {
    const c = document.createElement("canvas"); c.width = 384; c.height = 288;
    c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
    const b64 = c.toDataURL("image/jpeg", 0.7).split(",")[1];
    const a = await AI.checkPhone(b64);
    if (a && a.confidence >= 0.6) { fusion.external(!!a.phone_in_use, a.phone_in_use ? 12 : 10); state.gLast = { at: Date.now(), phone: !!a.phone_in_use, what: a.what || "" }; }
  } catch (e) { state.gLast = { at: Date.now(), error: e.message }; }
  gBusy = false;
}

function step(sig) {
  const now = Date.now(), dt = derSig == null ? 0.1 : Math.max(0.01, Math.min(2, sig.t < derSig ? 0.1 : sig.t - derSig)); derSig = sig.t;
  const r = fusion.step(sig, dt);
  if (r.calibrated && r.base && (!appris.base || Math.abs(appris.base.p - r.base.p) > 2)) { appris.base = { p: +r.base.p.toFixed(1), y: +r.base.y.toFixed(1) }; sauver(); }
  worker?.postMessage({ type: "cadence", n: r.doute > 0.15 || r.phoneConf > 0.1 || !r.calibrated || (state.overlay && document.getElementById("fccv") && !document.hidden) ? 8 : 4 }); // au calme, il se repose : moins de batterie
  state.live = { ...r, sig };
  const t = T.timer();
  const working = t.running && t.phase === "work";
  const prev = state.status;
  geminiCheck(r, now);
  phoneAlarm(r, now, dt); // la caméra allumée = tu veux être surveillé, minuteur lancé ou pas

  // retour après un départ
  if (state.away && r.status !== "absent") {
    const min = Math.round((now - state.away.since) / 60000);
    if (min >= 1) toast(`Re-bonjour 👋 tu étais parti ${min} min.`, "ok");
    state.away = null;
  }
  if (r.status === "absent" && !state.away) state.away = { since: now - 8000 };
  const bad = r.status === "phone" || r.status === "absent";
  const phoneTxt = r.status === "phone" ? ` · ${Math.round(state.phoneFor)} s${state.phoneFor < state.alarmSec ? ` (alarme à ${state.alarmSec} s)` : ""}` : "";

  if (!working) {
    state.status = r.calibrated ? r.status : "idle";
    state.label = !r.calibrated ? LABELS.calib : (bad ? LABELS[r.status] + phoneTxt : LABELS[r.status]);
    return dessine();
  }
  const s = sessionFor(t.workId || "x");
  s.total += dt;
  if (!bad) { s.focus += dt; warned = {}; }
  else {
    if (prev !== r.status) s.distractions[r.status]++;
    if (r.status === "phone") s.phoneSec += dt; else s.absentSec += dt;
    if (state.alerts && r.status === "absent" && !warned.absent) { warned.absent = true; toast("🚶 Tu as quitté la pièce : la session continue de compter.", "err"); }
    if (r.status === "absent" && state.autoPause && now - state.away.since > 60000) { T.pause(); toast("Pomodoro mis en pause : tu es parti depuis plus d'1 min. Il reprendra quand tu relances.", "err"); }
    if (r.status === "phone" && state.phonePause && state.phoneFor > 30) { T.pause(); state.phoneFor = 0; toast("Pomodoro mis en pause : 30 s sur ton téléphone.", "err"); }
  }
  const tl = bad ? r.status : "focus";
  if (s.timeline.length === 0 || s.timeline.at(-1).s !== tl) s.timeline.push({ s: tl, at: now });
  state.status = r.status; state.label = LABELS[r.status] + phoneTxt + (bad && r.why ? ` · ${r.why}` : "");
  dessine();
}
function dessine() { const n = performance.now(); if (n - emis > 400) { emis = n; emit(); } } // l'affichage n'a pas besoin de dix mises à jour par seconde

