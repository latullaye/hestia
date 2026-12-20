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
  disent pour chaque ligne la part de chaque logement : pourcentages qui font 100, montants au cent qui font la ligne
  (`allocate` : arrondi, puis les cents restants aux plus grands restes). Les autres comptes (encaisse, hypothèque,
  immobilisations, capitaux) ne se répartissent pas.
- **Déductible** n'est jamais stocké : c'est ce qui est réparti aux logements qui ne sont pas `owner_occupied`.
- **Exercices fermés.** Une écriture datée dans un exercice fermé ne se modifie plus, ne s'efface plus, et rien n'y
  entre. On corrige par une écriture dans un exercice ouvert (`reverses_id`). Rouvrir un exercice reste possible (journal).
- **Résultats dérivés.** Les revenus et dépenses ne sont jamais virés aux capitaux par une écriture : le bilan calcule
  les bénéfices non répartis (années précédentes) et le résultat de l'année en cours (`balanceSheet`), et dit s'il
  s'équilibre (`balanced`).
- Rien n'est supprimé pour de bon (`deleted_at`), tout est au journal avec son auteur.

## Étapes

| # | Étape | État |
|---|---|---|
| 0 | Sécurité : double authentification, jetons Claude par domaine | Fait |
| 1 | Fondations : immeubles, logements, plan comptable, écritures, exercices, rapports de base (`_shared/ledger.ts`) | Fait |
| 2 | Reprise des données de l'ancienne app (script local, rien dans le dépôt), contrôles au cent près, sauvegarde chiffrée | À venir |
| 3 | Banque : import des relevés (CSV, PDF) dans le navigateur, règles de catégorisation, grand livre | À venir |
| 4 | Gestion locative : locataires, baux, loyers, rapprochement des virements | À venir |
| 5 | Fournisseurs, factures (TPS/TVQ), travaux et DPA, hypothèque | À venir |
| 6 | Dossiers du TAL et leurs échéances (calendrier, notifications) | À venir |
| 7 | Rapports, analyse, archives téléchargeables, outils de Claude | À venir |
| 8 | Écarts des années passées, fermeture des exercices | À venir |
