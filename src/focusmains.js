// Ce que fait une main, à partir de ses 21 points. Pur calcul, testable.
const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
const pente = (x, a, b) => Math.max(0, Math.min(1, (x - a) / (b - a)));
export function lireMain(l, monde, ratio = 4 / 3) {
  const w = monde?.length ? monde : l.map((p) => ({ x: p.x * ratio, y: p.y, z: (p.z || 0) * ratio }));
  const paume = d3(w[0], w[9]) || 1e-6;
  const droit = (a, b, c, d) => d3(w[a], w[d]) / (d3(w[a], w[b]) + d3(w[b], w[c]) + d3(w[c], w[d]) || 1); // 1 = doigt tendu
  const doigts = [droit(5, 6, 7, 8), droit(9, 10, 11, 12), droit(13, 14, 15, 16), droit(17, 18, 19, 20)], plie = (doigts[1] + doigts[2] + doigts[3]) / 3;
  const pince = d3(w[4], w[8]) / paume;
  const u = { x: w[5].x - w[0].x, y: w[5].y - w[0].y, z: w[5].z - w[0].z }, v = { x: w[17].x - w[0].x, y: w[17].y - w[0].y, z: w[17].z - w[0].z };
  const n = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x }, face = Math.abs(n.z) / (Math.hypot(n.x, n.y, n.z) || 1e-6);
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0; for (const p of l) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  // tenir un téléphone : paume dressée face à soi, doigts à demi pliés autour, pouce écarté de l'index
  const prise = pente(face, 0.3, 0.6) * pente(pince, 0.3, 0.6) * pente(plie, 0.35, 0.55) * (1 - pente(plie, 0.93, 0.99));
  // tenir un stylo : pouce et index se touchent, les autres doigts sont repliés
  const stylo = (1 - pente(pince, 0.28, 0.5)) * (1 - pente(plie, 0.7, 0.92));
  return { x: (l[0].x + l[9].x) / 2, y: (l[0].y + l[9].y) / 2, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, prise, stylo, pts: l.map((p) => [p.x, p.y]) };
}
// carré de l'image à agrandir autour d'une main (w et h en fraction, carré en pixels)
export function zoneMain(m, ratio = 4 / 3) {
  const c = Math.min(0.95, Math.max(0.3, Math.max(m.box.h, m.box.w * ratio) * 2.1)), w = Math.min(1, c / ratio), cx = m.box.x + m.box.w / 2, cy = m.box.y + m.box.h / 2;
  return { x: Math.max(0, Math.min(1 - w, cx - w / 2)), y: Math.max(0, Math.min(1 - c, cy - c / 2)), w, h: c };
}
