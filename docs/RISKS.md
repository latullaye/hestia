# Risques de la famille

Un tableau de bord des risques qui pèsent sur la famille, sur un horizon de 5 ans. On y trouve une matrice probabilité ×
impact, les mesures qui réduisent ces risques, les liens entre risques et des revues périodiques. Le module est réservé
aux adultes.

## Confidentialité

- **Adultes seulement.**
  - Toutes les tables (`risk_*`, `preparedness_items`) ont une seule politique : `private.is_adult()`. Le kiosque et un
    enfant ne lisent ni n'écrivent rien (tests dans `scripts/test-db.sql`).
  - Le journal (`activity_log`) est lu par toute la famille. Ses lignes sur ces tables sont réservées aux adultes
    (`private.adults_only_entity`).
  - Ce que l'interphone a entendu sur le téléphone d'un adulte (`intercom_log`, `device = 'app'`) est aussi réservé aux
    adultes.
- **Claude.**
  - Les outils des risques (`_shared/tools-risks.ts`, marqués `adults`) ne sont proposés qu'à un adulte : par son jeton
    MCP, ou par l'interphone de son propre téléphone.
  - Ils ne sont jamais proposés au kiosque, même si un adulte y est choisi (`Ctx.place = 'kiosk'`). Même appelés quand
    même, ils refusent (`registry.ts › toolsFor`). L'outil `journal` cache leurs lignes aux autres.
- **Notifications discrètes.**
  - Une notification n'affiche ni montant, ni risque, ni mot sensible (`RISK_NOTICES`, testé). Par exemple : « Une mesure
    du plan des risques arrive à échéance dans une semaine ».
  - Le détail ne se lit qu'une fois l'app ouverte.
- **Le registre de la famille n'est pas dans le dépôt** (il est public).
  - Seule la taxonomie générique est dans la migration.
  - Les risques, les mesures et les liens réels s'insèrent dans la base : par l'app, par Claude, ou par un fichier
    `supabase/seed/*.private.sql` ignoré par git.
  - Les tests du moteur utilisent un registre anonymisé : des codes et des cotes, sans aucun titre
    (`tests/fixtures/risks.json`).

## Méthode

**Échelles (5 ans).**

| Cote | Probabilité | Impact |
|---|---|---|
| 1 | Rare (< 5 %) | Négligeable |
| 2 | Peu probable (5 à 20 %) | Mineur |
| 3 | Possible (20 à 50 %) | Modéré |
| 4 | Probable (50 à 80 %) | Majeur |
| 5 | Quasi certain (> 80 %) | Critique |

**Score = P × I.** Les zones :

| Score | Zone |
|---|---|
| 1 à 4 | Faible |
| 5 à 9 | Modéré |
| 10 à 14 | Élevé |
| 15 à 25 | Critique |

L'**exposition** d'une vue est la somme des scores des risques actifs.

**Trois vues.**

| Vue | Mesures comptées |
|---|---|
| Brut | aucune |
| Actuel | les mesures en place |
| Cible | les mesures en place, en cours et à faire |

Une mesure abandonnée ne compte jamais.

**Effets d'une mesure.**
- Une mesure a un effet propre sur chaque risque qu'elle protège : `delta_p` (prévention) et `delta_i` (protection),
  chacun 0, −1 ou −2. P et I restent entre 1 et 5.
- Une mesure sans effet est un prérequis.

**Gain d'une mesure** : l'exposition actuelle si elle passait en place, moins l'exposition actuelle d'aujourd'hui. Le plan
est trié par gain.

**Vue ajustée.** Elle tient compte des risques qui arrivent ensemble. Les règles s'appliquent dans cet ordre :

1. **Réserve partagée** (une mesure `is_reserve`, comme un coussin de liquidité).
   - On regroupe ses risques reliés par une contagion ou une aggravation de force 2 ou plus.
   - Dans un groupe, la réserve ne protège que le risque au score brut le plus haut (à égalité, le plus petit code).
   - Raison affichée sur les autres : « {mesure} réservé au risque Rn ».
2. **Contagion de probabilité** : un lien symétrique, entre risques qui se déclenchent ou ont une cause commune.
   - Poussée = Σ poids(force) × max(0, P_j − P_r), avec les poids 0,25, 0,5 et 0,75.
   - P +1 si floor(poussée + 0,25) ≥ 1, au plus +1, sans récursion.
   - Raison : « P +1 par contagion depuis R1, R4 ».
3. **Aggravation d'impact** : A aggrave B, un seul sens.
   - Si le score de A (après la règle 1, sans contagion) vaut 10 ou plus : I(B) +1, au plus +1.
   - Raison : « I +1, aggravé par R16 ».

Les liens de **couverture** (force −1) sont seulement affichés.

**Scénarios** : des groupes de risques qui se déclenchent ensemble. Leur score combiné est donné avec et sans
ajustement.

Le moteur est `supabase/functions/_shared/risks.ts`, le même pour l'app et pour Claude. Il est testé contre la table de
référence de la méthode (`tests/risks.test.ts` : 28 risques × 6 vues, totaux, raisons, gains).

## Données

Voir [DATA_MODEL.md](DATA_MODEL.md), section « Risques ».

| Table | Contenu |
|---|---|
| `risk_families` › `risk_subcategories` | Taxonomie. Une sous-catégorie qui a encore des risques actifs ne s'archive pas. |
| `risks` | Les risques. Code R1, R2… donné par le serveur. |
| `risk_mitigations` | Les mesures. Code M1, M2… ; `done_at` posé au passage en place. |
| `risk_mitigation_effects` | L'effet de chaque mesure sur chaque risque. |
| `risk_links` | Les liens : une ligne par paire, et une par sens pour une aggravation. |
| `risk_scenarios` et `risk_scenario_members` | Les scénarios et leurs risques. |
| `risk_reviews` | Les instantanés : tout le registre et les scores des six vues, avec leurs totaux. |
| `preparedness_items` | La trousse d'autonomie de 10 jours, reliée à une liste de courses. |

## Rappels

Envoyés par `functions/notify` (tâche `reminders`), au résumé du matin :
- une mesure à faire ou en cours, 7 jours avant son échéance, puis le jour même, à ses responsables (aux deux adultes s'il
  n'y en a pas) ;
- la revue trimestrielle, le premier dimanche de janvier, avril, juillet et octobre, aux deux adultes. On la coupe avec
  `settings.reminders.risk_review = false`.
