# 🍅 Blocus Hub

Site tout-en-un pour le blocus : planning, Pomodoro, Quizlet et un espace façon NotebookLM pour chaque cours
(Macroéconomie, Business & Organisation, Stratégie & Marketing).

## Ouvrir le site

Aucune installation n'est nécessaire : ouvre `index.html` dans ton navigateur (Chrome, Edge, Firefox, Safari).
Pour y accéder partout, active **GitHub Pages** sur ce dépôt (Settings → Pages → branche, dossier `/`).

Tout est sauvegardé **dans ton navigateur** (localStorage + IndexedDB pour les PDF). Pense à exporter
tes données de temps en temps (Réglages → Exporter).

## Ce que contient le site

| Page | Contenu |
|---|---|
| **✦ Assistant** | Disponible sur toutes les pages (bouton en bas à droite, **Ctrl+K**, ou la barre « Demande à ton assistant » de l'accueil). Il connaît tes examens, ton planning, tes chapitres, tes priorités, tes notes, tes flashcards et tes sources, et **agit pour toi** : ajouter/cocher des priorités, générer le planning, mettre à jour un chapitre, écrire une note, créer flashcards et quiz, lancer un Pomodoro, ouvrir une page. Pour la matière, il répond uniquement à partir de tes sources. Il peut aussi t'interroger question par question |
| **Accueil** | En haut : **« En ce moment »** (le bloc à faire maintenant, avec un bouton pour le lancer) et **« À faire aujourd'hui »** (liste à cocher avec tes priorités ★ + les blocs du planning). Compte à rebours des examens, note rapide, raccourcis. La tâche en cours est aussi rappelée dans la barre latérale |
| **Planning** | ✨ *Planifier avec l'IA* : horaire de la journée sur mesure (chapitres, scores des quiz, remarques). ⚡ *Plan automatique* : la même chose sans IA, instantanément. Vue d'ensemble du blocus jour par jour, dates d'examen, journée type |
| **📊 Suivi & bilan** | Inspiré de l'organisation « Mon année » (voir `docs/analyse-video-organisation.md`). **Règle d'or : seules les séances cochées comptent.** *Semaine* : objectifs d'heures par cours (1 h 30 / 6 h · 23 %), planning de la semaine avec blocs à cocher et à glisser d'un jour à l'autre, bilan (prévu, effectué, % de réalisation, tâches terminées / non terminées, tableau par cours, « où sont passées tes heures »). *Blocus* : feuille de route en phases calculée depuis tes dates d'examen, ton blocus jour par jour (prévu vs fait), jalons par cours cochés automatiquement + tes propres jalons. *Objectifs* : heures par semaine (suggérées automatiquement), échéances & événements, phrase de motivation. Sur l'accueil : % du jour et heures faites/prévues, « Ensuite à… », **Restées en suspens** (Je l'ai faite / À aujourd'hui / Reporter… / Laisser tomber) et **À ne pas oublier** |
| **Pomodoro** | Minuteur 25/5/15 réglable, rattaché à un cours et à une tâche, historique et temps par cours. Le minuteur continue quand tu changes de page |
| **Notes** | Notes en bullet points par cours (+ Général) : puces, sous-puces (Tab), cases à cocher, titres, recherche, enregistrement automatique. Une note de cours peut servir de **source pour l'IA** |
| **Quizlet** | Sets de flashcards par cours, import (format `terme — définition` ou export Quizlet), modes Cartes, Apprendre (QCM), Écrire et Associer, révision espacée (cartes à revoir du jour) |
| **Espaces de cours** | **Sources** : dépose tes PDF / notes / transcriptions. **Discussion** : questions-réponses basées *uniquement* sur tes sources, avec les passages cités. **Studio** : fiche de synthèse (avec lecture audio), quiz type examen, flashcards, vidéos YouTube conseillées. **Chapitres** : liste et statut (à voir → maîtrisé), utilisés par le planning |

## Activer l'IA

Les fonctions IA utilisent Claude. Crée une clé API sur console.anthropic.com (API Keys) et colle-la dans
**Réglages**. Elle reste stockée uniquement dans ton navigateur : n'utilise le site que sur ton propre appareil.
Sans clé, le Pomodoro, le Quizlet, le plan automatique et les chapitres fonctionnent quand même.

## ⚠️ Dates d'examen

Le site démarre avec des dates **provisoires** (8, 13 et 19 janvier 2027). Corrige-les dans
**Planning → Examens** : tout le planning en dépend.

## Modifier le code

Le code source est dans `src/` et est regroupé dans `app.js` :

```bash
npm install
npm run build   # ou npm run dev pour recompiler à chaque modification
```
