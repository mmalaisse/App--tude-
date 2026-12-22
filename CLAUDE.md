# App--tude-

Two projects live in this repository:

- **Blocus Hub** (root): the study platform, served by GitHub Pages from the default branch.
- **`vie/`**: the sources of the "Ma vie" apps. Each app is a private Claude artifact with its own database. The pages here hold code only.

## Rule: no personal data in this repository
The repository is public. Never commit mails, agenda entries, second-brain notes, photos, health data or keys. All of that stays in the artifacts' private databases.

## "Ma vie" apps (private artifacts)

| App | Folder | Slug |
|---|---|---|
| Ma vie (hub) | `vie/hub` | 499894bf-b478-48ec-ac68-283434410426 |
| Second cerveau | `vie/cerveau` | 4c662aee-a1f0-424b-8bad-22de2999cbe1 |
| Mon année 2027 | `vie/annee-2027` | 3e6e38c1-3394-48f3-a29e-59dfdbf14b0e |
| Athlete OS (beta) | `vie/sport` | 4395f918-e0db-402b-982f-9a51f1d3af98 |
| Bilan jour & semaine | `vie/bilan` | 5f53b2fb-a355-4248-a35d-734930669713 |
| Kit de marque (retiré du hub) | `vie/marque` | 24e17e91-c58e-4c47-a5c1-992655869772 |
| Bibliothèque | `vie/bibliotheque` | 67a473b5-46ca-46a4-a336-c80d4ed054f9 |
| Parole (oral FR) | `vie/parole-fr` + `vie/commun/parole.*` | a655fe9d-7a25-488a-a2a3-370129c6f2ab |
| Speak English | `vie/parole-en` + `vie/commun/parole.*` | a30603cd-fd84-41ae-8a1e-bcec1acc7b5e |
| Budget Erasmus | `vie/budget` | 54aee7ad-dddd-42ed-b68a-c38a4d7f3b43 |
| Banque d'histoires (entretiens) | `vie/entretiens` | 7d61a734-f139-4dbc-861e-3de9444fb620 |

### Standalone first (no Claude needed)
The apps run as a PWA on GitHub Pages (`/vie/hub/` is the entry). Data lives in the browser's localStorage under `vie:<data-app>:<collection>`; all apps share one origin, so the hub reads and writes the other apps' data (`Store.peek` / `Store.poke`).
- `vie/commun/store.js`: storage (artifact database when inside Claude, else localStorage), `Reglages`, `askIA` (Claude sample inside Claude, else free Gemini with the user's own key), "← Ma vie" link, service worker registration.
- `vie/commun/google.js`: Google sign-in (user's own OAuth client ID), Calendar, Gmail, Drive appData sync (`ma-vie.json`), export/import JSON.
- `vie/hub/moteur.js`: the in-app daily engine (weather via Open-Meteo, stats, habits, syntheses, pistes, recap).
- Keys (Gemini, OAuth client ID) are typed by the user in Ma vie → Réglages, stay in localStorage, and are stripped from the sync. Never commit them.
- Pages load shared files from `../commun/`. Apps without a slug (italien, repas, focus, voyages, journal, style, dossiers) exist only in the PWA.
- `vie/dossiers`: open files (démarches, bank claim, jobs, associations, LinkedIn, lead gen, courses). Its content is personal: it comes only from the private import file `ma-vie-dossiers.json` on the user's Drive, never from this repository.

### Republishing a Claude artifact
Artifacts are flat: copy the app's `index.html` and the `vie/commun/` files it loads into a temp folder, rewrite `../commun/x` to `x` (sed), then `publish_files` all of them at the root. Keep the capabilities already declared (db, sample, mcp, assets, speech).

## Protocol for every conversation
1. At the start, read the second brain (`db_list` on `notes`, slug 4c662aee-…) for context.
2. At the end, add or complete the notes that changed (one note per topic, short kebab-case id, `categorie` in moi|objectifs|projets|sante|etudes|idees|decisions). Then write `conversations/<AAAA-MM-JJ>` with a 2-sentence summary.
3. If you build a new app, add a green button to the hub (`APPS` list in `vie/hub/index.html`) and a row to the table above.

A scheduled task "Ma vie — mise à jour du matin" runs every day at 6:41 Europe/Brussels. It writes the hub's recaps, meteo, syntheses and pistes, and updates the second brain.
