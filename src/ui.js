export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Mini-rendu Markdown (titres, gras, italique, listes, code, citations [n]).
export function md(src, checks = false) {
  const lines = String(src || "").split("\n");
  let html = "", list = null;
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((#\/[^)\s]*|https?:\/\/[^)\s]+)\)/g, (_, t, u) => `<a href="${u}"${u.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[(\d+)\]/g, '<sup class="cite" data-cite="$1">$1</sup>');
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  lines.forEach((raw, ln) => {
    const l = raw.trimEnd();
    let m;
    const ind = (raw.match(/^\s*/)[0].length >= 2) ? ' class="sub"' : "";
    if ((m = l.match(/^\s*[-*]\s+\[( |x)\]\s*(.*)/i))) { if (list !== "ul") { close(); html += "<ul>"; list = "ul"; } html += `<li class="task${m[1].trim() ? " checked" : ""}${ind ? " sub" : ""}"><input type="checkbox" ${checks ? `data-line="${ln}"` : "disabled"} ${m[1].trim() ? "checked" : ""}> ${inline(m[2])}</li>`; }
    else if ((m = l.match(/^(#{1,4})\s+(.*)/))) { close(); const n = Math.min(4, m[1].length + 1); html += `<h${n}>${inline(m[2])}</h${n}>`; }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== "ul") { close(); html += "<ul>"; list = "ul"; } html += `<li${ind}>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); html += "<ol>"; list = "ol"; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^>\s?(.*)/))) { close(); html += `<blockquote>${inline(m[1])}</blockquote>`; }
    else if (!l.trim()) close();
    else { close(); html += `<p>${inline(l)}</p>`; }
  });
  close();
  return html;
}

export function toast(msg, kind = "") {
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("out"), 3200);
  setTimeout(() => el.remove(), 3700);
}

export function modal(html, onMount) {
  const wrap = document.createElement("div");
  wrap.className = "modal-wrap";
  wrap.innerHTML = `<div class="modal"><button class="modal-x" aria-label="Fermer">×</button>${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.classList.contains("modal-x")) close(); });
  onMount?.(wrap.querySelector(".modal"), close);
  return close;
}

export function shuffle(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

export function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach((d, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = i === 2 ? 880 : 660;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + d);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + d + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + 0.22);
    });
  } catch {}
}

export function speak(text) {
  if (!("speechSynthesis" in window)) return false;
  speechSynthesis.cancel();
  const clean = text.replace(/[#*`>]/g, "").replace(/\[\d+\]/g, "");
  const chunks = clean.match(/[^.!?\n]+[.!?\n]*/g) || [clean];
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith("fr"));
  for (const c of chunks) {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = "fr-FR"; if (voice) u.voice = voice; u.rate = 1.02;
    speechSynthesis.speak(u);
  }
  return true;
}

// Comparaison tolérante pour le mode "Écrire"
export function similar(a, b) {
  const n = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  a = n(a); b = n(b);
  if (!a || !b) return false;
  if (a === b) return true;
  const d = lev(a, b);
  return d <= Math.max(1, Math.floor(b.length * 0.15));
}
function lev(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

// Brouillons : tout champ avec data-draft="clé" est gardé pendant que tu écris (même si tu changes de page).
export function drafts(root = document) {
  root.querySelectorAll("[data-draft]").forEach((el) => {
    const k = "draft:" + el.dataset.draft;
    const v = localStorage.getItem(k);
    if (v && !el.value) el.value = v;
    const keep = () => (el.value ? localStorage.setItem(k, el.value) : localStorage.removeItem(k));
    el.addEventListener("input", keep);
    el.form?.addEventListener("submit", () => setTimeout(keep, 0));
  });
}

// Son partagé (débloqué au clic qui allume la caméra : les navigateurs exigent un geste de l'utilisateur)
let actx = null;
export function unlockAudio() {
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch {}
  return actx;
}
// Alarme forte et longue (sirène ~3 s) : bien plus marquante que le bip
export function alarm(seconds = 3, voice = "") {
  const ctx = unlockAudio(); if (!ctx) return;
  const t0 = ctx.currentTime;
  const comp = ctx.createDynamicsCompressor(); comp.connect(ctx.destination);
  const master = ctx.createGain(); master.gain.setValueAtTime(0.0001, t0); master.gain.exponentialRampToValueAtTime(0.9, t0 + 0.05);
  master.gain.setValueAtTime(0.9, t0 + seconds - 0.1); master.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds); master.connect(comp);
  for (const [type, mul] of [["sawtooth", 1], ["square", 1.5]]) {
    const o = ctx.createOscillator(); o.type = type;
    for (let t = 0; t < seconds; t += 0.5) { o.frequency.setValueAtTime(700 * mul, t0 + t); o.frequency.linearRampToValueAtTime(1300 * mul, t0 + t + 0.25); o.frequency.linearRampToValueAtTime(700 * mul, t0 + t + 0.5); }
    const g = ctx.createGain(); g.gain.value = type === "square" ? 0.25 : 0.5; o.connect(g).connect(master);
    o.start(t0); o.stop(t0 + seconds + 0.05);
  }
  if (voice) setTimeout(() => speak(voice), seconds * 1000 + 100);
}
