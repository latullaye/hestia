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
  - Les outils des risques (`_shared/tools-risks.ts`, marqués `adults`) ne sont proposés qu'à un adulte, par son jeton
    MCP. L'interphone ne les a pas (`intercomScopes`, `_shared/tools.ts`).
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
| 1 | Rare (moins de 3 %) | Négligeable (500 $ à 5 k$, simple désagrément) |
| 2 | Peu probable (3 à 10 %) | Mineur (5 à 15 k$, absorbable) |
| 3 | Possible (10 à 25 %) | Modéré (15 à 50 k$, plusieurs mois de stress) |
| 4 | Probable (25 à 50 %) | Majeur (50 à 200 k$, change le plan de vie) |
| 5 | Très probable (plus de 50 %) | Critique (200 k$ à 1 M$, ou irréversible) |

Les libellés sont fixes (`P_LABEL`, `P_HINT`, `I_LABEL`, `I_HINT` dans `_shared/risks.ts`) : ils suivent le barème par
défaut des dollars, à l'échelle du ménage, même si un adulte change les hypothèses.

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
est trié par gain en dollars (voir « En dollars »), ce gain en points restant affiché.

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

## En dollars

Les points ne parlent pas d'argent. Une deuxième lecture du même registre donne, pour chaque vue, des montants sur 5 ans,
à la manière des méthodes quantitatives (FAIR, VaR) :

- **Perte attendue** : la perte moyenne (affichée aussi par an, ÷ 5).
- **VaR 95** : dans 95 % des cas, la famille perd moins que ce montant.
- **CVaR 95** : la perte moyenne dans les 5 % pires cas. C'est le chiffre des coups durs, et la clé de tri du plan.
- **Probabilité de perdre plus que le seuil** (100 k$ par défaut, réglable).

Dans l'app, « Comprendre les chiffres » reprend ces mots un à un, avec un exemple aux montants ronds et la phrase
« Chez vous » tirée des chiffres du moment (`DollarGlossary`, `src/components/RiskDollars.tsx`). La roue peut donner à
chaque secteur la taille de ses points, de sa part de la CVaR 95 ou de sa perte attendue.

Partout : « Coût net pour le ménage : frais payés, revenus perdus, montants assumés pour un proche. Le stress et la
détresse sont suivis dans les points, pas en dollars. Ordres de grandeur, pas des prévisions. » Les points restent pour
la matrice et la roue.

**Nature d'un risque** (`risks.nature`) : seuls les **événements** (ce qui peut arriver, la valeur par défaut) comptent
dans les dollars.
- **Condition** : un état ou une tendance qui rend d'autres risques plus chers (pas de testament, épuisement). Elle reste
  dans les points et dans les liens : son score déclenche toujours l'aggravation des risques qu'elle aggrave, mais sa
  probabilité est nulle dans les tirages et sa perte attendue est 0. Un petit losange la marque sur la matrice et la roue ;
  sa fiche dit « Condition : n'entre pas dans les dollars ; aggrave R… ».
- **Coût prévu** : un coût connu et budgété. Il reste dans les points, pas dans les dollars.

**Probabilité d'un risque sur 5 ans**, selon sa cote P : 2 %, 6 %, 15 %, 35 %, 70 %. Un risque peut avoir **sa propre
probabilité** (`p_override`, une fraction, au niveau brut) quand la cote est trop grossière : elle remplace la cote au
niveau brut, et une mesure qui baisse la cote P la multiplie par p(P vue) / p(P brut).

**Montant s'il arrive** : une loi log-normale dont la fourchette de la cote I est l'intervalle P5–P95
(μ = (ln bas + ln haut) / 2, σ = (ln haut − ln bas) / (2 × 1,645)).

| Cote I | Bas (P5) | Haut (P95) |
|---|---|---|
| 1 | 500 $ | 5 000 $ |
| 2 | 5 000 $ | 15 000 $ |
| 3 | 15 000 $ | 50 000 $ |
| 4 | 50 000 $ | 200 000 $ |
| 5 | 200 000 $ | 1 000 000 $ |

Un risque peut avoir **sa propre fourchette** (`loss_low`, `loss_high`, au niveau d'impact brut), quand la bande dit mal ce
qu'il coûterait (un impact 5 qui tient à la garde d'un enfant plus qu'à l'argent). Une mesure qui baisse l'impact la
multiplie par GM(I vue) / GM(I brut), GM étant la moyenne géométrique d'une bande.

**Niveaux P et I** : ceux du moteur des points (mesures comptées selon la vue, réserve partagée), avec deux différences :
- **aggravation** : le montant est multiplié par 1,5 (au lieu d'un cran d'impact, qui le multiplierait par 4 environ)
  quand le risque aggravant a un score de 10 ou plus dans la vue ;
- **contagion** : pas de cran de probabilité ; elle passe dans les corrélations (sinon elle compterait deux fois).

**Corrélations** (copule gaussienne) : ρ = 0,2 × force pour une contagion ou une aggravation, −0,2 pour une couverture,
0 ailleurs ; sur une paire à deux liens, le plus fort. Une matrice qui n'est pas définie positive est réparée (valeurs
propres ramenées à 1e-6 au moins, diagonale remise à 1).

**Simulation** : 100 000 tirages, graine fixe, les mêmes nombres pour toutes les vues et pour chaque mesure essayée (les
écarts sont stables). Dans un tirage, le risque j arrive si sa normale corrélée Z_j < Φ⁻¹(p_j), et coûte un montant tiré
dans sa log-normale (tirages de montant indépendants). VaR : le quantile 95 (interpolé, comme numpy) ; CVaR : la moyenne
des 5 % pires tirages, arrondis au tirage entier (`tailWeights` ; des tirages égaux à la limite se partagent la place qui reste, ce qui compte
quand presque tous valent 0). La perte attendue affichée est exacte, Σ p_j × exp(μ_j + σ_j² / 2) ; la moyenne des tirages la
vérifie.

**« Sans corrélation »** : des tirages indépendants, et sans la réserve partagée ni l'aggravation (qui viennent des
liens). L'écart avec la vue normale est la **prime de corrélation**.

**Contribution d'un risque** : sa perte moyenne dans ces 5 % pires tirages. Leur somme est la CVaR.

**Gain d'une mesure en dollars** : CVaR 95 actuelle, moins la même si la mesure passait en place (mêmes tirages) ; de
même pour la perte attendue.

**Hypothèses** : réglables par un adulte (Vue d'ensemble › Hypothèses), dans `settings`, clé `risk_model` ; une valeur
hors bornes garde sa valeur par défaut. La ligne existe dès l'installation (migration `…_risk_model_defaults`, mêmes valeurs
que `DEFAULT_MODEL`, comparées par un test ; le recalibrage `…_risk_recalibration` y a écrit le barème ci-dessus). Chaque
revue garde les indicateurs en dollars et les hypothèses (`snapshot.model`). La courbe « VaR 95 au fil des revues » ne
relie pas deux points calculés avec des hypothèses différentes (probabilités, bandes, aggravation, corrélations) : un
trait pointillé marque « recalibré » entre eux. Une revue dont la VaR a été gardée sans ses hypothèses compte comme un
autre modèle.

**Changements depuis la dernière revue** (`_shared/risk-review.ts`) : l'instantané de la revue précédente face au registre
du moment. Changements nets (une cote montée puis redescendue ne compte pas) ; un effet se reconnaît par sa mesure et son
risque, même réécrit. Une colonne absente d'un ancien instantané vaut sa valeur par défaut ; une rubrique absente
(registre ou hypothèses) n'est pas comparée. Tests : `tests/risk-review.test.ts`, et `risques_revue` dans `tests/tools.test.ts`.

**Lignes supprimées** : une mesure, un effet, un lien ou un risque supprimé reste dans sa table (`deleted_at`) ; le
moteur, les outils, les revues et l'export n'en tiennent aucun compte (test dans `tests/risk-var.test.ts` et
`tests/tools.test.ts`).

Le moteur est `supabase/functions/_shared/risk-var.ts` : le même pour l'app (dans un Web Worker, `src/lib/risk-worker.ts`)
et pour Claude (fonction `mcp`). Testé dans `tests/risk-var.test.ts` ; vérifié sur le registre réel (hors
dépôt) contre l'implémentation de référence en Python : perte attendue au dollar près, le reste à moins de 1 %.

## Données

Voir [DATA_MODEL.md](DATA_MODEL.md), section « Risques ».

| Table | Contenu |
|---|---|
| `risk_families` › `risk_subcategories` | Taxonomie. Une sous-catégorie qui a encore des risques actifs ne s'archive pas. |
| `risks` | Les risques. Code R1, R2… donné par le serveur ; nature (événement, condition, coût prévu) ; fourchette de perte et probabilité propres, facultatives. |
| `risk_mitigations` | Les mesures. Code M1, M2… ; `done_at` posé au passage en place. |
| `risk_mitigation_effects` | L'effet de chaque mesure sur chaque risque. |
| `risk_links` | Les liens : une ligne par paire, et une par sens pour une aggravation. |
| `risk_scenarios` et `risk_scenario_members` | Les scénarios et leurs risques. |
| `risk_reviews` | Les instantanés : tout le registre, les scores des six vues et les hypothèses en dollars, avec leurs totaux (points et dollars). |
| `preparedness_items` | La trousse d'autonomie de 10 jours, reliée à une liste de courses. |

## Rappels

Envoyés par `functions/notify` (tâche `reminders`), au résumé du matin :
- une mesure à faire ou en cours, 7 jours avant son échéance, puis le jour même, à ses responsables (aux deux adultes s'il
  n'y en a pas) ;
- la revue trimestrielle, le premier dimanche de janvier, avril, juillet et octobre, aux deux adultes. On la coupe avec
  `settings.reminders.risk_review = false`.
