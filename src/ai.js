// Couche IA : toutes les fonctions qui appellent Claude.
// Chaque appel n'utilise QUE les sources du cours (comme NotebookLM).
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";

function client(apiKey) {
  if (!apiKey) throw new Error("Ajoute ta clé API Claude dans Réglages pour utiliser l'IA.");
  // Clé stockée uniquement dans ce navigateur (localStorage) et envoyée directement à l'API Anthropic.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

// Construit les blocs "document" à partir des sources actives d'un cours.
function sourceBlocks(sources, { citations = false } = {}) {
  const blocks = [];
  for (const s of sources) {
    if (s.kind === "pdf") {
      blocks.push({
        type: "document",
        title: s.name,
        source: { type: "base64", media_type: "application/pdf", data: s.base64 },
        ...(citations ? { citations: { enabled: true } } : {}),
      });
    } else if (s.text && s.text.trim()) {
      blocks.push({
        type: "document",
        title: s.name,
        source: { type: "text", media_type: "text/plain", data: s.text },
        ...(citations ? { citations: { enabled: true } } : {}),
      });
    }
  }
  if (blocks.length) blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
  return blocks;
}

const GROUNDING = (courseName) =>
  `Tu es l'assistant d'étude d'un étudiant universitaire pour le cours « ${courseName} ».
Règle absolue : tu t'appuies UNIQUEMENT sur les documents sources fournis. Tu n'ajoutes aucune connaissance extérieure.
Si une information n'est pas dans les sources, dis-le clairement (« Ce point n'est pas couvert par tes sources »).
Réponds en français, de façon claire et pédagogique, avec des exemples tirés des sources quand c'est possible.`;

async function call(apiKey, params) {
  const c = client(apiKey);
  const stream = c.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    output_config: { effort: "medium", ...(params.output_config || {}) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: params.system,
    messages: params.messages,
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    throw new Error("Claude a refusé cette demande." + (msg.stop_details?.explanation ? " " + msg.stop_details.explanation : ""));
  }
  if (msg.stop_reason === "max_tokens") {
    throw new Error("Réponse trop longue, coupée. Réessaie avec moins de sources actives.");
  }
  return msg;
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

async function json(apiKey, { system, sources, prompt, schema }) {
  const content = [...sourceBlocks(sources), { type: "text", text: prompt }];
  const msg = await call(apiKey, {
    system,
    messages: [{ role: "user", content }],
    output_config: { format: { type: "json_schema", schema } },
  });
  return JSON.parse(textOf(msg));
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
  const msg = await call(apiKey, { system: GROUNDING(course.name), messages });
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

// ---------- Planning IA de la journée ----------
export async function planDay(apiKey, context) {
  const msg = await call(apiKey, {
    system: `Tu es un coach de blocus (session d'examens universitaires). Tu construis l'horaire d'UNE journée,
réaliste et efficace, pour que l'étudiant ait vu, révisé et maîtrisé toute sa matière avant chaque examen.
Principes : priorité à l'examen le plus proche et aux chapitres les moins maîtrisés, alternance apprentissage / révision active
(quiz, flashcards, exercices), blocs de 25 à 50 min (Pomodoro), pauses, repas, dernière journée avant un examen = révision générale + quiz,
jamais de nouvelle matière la veille d'un examen, garder du temps pour les cartes à revoir. Réponds en français.`,
    messages: [{ role: "user", content: "Voici mon état actuel en JSON :\n" + JSON.stringify(context, null, 1) + "\n\nConstruis mon planning pour la date indiquée (date)." }],
    output_config: { format: { type: "json_schema", schema: {
      type: "object", additionalProperties: false, required: ["summary", "blocks", "tips"],
      properties: {
        summary: { type: "string" },
        blocks: { type: "array", items: { type: "object", additionalProperties: false,
          required: ["start", "end", "courseId", "type", "task"],
          properties: {
            start: { type: "string", description: "HH:MM" },
            end: { type: "string", description: "HH:MM" },
            courseId: { type: "string", description: "id du cours, ou 'none' pour pause/repas" },
            type: { type: "string", enum: ["apprendre", "reviser", "quiz", "flashcards", "exercices", "pause", "repas", "examen", "bilan"] },
            task: { type: "string" },
          } } },
        tips: { type: "array", items: { type: "string" } },
      } } } },
  });
  return JSON.parse(textOf(msg));
}

export async function testKey(apiKey) {
  const c = client(apiKey);
  await c.models.retrieve(MODEL);
  return true;
}

// ---------- Assistant (agent avec outils exécutés dans le navigateur) ----------
// Un tour de modèle : renvoie le message complet ; onText reçoit le texte au fil de l'eau.
export async function assistantStep(apiKey, { system, messages, tools, onText }) {
  const c = client(apiKey);
  const stream = c.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    cache_control: { type: "ephemeral" },
    system,
    tools,
    messages,
  });
  if (onText) stream.on("text", (delta) => onText(delta));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    throw new Error("Claude a refusé cette demande." + (msg.stop_details?.explanation ? " " + msg.stop_details.explanation : ""));
  }
  return msg;
}
