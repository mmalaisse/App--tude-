// Capteur de concentration par webcam, 100 % local : l'image ne quitte jamais ton ordinateur et rien n'est enregistré.
// Il ne réagit qu'à deux situations : tu es sur ton TÉLÉPHONE, ou tu as QUITTÉ LA PIÈCE.
// Regarder ailleurs, écrire sur ta feuille, lire tes notes, réfléchir les yeux mi-clos… = tu travailles.
// Signaux : visage (inclinaison de la tête, regard), corps (personne visible), mains, téléphone → fusion dans focusfusion.js.
import * as T from "./pomodoro.js";
import { createFusion } from "./focusfusion.js";
import { toast, alarm, unlockAudio } from "./ui.js";
import * as AI from "./ai.js";

const V = (f) => new URL("vendor/mediapipe/" + f, location.href).href;
let face, objects, zoomDet, hands, stream, video, loop = null, loading = null, fusion = null;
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
const pref = JSON.parse(localStorage.getItem("focuscam") || "{}");
const PREFS = ["alerts", "autoPause", "phonePause", "overlay", "alarmSec", "gemini"];
Object.assign(state, { alerts: pref.alerts ?? true, autoPause: pref.autoPause ?? true, phonePause: pref.phonePause ?? false, overlay: pref.overlay ?? true, alarmSec: pref.alarmSec ?? 8, gemini: pref.gemini ?? false });
export function setPref(k, v) {
  state[k] = v;
  localStorage.setItem("focuscam", JSON.stringify(Object.fromEntries(PREFS.map((x) => [x, state[x]]))));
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
  objects = await mk(mod.ObjectDetector, { baseOptions: { modelAssetPath: V("efficientdet_lite0.tflite") }, runningMode: "VIDEO", scoreThreshold: 0.15, categoryAllowlist: ["cell phone", "remote", "person"], maxResults: 8 });
  // 2e détecteur sur une image AGRANDIE autour de tes mains : un téléphone tenu est petit et caché en partie, vu de loin il est raté
  zoomDet = await mk(mod.ObjectDetector, { baseOptions: { modelAssetPath: V("efficientdet_lite0.tflite") }, runningMode: "IMAGE", scoreThreshold: 0.15, categoryAllowlist: ["cell phone", "remote"], maxResults: 4 });
  try { hands = await mk(mod.HandLandmarker, { baseOptions: { modelAssetPath: V("hand_landmarker.task") }, runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.4 }); }
  catch { hands = null; } // sans le modèle des mains, le capteur marche quand même (un peu moins précis)
}

export async function start() {
  if (state.on) return;
  state.loading = true; state.error = ""; emit();
  unlockAudio();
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
  hideBig(); state.phoneFor = 0;
  state.on = false; state.status = "off"; state.label = LABELS.off; state.live = null; state.away = null; emit();
}
export const videoEl = () => video;
export const recalibrate = () => { fusion?.recalibrate(); toast("Recalibrage : regarde ton écran normalement quelques secondes.", "ok"); };

// ---- compteurs de la session de focus en cours ----
let ts = 0, lastStep = 0, warned = {}, frameN = 0, lastHands = [], lastObjs = { phones: [], person: false }, lastZoom = [], zc = null, alarmAt = 0, gAt = 0, gN = 0, gBusy = false;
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
  const fr = face.detectForVideo(video, (ts = Math.max(ts + 3, Math.round(performance.now()))));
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
  // objets (téléphone + personne) à chaque image ; mains et zoom en alternance
  const det = objects.detectForVideo(video, ts + 1).detections || [];
  const cat = (d) => d.categories[0].categoryName, sc = (d) => d.categories[0].score * (cat(d) === "remote" ? 0.7 : 1); // une télécommande = souvent un téléphone mal reconnu
  const phonesFull = det.filter((d) => cat(d) !== "person").map((d) => ({ score: sc(d), box: box(d.boundingBox, W, H) }));
  lastObjs = { person: det.some((d) => cat(d) === "person" && d.categories[0].score > 0.4), phones: phonesFull };
  if (frameN % 2 === 1 && hands) {
    const hr = hands.detectForVideo(video, ts + 2);
    lastHands = (hr.landmarks || []).map((l) => ({ x: (l[0].x + l[9].x) / 2, y: (l[0].y + l[9].y) / 2 }));
  } else if (zoomDet) {
    // zone : autour des mains si on les voit, sinon le bas / centre de l'image (là où l'on tient un téléphone)
    let r = { x: 0.12, y: 0.3, w: 0.76, h: 0.7 };
    if (lastHands.length) {
      const xs = lastHands.map((h) => h.x), ys = lastHands.map((h) => h.y);
      const x0 = Math.max(0, Math.min(...xs) - 0.22), x1 = Math.min(1, Math.max(...xs) + 0.22), y0 = Math.max(0, Math.min(...ys) - 0.25), y1 = Math.min(1, Math.max(...ys) + 0.2);
      r = { x: x0, y: y0, w: Math.max(0.3, x1 - x0), h: Math.max(0.3, y1 - y0) };
      r.w = Math.min(r.w, 1 - r.x); r.h = Math.min(r.h, 1 - r.y);
    }
    zc ||= document.createElement("canvas");
    zc.width = 384; zc.height = Math.round(384 * (r.h * H) / (r.w * W));
    zc.getContext("2d").drawImage(video, r.x * W, r.y * H, r.w * W, r.h * H, 0, 0, zc.width, zc.height);
    const zd = zoomDet.detect(zc).detections || [];
    lastZoom = zd.map((d) => ({ score: sc(d), box: { x: r.x + (d.boundingBox.originX / zc.width) * r.w, y: r.y + (d.boundingBox.originY / zc.height) * r.h, w: (d.boundingBox.width / zc.width) * r.w, h: (d.boundingBox.height / zc.height) * r.h } }));
  }
  // on garde les détections du zoom une image de plus (elles alternent avec les mains)
  for (const z of lastZoom) if (!lastObjs.phones.some((p) => Math.abs(p.box.x - z.box.x) < 0.08 && Math.abs(p.box.y - z.box.y) < 0.08 && p.score >= z.score)) lastObjs.phones.push(z);
  frameN++;
  sig.person = lastObjs.person; sig.phones = lastObjs.phones; sig.hands = lastHands;
  return sig;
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
  const doubt = r.status !== "phone" ? r.phoneConf > 0.25 || r.best > 0.15 : state.phoneFor > 2 && state.phoneFor < state.alarmSec;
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
    state.label = !r.calibrated ? LABELS.calib : (bad ? LABELS[r.status] + phoneTxt : LABELS[r.status] + " · le suivi des sessions démarre avec le minuteur");
    return emit();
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
  emit();
}
