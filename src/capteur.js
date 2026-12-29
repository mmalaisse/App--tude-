// Les yeux du capteur : transforme une image de webcam en signaux (visage, mains, téléphone, corps).
// Tourne dans un worker (capteur-worker.js) pour ne jamais ralentir le site, ou dans la page si le worker n'est pas possible.
import { lireMain, zoneMain } from "./focusmains.js";
const CONTOUR = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380, 70, 105, 107, 336, 334, 300, 1, 4, 5, 6, 98, 327, 61, 40, 0, 270, 291, 321, 17, 91, 205, 425, 50, 280, 151, 9];
const nom = (d) => d.categories[0].categoryName, note = (d) => d.categories[0].score * (nom(d) === "remote" ? 0.75 : 1); // une télécommande = souvent un téléphone mal reconnu

export class Capteur {
  async init(base) {
    const V = (f) => new URL("vendor/mediapipe/" + f, base).href;
    const mod = await import(/* @vite-ignore */ V("vision_bundle.mjs"));
    const vision = await mod.FilesetResolver.forVisionTasks(new URL("vendor/mediapipe", base).href);
    const mk = async (Cls, f, opts) => {
      const o = (delegate) => ({ ...opts, baseOptions: { modelAssetPath: V(f), delegate } });
      // processeur d'abord : aussi rapide ici que la carte graphique, et prêt en 2 s au lieu de 17 (rien à compiler)
      try { return await Cls.createFromOptions(vision, o("CPU")); } catch { return Cls.createFromOptions(vision, o("GPU")); }
    };
    this.face = await mk(mod.FaceLandmarker, "face_landmarker.task", { runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4 });
    this.objets = await mk(mod.ObjectDetector, "efficientdet_lite0.tflite", { runningMode: "IMAGE", scoreThreshold: 0.12, categoryAllowlist: ["cell phone", "remote", "person"], maxResults: 10 });
    try { this.mains = await mk(mod.HandLandmarker, "hand_landmarker.task", { runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.35, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4 }); } catch { this.mains = null; }
    this.n = 0; this.ts = 0; this.cadre = null; this.essai = 0; this.fb = null; this.hands = []; this.handsT = -9; this.person = null; this.tour = 0;
    // premier passage à vide : c'est lui qui est long, autant le faire pendant le chargement
    try { const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(320, 240) : Object.assign(document.createElement("canvas"), { width: 320, height: 240 }); c.getContext("2d").fillRect(0, 0, 320, 240); for (let i = 0; i < 4; i++) this.lire(c, 320, 240, i / 10); } catch { /* la vraie image dira ce qui ne va pas */ }
    this.n = 0; this.cadre = null; this.essai = 0; this.hands = []; this.handsT = -9; this.person = null; this.tour = 0;
  }
  temps() { return (this.ts = Math.max(this.ts + 1, Math.round(performance.now()))); }
  // zone = carré de l'image, agrandi : un téléphone tenu est petit et à moitié caché, vu de loin il est raté
  chercher(img, W, H, z) {
    const n = 448; this.cv ||= typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(n, n) : Object.assign(document.createElement("canvas"), { width: n, height: n });
    const cx = this.cx ||= this.cv.getContext("2d", { willReadFrequently: false }); cx.fillStyle = "#777"; cx.fillRect(0, 0, n, n);
    cx.drawImage(img, z.x * W, z.y * H, z.w * W, z.h * H, 0, 0, n, n);
    return (this.objets.detect(this.cv).detections || []).filter((d) => nom(d) !== "person").map((d) => { const b = d.boundingBox; return { score: note(d), zoom: true, box: { x: z.x + (b.originX / n) * z.w, y: z.y + (b.originY / n) * z.h, w: (b.width / n) * z.w, h: (b.height / n) * z.h } }; });
  }
  // Le détecteur de visage rate les visages petits (il voit l'image en 128 px) : s'il ne trouve rien, on lui montre
  // tour à tour l'image entière, le haut du corps et le centre, agrandis ; on garde le cadre qui marche.
  visage(img, W, H) {
    let c = this.cadre; const plein = !c, n = 512; let src = img;
    if (c) { this.cf ||= typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(n, n) : Object.assign(document.createElement("canvas"), { width: n, height: n }); (this.cfx ||= this.cf.getContext("2d")).drawImage(img, c.x * W, c.y * H, c.w * W, c.h * H, 0, 0, n, n); src = this.cf; }
    const fr = this.face.detectForVideo(src, this.temps()), l = fr.faceLandmarks?.[0]; if (!l) {
      this.rates = (this.rates || 0) + 1; if (this.rates < 3 && !this.essai) return null;
      const carre = (cx, cy, h) => { h = Math.min(1, h); const w = Math.min(1, h * H / W); return { x: Math.max(0, Math.min(1 - w, cx - w / 2)), y: Math.max(0, Math.min(1 - h, cy - h / 2)), w, h }; }, b = this.person?.box;
      const L = [null, b ? carre(b.x + b.w / 2, b.y + Math.min(b.h * 0.3, b.w * W / H * 0.45), Math.max(0.3, Math.min(b.h * 0.7, b.w * W / H * 1.05))) : carre(0.5, 0.4, 0.7), carre(0.5, 0.35, 0.55)]; this.essai = ((this.essai || 0) + 1); this.cadre = L[this.essai % 3]; return null;
    }
    this.rates = 0; this.essai = 0; const lm = plein ? l : l.map((p) => ({ x: c.x + p.x * c.w, y: c.y + p.y * c.h, z: p.z }));
    if (c) { let cx = 0, cy = 0; for (const p of lm) { cx += p.x / lm.length; cy += p.y / lm.length; } const mx = (cx - c.x) / c.w, my = (cy - c.y) / c.h; if (mx < 0.25 || mx > 0.75 || my < 0.22 || my > 0.78) this.cadre = { ...c, x: Math.max(0, Math.min(1 - c.w, cx - c.w / 2)), y: Math.max(0, Math.min(1 - c.h, cy - c.h / 2)) }; }
    return { lm, fr };
  }
  lire(img, W, H, t) {
    const sig = { t, W, H, face: false, faceBox: null, facePts: null, pitch: null, yaw: null, gazeDown: 0, blink: 0, person: false, personBox: null, phones: [], vuTel: false, hands: [] };
    const v = this.visage(img, W, H), lm = v?.lm, fr = v?.fr;
    if (lm) {
      sig.face = true; let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (const p of lm) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
      sig.faceBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; sig.facePts = CONTOUR.map((i) => [lm[i].x, lm[i].y]);
      const m = fr.facialTransformationMatrixes?.[0]?.data; // vraie orientation de la tête, en degrés
      if (m) { sig.pitch = -Math.asin(Math.max(-1, Math.min(1, m[9]))) * 57.3; sig.yaw = Math.atan2(m[8], m[10]) * 57.3; }
      const bs = {}; for (const c of fr.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;
      sig.blink = ((bs.eyeBlinkLeft || 0) + (bs.eyeBlinkRight || 0)) / 2; sig.gazeDown = ((bs.eyeLookDownLeft || 0) + (bs.eyeLookDownRight || 0)) / 2;
    }
    if (this.mains && this.n % 2 === 0) { const h = this.mains.detectForVideo(img, this.temps()); this.hands = (h.landmarks || []).map((l, i) => lireMain(l, h.worldLandmarks?.[i], W / H)); this.handsT = t; }
    sig.hands = t - this.handsT < 0.8 ? this.hands : [];
    // objets : image entière, puis gros plan sur chaque main, à tour de rôle
    if (this.n % 2 === 1) {
      sig.vuTel = true; const k = this.tour++ % 4, nh = sig.hands.length; if (sig.faceBox) this.fb = sig.faceBox;
      if (k === 0) {
        const det = this.objets.detect(img).detections || [], B = (b) => ({ x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H });
        const p = det.filter((d) => nom(d) === "person" && d.categories[0].score > 0.4).sort((a, b) => b.boundingBox.width * b.boundingBox.height - a.boundingBox.width * a.boundingBox.height)[0];
        this.person = p ? { t, box: B(p.boundingBox) } : null; sig.phones = det.filter((d) => nom(d) !== "person").map((d) => ({ score: note(d), box: B(d.boundingBox) }));
      } else {
        // gros plans : une main, puis le buste (là où l'on tient un téléphone), puis l'autre main
        const buste = () => { const f = this.fb || { x: 0.4, y: 0.1, w: 0.2, h: 0.35 }, h = Math.min(0.75, Math.max(0.45, f.h * 1.9)), w = Math.min(1, h * H / W); return { x: Math.max(0, Math.min(1 - w, f.x + f.w / 2 - w / 2)), y: Math.min(1 - h, f.y + f.h * 0.75), w, h }; };
        const z = k !== 2 && nh ? zoneMain(sig.hands[k === 1 ? 0 : nh - 1], W / H) : k === 2 || k === 1 ? buste() : { x: 0, y: 0.4, w: Math.min(1, 0.6 * H / W * 1.9), h: 0.6 };
        sig.phones = this.chercher(img, W, H, z); sig.zone = z;
      }
    }
    sig.person = !!this.person && t - this.person.t < 1.6; sig.personBox = sig.person ? this.person.box : null; this.n++; return sig;
  }
}
