// Lecture des fichiers de cours (PDF, Word, PowerPoint, texte) pour en faire des sources utilisables par l'IA.
import { unzipSync, strFromU8 } from "fflate";
import * as S from "./store.js";

export const vendor = (f) => new URL("vendor/" + f, location.href).href;
const scripts = {};
export const loadScript = (f) => (scripts[f] ||= new Promise((res, rej) => {
  const s = document.createElement("script"); s.src = vendor(f); s.onload = res;
  s.onerror = () => { delete scripts[f]; rej(new Error("Chargement impossible : " + f + " (ouvre le site via son lien en ligne, pas en fichier local)")); };
  document.head.appendChild(s);
}));

export const ACCEPT = ".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv,application/pdf,text/plain";
export const MAX = 30 * 1024 * 1024;
const ext = (n) => (n.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || "";
export const readable = (f) => ["pdf", "docx", "pptx", "xlsx", "txt", "md", "csv", "ics"].includes(ext(f.name));
export const isImage = (f) => ["png", "jpg", "jpeg", "webp", "gif"].includes(ext(f.name));
export const extOf = ext;
// Excel : texte des cellules, ligne par ligne
export async function xlsxText(buf) {
  const z = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
  const parse = (x) => new DOMParser().parseFromString(strFromU8(x), "application/xml");
  const shared = z["xl/sharedStrings.xml"] ? [...parse(z["xl/sharedStrings.xml"]).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join("")) : [];
  return Object.keys(z).filter((n) => n.includes("worksheets")).sort().map((n) => {
    const rows = [...parse(z[n]).getElementsByTagName("row")].map((r) => [...r.getElementsByTagName("c")].map((c) => {
      const v = c.getElementsByTagName("v")[0]?.textContent ?? c.getElementsByTagName("t")[0]?.textContent ?? "";
      if (c.getAttribute("t") === "s") return shared[+v] ?? "";
      // dates Excel (nombre de jours depuis 1899-12-30)
      if (/^4\d{4}(\.\d+)?$/.test(v)) { const d = new Date(Date.UTC(1899, 11, 30) + parseFloat(v) * 864e5); return d.toISOString().slice(0, 16).replace("T00:00", "").replace("T", " "); }
      return v;
    }).join(" | "));
    return `--- ${n.split("/").pop()} ---\n` + rows.join("\n");
  }).join("\n\n");
}

export function b64(buf) {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
const xmlText = (xml) => {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return [...doc.getElementsByTagName("a:p")].map((p) => [...p.getElementsByTagName("a:t")].map((t) => t.textContent).join("")).filter((t) => t.trim()).join("\n");
};
export async function pptxText(buf) {
  const z = unzipSync(new Uint8Array(buf), { filter: (f) => /^ppt\/(slides|notesSlides)\/\w+\d+\.xml$/.test(f.name) });
  const num = (n) => +n.match(/(\d+)\.xml$/)[1];
  const slides = Object.keys(z).filter((n) => n.startsWith("ppt/slides/")).sort((a, b) => num(a) - num(b));
  return slides.map((n) => {
    const notes = z[`ppt/notesSlides/notesSlide${num(n)}.xml`];
    return `--- Slide ${num(n)} ---\n${xmlText(strFromU8(z[n]))}${notes ? "\n[Notes de l'orateur] " + xmlText(strFromU8(notes)).replace(/^\d+$/m, "") : ""}`;
  }).join("\n\n");
}
// PDF → texte (pdf.js), pour l'aperçu des fichiers et quand un PDF est trop lourd pour être envoyé tel quel
let pdfjsP;
export function pdfjs() {
  return (pdfjsP ||= import(/* @vite-ignore */ vendor("pdf.min.mjs")).then((m) => { m.GlobalWorkerOptions.workerSrc = vendor("pdf.worker.min.mjs"); return m; }));
}
export async function pdfText(buf, maxPages = 400) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf).slice(0) }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(`--- Page ${i} ---\n` + tc.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").trim());
  }
  return out.join("\n\n");
}
export async function pdfTextFromBase64(b64s) {
  const bin = atob(b64s), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return pdfText(u.buffer);
}
export async function docxText(buf) {
  await loadScript("mammoth.browser.min.js");
  return (await window.mammoth.extractRawText({ arrayBuffer: buf })).value;
}

// Texte d'un fichier (pour l'aperçu envoyé à l'IA)
export async function fileText(file) {
  const e = ext(file.name), buf = await file.arrayBuffer();
  if (e === "pdf") return pdfText(buf);
  if (e === "docx") return docxText(buf);
  if (e === "pptx") return pptxText(buf);
  if (e === "xlsx") return xlsxText(buf);
  return new TextDecoder().decode(buf);
}
// Transforme un fichier en source (sans l'enregistrer)
export async function toSource(file, courseId, name, known = {}) {
  if (file.size > MAX) throw new Error(`${file.name} : trop lourd (max 30 Mo)`);
  const e = ext(file.name), buf = await file.arrayBuffer();
  const s = { id: S.uid(), courseId, name: name || file.name.replace(/\.[^.]+$/, ""), size: file.size, addedAt: Date.now(), enabled: true };
  if (e === "pdf" || file.type === "application/pdf") return { ...s, kind: "pdf", base64: b64(buf), text: known.text ?? (await pdfText(buf).catch(() => "")) };
  if (known.text != null) return { ...s, kind: "text", text: known.text };
  if (e === "docx") return { ...s, kind: "text", text: await docxText(buf) };
  if (e === "pptx") return { ...s, kind: "text", text: await pptxText(buf) };
  if (e === "xlsx") return { ...s, kind: "text", text: await xlsxText(buf) };
  return { ...s, kind: "text", text: new TextDecoder().decode(buf) };
}
export async function addSources(files, courseId) {
  const out = [], errors = [];
  for (const f of files) {
    try { const s = await toSource(f, courseId); await S.putSource(s); out.push(s); }
    catch (e) { errors.push(e.message); }
  }
  return { added: out, errors };
}
