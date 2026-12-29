// node outils/essai-capteur.mjs : scénarios joués à la fusion, avec le bruit d'un vrai détecteur (trous, scores qui sautent)
import { createFusion } from "../src/focusfusion.js";
let g = 11; const al = () => (g = (g * 16807) % 2147483647) / 2147483647, br = (a) => (al() - 0.5) * 2 * a;
const visage = { x: 0.38, y: 0.12, w: 0.2, h: 0.36 }, main = (x, y, o = {}) => ({ x, y, prise: 0, stylo: 0, box: { x: x - 0.06, y: y - 0.08, w: 0.12, h: 0.16 }, pts: Array.from({ length: 21 }, (_, i) => [x + ((i % 5) - 2) * 0.025, y + (Math.floor(i / 5) - 2) * 0.03]), ...o });
const tel = (x, y, s) => ({ score: Math.max(0.12, s + br(0.12)), box: { x: x - 0.05, y: y - 0.08, w: 0.1, h: 0.16 } });
// k : nombre d'images ; f(i, t) → signaux ; rend les états successifs
function jouer(parties, cfg) { const F = createFusion(cfg), hist = []; let t = 0, n = 0; for (const [sec, f] of parties) { const fin = t + sec; while (t < fin) { const dt = 0.125 + br(0.03); t += dt; const s = { face: true, faceBox: visage, pitch: 4 + br(2), yaw: br(3), gazeDown: 0.15 + br(0.1), person: true, hands: [], phones: [], vuTel: n++ % 2 === 1, ...f(t) }; if (!s.vuTel) s.phones = []; const r = F.step(s, dt); hist.push({ t, ...r }); } } return { hist, F }; }
const normal = [6, () => ({})], baisse = (o) => () => ({ pitch: 26 + br(3), gazeDown: 0.55 + br(0.15), ...o() });
const S = {
  "travaille à l'écran": [[normal, [60, () => ({ hands: [main(0.35, 0.8), main(0.6, 0.8)] })]], "jamais"],
  "écrit, tête baissée": [[normal, [60, baisse(() => ({ hands: [main(0.5, 0.8, { stylo: 0.8 })] }))]], "jamais"],
  "écrit, un faux téléphone clignote": [[normal, [60, baisse(() => ({ hands: [main(0.5, 0.8, { stylo: 0.8 })], phones: al() < 0.06 ? [tel(0.52, 0.8, 0.2)] : [] }))]], "jamais"],
  "téléphone posé sur le bureau": [[normal, [60, () => ({ phones: al() < 0.8 ? [tel(0.8, 0.85, 0.6)] : [] })]], "jamais"],
  "téléphone posé, il écrit à côté": [[normal, [60, baisse(() => ({ hands: [main(0.62, 0.85, { stylo: 0.7 })], phones: al() < 0.8 ? [tel(0.8, 0.85, 0.6)] : [] }))]], "jamais"],
  "prend son téléphone net": [[normal, [20, (t) => baisse(() => ({ hands: [main(0.5 + 0.02 * Math.sin(t * 2), 0.7, { prise: 0.8 })], phones: al() < 0.7 ? [tel(0.5 + 0.02 * Math.sin(t * 2), 0.7, 0.55)] : [] }))()]], "tel", 5],
  "téléphone mal vu (1 image sur 3, score 0,25)": [[normal, [25, (t) => baisse(() => ({ hands: [main(0.5 + 0.02 * Math.sin(t * 2), 0.7, { prise: 0.8 })], phones: al() < 0.34 ? [tel(0.5 + 0.02 * Math.sin(t * 2), 0.7, 0.25)] : [] }))()]], "tel", 9],
  "téléphone sorti du champ après 3 s": [[normal, [3, (t) => baisse(() => ({ hands: [main(0.5, 0.75, { prise: 0.8 })], phones: al() < 0.7 ? [tel(0.5 + 0.03 * Math.sin(t * 3), 0.75, 0.5)] : [] }))()], [8, baisse(() => ({ hands: [main(0.5, 0.9, { prise: 0.7 })] }))]], "tel", 6],
  "téléphone à l'oreille": [[normal, [15, () => ({ hands: [main(0.6, 0.35)], phones: al() < 0.6 ? [tel(0.58, 0.32, 0.4)] : [] })]], "tel", 6],
  "téléphone levé devant lui, tête droite": [[normal, [20, (t) => ({ hands: [main(0.3 + 0.02 * Math.sin(t * 2), 0.55, { prise: 0.8 })], phones: al() < 0.7 ? [tel(0.3 + 0.02 * Math.sin(t * 2), 0.52, 0.55)] : [] })]], "tel", 6],
  "déplace le téléphone en 1,5 s": [[normal, [1.5, (t) => ({ hands: [main(0.6 + t * 0.02, 0.8, { prise: 0.5 })], phones: [tel(0.6 + t * 0.02, 0.8, 0.6)] })], [30, () => ({ phones: al() < 0.8 ? [tel(0.8, 0.85, 0.6)] : [] })]], "jamais"],
  "boit dans une tasse": [[normal, [10, () => ({ hands: [main(0.5, 0.45, { prise: 0.7 })] })], [20, baisse(() => ({ hands: [main(0.5, 0.75, { prise: 0.7 })] }))]], "jamais"],
  "pose le téléphone puis retravaille": [[normal, [15, (t) => baisse(() => ({ hands: [main(0.5 + 0.02 * Math.sin(t * 2), 0.7, { prise: 0.8 })], phones: al() < 0.7 ? [tel(0.5 + 0.02 * Math.sin(t * 2), 0.7, 0.55)] : [] }))()], [20, () => ({ phones: al() < 0.8 ? [tel(0.8, 0.88, 0.6)] : [] })]], "fini", 8],
  "quitte la pièce": [[normal, [20, () => ({ face: false, faceBox: null, pitch: null, person: false })]], "absent", 9],
  "se penche 5 s hors champ": [[normal, [5, () => ({ face: false, faceBox: null, pitch: null, person: false })], [10, () => ({})]], "jamais"],
  "tête très baissée, visage perdu, il lit": [[normal, [40, () => ({ face: false, faceBox: null, pitch: null, hands: [main(0.5, 0.8)] })]], "jamais"],
};
let ok = 0; const L = Object.entries(S); for (const [nom, [p, but, max]] of L) for (let e = 0; e < 1; e++) {
  let rate = 0, dl = []; for (let k = 0; k < 40; k++) { const { hist } = jouer(p), h0 = p[0][0], x = hist.find((r) => r.status === (but === "absent" ? "absent" : "phone")); if (but === "jamais") { if (hist.some((r) => r.status === "phone" || r.status === "absent")) rate++; } else if (but === "fini") { const f = hist.filter((r) => r.t > h0 + p[1][0]), z = f.findIndex((r) => r.status !== "phone"); if (!x || z < 0 || f[z].t - h0 - p[1][0] > max || f.slice(z).some((r) => r.status === "phone")) rate++; else dl.push(f[z].t - h0 - p[1][0]); } else if (!x || x.t - h0 > max) rate++; else dl.push(x.t - h0); }
  if (rate <= 1) ok++; console.log(rate <= 1 ? "bon " : "RATE", nom, rate ? `${rate}/40 ratés` : "", dl.length ? `délai moyen ${(dl.reduce((a, b) => a + b, 0) / dl.length).toFixed(1)} s` : ""); }
console.log(`${ok}/${L.length} scénarios`); process.exit(ok === L.length ? 0 : 1);
