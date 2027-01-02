# Modèle de données

Source de vérité : `supabase/migrations/`. Types côté app : `src/lib/types.ts`.

## Colonnes communes aux tables synchronisées

| Colonne | Rôle |
|---|---|
| `id` | Clé (uuid créé par l'app ; texte pour `settings`). |
| `created_at`, `updated_at` | Posés par le serveur. `updated_at` est le curseur de synchro des appareils. |
| `updated_by` | Membre auteur du changement. Forcé au compte connecté pour un adulte ; libre pour le kiosque et le serveur. |
| `updated_via` | `app`, `kiosk`, `intercom`, `mcp`, `gcal`, `letterboxd`, `import` (reprise d'une autre app), `system`, `claude_code` (une correction faite en base par Claude Code, qui le dit pour sa transaction : `hestia.via`, et `hestia.actor` = qui l'a demandée), `sql` (posé d'office : écrit à la main dans une console SQL sans dire d'où, sans auteur). |
| `deleted_at` | Suppression douce. |

`private.setup_synced_table(table, colonne_nom)` attache les déclencheurs `touch` et `audit`, l'index et la règle d'accès.

Les colonnes `emoji` (tâches, listes, rayons, décomptes) contiennent le **nom d'une icône** de la liste
`supabase/functions/_shared/icons.ts` (`cat`, `trash`, `shopping-cart`…), que l'app dessine au trait. Leur nom date des
débuts ; les quelques emoji encore présents dans les données sont traduits à l'affichage.

## Tables (`public`)

| Table | Contenu | À savoir |
|---|---|---|
| `members` | Adultes, enfants, appareils (`role` : `adult`, `child`, `device`). | `auth_user_id` relie un compte. `needs_caregiver` : ne va nulle part seul. `aliases` : surnoms reconnus dans les titres Google et à l'interphone. `notify_prefs` : ce que la personne veut recevoir sur son téléphone (`off`, `quiet`, `event_before`), hors du journal ; `quiet` absent : heures calmes par défaut, 21 h à 7 h ; `null` : aucune. `letterboxd_user` : son compte Letterboxd (profil public), lu par le serveur ; `letterboxd_synced_at`, `letterboxd_error` (serveur). Écriture : adultes seulement. |
| `settings` | Réglages de la maison (clé / JSON). | `household` : `{name, timezone, locale, weather: {label, latitude, longitude}, home: {lat, lng}, poster_look: 'default' | 'noel'}` ; `reminders` : `{morning, evening, event_minutes_before}` ; `risk_model` : les hypothèses des risques en dollars `{p5, bands, aggravation, rho, rhoCover, draws, seed, threshold}` (écrites par la migration `…_risk_model_defaults`, les mêmes que `DEFAULT_MODEL` dans `_shared/risk-var.ts` ; vérifiées par `modelFrom`). |
| `events` | Événements. | Voir ci-dessous. |
| `event_comments` | Commentaires d'un événement. | Notifie les adultes concernés. |
| `birthdays` | Anniversaires (`birthday`), dates de couple ou de famille (`anniversary`), souvenirs (`memorial`). | `year` facultatif. `gcal_recurring_id` : la série Google reconnue. |
| `countdowns` | Décomptes. | `yearly` : revient chaque année. |
| `dishes` | Plats de la famille. | `ingredients`, `recipe` en Markdown ; `favorite`, `archived` ; `courses` (`starter`, `main`, `side`, `dessert`, `breakfast`, `drink` ; libellés dans `_shared/dishes.ts`) ; `source` (d'où vient la recette), `source_url` (le lien). |
| `meal_plan` | Un plat à un repas. | `slot` : `lunch` (affiché « Dîner »), `dinner` (affiché « Souper ») ; `breakfast` prévu. Plusieurs lignes pour le même repas : plusieurs plats. `member_ids` vide = tout le monde. `dish_id` ou `label` (texte libre). `kind` : `home`, `leftovers`, `restaurant`, `takeout`, `other`. `cook_ids` : qui cuisine. |
| `shopping_lists`, `shopping_sections` | Listes et rayons (ordre du magasin : `sort_order`). | `shopping_lists.url` : la liste chez le magasin (facultatif). |
| `arrivals` | Quelqu'un en route vers la maison. | `member_id` (posé par le serveur : celui qui écrit), `from_label`, `left_at`, `eta`, `notify_ids` ; `arrived_at` ; `note` (un mot pour les autres) ; `share_location` (vrai par défaut ; faux : rien n'est gardé de la position, le point est effacé) ; `first_eta` (l'heure annoncée d'abord, posée par le serveur) ; `departed_at` (le départ réel : trouvé par la position, ou bouton « Je pars » ; une fois connu, gardé). Les trajets restent : ce sont eux que lisent « Mes trajets » et l'outil `trajets` (`_shared/trips.ts`). Notification `arrival` 45 s après le dernier changement (heure d'au moins 5 min, ou mot), comparée à ce qui a déjà été dit. |
| `arrival_locations` | Où est quelqu'un en route (le dernier point seulement). | `id` = celui du trajet ; `lat`, `lng`, `accuracy`, `located_at`, `via` (`app`, `owntracks`) ; `start_home_m` (à quelle distance de la maison était le premier point, pour trouver le départ réel). Écrit seulement par `private.record_location` (`public.share_location` depuis l'app, la fonction `location` pour OwnTracks), pendant un trajet dont le partage est ouvert. Effacé (valeurs vidées, aussi quand le partage est coupé, `deleted_at`) à l'arrivée, à l'annulation, une heure après l'heure annoncée. Lu par la famille et le kiosque. |
| `stays` | Absences : séjours (`visit`) et vacances (`vacation`). Chacune a son événement d'une journée entière (`events.stay_id`), qui va vers Google. | `place`, `start_date`–`end_date` (inclus), `member_ids` (vide : toute la famille), `transport`, `carshare`, `carshare_booked`, `status` (`planned` : à confirmer, sans effet sur les tâches et les repas ; `confirmed`), `note` (affichée dans l'agenda). Notification `stay` aux autres adultes. Les tâches des absents passent (`chore_occurrences.stay_id`). |
| `places` | Lieux qui ont un carnet de séjour. | `name` (un seul carnet par nom, `name_key` posé par `private.place_key` : sans « à », accents ni majuscules). Un séjour trouve le sien par son nom : `stays.place_id`, posé par le serveur. |
| `place_notes` | Notes pour le prochain départ vers un lieu. | `place_id`, `body`, `done_at`/`done_by` (réglée ; vide : elle revient à chaque départ), `created_by` (serveur). |
| `place_items` | Inventaire d'un lieu : un article et son dernier compte. | `place_id`, `name` (une fois par lieu), `state` (`ok`, `low`, `none` ; vide : jamais compté), `quantity` (facultative ; 0 devient `none`), `note`, `checked_at`/`checked_by` (dernière vérification). Les comptes passés sont au journal. |
| `gift_people` | Personnes à qui la famille offre des cadeaux. | `for_birthday`, `for_christmas` ; `birthday_id` (la date) ; `member_id` si elle utilise Hestia. Adultes seulement. Pas de journal. |
| `gifts` | Cadeaux et idées. | `occasion` (`birthday`, `christmas`) et `year`, ou rien pour une idée ; `kind` à Noël : `main` (gros cadeau) ou `stocking` (bas de Noël) ; `bought_at`/`bought_by`. `created_by` posé par le serveur. **Caché à la personne concernée sauf si elle l'a écrit** (`private.gift_visible`) ; `wish_id` : l'envie qu'un cadeau caché reprend. Pas de journal. |
| `watch_items` | Films et séries à voir. | `kind` (`movie`, `tv`), `tmdb_id` (un titre une seule fois), `title`, `year`, `poster_path` ; remplis par le serveur (`updated_via = 'system'`, pas de journal) : `original_title`, `overview`, `runtime`, `genres`, `credits`, `rating`, `tmdb_status`, `providers` (Canada : `flatrate`, `rent`, `buy`, `link`), `services` (`netflix`, `crave`), `checked_at`. De la famille : `status` (`a_voir`, `en_cours`, `vu`, `abandonne`), `proposed_by`, `note`, `downloaded_at`, `watched_on` (posé par le serveur au passage à `vu`). `last_episode` (serveur) : pour une série, le dernier épisode sorti selon TMDB, pour annoncer les nouveaux. `letterboxd_slug` (serveur) : le nom du film sur Letterboxd quand il vient d'une liste à voir là-bas. Un ajout depuis l'app appelle la fonction `watch` (`z_enrich`). |
| `watch_seasons` | Saisons d'une série. | `item_id`, `number` (une fois par série), `name`, `episode_count`, `air_date` (serveur) ; `seen_at`, `downloaded_at`, `wanted_at` (une saison pas encore sortie, marquée à voir) (famille). |
| `risk_families`, `risk_subcategories` | Taxonomie des risques (familles › sous-catégories). | `key` (`fin`, `fin.marches`), `title`, `short_title` (la roue), `sort_order`, `archived` (refusé tant qu'il reste des risques actifs dedans). Adultes seulement, comme toutes les tables des risques ([RISKS.md](RISKS.md)). |
| `risks` | Les risques de la famille (5 ans). | `code` (R1… donné par le serveur), `title`, `description`, `subcategory_id`, `p_gross`, `i_gross` (1 à 5, sans mesure), `open_questions`, `owner_id`, `archived`, `loss_low` et `loss_high` (facultatifs, les deux ou aucun : la perte si ça arrive, P5 et P95 en $, au niveau d'impact brut), `nature` (`evenement` par défaut, `condition` ou `prevu` : seuls les événements comptent dans les dollars), `p_override` (facultatif, entre 0 et 1 exclus : la probabilité sur 5 ans au niveau brut, à la place de la cote P). Les scores viennent de `_shared/risks.ts`, les dollars de `_shared/risk-var.ts`. |
| `risk_mitigations` | Les mesures de mitigation. | `code` (M1…), `status` (`en_place`, `en_cours`, `a_faire`, `abandonnee`), `owner_ids`, `due_date`, `done_at` (serveur), `is_reserve` (réserve partagée), `cost_estimate`, `note`, `chore_occurrence_id`. |
| `risk_mitigation_effects` | L'effet d'une mesure sur un risque. | `mitigation_id`, `risk_id`, `delta_p`, `delta_i` (0, −1, −2). Un par paire. |
| `risk_links` | Liens entre risques. | `risk_a_id`, `risk_b_id`, `kind` (`contagion` symétrique, `aggravation` A → B, `couverture`), `strength` (1 à 3, −1 pour une couverture), `rationale`. |
| `risk_scenarios`, `risk_scenario_members` | Groupes de risques qui arrivent ensemble. | `title`, `description` ; membres `scenario_id`, `risk_id`. |
| `risk_reviews` | Revues des risques. | `reviewed_on`, `note`, `snapshot` (le registre, les scores des six vues, `model` : les hypothèses en dollars), `totals` (les six totaux en points, puis `el_`, `var_`, `cvar_`, `pover_` de brut, actuel et cible). |
| `preparedness_items` | Trousse d'autonomie de 10 jours. | `name`, `kind` (`eau`, `nourriture`, `bebe`, `sante`, `energie`, `outils`, `documents`, `argent`, `autre`), `qty_target`, `qty_on_hand`, `unit`, `expires_on`, `mitigation_id`, `shopping_list_id`, `shopping_item_id` (la ligne de courses qu'il est devenu). |
| `buildings`, `building_units` | Immeubles et leurs logements ([IMMEUBLE.md](IMMEUBLE.md)). | `building_units.code` (unique dans l'immeuble), `owner_occupied` : la famille y vit, ce qui lui est réparti n'est pas déductible. `plan_floor`, `plan_col`, `plan_span` : sa place dans le dessin de l'immeuble (étage depuis le rez-de-chaussée, colonne, largeur en colonnes ; vides = placé par l'app). `buildings.reference_figures` : les chiffres qu'une autre source a donnés pour chaque année, par source (`brique`, plus tard le comptable) : soldes au 31 décembre, revenus, dépenses, part de la famille ; gardés pour mémoire, l'app ne les affiche plus et les livres ne s'en servent jamais. `buildings.drive_folders` : le dossier Google Drive de chaque sorte de pièce (`{releve, facture, tal, bail, autre}`, identifiants). Un logement qui a des écritures ne change plus d'immeuble. Comme toutes les tables de l'immeuble : adultes avec double authentification (`private.is_adult_2fa`), jamais le kiosque. |
| `ledger_accounts` | Plan comptable, commun aux immeubles. | `code` (unique), `kind` (`actif`, `passif`, `capitaux`, `revenu`, `depense`), `parent_id`, `allocatable` (ses lignes se répartissent entre les logements), `active`, `owner_id` (le membre adulte à qui appartient un compte de capitaux : sa mise de fonds, ses contributions ; vide = commun). `note` : à quoi il sert (affichée, et cherchée par `AccountPicker`). Un compte qui a des écritures garde sa nature, sa répartition et son code, et ne se retire pas (`private.v_ledger_account_kept`) : le rendre inactif suffit. |
| `fiscal_periods` | Exercices. | `start_date`–`end_date` (sans chevauchement), `closed_at` : fermé, ses écritures ne bougent plus. Rouvrir = vider `closed_at`. |
| `bank_accounts` | Comptes bancaires de l'immeuble ([IMMEUBLE.md](IMMEUBLE.md), « La banque »). | `code` (EOP, PR1…, unique dans l'immeuble), `label`, `kind` (`courant`, `pret`, `parts`), `ledger_account_id`. |
| `bank_transactions` | Lignes des relevés. | `bank_account_id`, `posted_on`, `seq` (unique avec le compte et la date), `description`, `amount` (+ entrée, − sortie), `balance`, `interest` et `capital` (relevé d'un prêt), `entry_id` (l'écriture qui l'enregistre ; plusieurs lignes peuvent la partager), `ignored_at` (mise de côté ; jamais avec `entry_id`), `file`, `document_id` et `page` (la pièce où la ligne est imprimée). |
| `bank_rules` | Règles de classement. | `pattern`, `match` (`contains`, `exact`, `regex`), `template` (JSON : compte et répartition, hypothèque, ou loyer d'un logement), `priority` (la plus petite d'abord), `active`. |
| `tenants` | Locataires ([IMMEUBLE.md](IMMEUBLE.md), « La gestion locative »). | `name`, `phone`, `email`, `bank_pattern` (les mots de ses virements au relevé, séparés par `\|`), `active`. |
| `leases` | Baux. | `unit_id`, `tenant_ids` (le contact d'abord), `start_date`, `end_date`, `monthly_rent`, `kind` (`initial`, `renouvellement`, `cession`, `nouveau`), `previous_id`, `terminated_on`, `termination_reason`. Ce qui est dû n'est pas stocké : il se lit dans les livres (`_shared/rent.ts`). `buildings.rent_tracking_from` : le mois d'où se compte ce que doit chaque logement. |
| `suppliers` | Fournisseurs ([IMMEUBLE.md](IMMEUBLE.md), « Factures, travaux, hypothèque »). | `name` (unique dans l'immeuble, sans égard à la casse), `contact`, `phone`, `email`, `address`, `bank_pattern`, `default_account` (code), `has_bills`, `active`. |
| `bills` | Factures. | `supplier_id`, `number`, `issued_on`, `due_on`, `project_id`, `lines` (jsonb : `description`, `quantity`, `unit_price`, `gst`, `qst`, `account`, `allocation`), `subtotal`, `gst`, `qst`, `total` (= somme, vérifié), `mode` (`cash` ou `accrual`), `entry_id` (aux fournisseurs seulement), `document_url`. L'état (payée…) n'est pas stocké. |
| `bill_payments` | Paiements des factures. | `bill_id`, `paid_on`, `amount` (> 0), `method` (`interac`, `check`, `eft`, `cash`, `card`, `other`, `contrib_conjointes`), `bank_transaction_id`, `entry_id`. |
| `capital_projects` | Travaux. | `name`, `contractor`, `status` (`en_cours`, `termine`, `annule`), `classification` (`reparation`, `amelioration`, `capital`), `cca_class`, `fiscal_year`, `account`, `budget`, `cost` (vide : le total des factures liées). |
| `cca_classes` | Catégories de DPA. | `code` (unique), `label`, `rate` (fraction : 0,04), `start_year`, `opening_ucc`, `claims` (`{ "2025": 1234.56 }`, la DPA demandée). |
| `mortgage_rates` | Taux de l'hypothèque. | `loan` (`PR1`), `start_date` (unique par prêt), `prime_rate`, `discount`, `rate` (en %), `payment`, `frequency`. |
| `tal_cases` | Dossiers du TAL ([IMMEUBLE.md](IMMEUBLE.md), « Le TAL »). | `unit_id`, `case_number`, `fixation_year`, `kind` (`fixation`, `non_paiement`, `reprise`, `autre`), `status` (`en_cours`, `regle`, `decide`, `abandonne`), `hearing_on`, `tal_url`. Les échéances ne sont pas stockées (`_shared/tal.ts`). |
| `tal_parties` | Parties d'un dossier. | `case_id`, `role` (`demandeur`, `defendeur`), `name`, `tenant_id`, `contact`. |
| `tal_documents` | Documents d'un dossier (un lien, pas le fichier). | `case_id`, `category`, `direction` (`envoye`, `recu`), `party_id`, `title`, `doc_date`, `signed` (`na`, `signe`, `non`), `signed_on`, `signatory`, `tal_status` (`na`, `transmis`, `accepte`, `rejete`), `transmitted_on`, `tal_url`, `document_url`. |
| `tal_reminders` | Rappels d'un dossier. | `case_id`, `due_on`, `description`, `done_on`. |
| `property_valuations` | Valeur de l'immeuble à une date. | `kind` (externe, municipale, autre), `valued_on`, `value`, `source_date` (référence du rôle), `appraiser`. |
| `owner_rents` | Loyer économique du logement de la famille. | `unit_id`, `start_date`, `end_date`, `monthly_rent`. |
| `allocation_keys` | Clés de répartition nommées (docs/IMMEUBLE.md). | `name` (unique par immeuble), `shares` (JSON : `unit_id`, `percent`, `weight`), `basis` (pi², radiateurs), `sort_order`. Vérifiées par `private.v_allocation_key` (100 %, logements de l'immeuble). |
| `documents` | Pièces (relevés, factures, TAL, baux), fichiers dans le compartiment privé `books` (docs/IMMEUBLE.md). | `kind`, `title`, `file_name`, `mime`, `size` (≤ 50 Mo), `sha256`, `storage_path` (`<immeuble>/<sha256>`, unique par immeuble), `uploaded_at` (vide : le fichier attend), `page_count`, `doc_date`, `period_start`/`period_end`, `bill_id`, `tal_document_id`, `lease_id`, `drive_file_id` et `drive_folder_id` (le même fichier et son dossier dans Google Drive ; vides : pas encore dans Drive). |
| `journal_entries` | Écritures en partie double, **une ligne par écriture**. | `building_id`, `entry_date`, `description`, `source` (`manual`, `bank`, `rent`, `bill`, `adjustment`, `opening`, `import`), `source_ref`, `lines` (JSON : `account_id`, `debit`, `credit`, `memo`, `allocation` : `unit_id`, `percent`, `amount` ; `key_id` : la clé dont elle vient), `reverses_id` (correction d'une écriture fermée). Vérifiées par `private.v_journal_entry` (équilibre, au cent, répartition, exercice fermé). Vues `ledger_lines` et `ledger_allocations` (montant signé : + débit, − crédit) pour le SQL. |
| `shopping_items` | Articles. | Un article reste dans sa liste ; `needed` dit s'il est à acheter. Cocher = `needed = false` + `purchased_at`. `purchase_count` tenu par déclencheur. `cart_at` : mis au panier (vidé à la main, ou ignoré 3 h après le dernier article). |
| `chores` | Règles des tâches régulières. | `schedule` (JSON, ci-dessous), `assignment` : `fixed` ou `rotate`. |
| `chore_occurrences` | Ce qui est à faire un jour donné. | Générées depuis les règles ; `chore_id` nul = tâche ponctuelle. `due_until` : dernier jour possible (nul : reste jusqu'à ce que ce soit fait). `postponed_to` : une tâche régulière reportée s'affiche à partir de ce jour (`due_date` ne bouge pas : c'est la fois de la règle). `status` : `todo`, `done`, `skipped`. `inventory_stay_id` (serveur) : l'inventaire à faire avant de quitter ce séjour, une seule tâche par séjour, écrite et déplacée par `private.stay_inventory`. |
| `notifications` | Boîte de réception, une ligne par destinataire. | Chaque insertion déclenche un envoi push, selon les choix du destinataire (`members.notify_prefs`) : sujet coupé, pas d'envoi ; heures calmes, `pushed_at` reste vide et l'envoi part à la fin. `send_after` : pas envoyée avant (un rappel remis à 10 min, la nouvelle d'un trajet) ; `private.push_due` l'envoie, toutes les 15 secondes. |
| `push_subscriptions` | Abonnements Web Push, un par app installée. | |
| `activity_log` | Journal : `at`, `actor_id`, `via`, `action`, `entity_type`, `entity_id`, `label`, `data`. | Écrit par déclencheur uniquement. |
| `intercom_log` | Échanges avec l'interphone. | Écrit par la fonction `intercom`. |
| `purchases` (vue) | Chaque achat, prêt pour les statistiques. | Dérivée du journal. |

### `events`

| Colonnes | Sens |
|---|---|
| `all_day`, `starts_at`, `ends_at`, `start_date`, `end_date` | Horaire. Journée entière : `start_date` / `end_date` (inclus), `starts_at` = minuit local. |
| `participant_ids` | Qui est concerné. Vide = toute la famille. |
| `caregiver_ids` | Qui accompagne les participants `needs_caregiver`. |
| `status` | `confirmed`, `pending` (en attente d'approbation), `declined`, `cancelled`. |
| `approver_ids`, `approval_*` | À qui l'accord est demandé ; qui a décidé, quand, avec quel mot. |
| `kind` | `event`, `medical`, `activity`, `social`, `work`, `travel`, `other`, et `birthday` (masqué : affiché par `birthdays`). |
| `source` | `hestia` ou `gcal` (créé dans Google, ou par une autre app à travers Google). |
| `gcal_*` | Lien avec Google : identifiant, version, « à envoyer », occurrence d'une série. Possédées par le serveur. |

Flux d'approbation : `pending` à la création (ou plus tard) → notification aux `approver_ids` → `confirmed` ou `declined`
→ notification au demandeur. Dans Google : `⏳` devant le titre tant que c'est en attente ; un refus retire l'événement.

### `chores.schedule`

Tous acceptent `grace_days` (l'occurrence reste ouverte N jours de plus).

| Rythme | JSON |
|---|---|
| Tous les jours / tous les N jours | `{"type": "daily"}` · `{"type": "daily", "every": 3}` |
| Jours de la semaine (1 = lundi … 7 = dimanche) | `{"type": "weekly", "weekdays": [3]}` · `{"type": "weekly", "weekdays": [1], "every": 2}` |
| Samedi, sinon dimanche | `{"type": "weekly", "weekdays": [6], "grace_days": 1}` |
| Jours du mois (−1 = dernier) | `{"type": "monthly", "days": [1, 15]}` |
| Nième jour de semaine du mois (−1 = dernier) | `{"type": "monthly", "nth": 1, "weekday": 6}` |
| Dans le courant d'un mois, chaque année | `{"type": "yearly", "months": [5]}` (ouverte du 1er à la fin du mois) |
| Une date, chaque année | `{"type": "yearly", "month": 11, "day": 15}` |

`public.generate_chore_occurrences()` écrit les occurrences des 60 prochains jours (idempotent ; chaque nuit et à chaque
changement de règle). Une règle modifiée retire ce qui restait à faire puis le réécrit ; ce qui est fait ne bouge pas.

### Journal : valeurs de `action`

`create`, `update`, `delete`, `restore` partout ; `purge` (une ligne des livres effacée pour de bon, hors de l'app : `data` = la ligne telle qu'elle était) ; `purchased`, `needed`, `unneeded` (courses) ; `done`, `reopened`, `skipped`
(tâches) ; `approval_requested`, `approved`, `declined`, `cancelled` (événements). `data` : la ligne à la création, sinon
`{champ: [avant, après]}`. Une réécriture sans changement n'écrit rien. Les lignes générées (`system`) ne sont pas journalisées.

Écrit à la main (20261222090000) : `private.touch` reconnaît une console SQL à son `application_name` (`mgmt-api` pour
l'éditeur SQL de Supabase et le connecteur Supabase de Claude, `psql`, `postgres-meta`…, `private.direct_sql()`). Une
écriture qui n'y dit pas d'où elle vient devient `sql`, et sur une mise à jour l'auteur qu'elle n'a pas changé est vidé :
elle ne passe plus sous le nom du dernier à avoir touché la ligne. Les fonctions (postgres.js) et les tâches (pg_cron,
pg_net) gardent ce qu'elles posent.

Exemple : à quelle fréquence achète-t-on des œufs ?

```sql
select at::date, actor from public.purchases where name_key = 'oeufs' order by at;
```

## Schéma `private`

| Objet | Rôle |
|---|---|
| `config (key, value)` | `internal_secret`, `functions_url`, `vapid_public`, `vapid_private`, `gcal_last_sync`, et valeurs de repli des secrets (`anthropic_api_key`, `google_calendar_id`, `google_service_account_json`, `google_oauth_*`) ; pour l'affiche de la télé : `poster_key_sha256`, `photos_refresh_token`, `photos_album_tv`, `photos_album_trash`, `poster_items`, `poster_hash`, `poster_at` ; pour la copie des pièces vers Google Drive : `drive_refresh_token`, `drive_oauth_state`, `drive_lock`, `drive_error`. |
| `access_log` | Journal des accès (qui a consulté quoi, quand, d'où) : `at`, `member_id`, `kind` (`signin`, `second_factor`, `view`, `tool`, `refused`, `factor_on`, `factor_off`, `token_created`, `token_revoked`), `via`, `area`, `what`, `device` (navigateur), `ip`, `ok`. Écrit par le serveur seulement : déclencheurs sur `auth.sessions`, `auth.mfa_factors` et `mcp_tokens` (un échec n'empêche jamais une connexion), `runTool`, `public.log_access(écran)`. Lu par les adultes par `public.access_log(jours)`. |
| `mcp_tokens` | Empreintes des jetons du connecteur Claude, leurs domaines sensibles (`scopes` : `risques`, `cadeaux`, `immeuble`) et leur fin (`expires_at`). |
| `sent` | Rappels déjà envoyés (pas de doublon). |
| `is_family()`, `is_adult()`, `current_member_id()` | Utilisées par les règles d'accès. |
| `tz()`, `today()` | Fuseau de la maison et « aujourd'hui » dans ce fuseau. |
| `call_function(nom, corps)` | Appel base → fonction (pg_net), sans jamais faire échouer l'écriture qui l'a causé. |

## Accès

- `anon` : aucun droit sur aucune table.
- `authenticated` : lecture et écriture seulement si le compte est un membre actif (`private.is_family()`) ; `members` et
  `settings` en écriture pour les adultes ; `activity_log` et `intercom_log` en lecture seule.
- Un compte qui a une double authentification et ne l'a pas donnée (session `aal1`) n'est membre de rien
  (`private.mfa_ok`).
- L'immeuble : adultes connectés avec les deux facteurs (`private.is_adult_2fa`) ; leurs lignes du journal aussi.
- Les fonctions passent par la connexion directe à la base (`SUPABASE_DB_URL`) et posent elles-mêmes `updated_by` / `updated_via`.
