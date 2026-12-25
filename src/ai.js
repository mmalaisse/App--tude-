// Couche IA : toutes les fonctions qui appellent l'IA.
// Deux fournisseurs possibles : Gemini (clé GRATUITE sur aistudio.google.com, utilisée en priorité) ou Claude (clé payante).
// Chaque appel n'utilise QUE les sources du cours (comme NotebookLM).
import Anthropic from "@anthropic-ai/sdk";
import { pdfTextFromBase64 } from "./files.js";

const MODEL = "claude-opus-5-5";
const GEMINI_MODELS = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-2.5-flash-lite", "gemini-2.0-flash"];
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

// Les clés viennent des réglages (branché par main.js)
let keysFn = () => ({ claude: "", gemini: "" });
export const setKeys = (f) => { keysFn = f; };
export const provider = () => { const k = keysFn(); return k.gemini ? "gemini" : k.claude ? "claude" : null; };
let notice = () => {};
export const setNotice = (f) => { notice = f; };
const NOKEY = "Ajoute ta clé IA gratuite (Gemini) dans Réglages pour utiliser l'IA.";

function client() {
  const k = keysFn().claude;
  if (!k) throw new Error(NOKEY);
  // Clé stockée uniquement dans ce navigateur (localStorage) et envoyée directement à l'API d'Anthropic.
  return new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Requête unique, quel que soit le fournisseur. Renvoie un message au format Claude. ----------
async function request({ system, messages, schema, tools, maxTokens = 32000, effort = "medium", onText }) {
  const p = provider();
  if (!p) throw new Error(NOKEY);
  if (p === "gemini") return gemini({ system, messages, schema, tools, maxTokens, onText });
  const c = client();
  const strip = (ms) => ms.map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.map(({ _sig, _text, ...b }) => b) } : m));
  const stream = c.beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort, ...(schema ? { format: { type: "json_schema", schema } } : {}) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    ...(tools ? { tools, cache_control: { type: "ephemeral" } } : {}),
    system,
    messages: strip(messages),
  });
  if (onText) stream.on("text", (d) => onText(d));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("L'IA a refusé cette demande." + (msg.stop_details?.explanation ? " " + msg.stop_details.explanation : ""));
  if (msg.stop_reason === "max_tokens" && !tools) throw new Error("Réponse trop longue, coupée. Réessaie avec moins de sources actives.");
  return msg;
}

// ---------- Gemini (API REST, depuis le navigateur) ----------
const INLINE_MAX = 14 * 1024 * 1024; // au-delà, les PDF sont envoyés en texte (limite de la requête Gemini)
const pdfTextCache = new Map();
async function pdfAsText(b) {
  const k = b.source.data.length + ":" + b.source.data.slice(0, 64) + b.source.data.slice(-64);
  if (!pdfTextCache.has(k)) pdfTextCache.set(k, pdfTextFromBase64(b.source.data).catch(() => "(PDF illisible)"));
  return pdfTextCache.get(k);
}
async function toContents(messages) {
  const names = {};
  let inline = 0;
  const contents = [];
  for (const m of messages) {
    const parts = [];
    const arr = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    for (const b of arr) {
      if (b.type === "text") { if (b.text) parts.push({ text: b.text, ...(b._sig ? { thoughtSignature: b._sig } : {}) }); }
      else if (b.type === "document" && b.source?.type === "base64") {
        const size = b.source.data.length * 0.75;
        if (inline + size <= INLINE_MAX) { inline += size; parts.push({ text: `=== Document : ${b.title || "PDF"} ===` }, { inlineData: { mimeType: b.source.media_type, data: b.source.data } }); }
        else parts.push({ text: `=== Document : ${b.title || "PDF"} (texte extrait) ===\n${b._text || (await pdfAsText(b))}` });
      } else if (b.type === "document") parts.push({ text: `=== Document : ${b.title || "texte"} ===\n${b.source?.data || ""}` });
      else if (b.type === "image") {
        const size = b.source.data.length * 0.75;
        if (inline + size <= INLINE_MAX) { inline += size; parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } }); }
      } else if (b.type === "tool_use") { names[b.id] = b.name; parts.push({ functionCall: { name: b.name, args: b.input || {} }, ...(b._sig ? { thoughtSignature: b._sig } : {}) }); }
      else if (b.type === "tool_result") {
        const out = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
        parts.push({ functionResponse: { name: names[b.tool_use_id] || "outil", response: b.is_error ? { error: out } : { result: out } } });
      }
    }
    if (parts.length) contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  return contents;
}
let modelIdx = 0;
let quiet = false; // tâches de fond : pas de message à l'écran pendant les réessais
async function gemini({ system, messages, schema, tools, maxTokens, onText }) {
  const key = keysFn().gemini;
  const contents = await toContents(messages);
  const sys = Array.isArray(system) ? system.map((s) => s.text || "").join("\n") : system || "";
  let useSchema = !!schema;
  let tries429 = 0;
  let fails5xx = 0;
  for (let attempt = 0; attempt < 14; attempt++) {
    const model = GEMINI_MODELS[modelIdx % GEMINI_MODELS.length];
    const body = {
      contents,
      ...(sys || (schema && !useSchema) ? { systemInstruction: { parts: [{ text: sys + (schema && !useSchema ? `\n\nRéponds UNIQUEMENT avec un objet JSON valide (sans texte autour) qui respecte ce schéma JSON :\n${JSON.stringify(schema)}` : "") }] } } : {}),
      generationConfig: { maxOutputTokens: Math.min(maxTokens, 65536), ...(schema ? { responseMimeType: "application/json", ...(useSchema ? { responseJsonSchema: schema } : {}) } : {}) },
      ...(tools ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) }] } : {}),
    };
    let r;
    try {
      r = await fetch(`${GEMINI}/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (e) { if (attempt < 2) { await sleep(2000); continue; } throw new Error("Impossible de joindre Gemini (connexion internet ?)"); }
    if (!r.ok) {
      const raw = await r.text();
      let err = {}; try { err = JSON.parse(raw).error || {}; } catch {}
      const msg = err.message || raw.slice(0, 200);
      if (r.status === 400 && /api key/i.test(msg)) throw new Error("Clé Gemini invalide : vérifie-la dans Réglages (aistudio.google.com → Get API key).");
      if (r.status === 400 && useSchema && /schema|responseJsonSchema|response_json_schema|Unknown name/i.test(msg)) { useSchema = false; continue; }
      if (r.status === 403) throw new Error("Clé Gemini refusée (" + msg.slice(0, 120) + ").");
      if (r.status === 404) { modelIdx++; continue; }
      if (r.status === 429) {
        tries429++;
        const daily = /per.?day|PerDay|daily/i.test(msg);
        if (daily) { if (modelIdx < GEMINI_MODELS.length - 1) { modelIdx++; continue; } throw new Error("Limite gratuite du jour atteinte sur Gemini. Réessaie demain (ou plus tard dans la journée)."); }
        if (tries429 > 4) throw new Error("Trop de contenu pour la version gratuite de Gemini en une fois : décoche quelques sources (ou des fichiers très longs) et réessaie.");
        const delay = (err.details || []).find((d) => d.retryDelay)?.retryDelay;
        const secs = Math.min(70, Math.max(5, parseFloat(delay) || 20 * tries429));
        if (!quiet) notice(`Limite gratuite de Gemini atteinte : je réessaie dans ${Math.round(secs)} s…`);
        await sleep(secs * 1000); continue;
      }
      if (r.status >= 500) {
        // « surchargé » (503) : c'est Google, pas toi. On attend de plus en plus et on passe à un autre modèle Gemini.
        fails5xx++;
        if (!quiet) notice(`Gemini est surchargé, je réessaie${fails5xx > 1 ? " avec un autre modèle" : ""}…`);
        modelIdx++;
        await sleep(Math.min(30000, 2500 * 2 ** Math.min(4, fails5xx - 1)) + Math.random() * 1000);
        continue;
      }
      throw new Error(`Erreur Gemini ${r.status} : ${msg}`);
    }
    // Lecture du flux SSE
    const blocks = []; let finish = "", blocked = "";
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    const handle = (d) => {
      if (d.promptFeedback?.blockReason) blocked = d.promptFeedback.blockReason;
      const cand = d.candidates?.[0];
      if (!cand) return;
      if (cand.finishReason) finish = cand.finishReason;
      for (const p of cand.content?.parts || []) {
        if (p.thought) continue;
        if (p.functionCall) blocks.push({ type: "tool_use", id: "g" + Math.random().toString(36).slice(2, 10), name: p.functionCall.name, input: p.functionCall.args || {}, ...(p.thoughtSignature ? { _sig: p.thoughtSignature } : {}) });
        else if (typeof p.text === "string") {
          const last = blocks[blocks.length - 1];
          if (last?.type === "text") last.text += p.text; else blocks.push({ type: "text", text: p.text });
          if (p.thoughtSignature) blocks[blocks.length - 1]._sig = p.thoughtSignature;
          if (onText && p.text) onText(p.text);
        } else if (p.thoughtSignature && blocks.length) blocks[blocks.length - 1]._sig = p.thoughtSignature;
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line.startsWith("data:")) { try { handle(JSON.parse(line.slice(5))); } catch {} }
      }
    }
    if (buf.trim().startsWith("data:")) { try { handle(JSON.parse(buf.trim().slice(5))); } catch {} }
    if (blocked || /SAFETY|PROHIBITED|BLOCKLIST|SPII/.test(finish)) throw new Error("Gemini a refusé cette demande (" + (blocked || finish) + ").");
    if (finish === "MAX_TOKENS" && !tools) throw new Error("Réponse trop longue, coupée. Réessaie avec moins de sources ou moins de contenu.");
    if (!blocks.length && attempt < 2) continue; // réponse vide : on retente
    const hasTool = blocks.some((b) => b.type === "tool_use");
    return { role: "assistant", content: blocks, stop_reason: hasTool ? "tool_use" : finish === "MAX_TOKENS" ? "max_tokens" : "end_turn" };
  }
  throw new Error("Gemini est surchargé pour l'instant (problème du côté de Google). Réessaie dans quelques minutes.");
}

// Lecture robuste d'une réponse JSON
function parseJSON(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("Réponse de l'IA illisible, réessaie.");
}

// Construit les blocs "document" à partir des sources actives d'un cours.
function sourceBlocks(sources, { citations = false } = {}) {
  const cite = citations && provider() === "claude";
  const blocks = [];
  for (const s of sources) {
    if (s.kind === "pdf") {
      blocks.push({ type: "document", title: s.name, source: { type: "base64", media_type: "application/pdf", data: s.base64 }, ...(s.text ? { _text: s.text } : {}), ...(cite ? { citations: { enabled: true } } : {}) });
    } else if (s.text && s.text.trim()) {
      blocks.push({ type: "document", title: s.name, source: { type: "text", media_type: "text/plain", data: s.text }, ...(cite ? { citations: { enabled: true } } : {}) });
    }
  }
  if (blocks.length && provider() === "claude") blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
  return blocks;
}

const GROUNDING = (courseName) =>
  `Tu es l'assistant d'étude d'un étudiant universitaire pour le cours « ${courseName} ».
Règle absolue : tu t'appuies UNIQUEMENT sur les documents sources fournis. Tu n'ajoutes aucune connaissance extérieure.
Si une information n'est pas dans les sources, dis-le clairement (« Ce point n'est pas couvert par tes sources »).
Réponds en français, de façon claire et pédagogique, avec des exemples tirés des sources quand c'est possible.`;

async function call(apiKey, params) {
  return request({ system: params.system, messages: params.messages, schema: params.output_config?.format?.schema, maxTokens: params.max_tokens || 32000, effort: params.output_config?.effort || "medium" });
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

async function json(apiKey, { system, sources, prompt, schema }) {
  const content = [...sourceBlocks(sources), { type: "text", text: prompt }];
  const msg = await request({ system, messages: [{ role: "user", content }], schema });
  return parseJSON(textOf(msg));
}

function requireSources(sources) {
  if (!sources.length) throw new Error("Ajoute d'abord au moins une source (PDF, texte, notes) dans ce cours.");
}

// ---------- Chat ancré dans les sources (avec citations) ----------
export async function askSources(apiKey, course, sources, history, question) {
  requireSources(sources);
  const docs = sourceBlocks(sources, { citations: true });
  const messages = [];
  const past = history.slice(-10);
  // Les documents sont toujours dans le premier message utilisateur (préfixe stable => cache).
  if (past.length === 0) {
    messages.push({ role: "user", content: [...docs, { type: "text", text: question }] });
  } else {
    past.forEach((m, i) => {
      if (i === 0 && m.role === "user") messages.push({ role: "user", content: [...docs, { type: "text", text: m.content }] });
      else messages.push({ role: m.role, content: m.content });
    });
    if (messages[0].role !== "user") messages.unshift({ role: "user", content: [...docs, { type: "text", text: "(début de la conversation)" }] }, { role: "assistant", content: "D'accord." });
    messages.push({ role: "user", content: question });
  }
  const sys = GROUNDING(course.name) + (provider() === "gemini" ? "\nQuand tu t'appuies sur un document, cite-le à la fin de la phrase entre crochets avec son titre exact, par ex. (Source : Slides chapitre 2)." : "");
  const msg = await call(apiKey, { system: sys, messages });
  let text = "";
  const cites = [];
  for (const b of msg.content) {
    if (b.type !== "text") continue;
    text += b.text;
    if (b.citations?.length) {
      const refs = [];
      for (const c of b.citations) {
        let idx = cites.findIndex((x) => x.cited_text === c.cited_text);
        if (idx === -1) { cites.push({ title: c.document_title, cited_text: c.cited_text }); idx = cites.length - 1; }
        refs.push(idx + 1);
      }
      text += " " + [...new Set(refs)].map((n) => `[${n}]`).join("");
    }
  }
  return { text, citations: cites };
}

// ---------- Générateurs (style NotebookLM) ----------
export async function genSummary(apiKey, course, sources) {
  requireSources(sources);
  const content = [...sourceBlocks(sources), { type: "text", text:
    `Rédige une fiche de révision complète de ces sources, en Markdown :
- un titre (#), puis une section (##) par grand thème/chapitre
- définitions clés en **gras**, formules et mécanismes expliqués, exemples des sources
- termine par « ## À retenir absolument » (8 à 12 points) et « ## Pièges classiques à l'examen ».` }];
  const msg = await call(apiKey, { system: GROUNDING(course.name), messages: [{ role: "user", content }] });
  return textOf(msg);
}

export async function genQuiz(apiKey, course, sources, { count = 10, focus = "", difficulty = "mixte" } = {}) {
  requireSources(sources);
  return json(apiKey, {
    system: GROUNDING(course.name),
    sources,
    prompt: `Crée un quiz de ${count} questions à choix multiples (4 choix, une seule bonne réponse), difficulté ${difficulty}, type examen universitaire.
${focus ? "Concentre-toi sur : " + focus + "." : "Couvre l'ensemble des sources."}
Pour chaque question : l'index (0-3) de la bonne réponse, une explication courte et le nom du document source.`,
    schema: {
      type: "object", additionalProperties: false, required: ["title", "questions"],
      properties: {
        title: { type: "string" },
        questions: { type: "array", items: {
          type: "object", additionalProperties: false,
          required: ["question", "choices", "answer", "explanation", "source"],
          properties: {
            question: { type: "string" },
            choices: { type: "array", items: { type: "string" } },
            answer: { type: "integer" },
            explanation: { type: "string" },
            source: { type: "string" },
          } } },
      },
    },
  });
}

export async function genFlashcards(apiKey, course, sources, { count = 25, focus = "" } = {}) {
  requireSources(sources);
  return json(apiKey, {
    system: GROUNDING(course.name),
    sources,
    prompt: `Crée ${count} flashcards (terme / définition) pour mémoriser les notions clés.
${focus ? "Concentre-toi sur : " + focus + "." : ""}
Le terme est court (concept, auteur, formule, mécanisme). La définition est précise et tient en 1 à 3 phrases.`,
    schema: {
      type: "object", additionalProperties: false, required: ["title", "cards"],
      properties: {
        title: { type: "string" },
        cards: { type: "array", items: { type: "object", additionalProperties: false, required: ["term", "definition"],
          properties: { term: { type: "string" }, definition: { type: "string" } } } },
      },
    },
  });
}

// QCM façon NotebookLM : indice, justification de chaque choix, passage exact du cours
export async function genQCM(apiKey, course, sources, { count = 10, difficulty = "mixte", focus = "", kinds = "qcm" } = {}) {
  requireSources(sources);
  const types = { qcm: "QCM à 4 choix, une seule bonne réponse", vf: "Vrai / Faux (2 choix : « Vrai », « Faux »)", mix: "majorité de QCM à 4 choix, avec quelques Vrai / Faux" }[kinds] || "QCM à 4 choix";
  return json(apiKey, {
    system: GROUNDING(course.name) + "\nTu écris les questions dans la langue des sources.",
    sources,
    prompt: `Crée ${count} questions d'examen : ${types}. Difficulté : ${difficulty}.
${focus ? "Concentre-toi sur : " + focus + "." : "Couvre tout le contenu de façon équilibrée, pas seulement le début."}
Règles :
- Les mauvais choix sont plausibles (erreurs typiques d'étudiant), jamais absurdes. Varie la position de la bonne réponse.
- Teste la compréhension et l'application (calculs, cas, mécanismes), pas seulement la mémoire.
- Pour CHAQUE choix, une courte justification (pourquoi c'est juste ou faux).
- hint : un indice qui aide sans donner la réponse.
- explanation : l'explication complète de la bonne réponse.
- quote : la phrase exacte du document qui justifie la réponse (copiée mot pour mot) ; source : le titre du document ; chapter : le chapitre ou thème.`,
    schema: {
      type: "object", additionalProperties: false, required: ["title", "questions"],
      properties: {
        title: { type: "string" },
        questions: { type: "array", items: {
          type: "object", additionalProperties: false,
          required: ["question", "choices", "answer", "hint", "explanation", "quote", "source", "chapter"],
          properties: {
            question: { type: "string" },
            choices: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "why"], properties: { text: { type: "string" }, why: { type: "string" } } } },
            answer: { type: "integer" },
            hint: { type: "string" }, explanation: { type: "string" }, quote: { type: "string" }, source: { type: "string" }, chapter: { type: "string" },
          } } },
      },
    },
  });
}

// Quizlet automatique : toutes les définitions du cours
export async function genDefinitions(apiKey, course, sources) {
  requireSources(sources);
  return json(apiKey, {
    system: GROUNDING(course.name),
    sources,
    prompt: `Parcours TOUT le document et relève chaque définition, notion clé, formule, modèle, auteur ou typologie qu'un étudiant doit connaître pour l'examen.
Une carte par notion (en général 30 à 150 selon la taille du cours), dans l'ordre du cours, sans doublon.
- term : le mot ou la notion, court (garde la langue du cours ; ajoute la traduction française entre parenthèses si le cours est en anglais).
- definition : la définition fidèle au cours, précise, en 1 à 3 phrases ; pour une formule, écris-la et explique chaque lettre.
- chapter : le chapitre ou la partie du cours où elle apparaît.
- title : un titre court pour le set.`,
    schema: {
      type: "object", additionalProperties: false, required: ["title", "cards"],
      properties: {
        title: { type: "string" },
        cards: { type: "array", items: { type: "object", additionalProperties: false, required: ["term", "definition", "chapter"],
          properties: { term: { type: "string" }, definition: { type: "string" }, chapter: { type: "string" } } } },
      },
    },
  });
}

export async function genVideos(apiKey, course, sources) {
  requireSources(sources);
  return json(apiKey, {
    system: GROUNDING(course.name),
    sources,
    prompt: `Repère les 6 à 10 notions de ces sources les plus difficiles ou les plus importantes, qui gagneraient à être vues en vidéo.
Pour chacune : la notion, pourquoi la regarder en vidéo (1 phrase), et une requête de recherche YouTube efficace (en français, ou en anglais si les meilleures vidéos sont en anglais).
N'invente aucun lien ni nom de chaîne : donne seulement la requête.`,
    schema: {
      type: "object", additionalProperties: false, required: ["items"],
      properties: { items: { type: "array", items: { type: "object", additionalProperties: false,
        required: ["concept", "why", "query"],
        properties: { concept: { type: "string" }, why: { type: "string" }, query: { type: "string" } } } } },
    },
  });
}

export async function genChapters(apiKey, course, sources) {
  requireSources(sources);
  return json(apiKey, {
    system: GROUNDING(course.name),
    sources,
    prompt: `Découpe la matière de ces sources en chapitres/thèmes à étudier (5 à 15), dans l'ordre logique du cours.
Pour chacun, estime la charge de travail en heures pour un étudiant (apprendre + réviser), de 1 à 8.`,
    schema: {
      type: "object", additionalProperties: false, required: ["chapters"],
      properties: { chapters: { type: "array", items: { type: "object", additionalProperties: false,
        required: ["title", "hours"], properties: { title: { type: "string" }, hours: { type: "number" } } } } },
    },
  });
}

// ---------- Personnalisation depuis le dossier de l'étudiant ----------
export async function personalize(apiKey, { tree, docs, digests, courses, today }) {
  const content = [];
  for (const d of docs) {
    if (d.kind === "pdf") content.push({ type: "document", title: d.path, source: { type: "base64", media_type: "application/pdf", data: d.base64 } });
    else if (d.kind === "image") content.push({ type: "text", text: `Image : ${d.path}` }, { type: "image", source: { type: "base64", media_type: d.mime, data: d.base64 } });
    else content.push({ type: "document", title: d.path, source: { type: "text", media_type: "text/plain", data: d.text.slice(0, 200000) || "(vide)" } });
  }
  if (digests?.length) content.push({ type: "document", title: "Aperçu de tous les fichiers de cours", source: { type: "text", media_type: "text/plain", data: digests.map((d) => `##### ${d.path}\n${d.excerpt}`).join("\n\n") } });
  content.push({ type: "text", text: `Voici le dossier d'études de l'étudiant (étudiant Erasmus). Arborescence complète (chemin — taille) :
${tree}

Tu as reçu : les documents qui ressemblent à un calendrier / une liste d'examens (en entier), et un aperçu du début de CHAQUE fichier de cours.
Les cours actuellement dans le site (id — nom) : ${courses.map((c) => `${c.id} — ${c.name}`).join(" ; ") || "aucun"}.
Nous sommes le ${today}.

Configure tout son espace :
1. courses : ses cours. En général un sous-dossier = un cours (ignore les dossiers qui ne sont pas des cours : administratif, logement, Erasmus, etc.).
   - name : nom complet officiel (tel qu'il apparaît dans les fichiers ou le dossier) ; short : nom court (≤ 16 caractères) ; folder : chemin EXACT du sous-dossier ("" s'il n'y en a pas).
   - exam_date (AAAA-MM-JJ) et exam_time (HH:MM) si c'est écrit dans les documents, sinon "" ; exam_type (écrit, oral, QCM, projet…), room, info (poids, matériel autorisé, autres sessions…).
   - replaces : l'id du cours du site qui correspond clairement au même cours, sinon "new". Chaque id au plus une fois.
   - chapters : les chapitres / thèmes à étudier, dans l'ordre du cours, déduits des fichiers (titres des slides, plan du syllabus…), 4 à 15 par cours ; hours = estimation du travail (apprendre + réviser) de 1 à 8 ; files = chemins des fichiers qui couvrent ce chapitre.
   - workload : charge totale estimée en heures pour bien préparer l'examen.
2. other_dates : autres échéances trouvées (remises de travaux, présentations, partiels, inscriptions aux examens…) avec date AAAA-MM-JJ, heure éventuelle et texte court.
3. summary : 3 à 5 phrases en français : ce que tu as trouvé, ce qui manque ou est incertain (dates absentes, fichiers illisibles…).
N'invente AUCUNE date : si elle n'est pas écrite dans les documents, laisse "".` });
  const S = (t) => ({ type: t });
  const schema = {
    type: "object", additionalProperties: false, required: ["courses", "other_dates", "summary"],
    properties: {
      courses: { type: "array", items: { type: "object", additionalProperties: false,
        required: ["name", "short", "folder", "exam_date", "exam_time", "exam_type", "room", "info", "replaces", "chapters", "workload"],
        properties: { name: S("string"), short: S("string"), folder: S("string"), exam_date: S("string"), exam_time: S("string"), exam_type: S("string"), room: S("string"), info: S("string"), replaces: S("string"), workload: S("number"),
          chapters: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "hours", "files"], properties: { title: S("string"), hours: S("number"), files: { type: "array", items: S("string") } } } } } } },
      other_dates: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "time", "text"], properties: { date: S("string"), time: S("string"), text: S("string") } } },
      summary: S("string"),
    },
  };
  const msg = await request({
    system: "Tu aides un étudiant à configurer son site d'études à partir de ses propres fichiers. Tu es précis et tu n'inventes rien. Réponds en français.",
    messages: [{ role: "user", content }], schema, maxTokens: 32000,
  });
  return parseJSON(textOf(msg));
}

// ---------- Analyse d'UN cours (petite requête, texte seulement : rapide et léger pour la version gratuite) ----------
export async function analyzeCourse(apiKey, { name, files, today }, { background = false } = {}) {
  const S = (t) => ({ type: t });
  const schema = { type: "object", additionalProperties: false, required: ["name", "short", "chapters", "exam_date", "exam_time", "exam_type", "info", "other_dates"],
    properties: { name: S("string"), short: S("string"), exam_date: S("string"), exam_time: S("string"), exam_type: S("string"), info: S("string"),
      chapters: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "hours"], properties: { title: S("string"), hours: S("number") } } },
      other_dates: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "time", "text"], properties: { date: S("string"), time: S("string"), text: S("string") } } } } };
  const doc = files.map((f) => `##### ${f.path}\n${f.excerpt}`).join("\n\n");
  quiet = background;
  try {
    const msg = await request({
      system: "Tu aides un étudiant à configurer son espace d'étude à partir des fichiers d'UN cours. Tu es précis et tu n'inventes rien. Réponds en français.",
      messages: [{ role: "user", content: [{ type: "document", title: "Fichiers du cours", source: { type: "text", media_type: "text/plain", data: doc || "(aucun texte lisible)" } }, { type: "text", text: `Dossier du cours : « ${name} ». Nous sommes le ${today}.
Donne : name = nom complet du cours (tel qu'écrit dans les fichiers, sinon le nom du dossier, propre) ; short = nom court (≤ 16 caractères) ;
chapters = les chapitres / thèmes à étudier dans l'ordre du cours (4 à 15), avec hours = travail estimé (apprendre + réviser), de 1 à 8 ;
exam_date (AAAA-MM-JJ), exam_time (HH:MM), exam_type (écrit, oral, QCM, projet…), info (poids, matière autorisée…) SEULEMENT si c'est écrit dans les fichiers, sinon "" ;
other_dates = autres échéances écrites (remises de travaux, présentations, partiels…).` }] }],
      schema, maxTokens: 8000,
    });
    return parseJSON(textOf(msg));
  } finally { quiet = false; }
}

// Calendrier d'examens (un document) → dates de tous les cours
export async function examSchedule(apiKey, { courses, doc, today }) {
  const S = (t) => ({ type: t });
  const content = [];
  if (doc.kind === "pdf") content.push({ type: "document", title: doc.name, source: { type: "base64", media_type: "application/pdf", data: doc.base64 } });
  else if (doc.kind === "image") content.push({ type: "image", source: { type: "base64", media_type: doc.mime, data: doc.base64 } });
  else content.push({ type: "document", title: doc.name, source: { type: "text", media_type: "text/plain", data: doc.text.slice(0, 120000) } });
  content.push({ type: "text", text: `Voici le calendrier / horaire d'examens de l'étudiant. Ses cours : ${courses.map((c) => `${c.id} = ${c.name}`).join(" ; ")}. Nous sommes le ${today}.
Pour chaque cours qui apparaît dans le document, donne courseId, date (AAAA-MM-JJ), heure (HH:MM ou ""), type, salle. Ignore les cours qui ne sont pas dans sa liste. Ajoute dans other_dates les autres échéances utiles.` });
  const msg = await request({
    system: "Tu lis un calendrier d'examens avec précision. Tu n'inventes aucune date. Réponds en français.",
    messages: [{ role: "user", content }], maxTokens: 6000,
    schema: { type: "object", additionalProperties: false, required: ["exams", "other_dates"], properties: {
      exams: { type: "array", items: { type: "object", additionalProperties: false, required: ["courseId", "date", "time", "type", "room"], properties: { courseId: S("string"), date: S("string"), time: S("string"), type: S("string"), room: S("string") } } },
      other_dates: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "time", "text"], properties: { date: S("string"), time: S("string"), text: S("string") } } } } },
  });
  return parseJSON(textOf(msg));
}

// ---------- Capteur caméra : vérification d'une image par Gemini (option) ----------
export async function checkPhone(base64) {
  quiet = true;
  try {
    const msg = await request({
      system: "Tu analyses l'image d'une webcam d'étudiant. Réponds uniquement sur l'usage d'un téléphone.",
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64 } }, { type: "text", text: "La personne est-elle en train d'utiliser un smartphone (le tenir et le regarder, écrire dessus, téléphoner) ? Un téléphone simplement posé sur le bureau = non. Écrire sur une feuille ou taper au clavier = non." }] }],
      schema: { type: "object", additionalProperties: false, required: ["phone_in_use", "confidence", "what"], properties: { phone_in_use: { type: "boolean" }, confidence: { type: "number" }, what: { type: "string", description: "ce que fait la personne, en 5 mots" } } },
      maxTokens: 300,
    });
    return parseJSON(textOf(msg));
  } finally { quiet = false; }
}

// ---------- Planning IA (jour ou semaine) ----------
const COACH = `Tu es un coach de blocus (session d'examens universitaires). Tu construis des horaires réalistes et efficaces
pour que l'étudiant ait vu, révisé et maîtrisé toute sa matière avant chaque examen.
Principes : priorité à l'examen le plus proche et aux chapitres les moins maîtrisés, alternance apprentissage / révision active
(quiz, flashcards, exercices), blocs de 25 à 50 min (Pomodoro), pauses, repas, dernière journée avant un examen = révision générale + quiz,
jamais de nouvelle matière la veille d'un examen, garder du temps pour les cartes à revoir. Respecte les blocs déjà cochés ou placés par l'étudiant (fixes).
En plus de l'horaire, propose pour chaque jour 3 à 6 TÂCHES concrètes et vérifiables (ex. « Faire les exercices 1 à 5 du chapitre 3 »,
« Refaire le QCM du chapitre 2 jusqu'à 80 % »), chacune liée à un cours, avec une durée estimée et une priorité. Réponds en français.`;
const BLOCK = { type: "object", additionalProperties: false, required: ["start", "end", "courseId", "type", "task"],
  properties: {
    start: { type: "string", description: "HH:MM" }, end: { type: "string", description: "HH:MM" },
    courseId: { type: "string", description: "id du cours, ou 'none' pour pause/repas" },
    type: { type: "string", enum: ["apprendre", "reviser", "quiz", "flashcards", "exercices", "pause", "repas", "examen", "bilan"] },
    task: { type: "string" },
  } };
const TASK = { type: "object", additionalProperties: false, required: ["text", "courseId", "minutes", "priority"],
  properties: { text: { type: "string" }, courseId: { type: "string" }, minutes: { type: "integer" }, priority: { type: "string", enum: ["haute", "normale"] } } };

export async function planDay(apiKey, context) {
  const msg = await call(apiKey, {
    system: COACH,
    messages: [{ role: "user", content: "Voici mon état actuel en JSON :\n" + JSON.stringify(context, null, 1) + "\n\nConstruis mon planning et mes tâches pour la date indiquée (date)." }],
    output_config: { format: { type: "json_schema", schema: {
      type: "object", additionalProperties: false, required: ["summary", "blocks", "tasks", "tips"],
      properties: { summary: { type: "string" }, blocks: { type: "array", items: BLOCK }, tasks: { type: "array", items: TASK }, tips: { type: "array", items: { type: "string" } } } } } },
  });
  return parseJSON(textOf(msg));
}

// Toute une semaine en un seul appel (moins de requêtes pour la version gratuite)
export async function planWeek(apiKey, context) {
  const msg = await call(apiKey, {
    system: COACH,
    max_tokens: 48000,
    messages: [{ role: "user", content: "Voici mon état actuel en JSON (dont la liste des jours à planifier et ce qui est déjà fixé) :\n" + JSON.stringify(context, null, 1) + "\n\nConstruis le planning et les tâches de CHAQUE jour demandé, en répartissant la matière sur la semaine." }],
    output_config: { format: { type: "json_schema", schema: {
      type: "object", additionalProperties: false, required: ["summary", "days"],
      properties: {
        summary: { type: "string" },
        days: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "summary", "blocks", "tasks"],
          properties: { date: { type: "string", description: "AAAA-MM-JJ" }, summary: { type: "string" }, blocks: { type: "array", items: BLOCK }, tasks: { type: "array", items: TASK } } } },
      } } } },
  });
  return parseJSON(textOf(msg));
}

// Tout un mois de TÂCHES (sans horaire) en un appel
export async function planMonth(apiKey, context) {
  const msg = await call(apiKey, {
    system: COACH + `
Ici tu fais le plan du MOIS : pour chaque jour demandé, 2 à 5 tâches concrètes (pas d'horaire), réparties pour couvrir tous les chapitres avant chaque examen,
avec des révisions espacées, des QCM / flashcards, et la veille d'un examen uniquement de la révision. Tiens compte de ce qui est déjà fait et de ce qui n'a PAS été fait (à replacer).
Les jours d'examen : seulement « Examen de … » et une petite révision le matin. Laisse de la marge (un jour plus léger par semaine).`,
    max_tokens: 48000,
    messages: [{ role: "user", content: "Voici mon état actuel en JSON :\n" + JSON.stringify(context, null, 1) + "\n\nFais mon plan de tâches pour chaque jour de jours_a_planifier." }],
    output_config: { format: { type: "json_schema", schema: {
      type: "object", additionalProperties: false, required: ["summary", "days"],
      properties: { summary: { type: "string" }, days: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "tasks"], properties: { date: { type: "string", description: "AAAA-MM-JJ" }, tasks: { type: "array", items: TASK } } } } } } } },
  });
  return parseJSON(textOf(msg));
}

export async function testKey(apiKey, kind = "claude") {
  if (kind === "gemini") {
    const r = await fetch(`${GEMINI}/models?pageSize=50`, { headers: { "x-goog-api-key": apiKey } });
    if (!r.ok) { const t = await r.text(); throw new Error(r.status === 400 ? "clé invalide" : `${r.status} ${t.slice(0, 120)}`); }
    return true;
  }
  const c = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  await c.models.retrieve(MODEL);
  return true;
}

// ---------- Assistant (agent avec outils exécutés dans le navigateur) ----------
// Un tour de modèle : renvoie le message complet ; onText reçoit le texte au fil de l'eau.
export async function assistantStep(apiKey, { system, messages, tools, onText }) {
  return request({ system, messages, tools, onText, maxTokens: 32000 });
}

// ---------- Fiches annotées (méthode de prise de notes de Matteo) ----------
export const FICHE_METHOD = `Tu appliques la méthode de prise de notes de cours de Matteo (format validé par lui en décembre 2026, avec son code couleur à 4 couleurs).
Il t'envoie le PDF des slides d'un cours, parfois déjà annoté : notes tapées (zones de texte), écriture manuscrite au stylo (noire ou verte) et surlignages.
Parfois aussi une transcription audio du cours, ou des notes Word.

RÈGLES DES ANNOTATIONS
- Ses notes manuscrites VERTES sont des instructions pour toi. Elles disent sur quelles slides et quelles notions approfondir plus que d'habitude
  (« explique le graph », « explique chaque case », « explique la formule », « fais une déf de chaque mot »). Applique-les, ne les recopie pas,
  et liste chaque instruction appliquée dans green_instructions_applied. Elles seront supprimées du PDF final.
- Ses notes NOIRES (manuscrites ou tapées) sont SES notes : elles vont dans YOUR NOTES, réécrites proprement. Elles seront aussi retirées de la slide.

LANGUE : tout le contenu des colonnes est en ANGLAIS SIMPLE (easy English), en gardant le vocabulaire technique.

CONTENU DE LA COLONNE DE CHAQUE SLIDE (dans cet ordre)
1. YOUR NOTES : ses notes réécrites proprement, y compris ses notes manuscrites. On garde TOUT le contenu, mais en court et bien structuré :
   un titre en gras, la formule à part (encadré), des puces, « Ex: » pour les exemples, « Key idea: » à la fin,
   de vrais tableaux à la place des listes « a | b ». Corrige les erreurs de fond et signale chaque correction dans corrections_to_notes.
   Les notes doivent tenir dans la colonne : sois concis. S'il n'a pas de notes sur la slide, laisse YOUR NOTES vide.
2. CLAUDE : 2 ou 3 points clés de la slide.
3. ADDED STUDY NOTE : 1 ou 2 phrases simples qui clarifient le concept.
4. Explication détaillée : sous-titres numérotés avec la formule, chaque symbole « X = signification », un exemple chiffré,
   « Key idea for the exam » et « Common mistake » si utile. D'abord l'intuition, puis la formule et les étapes, sans en sauter.
   Graphes et tableaux : explique chaque axe, chaque case ou chaque étape.
5. Tableau d'abréviations (Abbr. | Meaning | Simple explanation) dès qu'une slide contient beaucoup de symboles ou de lettres.
6. AUDIO – WHAT THE PROFESSOR ADDED : seulement si une transcription est fournie, et seulement ce que le prof dit EN PLUS des slides.
   Rien d'inventé quand l'audio est inaudible.

DÉFINITIONS : quand une notion importante apparaît sur la slide, une petite définition « Term: definition » (courte, une ligne si possible).
Première slide : une définition de CHAQUE mot ou notion du titre du cours.

CODE COULEUR À 4 COULEURS (sur la slide ET dans la colonne)
- vert (g) : les titres de chaque slide, les définitions et les formules ;
- jaune (y) : les points importants et les mots clés ;
- bleu (b) : quand il y a plusieurs éléments : étapes, possibilités, listes, catégories (ex. chaque item d'une liste de 4 types) ;
- rouge (r) : les choses clés à retenir et les pièges / points d'attention (« Key idea », « Careful »).
Sur la slide : mets dans highlights_green / highlights_yellow / highlights_blue / highlights_red des morceaux COURTS de texte recopiés
EXACTEMENT tels qu'ils apparaissent sur la slide. Ne rajoute pas de vert sur un titre qu'il a déjà surligné lui-même.
Dans la colonne : surligne avec la syntaxe ==g:texte==, ==y:texte==, ==b:texte==, ==r:texte== (quelques mots, sans en abuser),
par ex. « ==r:Careful:== do not confuse... » ou « ==b:Step 1== ». Le gras s'écrit **texte**.

CROQUIS ET GRAPHIQUES À LA MAIN : redessine-les proprement dans sketches (un par croquis) :
- where : position du croquis sur la slide en fractions de la slide (x, y depuis le coin en haut à gauche, w, h entre 0 et 1) ;
  mets 0 partout si ce n'est pas un croquis à la main posé sur la slide ;
- vw, vh : taille du dessin (ex. 200 x 120) ; paths : tracés SVG (attribut d) dans ce repère, y vers le bas : axes, courbes, flèches
  (dessine les pointes de flèche avec des petits segments) ; color parmi black, blue, red, green, orange, grey ; width 1 à 2 ; dashed pour les pointillés ;
- labels : textes courts (noms d'axes, de courbes, points) placés en (x, y) dans le même repère ; title : ce que montre le graphique.
Explique aussi le graphique dans l'explication détaillée (chaque axe, chaque courbe, ce qu'il montre).

RÈGLES DE FOND
- Complet sur le contenu, concis dans les mots. Ne jamais supprimer une notion importante.
- Formules : explique chaque lettre, quand l'utiliser, un exemple.
- Refais tous les calculs des slides. Si une slide se trompe, signale-le dans errors_on_slide (« Error on the slide: … »).
- Ne rien inventer. Si une note manuscrite est illisible, reformule au plus probable en ajoutant « [Reformulated – check] » et liste-la dans reformulated.
- Sur les slides de cas ou d'exemples : case_lesson = la leçon à retenir et ce qui sert pour l'examen.
- Si c'est une simple présentation externe d'un intervenant : un résumé concis suffit (détails courts).`;

const S_ARR = (items) => ({ type: "array", items });
const S_STR = { type: "string" };
const S_OBJ = (props) => ({ type: "object", additionalProperties: false, required: Object.keys(props), properties: props });
const FICHE_SCHEMA = S_OBJ({
  slides: S_ARR(S_OBJ({
    page: { type: "integer" },
    slide_title: S_STR,
    definitions: S_ARR(S_OBJ({ term: S_STR, definition: S_STR })),
    your_notes: S_OBJ({
      title: S_STR, formula: S_STR, bullets: S_ARR(S_STR), example: S_STR,
      table: S_OBJ({ headers: S_ARR(S_STR), rows: S_ARR(S_ARR(S_STR)) }),
      key_idea: S_STR,
    }),
    claude_points: S_ARR(S_STR),
    study_note: S_STR,
    details: S_ARR(S_OBJ({ title: S_STR, text: S_STR, formula: S_STR, symbols: S_ARR(S_OBJ({ symbol: S_STR, meaning: S_STR })), example: S_STR, key_idea_exam: S_STR, common_mistake: S_STR })),
    abbreviations: S_ARR(S_OBJ({ abbr: S_STR, meaning: S_STR, simple: S_STR })),
    audio_added: S_ARR(S_STR),
    case_lesson: S_STR,
    highlights_green: S_ARR(S_STR),
    highlights_yellow: S_ARR(S_STR),
    highlights_blue: S_ARR(S_STR),
    highlights_red: S_ARR(S_STR),
    sketches: S_ARR(S_OBJ({
      title: S_STR,
      where: S_OBJ({ x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } }),
      vw: { type: "number" }, vh: { type: "number" },
      paths: S_ARR(S_OBJ({ d: S_STR, color: { type: "string", enum: ["black", "blue", "red", "green", "orange", "grey"] }, width: { type: "number" }, dashed: { type: "boolean" } })),
      labels: S_ARR(S_OBJ({ x: { type: "number" }, y: { type: "number" }, text: S_STR, color: { type: "string", enum: ["black", "blue", "red", "green", "orange", "grey"] } })),
    })),
    green_instructions_applied: S_ARR(S_STR),
    corrections_to_notes: S_ARR(S_STR),
    errors_on_slide: S_ARR(S_STR),
    reformulated: S_ARR(S_STR),
  })),
});

export async function ficheChunk(apiKey, { pdfBase64, from, to, total, extraText, external, courseName, onProgress }) {
  const content = [
    { type: "document", title: "Slides", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 }, ...(provider() === "claude" ? { cache_control: { type: "ephemeral" } } : {}) },
  ];
  if (extraText) content.push({ type: "text", text: extraText });
  content.push({ type: "text", text: `Cours : ${courseName}. Le PDF a ${total} pages.${external ? " C'est une présentation externe : résumé concis." : ""}
Traite UNIQUEMENT les slides ${from} à ${to} (numéros de page du PDF), une entrée par slide, dans l'ordre. Pour les champs sans contenu, mets une chaîne vide ou une liste vide.` });
  let n = 0;
  const msg = await request({ system: FICHE_METHOD, messages: [{ role: "user", content }], schema: FICHE_SCHEMA, maxTokens: 64000, effort: "high", onText: onProgress ? (d) => { n += d.length; onProgress(n); } : null });
  return parseJSON(textOf(msg)).slides;
}

// Découpage en chapitres pour le Word par chapitre
export async function ficheChapters(apiKey, { courseName, slides }) {
  const msg = await request({
    system: FICHE_METHOD, maxTokens: 16000,
    schema: S_OBJ({ chapters: S_ARR(S_OBJ({ title: S_STR, from: { type: "integer" }, to: { type: "integer" }, overview: S_STR, key_points: S_ARR(S_STR), exam_tips: S_ARR(S_STR) })) }),
    messages: [{ role: "user", content: `Cours : ${courseName}\nNotes par slide (JSON) :\n${JSON.stringify(slides)}\n\nDécoupe le cours en chapitres (plages de slides contiguës qui couvrent toutes les slides, dans l'ordre). Pour chacun, en anglais simple : un titre, une introduction (overview, 3 à 6 phrases qui expliquent le chapitre de bout en bout), les points clés et des conseils pour l'examen (pièges inclus).` }],
  });
  return parseJSON(textOf(msg));
}

export async function ficheSummary(apiKey, { courseName, notes }) {
  const msg = await request({
    system: "Tu écris la dernière page « Final Summary · Easy English · Final Review » d'un cours, en anglais simple avec le vocabulaire technique. Uniquement à partir des notes fournies.",
    maxTokens: 16000, schema: S_OBJ({ points: S_ARR(S_STR), key_idea: S_STR }),
    messages: [{ role: "user", content: `Cours : ${courseName}\nNotes par slide (JSON) :\n${JSON.stringify(notes)}\n\nDonne les points clés du cours (8 à 15, une phrase chacun) et une KEY IDEA en une phrase.` }],
  });
  return parseJSON(textOf(msg));
}

// Transcription d'un audio de cours via Gemini (Claude ne lit pas l'audio).
export async function transcribeGemini(geminiKey, base64, mime) {
  geminiKey ||= keysFn().gemini;
  if (!geminiKey) throw new Error("Ajoute une clé Gemini dans Réglages pour transcrire un audio.");
  const body = { contents: [{ parts: [{ inline_data: { mime_type: mime, data: base64 } }, { text: "Transcris mot à mot ce cours enregistré, dans sa langue d'origine, avec des timecodes [mm:ss] toutes les ~30 secondes. Écris [inaudible] quand on n'entend pas. N'invente rien." }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 60000 } };
  let last;
  for (const model of ["gemini-flash-latest", "gemini-3.5-flash", "gemini-2.5-flash"]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST", headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) { const d = await r.json(); return (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join(""); }
    last = `${r.status} ${(await r.text()).slice(0, 200)}`;
  }
  throw new Error("Transcription Gemini impossible : " + last);
}
