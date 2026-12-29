// Le capteur dans son propre fil : le site reste fluide, et le suivi continue quand l'onglet est derrière un autre.
import { Capteur } from "./capteur.js";
let c, cadence = 8, lecteur = null, stop = false, attente = false, der = 0, erreurs = 0, t0 = 0;
const dire = (m, tr) => postMessage(m, tr || []);
function traiter(img, W, H) {
  const a = performance.now(); if (!t0) t0 = a;
  try { const sig = c.lire(img, W, H, (a - t0) / 1000); erreurs = 0; dire({ type: "sig", sig, ms: performance.now() - a }); }
  catch (e) { if (++erreurs > 5) { stop = true; dire({ type: "panne", message: e.message }); } }
}
const pret = () => performance.now() - der >= 1000 / cadence - 4;
onmessage = async ({ data: d }) => {
  if (d.type === "init") {
    try { c = new Capteur(); await c.init(d.base); dire({ type: "pret" }); } catch (e) { dire({ type: "echec", message: e.message }); }
  } else if (d.type === "flux") { // images directement depuis la caméra
    lecteur = d.readable.getReader();
    while (!stop) { let r; try { r = await lecteur.read(); } catch { break; } if (r.done) break; const f = r.value; if (pret()) { der = performance.now(); traiter(f, f.displayWidth, f.displayHeight); } f.close(); }
    if (!stop) dire({ type: "fin" });
  } else if (d.type === "tic") { // sinon la page envoie une copie de l'image à chaque demande
    const f = () => { if (stop) return; if (!attente && pret()) { attente = true; der = performance.now(); dire({ type: "image?" }); } else if (attente && performance.now() - der > 3000) attente = false; setTimeout(f, 30); }; f();
  } else if (d.type === "image") { attente = false; if (d.image) { traiter(d.image, d.image.width, d.image.height); d.image.close(); } }
  else if (d.type === "cadence") cadence = d.n;
  else if (d.type === "stop") { stop = true; try { await lecteur?.cancel(); } catch { /* déjà fermé */ } close(); }
};
