# Immeuble : comptabilité immobilière et gestion locative

Le module qui reprend une application locale de comptabilité d'immeuble locatif. Il se construit par étapes ; ce
document dit ce qui existe, les règles, et ce qui vient.

## Qui y a accès

- Les **adultes connectés avec la double authentification** (Réglages › Sécurité), sur l'app comme dans la base
  (`private.is_adult_2fa`). Sans elle, les tables sont vides et leurs lignes du journal cachées.
- Jamais le kiosque ni les enfants. Pas d'accès externe (comptable) : on lui remet des exports.
- Les données sont copiées sur les appareils des adultes, comme le reste de Hestia, pour travailler **hors ligne**.

## Le modèle comptable

- **Partie double.** Une écriture a au moins deux lignes ; chaque ligne est un débit ou un crédit, au cent ; la somme
  des débits égale celle des crédits.
- **Une écriture = une ligne de la table** (`journal_entries.lines`). Saisie hors ligne, elle part d'un bloc : elle ne
  peut jamais arriver à moitié. La base la vérifie à l'arrivée (`private.v_journal_entry`) ; refusée, l'app reprend la
  version du serveur et affiche pourquoi. L'app applique les mêmes règles avant (`checkEntry`, `_shared/ledger.ts`).
- **Répartition par logement.** Les comptes `allocatable` (revenus, dépenses, loyers à recevoir, loyers payés d'avance)
  disent pour chaque ligne la part de chaque logement : pourcentages qui font 100, montants au cent, positifs ou nuls, qui font la ligne
  (`allocate` : arrondi, puis les cents restants aux plus grands restes). Les autres comptes (encaisse, hypothèque,
  immobilisations, capitaux) ne se répartissent pas.
- **Déductible** n'est jamais stocké : c'est ce qui est réparti aux logements qui ne sont pas `owner_occupied`.
- **Exercices fermés.** Une écriture datée dans un exercice fermé ne se modifie plus, ne s'efface plus, et rien n'y
  entre. On corrige par une écriture dans un exercice ouvert (`reverses_id`). Rouvrir un exercice reste possible (journal).
- **Résultats dérivés.** Les revenus et dépenses ne sont jamais virés aux capitaux par une écriture : le bilan calcule
  les bénéfices non répartis (années précédentes) et le résultat de l'année en cours (`balanceSheet`), et dit s'il
  s'équilibre (`balanced`).
- **Capitaux de chaque propriétaire.** Un compte de capitaux peut appartenir à un adulte (`ledger_accounts.owner_id` :
  sa mise de fonds, ses contributions). Chacun a ses comptes, plus la moitié du commun (contributions conjointes,
  résultats de toutes les années, comptes sans propriétaire), à parts égales entre les propriétaires, au cent près, le
  cent impair au propriétaire du plus petit code (`equityByOwner`). Les parts font toujours le total des capitaux. C'est
  la règle du bilan tenu à la main avant Hestia : (capitaux − comptes de chacun) / 2 + ses comptes.
- Rien n'est supprimé pour de bon (`deleted_at`), tout est au journal avec son auteur. Dans un exercice fermé, un
  classement de banque ou un paiement de facture ne s'annule plus : leur écriture reste. La base refuse un `DELETE`,
  même par l'API ; un effacement fait quand même en base (console SQL) laisse la ligne entière au journal (`purge`).
- Une correction faite directement en base dit d'où elle vient : `set_config('hestia.via', 'claude_code', true)` et
  `set_config('hestia.actor', <qui l'a demandée>, true)` dans sa transaction. Sinon le serveur la marque `sql`, sans auteur (docs/DATA_MODEL.md, « Écrit à la main »). Tout se relit dans
  Rapports › Historique des modifications.

## Étapes

| # | Étape | État |
|---|---|---|
| 0 | Sécurité : double authentification, jetons Claude par domaine | Fait |
| 1 | Fondations : immeubles, logements, plan comptable, écritures, exercices, rapports de base (`_shared/ledger.ts`) | Fait |
| 2 | Reprise des données de l'ancienne app (script local, rien dans le dépôt), contrôles au cent près, sauvegarde chiffrée | Fait (sauvegarde : Réglages › Sécurité) |
| 3 | Banque : import des relevés CSV dans le navigateur ou PDF lus par Claude, règles de classement, journal | Fait |
| 4 | Gestion locative : locataires, baux, loyers, rapprochement des virements | Fait |
| 5 | Fournisseurs, factures (TPS/TVQ), travaux et DPA, hypothèque | Fait |
| 6 | Dossiers du TAL et leurs échéances (calendrier, notifications) | Fait (calendrier téléchargé ; pas encore de notifications) |
| 7 | Rapports, analyse, archives téléchargeables, outils de Claude | Fait (outils en lecture seule) |
| 7b | Poste de travail sur ordinateur : chiffres cliquables et onglets ; éditeur d'écriture et clés de répartition ; pièces PDF | Fait (PR #63) |
| 8 | Écarts des années passées, fermeture des exercices | À venir |

## Reprendre les données de Brique

Fait une fois, en décembre 2026 ; la page « Reprise de Brique » de la Configuration est retirée. Hestia est maintenant la
référence : ne pas reprendre de nouveau, cela remplacerait les corrections faites depuis. Ce qui suit dit d'où viennent les
données ; l'app n'offre la reprise que si elle n'a encore aucun immeuble.

1. Sur le portable, avec Python 3 (format `brique-export/7` : avec la banque, les baux, les factures, les travaux, les taux, le TAL, les évaluations, le loyer économique et les pièces) :
   `python scripts/brique-export.py <chemin de brique.db> brique-export.json [dossier des pièces]`. Avec le troisième
   argument, les PDF de Brique (relevés, factures, papiers du TAL en cours) sont copiés dans ce dossier, nommés par leur
   contenu ; `pdfplumber` (facultatif) trouve la page de chaque ligne de relevé. Le script ouvre la base en lecture seule
   et écrit un fichier : immeuble, logements (celui de la famille compris, pris dans les réglages de Brique), plan
   comptable, écritures (lignes au cent, répartitions), et les chiffres de Brique pour chaque année, calculés de ses
   propres tables. Ce qui ne passe pas les règles de Hestia est listé dans `anomalies`, jamais changé en silence (la
   seule transformation : une répartition sur un compte qui ne se répartit pas est retirée, et signalée).
2. Dans Hestia, connecté avec les deux facteurs : Plus › Immeuble, choisir le fichier. L'app le vérifie
   (`refusals`, `src/lib/building.ts`), puis l'envoie par paquets de 200 directement à la base, qui revérifie chaque
   écriture. Les identifiants viennent du fichier (uuid5 de la table et de l'identifiant de Brique).
3. Les pièces : Configuration › Pièces › « Choisir les fichiers », tout le dossier d'un coup. Chaque fichier est reconnu à son
   contenu (sha256), vérifié, puis envoyé ; un fichier inconnu est ignoré. On peut s'y prendre en plusieurs fois.
4. Les chiffres de Brique restent sur l'immeuble (`buildings.reference_figures.brique`), pour mémoire : ils ont servi à
   comparer les livres année par année, l'app ne les affiche plus.

Le fichier contient toute la comptabilité : il reste sur un appareil de confiance, jamais dans le dépôt.

## La banque

- **Comptes bancaires** (`bank_accounts`) : le code du relevé (EOP, PR1, CS), son genre (`courant`, `pret`, `parts`) et
  son compte au grand livre (1110 pour le compte courant, 2300 pour un prêt).
- **Lignes de relevés** (`bank_transactions`) : date, numéro de la ligne ce jour-là, description, montant (+ entrée,
  − sortie), solde ; sur un prêt, les intérêts et le capital remboursé. Une ligne est **classée** quand elle pointe vers
  l'écriture qui l'enregistre (`entry_id`) ; plusieurs lignes peuvent partager une écriture (un paiement hypothécaire
  sort du compte courant et paraît au relevé du prêt). Une ligne qui ne mérite pas d'écriture est **mise de côté**
  (`ignored_at`, avec une note). Importer deux fois le même relevé n'ajoute rien : une ligne est déjà là si son compte
  a la même date et le même numéro (CSV), ou la même date, le même montant et le même solde (un PDF n'a pas de numéro ;
  un CSV des mêmes jours ne la double donc pas), sinon la même date, le même montant et la même description (`newLines`).
- **Import** : le CSV de Desjardins (AccèsD), lu dans le navigateur (`parseDesjardinsCsv`, `_shared/bank.ts`) : 14
  colonnes (retrait, dépôt, intérêt, capital payé, avance, remboursement, solde) ou 8 (montant signé). Hors ligne, les
  lignes partent avec la synchro.
- **Relevés PDF** : lus par Claude (fonction `bank-pdf`, `claude-opus-5-5`, sortie structurée `PDF_STATEMENT_SCHEMA`),
  qui ne fait que **recopier** ce qui est imprimé : chaque section (un compte), son solde reporté, son solde final, et
  les colonnes de chaque ligne. Le sens et le montant se calculent ensuite dans l'app (`pdfAmount`, comme le CSV : + ce
  qui entre ; sur un prêt, − le capital remboursé, + une avance). Rien n'est cru sur parole : **la chaîne des soldes**
  (`checkStatement`) part du solde reporté, ajoute chaque montant, doit retomber sur chaque solde imprimé et sur le solde
  final ; une ligne datée hors de la période du relevé est aussi signalée. Une section qui ne tombe pas juste est montrée
  avec ses ruptures (« solde attendu, imprimé ») et ne peut pas être ajoutée. Ce que Claude n'a pas pu lire avec
  certitude est affiché. Le fichier passe par l'API d'Anthropic et n'est gardé ni par la fonction ni dans la base ; il
  faut le réseau (le CSV, lui, se lit hors ligne). Seul un adulte avec ses deux facteurs peut appeler la fonction.
- **Règles** (`bank_rules`) : motif (`contains`, `exact`, `regex`, sans égard aux majuscules), priorité (la plus petite
  d'abord), modèle : `{ "account": "5500", "allocation": "all" | "rented" | [{ "unit": "101", "percent": 45 }] }`, ou
  `{ "kind": "mortgage", "interest": "5100", "capital": "2300", "allocation": "all" }`. Le sens vient de la ligne : une
  sortie débite le compte de la règle et crédite la banque, une entrée l'inverse. Un paiement hypothécaire prend ses
  intérêts et son capital à la ligne du prêt du même jour, et la classe aussi. Une règle ne fait que **proposer** :
  l'écriture est vérifiée (`checkEntry`) et affichée, l'adulte la classe, la classe autrement (et peut en faire une
  règle), ou la met de côté. Annuler un classement retire l'écriture (`deleted_at`) et remet ses lignes à classer.
- Reprise de Brique : ses comptes, ses 946 lignes avec leur écriture, ses 14 règles traduites dans ce modèle. Ce qui ne
  se traduit pas est signalé dans « À revoir ».

## La gestion locative

- **Locataires** (`tenants`) et **baux** (`leases`) : un logement, ses locataires (le contact d'abord), le loyer mensuel,
  les dates, le genre (initial, renouvellement, cession, nouveau), le bail précédent, une fin anticipée et sa raison.
  Un renouvellement est un nouveau bail (le lendemain de la fin, un an, mêmes locataires et loyer, à ajuster).
- **Ce que doit un logement n'est pas stocké : il se lit dans les livres** (`tenantLedger`, `_shared/rent.ts`). Chaque
  mois d'un bail est dû (le bail en vigueur le premier du mois, ou celui qui commence pendant). Est un paiement ce que
  la banque a reçu pour ce logement : une écriture venue d'un relevé (`source = 'bank'`) qui crédite le loyer à recevoir
  (1210), les loyers payés d'avance (2210) ou les loyers (4100), pour la part du logement ; un rabais (débit de 4150)
  compte aussi. Les paiements soldent les mois les plus anciens d'abord : chaque mois est payé, partiel ou dû, et le
  logement doit (solde positif) ou a un crédit. Une écriture de constatation ou une avance appliquée n'est pas un
  paiement : rien n'est compté deux fois, que les loyers soient tenus en caisse ou en engagement.
- **Depuis quand** (`buildings.rent_tracking_from`) : le compte part du premier bail, ou d'un mois choisi. Les anciennes
  écritures de Brique répartissaient parfois un dépôt de plusieurs loyers entre les logements sans dire à qui il était :
  avant 2025, le compte par logement ne veut alors rien dire. L'écran dit aussi jusqu'où vont les relevés importés : un
  mois après le dernier relevé paraît dû tant que son relevé n'est pas là.
- **Le virement d'un loyer** : la règle `{ "kind": "rent", "unit": "101" }` (ou, sans règle, les mots du locataire au
  relevé, `bank_pattern`) propose l'écriture : la banque au débit, le loyer à recevoir au crédit, et ce qui dépasse le
  loyer du bail de moins d'un mois aux loyers payés d'avance (`splitRentPayment`, comme Brique). Plus d'un mois de plus :
  plusieurs mois payés d'un coup, tout au loyer.
- **Constater les loyers** : pour chaque mois dû sans constatation, loyer à recevoir au débit, loyers au crédit, le
  premier du mois (`accrualsToMake`). Jamais en arrière : à partir du premier mois déjà constaté de l'immeuble (sinon le
  mois en cours), et jamais un mois dont le loyer est déjà entré aux revenus directement depuis la banque (tenue en
  caisse), qui serait compté deux fois. La liste s'affiche avant d'écrire.
- **Appliquer les avances** : un crédit gardé pour un logement (2210) qui couvre des mois entiers de ce qu'il doit au
  loyer à recevoir (1210) les solde (2210 au débit, 1210 au crédit). Un petit crédit reste en attente (`prepaidToApply`).
- Reprise de Brique (depuis le format `brique-export/3`) : ses 7 locataires et 21 baux. Ses `rent_payments` (des mois cochés
  payés, presque toujours sans montant) ne sont pas repris : Hestia recompte à partir de la banque.

## Factures, travaux, hypothèque

- **Fournisseurs** (`suppliers`) : nom (unique dans l'immeuble), coordonnées, compte habituel, les mots de leurs
  prélèvements au relevé (`bank_pattern`, séparés par `|`).
- **Factures** (`bills`) : une ligne par facture, ses lignes dans `lines` (comme une écriture : description, quantité,
  prix, TPS, TVQ, compte, répartition `"all"`, `"rented"` ou par logement). Les taxes se calculent ligne par ligne, au
  cent (`computeLine`) ; la base vérifie que le total est le sous-total plus les taxes. L'immeuble n'est pas inscrit aux
  taxes : elles restent dans la dépense, sur le compte de la ligne.
  - **Au comptant** (`mode = 'cash'`, le défaut) : rien aux livres avant le paiement. Un paiement inscrit la dépense au
    prorata de ce qu'il paie, chaque compte et chaque logement gardant sa part (`paymentEntry`).
  - **Aux fournisseurs** (`accrual`) : la dépense (ou l'immobilisation) à la date de la facture contre 2100
    (`billEntry`, `entry_id`) ; un paiement solde 2100. La base refuse une écriture liée à une facture au comptant.
  - Un paiement (`bill_payments`) part d'un compte de banque, ou des contributions conjointes (3220) quand la famille a
    payé elle-même. Depuis Banque, un retrait se classe « Paiement d'une facture » : l'écriture de la ligne est celle du
    paiement (`bank_transaction_id`, `entry_id`). Annuler le classement retire le paiement. Classer plusieurs lignes d'un
    coup les prend l'une après l'autre (`draftsInTurn`) : deux versements égaux du même jour prennent chacun leur ligne de prêt.
  - État : à payer, payée en partie, payée, payée en trop (`billState`), jamais stocké. Ce qui dépasse une facture au
    comptant n'est pas une dépense : il va au 2100, à récupérer du fournisseur, comme pour une facture aux fournisseurs.
- **Travaux** (`capital_projects`) : réparation (une dépense), amélioration, immobilisation (DPA, avec sa catégorie et
  son année de mise en service). Leur coût : celui donné, sinon le total des lignes de factures qui les nomment
  (`projectCost`). Une ligne de facture nomme ses travaux (`project_id`, sinon ceux de la facture), sa nature
  (`cost_kind` : `travaux`, ou `accessoire` pour un permis, des plans, une évaluation) et dit si elle est les frais de
  gestion de l'entrepreneur (`fee`) ; rien de cela ne change l'écriture. **Capital ou courant** n'est pas stocké : c'est
  le genre du compte de la ligne (actif = dépense en capital, sinon courante). Le **suivi des travaux**
  (`projectExpenses`, `expenseTotals`) en fait une ligne par facture, travaux, nature et classification, dont les
  montants (avant taxes, frais, taxes, total) refont le total de la facture. La DPA ne prend que les lignes en capital
  d'un projet « immobilisation » (une réparation temporaire passée en dépense est déjà déduite).
- **DPA** (`cca_classes`) : une ligne par catégorie (1 : 4 %, 3 : 5 %, 6 : 10 %, 8 : 20 %, 10 : 30 %, 17 : 8 %), la
  FNACC de départ et la DPA demandée chaque année (`claims`, la déclaration de la famille). Le tableau
  (`ccaSchedule`) : FNACC au début, ajouts (la part louée des travaux « immobilisation » de la catégorie, mis en service
  cette année-là : seule elle s'amortit, le logement de la famille étant personnel ; `rentalShare`, les logements loués à
  parts égales comme une dépense répartie entre tous, 4 sur 5 = 80 % ; la FNACC de départ s'inscrit pour cette part), maximum = taux × (FNACC + la moitié des ajouts), FNACC à la fin = début + ajouts − demandée. Le soutien
  à l'investissement accéléré, quand il s'applique, permet plus la première année : c'est la demande inscrite qui
  compte, l'app la signale seulement si elle dépasse le maximum calculé. Une DPA ne crée ni n'augmente une perte locative.
- **Hypothèque** (`mortgage_rates`) : les taux par prêt (en %, préférentiel et escompte), le versement et sa fréquence.
  Les intérêts, le capital remboursé et le solde de chaque année se lisent dans les livres, comptes 5100 et 2300
  (`mortgageYears`).
- Reprise de Brique (format `brique-export/4`) : 34 fournisseurs, 68 factures (65 au comptant déjà payées, 3 aux
  fournisseurs avec leur écriture), 77 paiements (27 liés à une ligne de relevé, 48 sans écriture : la dépense est
  passée par le relevé, à rapprocher à l'étape 8), 6 travaux, les catégories de DPA utilisées (vides : Brique ne gardait
  ni FNACC ni DPA demandée) et 34 taux. Les taxes des lignes sont recalculées et comparées : un écart serait signalé.

## Le TAL

- **Dossiers** (`tal_cases`) : un logement, une année de fixation, le genre (fixation, non-paiement, reprise, autre),
  l'état, le numéro, l'audience, le lien vers le dossier au TAL. **Parties** (`tal_parties`) : demandeurs et défendeurs,
  reliés au locataire s'il y a lieu. **Documents** (`tal_documents`) : genre (demande R1, formulaire RN R2, dossier
  d'audience R3, amendement R4, preuves de notification, avis, reçus, courriels), sens, partie notifiée, signature,
  état au TAL et date de transmission, et un lien vers le fichier : Hestia ne garde pas de fichiers. **Rappels**
  (`tal_reminders`, à la main) : une date, une chose à faire, faite ou non.
- **Les échéances ne sont pas stockées** (`caseDeadlines`, `_shared/tal.ts`, les règles de Brique) : D1, le formulaire RN
  au TAL dans les 90 jours de la demande ; D2, la preuve de notification de la demande à chaque défendeur dans les 45
  jours ; D3 et D4, de même pour le formulaire RN et un amendement. Une règle part du premier document de son genre
  transmis au TAL, et est remplie par le document attendu transmis (pour la bonne partie). S'y ajoutent l'audience et
  les rappels. « Bientôt » : dans les 21 jours ; « En retard » : passé.
- Le calendrier des échéances se télécharge (`.ics`, rappels 21, 14, 10 et 5 jours avant) : rien ne va dans l'agenda
  partagé de la famille, que le kiosque affiche.
- Reprise de Brique (format `brique-export/5`) : 5 dossiers, 16 parties, 33 documents (avec leurs liens), 2 rappels. Les
  fichiers que Brique gardait (18 documents) restent sur le portable : à déposer dans un dossier partagé, puis lier.

## Rapports, analyse, archives

- **Revenus de location** (`rentalYear`, `_shared/reports.ts`), dans l'ordre du formulaire T776 : revenus, dépenses par
  compte, avec la part du logement de la famille à part (non déductible) ; le résultat avant DPA ; la DPA de chaque
  catégorie, limitée au résultat (la DPA ne peut pas créer ni augmenter une perte locative), avec un avertissement si la
  DPA demandée dépasse cette limite ; le résultat après DPA. Puis par logement, le bilan au 31 décembre (équilibré ou non) et les capitaux attribuables à chaque propriétaire.
- **État des flux de trésorerie** (`cashFlow`, `_shared/cash-flow.ts`, `tests/cash-flow.test.ts`), méthode indirecte : du
  résultat net à la variation du compte courant, par l'exploitation, l'investissement et le financement. Il se lit écriture
  par écriture, donc les trois sections font toujours la variation de l'encaisse au cent, et la trésorerie de fin est celle
  du bilan. La trésorerie : les comptes des livres reliés à un compte bancaire `courant`. Les sections suivent les tranches
  du plan comptable (`FIXED_ASSETS_FROM`, `LOANS_FROM`) : actifs sous 1300 et passifs sous 2300, à court terme
  (exploitation) ; au-delà, immobilisations et emprunts ; le compte d'un prêt est toujours du financement. Les règles :
  - ce qui ne passe pas par le compte (facture réglée par un propriétaire, travaux facturés mais pas encore payés,
    amortissement) est exclu des sections et listé à part ;
  - un ajustement entre résultats et capitaux seulement (une mise en accord) reclasse de l'argent déjà compté : il reste ;
  - un paiement à un fournisseur pour des travaux est un investissement, d'après la facture qu'il règle ;
  - un refinancement se lit en brut : le nouvel emprunt, et le remboursement de l'ancien ;
  - la première année des livres, les soldes d'ouverture comptent comme des flux (l'écran le dit).
- **Analyse** (`analysis`) : la dernière évaluation connue à la fin de l'année (rôle municipal, évaluation externe :
  `property_valuations`), l'hypothèque au 31 décembre (lue dans les livres, `mortgageYears`), l'avoir, le rendement avant
  DPA sur la valeur ; pour le logement de la famille, ce qu'il coûte dans les livres face à son loyer économique
  (`owner_rents`, loyer par mois sur une période).
- **Archives** (sur un appareil de confiance, notées au journal des accès comme une sauvegarde) : le grand livre de
  l'année en CSV (`journalCsv` : point-virgule, virgule décimale, répartition par logement) et l'archive complète en JSON
  (`hestia-immeuble/1` : les écritures, lignes de relevés, factures et paiements de l'année, le reste en entier). L'archive
  **ZIP** de l'année réunit les deux et ses pièces (`yearDocuments` : relevés de ses mois, factures émises ou payées
  dans l'année, le reste par date), rangées dans `pieces/<sorte>/` ; une pièce introuvable est nommée dans
  `pieces-manquantes.txt`. La sauvegarde chiffrée (Réglages › Sécurité), elle, ne garde que les données.
- Reprise de Brique (format `brique-export/6`) : 8 évaluations (rôle et externes) et 5 périodes de loyer économique, qui
  se suivent sans trou jusqu'à juin 2026 (à prolonger).

## Claude et l'immeuble

Trois outils en lecture seule (`_shared/tools-building.ts`), pour un adulte, jamais au kiosque : par le connecteur,
seulement avec une adresse qui a le domaine *Immeuble* (créée avec la double authentification) ; par l'interphone,
seulement depuis une session ouverte avec les deux facteurs. `immeuble` : ce qui attend (lignes à classer, factures à
payer, ce que doit chaque logement, échéances du TAL, résultat de l'an passé) ; `immeuble_rapport` : les revenus de
location, le bilan, les flux de trésorerie et l'analyse d'une année ; `immeuble_ecritures` : les écritures, par compte, période ou mots. Une
écriture se fait dans l'app, où ses règles sont vérifiées avant de partir.

## Sur ordinateur : naviguer par les chiffres

La comptabilité est un outil de travail : sur ordinateur, elle a ses écrans denses et chaque chiffre est un lien vers
ce qui le compose (`Drill`, `src/lib/books-nav.tsx`). Chaque détail a son adresse, ses filtres compris :

| Adresse | Ce qu'elle montre |
|---|---|
| `#/immeuble/grand-livre?compte=5400&du=2025-01-01&au=2025-12-31&logement=…&q=…` | un compte sur une période, d'un logement, une recherche |
| `#/immeuble/balance?annee=2025&vue=mouvements` | la balance d'une année |
| `#/immeuble/journal?du=…&au=…&compte=…&source=bank&q=…` | les écritures |
| `#/immeuble/ecriture/<id>` | une écriture, sa répartition, ses pièces et ce qui s'y rattache |
| `#/immeuble/banque?ligne=<id>` | une ligne de relevé, marquée dans son compte |
| `#/immeuble/factures?facture=<id>` | une facture, ouverte |
| `#/immeuble/rapports?annee=2025` | les rapports d'une année |
| `#/immeuble/historique?periode=30` (`7`, `365`, `tout`), `?objet=<id>` | l'historique des modifications, ou celui d'une seule ligne |
| `#/immeuble/saisie` (`?de=`, `?corrige=`, `?copie=`, `?ligne=`) | saisir une écriture ; en modifier, corriger, copier une ; partager une ligne de relevé |
| `#/immeuble/piece/<id>?page=2` | une pièce, ouverte à sa page, et les lignes de relevé qu'elle porte ; `&plein=1` : la liseuse sur toute la fenêtre |
| `#/immeuble/baux?logement=<code>` | un logement et son bail (un clic dans le dessin de l'immeuble) |
| `#/immeuble/hypotheque` | l'hypothèque : soldes, taux, livres à côté des relevés du prêt |
| `#/immeuble/configuration?vue=logements` | la configuration (`logements`, `comptes`, `regles`, `exercices`, `cles`, `banques`, `pieces`) |
| `…&tri=montant&ordre=desc&f_montant=>100` | une colonne triée et filtrée (Journal, Banque : `src/lib/table.tsx`) |

Un clic ouvre le détail dans un nouvel onglet (`bookTabs`, gardés dans le navigateur de l'appareil) ; la barre latérale
change l'onglet actif. Le téléphone garde les écrans simples : un lien y va à sa page, une liste
remplace le menu, et un tableau large (`card flush scroll-x` autour d'un `table.dense`) glisse sous sa première colonne.

Ce qui vient de l'ergonomie de Brique : le menu en sections (Comptabilité, Fournisseurs, Gestion locative, Rapports),
le tableau de bord qui s'ouvre sur le dessin de l'immeuble, la recherche d'un compte en tapant (`AccountPicker`), les
colonnes triables et filtrables, le classement en lot des lignes de banque, et une Configuration qui réunit logements,
plan comptable, règles, exercices et comptes bancaires. L'hypothèque est un écran de la comptabilité, pas des travaux.

**Le dessin de l'immeuble** (`BuildingPlan`) : chaque logement a sa place, `plan_floor` (1 = rez-de-chaussée),
`plan_col` et `plan_span` (combien de colonnes il couvre), réglée dans Configuration › Logements. Sans place donnée,
l'app met deux logements par étage depuis le haut dans leur ordre, le dernier seul au rez-de-chaussée sur toute la
largeur (`planOf`) ; « Garder ces places » les enregistre pour les ajuster. Deux logements au même endroit sont signalés.

## Un plan comptable court

- **Un compte par question qu'on se pose** (combien d'assurances, de taxes…), pas un par fournisseur ni par chantier : le
  détail d'un chantier est dans Travaux, celui d'une réparation dans la facture. Pas de compte-titre (« DÉPENSES ») :
  l'app groupe par nature, et un titre finirait par recevoir une écriture.
- **La note dit à quoi le compte sert.** Elle s'affiche dans Configuration › Plan comptable, et ses mots le font trouver.
- **Un compte qui ne sert plus devient inactif** : il n'est plus proposé (`pickable` garde celui qu'une facture ou une
  règle porte déjà), et ses soldes restent dans les rapports, années fermées comprises.
- **Un compte utilisé ne se retire pas et ne change pas de code** (`private.v_ledger_account_kept`) : les règles, les
  fournisseurs, les factures et les travaux le nomment par son code, et cela suffit à le garder, même sans écriture ; `1210`, `2100`, `2210`, `2300`, `3220`, `4100`, `4150` et `5100` sont aussi
  nommés dans le code (`rent.ts`, `bills.ts`).

## Répartir entre les logements : les clés

Chaque ligne d'un compte réparti (revenus, dépenses, quelques comptes de bilan) dit comment elle se partage entre les
logements (`allocation` : logement, pourcentage, montant au cent). Quatre façons sont toujours offertes : tous les
logements à parts égales, les logements loués, un seul logement, ou à la main (pourcentages, ou montants pour une
écriture). Une **clé** (`allocation_keys`) en ajoute d'autres, nommées : ses parts se saisissent dans l'unité qui
convient (pi², radiateurs) et deviennent des pourcentages à quatre décimales qui font exactement 100
(`sharesFromWeights`). Règles de la base (`private.v_allocation_key`, mêmes mots que `checkKey`) : des logements de
l'immeuble, chacun une fois, des parts positives, 100 %, un nom unique.

Une règle de banque ou une facture garde la clé elle-même (`{ "key": id }`) : elle lit ses parts quand l'écriture se
prépare. Une écriture, elle, garde une **copie** des pourcentages et des montants, avec `key_id` pour dire d'où ils
viennent : modifier une clé change les écritures à venir, jamais celles qui sont passées. Une clé retirée laisse les
écritures intactes ; les règles et factures qui s'en servaient demandent une autre répartition.


## Les pièces

Un fichier (`documents`) est rangé dans le compartiment privé `books` de Supabase Storage, sous
`<immeuble>/<sha256>` : son nom est son contenu, donc un même fichier n'est gardé qu'une fois, et la base refuse deux
fiches vivantes pour le même contenu. Les règles d'accès sont celles des livres (adulte avec deux facteurs) ; on peut
lire et ajouter, jamais remplacer ni effacer un fichier : retirer une pièce, c'est `deleted_at` sur sa fiche. Une fiche
dit sa sorte (relevé, facture, TAL, bail, autre), ses dates (période d'un relevé), sa taille, son nombre de pages et ce
à quoi elle se rattache (`bill_id`, `tal_document_id`, `lease_id`). Une ligne de relevé dit sur quelle pièce et à quelle
page elle est imprimée (`bank_transactions.document_id`, `page`).

L'app dessine les pages elle-même (`src/components/DocumentReader.tsx`, le calcul dans `src/lib/pdf-layout.ts`) avec PDF.js
(`pdfjs-dist`, `src/lib/pdf.ts`). PDF.js n'est pas dans le paquet de l'app : `vite.config.ts` le copie à côté, dans
`pdfjs-<version>/`, sans son moteur de scripts ; il se charge à la première pièce ouverte et le service worker le garde.
Seules les pages proches de ce qu'on regarde sont dessinées.

Les pièces sont aussi dans le Google Drive de la famille. Une fiche garde l'identifiant du fichier et celui de son dossier
(`drive_file_id`, `drive_folder_id`), pas les adresses : `driveFileUrl`, `driveFolderUrl` et `driveId`
(`_shared/documents.ts`) font l'aller-retour. Une fois Drive relié, la fonction `drive` y copie chaque nouvelle pièce
(`_shared/drive.ts`), dans le dossier choisi pour sa sorte (`buildings.drive_folders`) :

| Sorte | Sous ce dossier | Nom du fichier |
|---|---|---|
| Relevé | l'année | `2026-06_État de compte.pdf` |
| Facture | l'année, puis le fournisseur | `2026-02-03_Fournisseur_Facture 12.pdf` |
| TAL | `Dossiers TAL <année>`, puis le logement | `2026-05-01_Titre.pdf` |
| Bail | le logement | `2026-07-01_Titre.pdf` |
| Autre | directement | `2026-07-01_Titre.pdf` |

Une pièce va d'abord là où sont déjà ses semblables (même fournisseur la même année, même dossier du TAL, même logement).
Un sous-dossier qui existe est repris, sans regarder majuscules ni accents ; un logement est reconnu au début du nom
(« A_Alex » pour le A). Un fichier au même contenu déjà classé sous ces dossiers est relié, pas renvoyé. Hestia ne modifie,
ne déplace et ne supprime rien de la famille dans Drive ; retirer une pièce dans Hestia la laisse dans Drive.

Le plan gratuit permet 1 Go et 50 Mo par fichier : des années de relevés et de papiers en prennent une petite part
(Configuration › Pièces dit la place prise). Une fiche peut exister avant son fichier (`uploaded_at` vide) : c'est le cas après la reprise, jusqu'à ce que
les fichiers soient choisis.
