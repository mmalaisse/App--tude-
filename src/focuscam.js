// Capteur de concentration par webcam, 100 % local : l'image ne quitte jamais ton ordinateur et rien n'est enregistré.
// Il ne réagit qu'à deux situations : tu es sur ton TÉLÉPHONE, ou tu as QUITTÉ LA PIÈCE.
// Regarder ailleurs, écrire sur ta feuille, lire tes notes, réfléchir les yeux mi-clos… = tu travailles.
// Signaux : visage (inclinaison de la tête, regard), corps (personne visible), mains, téléphone → fusion dans focusfusion.js.
import * as T from "./pomodoro.js";
import { createFusion } from "./focusfusion.js";
import { beep, toast } from "./ui.js";

const V = (f) => new URL("vendor/mediapipe/" + f, location.href).href;
let face, objects, hands, stream, video, loop = null, loading = null, fusion = null;
const listeners = new Set();
export const onUpdate = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = () => listeners.forEach((f) => f(state));

// état public
export const state = {
  on: false, loading: false, status: "off", label: "Caméra éteinte", error: "", session: null,
  alerts: true, autoPause: true, phonePause: false,
  live: null,      // derniers signaux, pour l'affichage (confiances, ce que le capteur voit)
  away: null,      // { since } quand tu es parti
  overlay: true,
};
const LABELS = {
  off: "Caméra éteinte", focus: "Tu travailles ✓", writing: "Tu écris / lis tes notes ✓", phone: "Téléphone 📵",
  absent: "Tu as quitté la pièce 🚶", idle: "En attente d'une session de focus", calib: "Calibrage : regarde ton écran comme quand tu travailles…",
};
const pref = JSON.parse(localStorage.getItem("focuscam") || "{}");
Object.assign(state, { alerts: pref.alerts ?? true, autoPause: pref.autoPause ?? true, phonePause: pref.phonePause ?? false, overlay: pref.overlay ?? true });
export function setPref(k, v) {
  state[k] = v;
  localStorage.setItem("focuscam", JSON.stringify({ alerts: state.alerts, autoPause: state.autoPause, phonePause: state.phonePause, overlay: state.overlay }));
  emit();
}

async function loadModels() {
  const mod = await import(/* @vite-ignore */ V("vision_bundle.mjs"));
  const vision = await mod.FilesetResolver.forVisionTasks(new URL("vendor/mediapipe", location.href).href);
  const mk = async (Cls, opts) => {
    try { return await Cls.createFromOptions(vision, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "GPU" } }); }
    catch { return Cls.createFromOptions(vision, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "CPU" } }); }
  };
  face = await mk(mod.FaceLandmarker, { baseOptions: { modelAssetPath: V("face_landmarker.task") }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4 });
  objects = await mk(mod.ObjectDetector, { baseOptions: { modelAssetPath: V("efficientdet_lite0.tflite") }, runningMode: "VIDEO", scoreThreshold: 0.25, categoryAllowlist: ["cell phone", "person"], maxResults: 6 });
  try { hands = await mk(mod.HandLandmarker, { baseOptions: { modelAssetPath: V("hand_landmarker.task") }, runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.4 }); }
  catch { hands = null; } // sans le modèle des mains, le capteur marche quand même (un peu moins précis)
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
    fusion = createFusion();
    resetCounters();
    loop = setInterval(step, 500);
    toast("Capteur activé : l'image reste sur ton ordinateur.", "ok");
  } catch (e) {
    stop();
    state.loading = false;
    state.error = e.name === "NotAllowedError" ? "Accès à la caméra refusé. Autorise-la dans la barre d'adresse (icône 🎥)." : e.name === "NotFoundError" ? "Aucune caméra trouvée." : "Impossible de lancer le capteur : " + e.message;
    loading = null;
  }
  emit();
}
export function stop() {
  clearInterval(loop); loop = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  video?.remove(); video = null;
  state.on = false; state.status = "off"; state.label = LABELS.off; state.live = null; state.away = null; emit();
}
export const videoEl = () => video;
export const recalibrate = () => { fusion?.recalibrate(); toast("Recalibrage : regarde ton écran normalement quelques secondes.", "ok"); };

// ---- compteurs de la session de focus en cours ----
let lastStep = 0, warned = {}, frameN = 0, lastHands = [], lastObjs = { phones: [], person: false };
function resetCounters() { warned = {}; lastStep = Date.now(); }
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

const box = (b, W, H) => ({ x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H });

// Lit l'image et produit les signaux bruts
function sense(now) {
  const W = video.videoWidth || 640, H = video.videoHeight || 480;
  const sig = { face: false, person: false, phones: [], hands: [], pitch: null, gazeDown: 0, faceBox: null };
  const fr = face.detectForVideo(video, now);
  const lm = fr.faceLandmarks?.[0];
  if (lm) {
    sig.face = true;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of lm) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    sig.faceBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    // inclinaison : position du bout du nez entre la ligne des yeux et le menton (augmente quand tu baisses la tête)
    const eyeY = (lm[33].y + lm[263].y) / 2, chin = lm[152].y, nose = lm[1].y;
    sig.pitch = (nose - eyeY) / Math.max(1e-3, chin - eyeY);
    const bs = Object.fromEntries((fr.faceBlendshapes?.[0]?.categories || []).map((c) => [c.categoryName, c.score]));
    sig.gazeDown = ((bs.eyeLookDownLeft || 0) + (bs.eyeLookDownRight || 0)) / 2;
  }
  // objets (téléphone + personne) et mains : en alternance pour rester léger
  if (frameN % 2 === 0) {
    const det = objects.detectForVideo(video, now + 1).detections || [];
    lastObjs = {
      person: det.some((d) => d.categories[0].categoryName === "person" && d.categories[0].score > 0.4),
      phones: det.filter((d) => d.categories[0].categoryName === "cell phone").map((d) => ({ score: d.categories[0].score, box: box(d.boundingBox, W, H) })),
    };
  } else if (hands) {
    const hr = hands.detectForVideo(video, now + 2);
    lastHands = (hr.landmarks || []).map((l) => ({ x: (l[0].x + l[9].x) / 2, y: (l[0].y + l[9].y) / 2 }));
  }
  frameN++;
  sig.person = lastObjs.person; sig.phones = lastObjs.phones; sig.hands = lastHands;
  return sig;
}

function step() {
  if (!video || video.readyState < 2) return;
  const now = Date.now(), dt = Math.min(2, (now - lastStep) / 1000); lastStep = now;
  let sig;
  try { sig = sense(now); } catch { return; }
  const r = fusion.step(sig, dt);
  state.live = { ...r, sig };
  const t = T.timer();
  const working = t.running && t.phase === "work";
  const prev = state.status;

  // retour après un départ
  if (state.away && r.status !== "absent") {
    const min = Math.round((now - state.away.since) / 60000);
    if (min >= 1) toast(`Re-bonjour 👋 tu étais parti ${min} min.`, "ok");
    state.away = null;
  }
  if (r.status === "absent" && !state.away) state.away = { since: now - 8000 };

  if (!working) {
    state.status = "idle";
    state.label = !r.calibrated ? LABELS.calib : LABELS.idle + (r.status === "phone" || r.status === "absent" ? " · " + LABELS[r.status] : "");
    return emit();
  }
  const s = sessionFor(t.workId || "x");
  s.total += dt;
  const bad = r.status === "phone" || r.status === "absent";
  if (!bad) { s.focus += dt; warned = {}; }
  else {
    if (prev !== r.status) s.distractions[r.status]++;
    if (r.status === "phone") s.phoneSec += dt; else s.absentSec += dt;
    if (state.alerts && !warned[r.status]) {
      warned[r.status] = true; beep();
      toast(r.status === "phone" ? "📵 Téléphone détecté — repose-le, tu es en session de focus." : "🚶 Tu as quitté la pièce : la session continue de compter.", "err");
    }
    if (r.status === "absent" && state.autoPause && now - state.away.since > 60000) { T.pause(); toast("Pomodoro mis en pause : tu es parti depuis plus d'1 min. Il reprendra quand tu relances.", "err"); }
    if (r.status === "phone" && state.phonePause && (s.timeline.at(-1)?.s === "phone") && now - s.timeline.at(-1).at > 30000) { T.pause(); toast("Pomodoro mis en pause : 30 s sur ton téléphone.", "err"); }
  }
  const tl = bad ? r.status : "focus";
  if (s.timeline.length === 0 || s.timeline.at(-1).s !== tl) s.timeline.push({ s: tl, at: now });
  state.status = r.status; state.label = LABELS[r.status] + (bad && r.why ? ` · ${r.why}` : "");
  emit();
}
