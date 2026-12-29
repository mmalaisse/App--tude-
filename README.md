# 🍅 Blocus Hub

Site tout-en-un pour le blocus : planning, Pomodoro, Quizlet et un espace façon NotebookLM pour chaque cours
(Macroéconomie, Business & Organisation, Stratégie & Marketing).

## Ouvrir le site

**En ligne (recommandé)** : active GitHub Pages une fois (Settings → Pages → *Deploy from a branch* →
branche `claude/study-platform-all-in-one-hcejqz`, dossier `/ (root)` → Save). Le site est ensuite à
**https://mmalaisse.github.io/App--tude-/**

En local, `index.html` s'ouvre aussi directement, mais les **Fiches annotées** demandent un serveur
(`python3 -m http.server` puis http://localhost:8000).

Tout est sauvegardé **dans ton navigateur** (localStorage + IndexedDB pour les PDF). Pense à exporter
tes données de temps en temps (Réglages → Exporter).

## Ce que contient le site

| Page | Contenu |
|---|---|
| **✦ Assistant** | Disponible sur toutes les pages (bouton en bas à droite, **Ctrl+K**, ou la barre « Demande à ton assistant » de l'accueil). Il connaît tes examens, ton planning, tes chapitres, tes priorités, tes notes, tes flashcards et tes sources, et **agit pour toi** : ajouter/cocher des priorités, générer le planning, mettre à jour un chapitre, écrire une note, créer flashcards et quiz, lancer un Pomodoro, ouvrir une page. Pour la matière, il répond uniquement à partir de tes sources. Il peut aussi t'interroger question par question |
| **Accueil** | En haut : **« En ce moment »** (le bloc à faire maintenant, avec un bouton pour le lancer) et **« À faire aujourd'hui »** (liste à cocher avec tes priorités ★ + les blocs du planning). Compte à rebours des examens, note rapide, raccourcis. La tâche en cours est aussi rappelée dans la barre latérale |
| **Planning** | Onglets **Journée / Semaine / Progression / Blocus & dates**. Sous la semaine, le **planning du mois** : l'IA met les tâches de chaque jour, tu coches ✓ fait ou ✗ pas fait (barre verte / rouge par jour), et « Adapter le mois » replace ce qui n'a pas été fait. Rien n'est figé : glisse un bloc pour changer l'heure ou le jour, tire le bas pour l'allonger, clique pour le modifier, clique dans une case vide pour en ajouter. ✨ *Planifier ma journée / ma semaine avec l'IA* : horaire sur mesure **et tâches concrètes** pour chaque jour (tes blocs cochés ou placés à la main sont gardés). Tâches à cocher, à reporter (demain, date au choix, glisser vers un autre jour) ou à laisser tomber ; « Restées en suspens », MAINTENANT / ENSUITE, ligne de l'heure. Progression : bilan de la semaine, 14 derniers jours prévu / effectué, avancement par cours. **📅 Google Agenda** : bouton par bloc, fichier .ics de la journée ou de la semaine, ou synchro automatique (gratuite, ID client Google dans Réglages) qui met à jour les blocs déplacés |
| **📊 Suivi & bilan** | Inspiré de l'organisation « Mon année » (voir `docs/analyse-video-organisation.md`). **Règle d'or : seules les séances cochées comptent.** *Semaine* : objectifs d'heures par cours (1 h 30 / 6 h · 23 %), planning de la semaine avec blocs à cocher et à glisser d'un jour à l'autre, bilan (prévu, effectué, % de réalisation, tâches terminées / non terminées, tableau par cours, « où sont passées tes heures »). *Blocus* : feuille de route en phases calculée depuis tes dates d'examen, ton blocus jour par jour (prévu vs fait), jalons par cours cochés automatiquement + tes propres jalons. *Objectifs* : heures par semaine (suggérées automatiquement), échéances & événements, phrase de motivation. Sur l'accueil : % du jour et heures faites/prévues, « Ensuite à… », **Restées en suspens** (Je l'ai faite / À aujourd'hui / Reporter… / Laisser tomber) et **À ne pas oublier** |
| **Pomodoro** | Minuteur 25/5/15 réglable, rattaché à un cours et à une tâche. **Compteur de sessions** : sessions du jour / objectif (8 par défaut), position dans le cycle avant la grande pause, barres des 7 derniers jours, sessions et temps par cours. **📷 Capteur de concentration** (webcam, analysé sur ton ordinateur, rien n'est enregistré) : il ne réagit qu'à **deux situations**, quand tu es sur ton téléphone et quand tu quittes la pièce. Regarder ailleurs, écrire ou lire tes notes ne déclenche rien. Il combine ton visage (inclinaison de la tête, regard), ton corps, tes mains et le téléphone (tenu en main, à l'oreille, levé devant toi ; un téléphone posé sur le bureau ne compte pas), avec un calibrage sur ta position de travail et une confirmation de quelques secondes avant d'alerter. Second détecteur sur une image agrandie autour de tes mains pour mieux voir le téléphone ; **alarme forte (sirène ~3 s + voix + écran rouge) si tu restes plus de 8 s sur ton téléphone** (réglable de 5 à 10 s), répétée tant que tu ne le poses pas ; option « vérifier les doutes avec Gemini » (envoie une petite image). Jauges en direct, pause automatique si tu pars plus d'1 min (et en option après 30 s de téléphone), % de concentration et temps perdu enregistrés pour chaque session. En dessous, **calendrier du mois** : chaque jour en vert (objectif atteint / fait) ou rouge (pas fait), avec le nombre de sessions et de minutes, et ta série de jours d'affilée |
| **Notes** | Notes en bullet points par cours (+ Général) : puces, sous-puces (Tab), cases à cocher, titres, recherche. **Enregistrées à chaque frappe** (navigateur + IndexedDB) et, si tu choisis un dossier dans Réglages, **copiées automatiquement sur ton PC** (un fichier .md par note). La « Note du jour » de l'accueil s'enregistre aussi pendant que tu écris. Une note de cours peut servir de **source pour l'IA** |
| **Quizlet** | **Dépose ton cours** (PDF, Word, PowerPoint, Excel) : l'IA trouve toutes les définitions et notions clés et en fait un set de flashcards. Aussi : sets à la main, import `terme — définition` ou export Quizlet, modes Cartes, Apprendre, Écrire et Associer, révision espacée |
| **✅ QCM** | Comme NotebookLM : choisis le cours, les sources (ou ajoute un fichier), le nombre de questions, la difficulté et le type (QCM / Vrai-Faux). Indice, justification de chaque réponse, passage exact du cours, « M'expliquer davantage » (assistant). Mode Examen avec chrono. Bilan par thème, **refaire seulement mes erreurs**, transformer ses erreurs en flashcards |
| **📄 Fiches annotées** | Envoie le PDF des slides d'un cours (annoté ou non), et en option tes notes Word, l'audio du cours (transcrit avec Gemini) ou sa transcription. L'IA refait tes fiches **selon ta méthode** : la slide à gauche, une colonne gris clair à droite (60 % de la largeur), en anglais simple : définitions, **YOUR NOTES** (bleu, tes notes corrigées), **CLAUDE** (orange, 2–3 points clés), **ADDED STUDY NOTE**, explication détaillée (formules, chaque lettre, exemple chiffré, *Key idea for the exam*, *Common mistake*), tableau des abréviations, **AUDIO – WHAT THE PROFESSOR ADDED** (vert). Tes notes vertes sont appliquées comme instructions. Code couleur à 4 couleurs sur la slide et dans la colonne : vert (titres, définitions, formules), jaune (mots clés), bleu (étapes, listes, catégories), rouge (à retenir, pièges). Définitions en haut à gauche de la slide quand il y a la place, suite des notes trop longues dans une zone vide de la slide « (continued on the slide ←) », croquis à la main redessinés proprement, **Word par chapitre**, dernière page *Final Summary · KEY IDEA*. Tu télécharges le PDF ; un **compte rendu** liste les corrections de tes notes, les erreurs trouvées sur les slides et ce qui est à vérifier. La fiche peut être ajoutée aux sources du cours |
| **🎓 Mes cours · quadri** (en bas du menu, et « ＋ Ajouter un cours » sous la liste des cours) | **Un dossier = un cours.** Glisse un ou plusieurs dossiers, ou choisis-les un par un, ou un dossier parent avec un sous-dossier par cours : chaque cours apparaît **tout de suite** à gauche avec le nom du dossier, et ses fichiers deviennent ses sources. L'IA complète ensuite en arrière-plan, un cours à la fois (chapitres, date d'examen, échéances), sans rien bloquer ; si Gemini est surchargé, elle attend et change de modèle toute seule. Calendrier d'examens en option (un fichier pour toutes les dates). Nom, couleur et date modifiables. **Nouveau quadrimestre** : archive tous les cours d'un clic (récupérables), ou supprime un cours et ses fichiers. Puis *Construire mon agenda* ou *Planning IA* |
| **Espaces de cours** | **Sources** : dépose tes PDF / notes / transcriptions. **Discussion** : questions-réponses basées *uniquement* sur tes sources, avec les passages cités. **Studio** : fiche de synthèse (avec lecture audio), quiz type examen, flashcards, vidéos YouTube conseillées. **Chapitres** : liste et statut (à voir → maîtrisé), utilisés par le planning |

## Activer l'IA

Toute l'IA fonctionne avec une **clé Gemini gratuite** (il suffit d'un compte Google) :
1. va sur **aistudio.google.com/apikey** et connecte-toi ;
2. clique sur **Create API key** et copie la clé (`AIza…`) ;
3. colle-la dans **Réglages → Clé IA gratuite**, puis *Enregistrer* (et *Tester*).

La version gratuite a des limites par minute et par jour : si elles sont atteintes, le site attend et réessaie tout seul.
Une clé Claude (payante) reste possible dans « Option avancée » ; elle n'est utilisée que s'il n'y a pas de clé Gemini.
Les clés restent stockées uniquement dans ton navigateur : n'utilise le site que sur ton propre appareil.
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

## Capteur de concentration
`src/capteur.js` lit la webcam dans un worker (`capteur.js` compilé) : visage en degrés, 21 points par main, gros plans sur les mains et le buste pour trouver un téléphone. `src/focusfusion.js` décide (travail, téléphone, parti) et `src/focuscam.js` gère la caméra, l'alarme et les corrections. Tout se passe sur l'appareil, sauf l'option « Vérifier les doutes avec Gemini ».
Vérifier : `npm test` joue 16 situations (écrire, boire, téléphone posé, téléphone en main, départ…). `npm run build` compile `app.js` et `capteur.js`.
