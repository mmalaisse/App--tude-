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
export async function personalize(apiKey, { tree, docs, courses, today }) {
  const content = [];
  for (const d of docs) {
    if (d.kind === "pdf") content.push({ type: "document", title: d.path, source: { type: "base64", media_type: "application/pdf", data: d.base64 } });
    else if (d.kind === "image") content.push({ type: "text", text: `Image : ${d.path}` }, { type: "image", source: { type: "base64", media_type: d.mime, data: d.base64 } });
    else content.push({ type: "document", title: d.path, source: { type: "text", media_type: "text/plain", data: d.text.slice(0, 200000) || "(vide)" } });
  }
  content.push({ type: "text", text: `Voici le contenu du dossier d'études de l'étudiant (étudiant Erasmus). Arborescence (chemin — taille) :
${tree}

Les cours actuellement dans le site (id — nom) : ${courses.map((c) => `${c.id} — ${c.name}`).join(" ; ")}.
Nous sommes le ${today}.

À partir des documents fournis (calendrier / horaire / liste des examens…) et des noms de dossiers :
1. Liste ses cours : chaque sous-dossier de cours correspond normalement à un cours. Donne le nom complet officiel (tel qu'il apparaît dans les documents ou le dossier), un nom court (≤ 16 caractères), le dossier correspondant (chemin exact du sous-dossier, ou "" s'il n'y en a pas).
2. Pour chaque cours, la date (AAAA-MM-JJ) et l'heure (HH:MM) de l'examen si elles sont dans les documents, sinon "" ; le type d'examen, le lieu / la salle, le poids ou les infos utiles (matériel autorisé, oral/écrit, QCM…) si mentionnés. Si plusieurs sessions/dates sont possibles, prends la première session et cite les autres dans info.
3. replaces : l'id du cours du site que ce cours remplace (s'il correspond clairement au même cours, même si le nom diffère), sinon "new". N'utilise chaque id qu'une fois.
4. other_dates : autres échéances trouvées (remises de travaux, présentations, partiels…) avec date, heure éventuelle et texte court.
5. summary : 2 à 4 phrases en français qui résument ce que tu as trouvé, et ce qui manque ou est incertain.
N'invente aucune date : si elle n'est pas écrite dans les documents, laisse "".` });
  return (async () => {
    const msg = await call(apiKey, {
      system: "Tu aides un étudiant à configurer son site d'études à partir de ses propres fichiers. Tu es précis et tu n'inventes rien. Réponds en français.",
      messages: [{ role: "user", content }],
      output_config: { format: { type: "json_schema", schema: {
        type: "object", additionalProperties: false, required: ["courses", "other_dates", "summary"],
        properties: {
          courses: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "short", "folder", "exam_date", "exam_time", "exam_type", "room", "info", "replaces"],
            properties: { name: { type: "string" }, short: { type: "string" }, folder: { type: "string" }, exam_date: { type: "string" }, exam_time: { type: "string" }, exam_type: { type: "string" }, room: { type: "string" }, info: { type: "string" }, replaces: { type: "string" } } } },
          other_dates: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "time", "text"], properties: { date: { type: "string" }, time: { type: "string" }, text: { type: "string" } } } },
          summary: { type: "string" },
        } } } },
    });
    return JSON.parse(textOf(msg));
  })();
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
  const c = client(apiKey);
  const content = [
    { type: "document", title: "Slides", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 }, cache_control: { type: "ephemeral" } },
  ];
  if (extraText) content.push({ type: "text", text: extraText });
  content.push({ type: "text", text: `Cours : ${courseName}. Le PDF a ${total} pages.${external ? " C'est une présentation externe : résumé concis." : ""}
Traite UNIQUEMENT les slides ${from} à ${to} (numéros de page du PDF), une entrée par slide, dans l'ordre. Pour les champs sans contenu, mets une chaîne vide ou une liste vide.` });
  const stream = c.beta.messages.stream({
    model: MODEL, max_tokens: 64000,
    output_config: { effort: "high", format: { type: "json_schema", schema: FICHE_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    system: FICHE_METHOD,
    messages: [{ role: "user", content }],
  });
  let n = 0;
  if (onProgress) stream.on("text", (d) => { n += d.length; onProgress(n); });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("Claude a refusé cette demande.");
  if (msg.stop_reason === "max_tokens") throw new Error("Réponse coupée (trop longue). Réessaie : les slides seront traitées par plus petits paquets.");
  return JSON.parse(textOf(msg)).slides;
}

// Découpage en chapitres pour le Word par chapitre
export async function ficheChapters(apiKey, { courseName, slides }) {
  const c = client(apiKey);
  const stream = c.beta.messages.stream({
    model: MODEL, max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: S_OBJ({ chapters: S_ARR(S_OBJ({ title: S_STR, from: { type: "integer" }, to: { type: "integer" }, overview: S_STR, key_points: S_ARR(S_STR), exam_tips: S_ARR(S_STR) })) }) } },
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    system: FICHE_METHOD,
    messages: [{ role: "user", content: `Cours : ${courseName}\nNotes par slide (JSON) :\n${JSON.stringify(slides)}\n\nDécoupe le cours en chapitres (plages de slides contiguës qui couvrent toutes les slides, dans l'ordre). Pour chacun, en anglais simple : un titre, une introduction (overview, 3 à 6 phrases qui expliquent le chapitre de bout en bout), les points clés et des conseils pour l'examen (pièges inclus).` }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("Claude a refusé cette demande.");
  return JSON.parse(textOf(msg));
}

export async function ficheSummary(apiKey, { courseName, notes }) {
  const c = client(apiKey);
  const stream = c.beta.messages.stream({
    model: MODEL, max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: S_OBJ({ points: S_ARR(S_STR), key_idea: S_STR }) } },
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    system: "Tu écris la dernière page « Final Summary · Easy English · Final Review » d'un cours, en anglais simple avec le vocabulaire technique. Uniquement à partir des notes fournies.",
    messages: [{ role: "user", content: `Cours : ${courseName}\nNotes par slide (JSON) :\n${JSON.stringify(notes)}\n\nDonne les points clés du cours (8 à 15, une phrase chacun) et une KEY IDEA en une phrase.` }],
  });
  const msg = await stream.finalMessage();
  return JSON.parse(textOf(msg));
}

// Transcription d'un audio de cours via Gemini (Claude ne lit pas l'audio).
export async function transcribeGemini(geminiKey, base64, mime) {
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
