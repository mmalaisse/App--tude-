// Tracker de concentration par webcam, 100 % local : l'image ne quitte jamais ton ordinateur et rien n'est enregistré.
// Détecte : visage absent, téléphone en main, tête tournée longtemps, yeux fermés (somnolence).
import * as T from "./pomodoro.js";
import { beep, toast } from "./ui.js";

const V = (f) => new URL("vendor/mediapipe/" + f, location.href).href;
let vision, face, phone, stream, video, loop = null, loading = null;
const listeners = new Set();
export const onUpdate = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = () => listeners.forEach((f) => f(state));

// état public
export const state = { on: false, loading: false, status: "off", label: "Caméra éteinte", error: "", session: null, alerts: true, autoPause: true };
const LABELS = { off: "Caméra éteinte", focus: "Concentré ✓", absent: "Tu n'es plus devant l'écran", phone: "Téléphone détecté 📵", away: "Tu regardes ailleurs", sleepy: "Yeux fermés… réveille-toi 😴", idle: "En attente d'une session de focus", noface: "Visage non détecté" };
const pref = JSON.parse(localStorage.getItem("focuscam") || "{}");
Object.assign(state, { alerts: pref.alerts ?? true, autoPause: pref.autoPause ?? true });
export function setPref(k, v) { state[k] = v; localStorage.setItem("focuscam", JSON.stringify({ alerts: state.alerts, autoPause: state.autoPause })); emit(); }

async function loadModels() {
  const mod = await import(/* @vite-ignore */ V("vision_bundle.mjs"));
  vision = await mod.FilesetResolver.forVisionTasks(new URL("vendor/mediapipe", location.href).href);
  const mk = async (Cls, opts) => {
    try { return await Cls.createFromOptions(vision, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "GPU" } }); }
    catch { return Cls.createFromOptions(vision, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "CPU" } }); }
  };
  face = await mk(mod.FaceLandmarker, { baseOptions: { modelAssetPath: V("face_landmarker.task") }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true });
  phone = await mk(mod.ObjectDetector, { baseOptions: { modelAssetPath: V("efficientdet_lite0.tflite") }, runningMode: "VIDEO", scoreThreshold: 0.45, categoryAllowlist: ["cell phone"], maxResults: 2 });
}

export async function start() {
  if (state.on) return;
  state.loading = true; state.error = ""; emit();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" }, audio: false });
    video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.srcObject = stream; video.className = "fc-video";
    document.body.appendChild(video);
    await video.play();
    await (loading ||= loadModels());
    state.on = true; state.loading = false;
    resetCounters();
    loop = setInterval(step, 500);
    toast("Tracker activé : l'image reste sur ton ordinateur.", "ok");
  } catch (e) {
    stop();
    state.loading = false;
    state.error = e.name === "NotAllowedError" ? "Accès à la caméra refusé. Autorise-la dans la barre d'adresse (icône 🎥)." : e.name === "NotFoundError" ? "Aucune caméra trouvée." : "Impossible de lancer le tracker : " + e.message;
    loading = null;
  }
  emit();
}
export function stop() {
  clearInterval(loop); loop = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  video?.remove(); video = null;
  state.on = false; state.status = "off"; state.label = LABELS.off; emit();
}
export const videoEl = () => video;

// ---- compteurs de la session de focus en cours ----
let since = {}, lastStep = 0, phoneHits = 0, warned = {};
function resetCounters() { since = {}; warned = {}; phoneHits = 0; lastStep = Date.now(); }
function sessionFor(key) {
  if (!state.session || state.session.key !== key) state.session = { key, focus: 0, total: 0, distractions: { absent: 0, phone: 0, away: 0, sleepy: 0 }, timeline: [] };
  return state.session;
}
// Stats à joindre au pomodoro terminé
export function sessionStats(workId) {
  const s = state.session;
  if (!s || s.key !== workId || s.total < 30) return null;
  return { focusPct: Math.round((s.focus / s.total) * 100), distractions: { ...s.distractions } };
}

function step() {
  if (!video || video.readyState < 2) return;
  const now = Date.now(), dt = Math.min(2, (now - lastStep) / 1000); lastStep = now;
  const t = T.timer();
  const working = t.running && t.phase === "work";
  let raw = "focus";
  const fr = face.detectForVideo(video, now);
  const lm = fr.faceLandmarks?.[0];
  if (!lm) raw = "absent";
  else {
    // tête tournée : position du nez entre les deux joues
    const nose = lm[1], l = lm[234], r = lm[454];
    const ratio = (nose.x - l.x) / ((r.x - l.x) || 1e-6);
    const bs = Object.fromEntries((fr.faceBlendshapes?.[0]?.categories || []).map((c) => [c.categoryName, c.score]));
    const eyes = ((bs.eyeBlinkLeft || 0) + (bs.eyeBlinkRight || 0)) / 2;
    if (ratio < 0.18 || ratio > 0.82) raw = "away";
    else if (eyes > 0.6) raw = "sleepy";
  }
  // téléphone : une image sur deux suffit
  if (Math.round(now / 500) % 2 === 0) {
    const det = phone.detectForVideo(video, now + 1);
    phoneHits = det.detections?.length ? phoneHits + 1 : Math.max(0, phoneHits - 1);
  }
  if (phoneHits >= 2) raw = "phone";
  // délais de tolérance avant de compter une distraction
  const GRACE = { absent: 12, away: 10, sleepy: 5, phone: 1 };
  for (const k of Object.keys(GRACE)) since[k] = raw === k ? (since[k] || 0) + dt : 0;
  const status = raw !== "focus" && since[raw] >= GRACE[raw] ? raw : "focus";

  if (!working) { state.status = "idle"; state.label = LABELS.idle + (raw !== "focus" ? " · " + LABELS[raw] : ""); return emit(); }
  const s = sessionFor(t.workId || "x");
  s.total += dt;
  if (status === "focus") s.focus += dt;
  else {
    if (state.status !== status) s.distractions[status]++;
    // alertes
    if (state.alerts && !warned[status]) { warned[status] = true; beep(); toast(LABELS[status], "err"); }
    if (status === "absent" && state.autoPause && since.absent > 60) { T.pause(); toast("Pomodoro mis en pause : tu n'es plus là depuis 1 min.", "err"); since.absent = 0; }
  }
  if (status === "focus") warned = {};
  if (s.timeline.length === 0 || s.timeline[s.timeline.length - 1].s !== status) s.timeline.push({ s: status, at: now });
  state.status = status; state.label = LABELS[status];
  emit();
}
