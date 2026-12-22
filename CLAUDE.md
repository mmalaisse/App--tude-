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
| Kit de marque | `vie/marque` | 24e17e91-c58e-4c47-a5c1-992655869772 |
| Bibliothèque | `vie/bibliotheque` | 67a473b5-46ca-46a4-a336-c80d4ed054f9 |
| Parole (oral FR) | `vie/parole-fr` + `vie/commun/parole.*` | a655fe9d-7a25-488a-a2a3-370129c6f2ab |
| Speak English | `vie/parole-en` + `vie/commun/parole.*` | a30603cd-fd84-41ae-8a1e-bcec1acc7b5e |
| Budget Erasmus | `vie/budget` | 54aee7ad-dddd-42ed-b68a-c38a4d7f3b43 |
| Banque d'histoires (entretiens) | `vie/entretiens` | 7d61a734-f139-4dbc-861e-3de9444fb620 |

Shared code: `vie/commun/store.js` uses the artifact database when there is one and falls back to localStorage. Each page sets `data-app` on `<html>`. Pages load `store.js` (and `parole.js`/`parole.css` for the speaking apps) **from their own folder**: each artifact is flat.

To update an app: edit its `index.html`, then republish it with `publish_files`. Send `index.html` plus each file from `vie/commun/` that it loads, all at the artifact root. Keep the capabilities already declared (db, sample, mcp, assets, speech).

## Protocol for every conversation
1. At the start, read the second brain (`db_list` on `notes`, slug 4c662aee-…) for context.
2. At the end, add or complete the notes that changed (one note per topic, short kebab-case id, `categorie` in moi|objectifs|projets|sante|etudes|idees|decisions). Then write `conversations/<AAAA-MM-JJ>` with a 2-sentence summary.
3. If you build a new app, add a green button to the hub (`APPS` list in `vie/hub/index.html`) and a row to the table above.

A scheduled task "Ma vie — mise à jour du matin" runs every day at 6:41 Europe/Brussels. It writes the hub's recaps, meteo, syntheses and pistes, and updates the second brain.
