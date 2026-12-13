// Stockage local : état général en localStorage, fichiers sources en IndexedDB.
const KEY = "blocus-hub-v1";

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// Dates d'examen PAR DÉFAUT — à confirmer dans Planning > Examens.
const DEFAULT_COURSES = [
  { id: "macro", name: "Macroéconomie", short: "Macro", color: "#b4553f", examDate: "2027-01-08", examTime: "09:00" },
  { id: "bo", name: "Business & Organisation", short: "Business & Orga", color: "#3f6f95", examDate: "2027-01-13", examTime: "09:00" },
  { id: "sm", name: "Stratégie & Marketing", short: "Stratégie & Mkt", color: "#5f7f48", examDate: "2027-01-19", examTime: "09:00" },
];

function fresh() {
  return {
    version: 1,
    examsConfirmed: false,
    settings: {
      apiKey: "",
      geminiKey: "",
      dayStart: "08:30",
      dayEnd: "20:30",
      lunch: "12:30",
      dinner: "19:00",
      pomodoro: { work: 25, short: 5, long: 15, longEvery: 4 },
    },
    courses: DEFAULT_COURSES.map((c) => ({ ...c, chapters: [], chat: [], generated: [] })),
    decks: [],
    notes: [],
    todos: {},
    goals: {},
    events: [],
    milestones: {},
    motto: "",
    pomodoroLog: [],
    plans: {},
    quizResults: [],
    timer: null,
  };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const s = JSON.parse(raw);
    const base = fresh();
    const OLD = { "#e4572e": "#b4553f", "#2e86ab": "#3f6f95", "#7a9e3b": "#5f7f48" };
    (s.courses || []).forEach((c) => { if (OLD[c.color]) c.color = OLD[c.color]; });
    return { ...base, ...s, settings: { ...base.settings, ...s.settings, pomodoro: { ...base.settings.pomodoro, ...(s.settings?.pomodoro || {}) } } };
  } catch {
    return fresh();
  }
}

const listeners = new Set();
export const get = () => state;
export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((f) => f());
}
export function update(fn) { fn(state); save(); }
export const onChange = (f) => listeners.add(f);
export const course = (id) => state.courses.find((c) => c.id === id);

export function exportAll() { return JSON.stringify(state, null, 1); }
export function importAll(json) { state = { ...fresh(), ...JSON.parse(json) }; save(); }
export function resetAll() { state = fresh(); save(); }

// ---------- IndexedDB pour les sources ----------
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open("blocus-hub-sources", 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("sources")) r.result.createObjectStore("sources", { keyPath: "id" });
      if (!r.result.objectStoreNames.contains("fiches")) r.result.createObjectStore("fiches", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn, store = "sources") {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
  });
}
export const putFiche = (f) => tx("readwrite", (st) => st.put(f), "fiches");
export const getFiche = (id) => tx("readonly", (st) => st.get(id), "fiches");
export const deleteFiche = (id) => tx("readwrite", (st) => st.delete(id), "fiches");
export async function listFiches() {
  const all = await tx("readonly", (st) => st.getAll(), "fiches");
  return (all || []).map(({ pdf, ...meta }) => meta).sort((a, b) => b.createdAt - a.createdAt);
}
export const putSource = (s) => tx("readwrite", (st) => st.put(s));
export const deleteSource = (id) => tx("readwrite", (st) => st.delete(id));
export async function listSources(courseId) {
  const all = await tx("readonly", (st) => st.getAll());
  return (all || []).filter((s) => s.courseId === courseId).sort((a, b) => a.addedAt - b.addedAt);
}
