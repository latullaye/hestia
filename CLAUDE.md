# Guide pour qui reprend le développement (agent ou humain)

Hestia est l'application de la maison d'une famille : calendrier, repas, courses, tâches, anniversaires, kiosque de
cuisine, interphone vocal, connecteur MCP. Elle est appelée à grandir (« FamilyOS ») : chaque ajout doit rester simple à
reprendre. Lire d'abord [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), puis [docs/DATA_MODEL.md](docs/DATA_MODEL.md).

## Règles qui ne se discutent pas

1. **Le dépôt est public : aucune donnée personnelle, aucun secret.** Pas de prénom réel, courriel, date de naissance,
   anniversaire, liste de courses, adresse, identifiant de calendrier, clé d'API, mot de passe de base, jeton. Dans le code,
   les commentaires, les tests, la doc et les messages de commit, la famille est fictive : Alex, Sam, Léo (enfant), Kiosque.
   Les données réelles s'insèrent par `supabase/seed/family.private.sql` (ignoré par git) ou par l'app. L'adresse du projet
   Supabase et sa clé « publishable » sont publiques par nature (elles sont dans l'app) : `src/config.ts`.
2. **Les secrets vont dans Supabase › Edge Functions › Secrets** (ou `private.config`), jamais dans le dépôt, jamais dans
   une variable `VITE_*` (tout ce qui est `VITE_*` finit dans l'app publique).
3. **Rien n'est supprimé pour de bon.** Suppression = `deleted_at` ; un événement s'annule (`status`), une tâche se passe.
4. **Toute écriture dit qui et d'où** : `updated_by` (membre) et `updated_via` (`app`, `kiosk`, `intercom`, `mcp`, `gcal`,
   `letterboxd`, `import`, `system`). Le journal (`activity_log`) est écrit par des déclencheurs, jamais par le code applicatif.
5. **Un changement de schéma = une nouvelle migration** dans `supabase/migrations/` (jamais modifier une migration déjà
   appliquée en production : toutes celles du dépôt le sont, sauf mention dans `docs/ROADMAP.md`), avec son test dans
   `scripts/test-db.sql`. Le nom du fichier commence par l'horodatage `AAAAMMJJHHMMSS`, plus grand que le dernier.
6. **Un nouvel outil pour Claude s'écrit une seule fois**, dans `supabase/functions/_shared/tools-*.ts` : il sert au MCP et
   à l'interphone. Avec son test dans `tests/tools.test.ts`.
7. **La doc suit le code dans le même commit.** Une fonctionnalité sans sa ligne dans `docs/FEATURES.md` n'est pas finie.

## Commandes

| Commande | Ce qu'elle fait |
|---|---|
| `npm run dev` | L'app en local. `http://localhost:5173/?demo` : famille fictive, sans compte. |
| `npm run check` | Types (app, tests, code partagé). |
| `npm test` | Tests unitaires (dates, rythmes des tâches, conventions Google Agenda). |
| `npm run test:db` | Applique les migrations sur un Postgres jetable et vérifie les règles (`scripts/test-db.sql`). |
| `npm run test:tools` | Idem, puis les outils et la synchro Google Agenda contre cette base. |
| `npm run check:functions` | Types des Edge Functions (Deno). |
| `npm run check:privacy` | Cherche secrets et courriels réels dans les fichiers suivis par git (lancé par la CI). |
| `npm run build` | Construit l'app dans `dist/`. |
| `npm run icons` | Régénère les icônes PNG depuis `public/icons/icon.svg`, et les images des notifications. |

`test:db` et `test:tools` demandent les binaires du serveur PostgreSQL (`initdb`, `pg_ctl`), pas Docker ni la CLI Supabase.
La CI (`.github/workflows/ci.yml`) lance tout cela à chaque pull request.

## Carte du dépôt

```
src/                      l'app web (React + TypeScript + Vite)
  lib/store.ts            copie locale des tables, file d'attente hors ligne, synchro
  lib/session.tsx         qui utilise l'app (adulte, kiosque, démo)
  lib/domain.ts           ce que les écrans affichent, calculé depuis les tables
  components/SwipeRow.tsx les lignes qu'on glisse (fait, plus tard) ; lib/gestures.ts l'indice, lib/undo.ts « Annuler », lib/cart.ts le panier
  lib/demo.ts             la famille fictive de ?demo
  lib/books-nav.tsx       l'immeuble : une adresse par détail, chiffres cliquables (Drill), onglets sur ordinateur
  lib/entry-form.ts       l'immeuble : l'éditeur d'écriture (lignes saisies → lignes d'écriture, répartition au cent)
  lib/documents.ts        l'immeuble : envoyer une pièce au stockage privé, la garder sur l'appareil ; lib/zip.ts l'archive
  lib/pdf.ts, pdf-layout.ts  la liseuse des pièces : PDF.js chargé à la demande, place des pages (components/DocumentReader.tsx)
  lib/building-plan.ts    l'immeuble : la place de chaque logement dans le dessin (components/BuildingPlan.tsx le dessine)
  lib/table.tsx           colonnes triables et filtrables, état dans l'adresse (Journal, Banque)
  pages/                  un fichier par écran (Kiosk.tsx : la tablette)
  components/             feuilles d'édition, interphone, bannière d'installation ; AccountPicker : chercher un compte en tapant
  sw.ts                   service worker : hors ligne et notifications
supabase/
  migrations/             le schéma, dans l'ordre
  functions/_shared/      code commun aux fonctions ET à l'app (sans dépendance à Deno, sauf runtime.ts)
    tools*.ts, registry.ts  les outils de Claude (MCP + interphone)
    trips.ts              les chiffres des trajets (écran « Mes trajets » et outil trajets)
    backup.ts             la sauvegarde chiffrée (app) ; scripts/backup-open.mjs l'ouvre sur un ordinateur
    bank.ts               la banque de l'immeuble : CSV Desjardins, PDF lu par Claude et chaîne des soldes, règles, brouillon d'écriture
    rent.ts               l'immeuble : baux, ce que doit chaque logement (lu dans les livres), constatation, avances
    tal.ts                l'immeuble : dossiers du TAL et leurs échéances (RN, notifications), calendrier .ics
    reports.ts            l'immeuble : revenus de location (T776, DPA dans sa limite), analyse, grand livre en CSV
    cash-flow.ts          l'immeuble : l'état des flux de trésorerie (exploitation, investissement, financement)
    tools-building.ts     l'immeuble pour Claude (lecture seule, domaine « immeuble », deux facteurs à l'interphone)
    documents.ts          l'immeuble : pièces (relevés, factures), à quelle écriture elles servent, archive d'une année
    drive.ts              l'immeuble : chaque pièce copiée dans le Google Drive de la famille, dans le bon dossier
    google-oauth.ts       le consentement Google du propriétaire (Photos et Drive, un accès chacun)
    bills.ts              l'immeuble : factures (TPS/TVQ, écritures au comptant ou aux fournisseurs), travaux et DPA, hypothèque
    ledger.ts             l'immeuble : règles d'une écriture (comme private.v_journal_entry), répartition au cent, rapports
    risks.ts, tools-risks.ts  le moteur des risques de la famille et ses outils (adultes seulement, docs/RISKS.md)
    risk-var.ts           les risques en dollars (perte attendue, VaR, CVaR) : app (Web Worker) et outils
    notebook.ts, notebook-reminders.ts, tools-places.ts  les carnets de séjour : notes, inventaire, rappels, outils
    tools-gifts.ts        les cadeaux (adultes seulement ; la surprise gardée comme private.gift_visible)
    gift-link.ts          le lien d'un cadeau : sorti du nom où il est collé, http(s) seulement
    gcal*.ts, calendar-codec.ts  le miroir Google Agenda
    schedule.ts           rythmes des tâches (même règle que private.chore_matches en SQL)
    tmdb.ts, watch*.ts, tools-watch.ts  films et séries (fiches TMDB, où les voir, saisons)
    letterboxd.ts         lecture d'un profil Letterboxd public (journal RSS, liste à voir), sans API
  functions/mcp|intercom|gcal-sync|notify|location|poster|watch|bank-pdf|drive/   les neuf points d'entrée
  seed/family.example.sql le modèle des données de la famille
scripts/                  tests de base, vérification des fonctions, icônes
tests/                    tests (vitest)
docs/                     la documentation
```

## Pièges connus

- `private.chore_matches` (SQL) et `matches` (`_shared/schedule.ts`) sont la même règle écrite deux fois : changer les deux,
  et leurs tests (`scripts/test-db.sql`, `tests/shared.test.ts`).
- Les déclencheurs « avant » s'exécutent par ordre alphabétique : `touch` (auteur, horodatage) puis ceux préfixés `v_`
  (sur `chore_occurrences` : `v_away`, qui passe les tâches des absents, avant `v_chore_occurrence_before`).
- Une liste à cocher passe par `SwipeRow`, jamais par une case à toucher (docs/FEATURES.md, « Les gestes des listes »). Le jour
  où une tâche se fait est `dueOn(o)`, en SQL `coalesce(postponed_to, due_date)` ; `due_date` est la fois de la règle.
- Une écriture faite par le serveur à la place de Google met `updated_via = 'gcal'` : c'est ce qui évite la boucle
  Hestia → Google → Hestia. Ne pas l'oublier dans un nouveau chemin d'écriture.
- L'app n'envoie jamais les colonnes que le serveur possède (`SERVER_COLUMNS` dans `src/lib/store.ts`). Une nouvelle colonne
  calculée par un déclencheur s'ajoute à cette liste.
- Une migration qui crée une fonction dans `private` doit finir par les deux lignes `revoke execute on all functions in
  schema private from public, anon, authenticated;` puis `grant execute on function …` (voir la fin de `…_notifications_infra.sql`) :
  Postgres donne `execute` à tout le monde par défaut.
- Une colonne dont la valeur par défaut appelle une fonction de `private` (ex. `chores.start_date`) exige que
  `authenticated` puisse exécuter cette fonction.
- Les neuf `deno.json` des fonctions sont identiques : les garder en phase, et en phase avec les versions de `package.json`.
- Les fonctions sont déployées avec `verify_jwt = false` et vérifient elles-mêmes l'appelant (`_shared/http.ts`).
- Créer un formateur `Intl` (ou appeler `toLocaleDateString`/`toLocaleTimeString` avec des options) est lent : le kiosque
  en faisait des milliers par rendu, ce qui figeait les balayages sur tablette. Pour les dates et heures affichées en
  boucle, passer par `partsIn`, `fmtDay`, `fmtTime` (`_shared/time.ts`), qui gardent leurs formateurs.
- Un nouvel écran se vérifie aussi sur ordinateur (1024 px et plus) : barre latérale au lieu des onglets, `page desk-wide`
  pour un écran qui gagne à s'étaler, `days-grid` pour une liste de jours, `useDesktop()` (`src/lib/desktop.ts`) si le
  contenu change (docs/FEATURES.md, « Sur ordinateur »).
- Un outil marqué `adults` (les risques, les cadeaux) n'est proposé qu'à un adulte, jamais au kiosque (`adultsHere`, `Ctx.place`).
  Les outils lisent la base sans RLS : les cadeaux refont eux-mêmes le filtre de `private.gift_visible` (`tools-gifts.ts`). Une
  nouvelle table de données sensibles s'ajoute à `private.adults_only_entity` (journal) et prend `private.setup_adult_table`.
- Une écriture comptable est **une seule ligne** (`journal_entries.lines`) : c'est ce qui permet de la saisir hors ligne.
  Ses règles sont écrites deux fois, `private.v_journal_entry` (SQL) et `checkEntry` (`_shared/ledger.ts`), avec les mêmes
  messages : changer les deux, et leurs tests (`scripts/test-db.sql`, `tests/ledger.test.ts`). Les tables de l'immeuble
  passent par `private.setup_books_table` (adultes avec deux facteurs) et s'ajoutent à `private.books_entity` (journal).
- **Une correction faite directement en base** (Claude Code par le connecteur Supabase, l'éditeur SQL) le dit pour
  sa transaction : `select set_config('hestia.via', 'claude_code', true), set_config('hestia.actor', '<id du membre qui l'a
  demandée>', true);` avant ses requêtes, jamais `updated_via = 'system'` (qui sort du journal). Sans
  cela, le serveur la marque `sql`, sans auteur. Elle se lit dans Immeuble › Historique des modifications.
- La version de l'app (« 1.80 ») se calcule à la construction : ne pas la changer dans une pull request (docs/ARCHITECTURE.md,
  « Déploiement »).
- L'interphone utilise `claude-opus-5-5` par défaut (secret `HESTIA_MODEL` pour changer), effort `low`, avec repli côté
  serveur (`fallbacks: "default"`).

## Style

Code et commentaires en anglais, interface et documentation en français (Québec). Commentaires : le pourquoi, pas le quoi.
Pas de dépendance ajoutée sans raison : l'app tient en peu de bibliothèques, c'est voulu.

### Style visuel : simple, épuré, apaisant

C'est une demande ferme de la famille, à respecter dans tout nouvel écran :

- **Aucun emoji dans l'interface**, ni dans les notifications. Les pictogrammes sont des icônes au trait, d'une seule
  couleur (Lucide), dessinées par `Glyph` (`src/components/icons.tsx`) à partir d'un nom de la liste partagée
  (`supabase/functions/_shared/icons.ts`). Les colonnes `emoji` de la base contiennent ces noms.
- **Une seule couleur d'accent** (le bleu-vert `--accent`), sur des fonds clairs et neutres. L'ambre (`--warn`) est
  réservé à ce qui attend (approbation, retard), le rouge doux (`--danger`) à ce qui demande attention. Pas de vert, pas
  d'aplats vifs, pas de dégradés (seule exception, demandée : l'effet verre de l'affiche télé, `#/poster`).
- **Peu de choses par écran** : cartes blanches à bord fin, beaucoup d'air, une information par ligne. Sur le kiosque,
  tout doit se lire de loin sans rien d'agressif.
- **Le logo** : une maison dont les murs forment un H, et la barre du H se termine par un point ambre (la braise du foyer).
  C'est la seule touche de couleur chaude hors de `--warn`. L'icône est `public/icons/icon.svg` (`npm run icons` refait
  les PNG) ; le nom en lettres liées est le composant `Wordmark` (`src/components/icons.tsx`), où la braise sert de point au i.
- **Lisible par tous** (docs/FEATURES.md, « Lisible par tous ») : texte à 4,5:1 au moins sur son fond, en clair et en sombre
  (les couleurs de `src/styles.css` le respectent : ne pas estomper un texte par `opacity`) ; étiquettes en casse de phrase,
  sans capitales espacées ; un champ passe par `Field`, qui le relie à son nom ; un petit bouton tactile garde 44 px de zone.
- Deux polices seulement (Ubuntu pour les titres et les chiffres, Atkinson Hyperlegible pour le texte), les variables de
  `src/styles.css` pour toutes les couleurs, et le thème sombre vérifié à chaque ajout.
