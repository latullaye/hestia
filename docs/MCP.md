# Claude et Hestia : connecteur MCP et interphone

Les mêmes outils servent à deux endroits :

- **le connecteur MCP** (fonction `mcp`) : depuis une conversation avec Claude ;
- **l'interphone** (fonction `intercom`) : depuis le bouton micro de l'app ou du kiosque.

Ils sont définis une seule fois dans `supabase/functions/_shared/` (`tools.ts`, `tools-calendar.ts`, `tools-home.ts`,
`registry.ts`).

## Brancher Claude

1. Dans Hestia : **Plus › Réglages › Connecteur Claude › Créer une adresse de connecteur**. L'adresse s'affiche une seule
   fois : la copier. Elle contient un jeton personnel : ce que Claude fait avec est noté à votre nom.
2. Dans Claude (claude.ai) : **Paramètres › Connecteurs › Ajouter un connecteur personnalisé**, coller l'adresse, sans
   authentification.
   Dans Claude Code :

```bash
claude mcp add --transport http hestia "<adresse>"
```

3. Essayer : « Qu'est-ce qui est prévu cette semaine à la maison ? ».

Chaque adulte crée la sienne. Une adresse se révoque au même endroit (elle cesse de fonctionner aussitôt). Le jeton peut
aussi être envoyé en en-tête `Authorization: Bearer hst_…`. Option : `&tz=Europe/Paris` pour parler dans un autre fuseau.

**Domaines sensibles et durée.** À la création, on coche ce que l'adresse ouvre en plus de la maison : *Risques de la
famille*, *Cadeaux*, *Immeuble* (qui exige une session ouverte avec la double authentification). Sans case
cochée, ces outils ne sont pas proposés à Claude et les instructions n'en parlent pas (`scope` d'un outil, `allowed` dans
`_shared/tools.ts`). Une adresse dure 90 jours, un an ou sans fin (`expires_at`) ; expirée, elle est refusée. Les adresses
créées avant cette règle gardent les risques et les cadeaux, sans fin.

L'adresse donne accès aux données de la famille : la traiter comme un mot de passe.

## Outils

| Outil | Ce qu'il fait |
|---|---|
| `hestia_aujourdhui` | Vue d'ensemble : date, famille, 7 jours d'événements, repas, tâches du jour, courses, anniversaires, décomptes. À appeler en premier. |
| `agenda` | Événements d'une période, filtrables par mots. |
| `evenement_ajouter` | Ajoute un événement : pour qui, accompagné par, approbation demandée à. Refuse un enfant sans accompagnateur. |
| `evenement_modifier` | Change titre, horaire, lieu, personnes ; ou annule. |
| `evenement_decider` | Approuve ou refuse une demande, avec un commentaire. |
| `evenement_commenter` | Lit ou ajoute des commentaires. |
| `repas` | Repas d'une période et derniers plats cuisinés. |
| `plats` | Liste des plats, ou la fiche d'un plat avec sa recette. |
| `plat_enregistrer` | Ajoute ou complète un plat (ingrédients, recette, tags). |
| `repas_planifier` | Indique ce qu'on mange (plat de la liste ou texte libre), pour qui, qui cuisine. |
| `repas_retirer` | Retire ce qui était prévu. |
| `courses` | Ce qu'il faut acheter, par liste et par rayon. |
| `courses_ajouter` | Ajoute des articles (un article connu revient dans son rayon). |
| `courses_cocher` | Acheté, ou finalement pas besoin. |
| `courses_historique` | Achats d'un article et rythme moyen, ou articles les plus achetés. |
| `courses_liste_enregistrer` | Crée une liste, ordonne ses rayons, pose son lien chez le magasin. |
| `taches` | Tâches d'un jour, ou des jours suivants, pour tous ou pour une personne. |
| `tache_cocher` | Fait, à refaire, ou passé pour cette fois. |
| `tache_ajouter` | Tâche ponctuelle, pour soi ou pour quelqu'un. |
| `taches_regles` | Les tâches régulières. |
| `tache_regle_enregistrer` | Crée, modifie, met en pause ou supprime une tâche régulière. |
| `anniversaires` | À venir, d'un mois, ou de l'année. Les idées de cadeaux suivent l'accès aux cadeaux : adultes, jamais au kiosque. |
| `anniversaire_enregistrer` | Ajoute ou complète (année, note, idées de cadeaux). |
| `decompte_enregistrer` | Ajoute, modifie ou retire un décompte. |
| `journal` | Qui a fait quoi : par domaine, action, personne, mots, période. |
| `cadeaux` | Les cadeaux : prochaines occasions (anniversaires des 60 jours, Noël) avec ce qui est prévu ou les idées, par personne ; ceux d'une année (`annee`) ; ou tout sur une personne (souhaits, idées, années passées). Adultes seulement, jamais au kiosque ; ce qu'on offre à la personne qui demande ne lui est jamais montré. |
| `cadeau_ajouter`, `cadeau_modifier` | Une idée ou un cadeau prévu (anniversaire, Noël : gros cadeau ou bas), acheté ou non, note, lien, retirer. Pour soi : un souhait. Prévoir le souhait de quelqu'un en fait une copie qu'il ne voit pas. |
| `cadeau_personne_enregistrer` | Ajoute, change ou retire une personne de la liste (occasions, anniversaire relié, membre qui utilise Hestia). |
| `films` | Les films et séries : à voir, en cours, vus ou abandonnés ; filtres Netflix, Crave, à télécharger, prêt ce soir. Avec où les voir, la saison suivante d'une série, qui l'a proposé. |
| `film_ajouter` | Ajoute un film ou une série (cherché dans TMDB, ou sans fiche) ; demande de choisir quand plusieurs titres se ressemblent. |
| `film_modifier` | Statut (vu, en cours, abandonné, à voir), téléchargé, saison vue (avec les précédentes), saison pas encore sortie à voir (`saison_a_voir`), note, retirer. Un film vu donne son lien Letterboxd. |
| `carnet` | Le carnet d'un lieu de séjour : prochain départ, notes à retrouver, dernier inventaire, ce qu'il faut apporter. |
| `carnet_note_ajouter`, `carnet_note_modifier` | Noter pour le prochain départ, de n'importe où (« la prochaine fois qu'on y va, apporter… ») ; changer, cocher ou retirer une note. |
| `carnet_inventaire` | Enregistre ce qui est gardé là-bas (quantité, presque fini, plus rien), plusieurs articles à la fois ; `termine` coche la tâche du départ, dès l'avant-veille. |
| `trajets` | Les trajets « Je rentre » d'une personne : prévenu, parti, annoncé, arrivé, durée et écart ; médianes de la période et par mois. |
| `risques` | Les risques de la famille et leurs scores (vue brut, actuel ou cible, ajustée ou non, par famille), avec en tête la même vue en dollars (perte attendue, VaR 95, CVaR 95 ; pour une famille, ses risques seuls) ; une condition ou un coût prévu est marqué `[condition]` ou `[coût prévu]`. Adultes seulement ([RISKS.md](RISKS.md)). |
| `risques_dollars` | Les risques en dollars sur 5 ans pour une vue (`vue`, `correlation`) : perte attendue (et par an), VaR 95, CVaR 95, probabilité de perdre plus que le seuil (100 k$ par défaut), les 8 plus fortes parts de la CVaR, Brut → Actuel → Cible. |
| `risque_detail` | Un risque : nature, description, cotes avec leurs repères, scores des six vues et raisons, en dollars (probabilité, fourchette, perte attendue, part de la CVaR ; pour une condition, « n'entre pas dans les dollars ; aggrave R… »), mesures, liens. |
| `risque_ajouter`, `risque_modifier` | Ajoute ou change un risque (titre, sous-catégorie, cotes brutes, à préciser, archiver ; `nature` : evenement, condition ou prevu ; `probabilite` : sa probabilité propre sur 5 ans en %, null pour revenir à la cote P ; `perte_min`, `perte_max` : sa fourchette de perte propre, null pour revenir à l'échelle d'impact). |
| `mesures` | Le plan de mitigation, par statut puis par gain en dollars (CVaR 95 et perte attendue ; `tri: "points"` pour l'ancien ordre) ; filtres statut, responsable, en retard. |
| `mesure_ajouter`, `mesure_modifier`, `mesure_statut` | Ajoute ou change une mesure et ses effets ; un statut, avec l'effet sur l'exposition. |
| `lien_risques_enregistrer` | Contagion, aggravation ou couverture entre deux risques. |
| `risques_revue` | Enregistre une revue (instantané, avec les indicateurs en dollars et les hypothèses), dit l'évolution et liste chaque changement depuis la revue précédente. `apercu` : liste les changements sans rien enregistrer, pour écrire la note. |
| `risques_roue`, `taxonomie_modifier` | La taxonomie avec ses expositions ; ajouter, renommer, réordonner, archiver. |
| `immeuble` | L'immeuble locatif : lignes de relevés à classer, factures à payer, ce que doit chaque logement, échéances du TAL, résultat de l'an passé. Domaine *Immeuble* ; à l'interphone, avec la double authentification. |
| `immeuble_rapport` | Une année : revenus de location (logement de la famille à part, DPA dans sa limite), par logement, bilan, flux de trésorerie, analyse (valeur, avoir, rendement). |
| `immeuble_ecritures` | Les écritures de l'immeuble : par compte, période, mots ; avec leur répartition par logement. Lecture seule. |
| `trousse`, `trousse_modifier`, `trousse_vers_courses` | La trousse d'autonomie : ce qui manque, la mettre à jour, l'envoyer aux courses. |

Règles communes : rien n'est supprimé pour de bon ; l'icône d'une tâche, d'une liste ou d'un décompte (« icone ») est un
nom de la liste partagée (`cat`, `trash`, `umbrella`…), jamais un emoji ; les personnes se désignent par leur prénom (ou « moi », « tous »,
« nous deux ») ; les dates sont `AAAA-MM-JJ`, les heures `HH:MM`, à l'heure de la maison ; les réponses sont en français.

Exemples de demandes : « Ajoute les ingrédients de la carbonara à l'épicerie », « Enregistre cette recette dans nos
plats », « Qui a sorti les poubelles ces quatre dernières semaines ? », « Mets les rouleaux de printemps jeudi soir, c'est
moi qui cuisine », « Tous les premiers samedis du mois, on change les draps, à tour de rôle ».

## Ajouter un outil

1. L'écrire avec `tool({...})` dans `tools-calendar.ts` ou `tools-home.ts` (ou un nouveau fichier ajouté à `registry.ts`) :
   `name` (minuscules et `_`), `title`, `description` (ce qu'il fait et quand l'utiliser : c'est ce que Claude lit),
   `shape` (arguments, en zod, chacun décrit), `write`, `run(args, ctx)` qui rend du texte.
2. Lire avec `ctx.db.all(sql, params)`, écrire avec `ctx.db.exec(sql, params)` en posant `updated_by = actorId(ctx)` et
   `updated_via = ctx.via`. Une erreur à faire lire au modèle : `fail("…")`.
3. Ajouter son test dans `tests/tools.test.ts`, lancer `npm run test:tools`.
4. L'ajouter au tableau ci-dessus. Si les règles d'usage changent, compléter `instructions()` dans `registry.ts`.

## L'interphone

- Fonction `intercom` : reçoit `{ text, acting_member_id?, history?, inventory_place_id? }` (le lieu dont on dicte l'inventaire) avec le jeton de l'utilisateur ; rend `{ reply, changed, tools }`.
- Modèle : `claude-opus-5-5` (secret `HESTIA_MODEL` pour en changer), effort `low` pour la vitesse, jusqu'à 8 tours
  d'outils, repli automatique si le modèle décline (`fallbacks: "default"`). Le prompt système et les outils sont mis en cache
  (5 minutes). Chaque outil proposé pèse sur chaque demande : ceux des risques, trousse comprise, n'y sont pas
  (`intercomScopes`, `_shared/tools.ts`) ; ils restent au connecteur.
- La voix devient du texte sur l'appareil (API de reconnaissance vocale du navigateur, `fr-CA`) : Chrome sur Android et
  ordinateur, Safari sur iPhone. Là où elle n'existe pas, on écrit ou on dicte au clavier. Brancher une transcription côté
  serveur est prévu dans [ROADMAP.md](ROADMAP.md).
- Chaque échange est dans la table `intercom_log` (utile pour comprendre une réponse et suivre l'usage). `input_tokens` compte
  toute l'entrée, lue du cache et écrite en cache comprises ; avant janvier 2027, l'écriture en cache manquait.
- Clé : secret `ANTHROPIC_API_KEY` de la fonction ([SETUP.md](SETUP.md), étape 5).
