// Sauvegarde automatique dans un dossier de ton PC (ex. OneDrive) : chaque note en .md + une copie complète en .json.
// Fonctionne avec Chrome et Edge (API File System Access). Le dossier choisi est mémorisé.
import * as S from "./store.js";
import { toast } from "./ui.js";

const KEYREC = "__backupdir__";
let dir = null, perm = "none", timer = null, lastWrite = 0, listeners = new Set();
export const supported = () => "showDirectoryPicker" in window;
export const status = () => ({ dir: dir?.name || null, perm, lastWrite });
export const onStatus = (f) => listeners.add(f);
const emit = () => listeners.forEach((f) => f(status()));

const idb = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open("blocus-hub-sources", 3);
  r.onupgradeneeded = () => { ["sources", "fiches", "state"].forEach((n) => { if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: "id" }); }); };
  r.onsuccess = () => { const t = r.result.transaction("state", mode); const out = fn(t.objectStore("state")); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); };
  r.onerror = () => rej(r.error);
});

export async function init() {
  if (!supported()) return;
  try {
    const rec = await idb("readonly", (s) => s.get(KEYREC));
    if (rec?.handle) { dir = rec.handle; perm = await dir.queryPermission({ mode: "readwrite" }); }
  } catch {}
  emit();
  S.onChange(() => { if (dir && perm === "granted") { clearTimeout(timer); timer = setTimeout(writeAll, 2500); } });
  if (perm === "granted") writeAll();
}

export async function choose() {
  if (!supported()) throw new Error("Ton navigateur ne permet pas d'écrire dans un dossier. Utilise Chrome ou Edge.");
  dir = await window.showDirectoryPicker({ id: "blocus-backup", mode: "readwrite", startIn: "documents" });
  perm = "granted";
  await idb("readwrite", (s) => s.put({ id: KEYREC, handle: dir }));
  await writeAll();
  toast(`Sauvegarde automatique activée dans « ${dir.name} » ✓`, "ok");
}
export async function reconnect() {
  if (!dir) return choose();
  perm = await dir.requestPermission({ mode: "readwrite" });
  emit();
  if (perm === "granted") { await writeAll(); toast("Sauvegarde PC reconnectée ✓", "ok"); }
}
export async function forget() { dir = null; perm = "none"; await idb("readwrite", (s) => s.delete(KEYREC)); emit(); }

const safe = (t) => (t || "Sans titre").replace(/[\\/:*?"<>|\n\r]+/g, "-").trim().slice(0, 80) || "Sans titre";
async function write(folder, name, text) {
  const fh = await folder.getFileHandle(name, { create: true });
  const w = await fh.createWritable(); await w.write(text); await w.close();
}
async function writeAll() {
  if (!dir || perm !== "granted") return;
  try {
    const st = S.get();
    const root = await dir.getDirectoryHandle("Blocus Hub", { create: true });
    await write(root, "sauvegarde-complete.json", JSON.stringify({ ...st, settings: { ...st.settings, apiKey: "", geminiKey: "" } }, null, 1));
    const notesDir = await root.getDirectoryHandle("Notes", { create: true });
    const names = { general: "Général", ...Object.fromEntries(st.courses.map((c) => [c.id, c.name])) };
    const used = new Set();
    for (const n of st.notes) {
      const sub = await notesDir.getDirectoryHandle(safe(names[n.scope] || n.scope), { create: true });
      let fname = safe(n.title) + ".md", i = 2;
      while (used.has(n.scope + "/" + fname)) fname = `${safe(n.title)} (${i++}).md`;
      used.add(n.scope + "/" + fname);
      await write(sub, fname, `# ${n.title || "Sans titre"}\n\n${n.body}\n`);
    }
    lastWrite = Date.now(); emit();
  } catch (e) {
    if (e.name === "NotAllowedError") { perm = "prompt"; emit(); }
    else console.error("Sauvegarde PC", e);
  }
}
