# Fonctionnalités et règles

Ce que fait chaque partie, et les règles qui ne se voient pas à l'écran. À tenir à jour avec le code.

## Personnes

- **Adultes** : un compte chacun. Tout ce qu'ils font porte leur nom.
- **Enfants** : pas de compte. Un enfant marqué « toujours accompagné » (`needs_caregiver`) ne peut être concerné par un
  événement sans qu'un adulte l'accompagne. Le jour où il grandit, on décoche (Réglages › La famille).
- **Kiosque** : un compte « appareil ». En haut de l'écran, on touche son avatar pour dire « c'est moi » (oublié après
  2 minutes) ; sinon l'action est notée au nom du kiosque.
- **Double authentification** (Réglages › Sécurité, adultes) : une application d'authentification (code à six chiffres).
  Une fois activée, le mot de passe seul n'ouvre plus rien : l'app demande le code après le mot de passe, et la base
  traite une session sans le code comme un inconnu (`private.mfa_ok`), y compris par l'interphone. Les autres appareils
  déjà connectés demandent le code dans l'heure. La comptabilité de l'immeuble l'exige (`private.is_adult_2fa`).
  Pour l'activer sur le téléphone même : « Ouvrir dans l'application » (lien `otpauth://`, l'application ajoute le compte
  seule) ou « Copier la clé », à coller dans l'application (la clé s'affiche aussi par groupes de quatre, sélectionnable
  d'un toucher).
- **Journal des accès** (Réglages › Sécurité, Plus, ou `#/acces` ; adultes) : qui a consulté quoi, quand et depuis quel
  appareil, pour repérer un comportement étrange. On y voit les **connexions** (appareil, adresse IP, puis le code de la
  double authentification), les **écrans sensibles** ouverts (Risques, Cadeaux, Mes trajets, le journal des accès
  lui-même, l'Immeuble ; une ligne par quart d'heure et par écran), chaque **sauvegarde** téléchargée, chaque **outil de Claude** utilisé par le
  connecteur ou l'interphone (avec le nom de l'adresse du connecteur), les adresses de connecteur **refusées**, et la
  **sécurité** (double authentification activée ou désactivée, adresse de connecteur créée ou révoquée). Sont marqués :
  un nouvel appareil pour la personne, une connexion entre minuit et 5 h, un refus, la double authentification
  désactivée, une sauvegarde ; le filtre « À vérifier » ne garde qu'eux. 30 jours, 90 sur demande. Tout est écrit par le serveur
  (`private.access_log`) : déclencheurs sur les tables de Supabase Auth, `runTool`, `public.log_access` (l'app nomme
  l'écran, le serveur note qui, quand et l'appareil). Les mots de passe erronés ne sont pas notés (Supabase ne les garde
  pas en base). Texte : `src/lib/access.ts`, testé dans `tests/access.test.ts`.
- **Sauvegarde chiffrée** (Réglages › Sécurité, adultes) : le plan gratuit de Supabase ne garde aucune sauvegarde ; celle-ci
  est celle de la famille. Toutes les tables que l'adulte peut lire (la comptabilité seulement avec la double
  authentification), relues sur le serveur, compressées puis chiffrées (AES-GCM 256, clé tirée de la phrase de passe par
  PBKDF2-SHA256, 600 000 tours) et téléchargées dans un fichier `.hestia`. Sans la phrase de passe, illisible. Pour
  l'ouvrir sur un ordinateur : `node scripts/backup-open.mjs <fichier> <sortie.json>` (Node 18+, rien à installer). La
  carte dit la date de la dernière sauvegarde depuis l'appareil et en demande une nouvelle après un mois. Pas dedans : ce
  que le serveur garde pour lui (adresses de Claude, journal des accès, comptes) ; le schéma est dans le dépôt.
  Si une table ne se lit pas (réseau coupé), aucun fichier n'est fait et l'app le dit : jamais de sauvegarde incomplète.
  `_shared/backup.ts`, `src/lib/backup.ts`, testés dans `tests/backup.test.ts`.

## Calendrier

- La bande de semaine en haut de l'agenda se **balaie** : vers la gauche, la semaine suivante ; vers la droite, la
  précédente. Elle suit le doigt et se pose toujours sur une semaine entière (les flèches font le même mouvement).

- Agenda de la famille, miroir de Google Agenda « Family » dans les deux sens ([ARCHITECTURE.md](ARCHITECTURE.md)).
- **Pour qui** : personne de sélectionné = toute la famille. Dans Google, le titre devient `Prénom : titre` (adultes) ou
  `titre (Prénom)` (enfant) ; à la lecture, ces formes sont reconnues, de même qu'un prénom ou un surnom dans le titre.
- **Accompagné par** : obligatoire à la création dans Hestia si un enfant « toujours accompagné » est concerné. Un
  événement venu de Google sans accompagnateur est signalé (« avec qui ? ») sur le kiosque et dans l'agenda.
- **Approbation** : à la création, si un adulte est seul concerné et qu'il y a un enfant à garder, l'accord de l'autre
  adulte est proposé (décochable). L'événement est « en attente » : `⏳` dans Hestia et dans le titre Google. L'autre reçoit
  une notification avec *Approuver* / *Refuser* (boutons sur Android et ordinateur ; sur iPhone, la notification ouvre
  l'événement) et peut commenter. La réponse revient en notification. Refusé : l'événement sort de Google et reste barré
  dans Hestia.
- **Santé** : un titre ou un lieu qui parle de soins (clinique, vaccin, Dr…) marque l'événement « Santé » (trait rouge).
- **Événements récurrents** créés dans Google : chaque occurrence est visible ; on peut y régler qui et l'accompagnateur
  (gardés dans Hestia), le titre et l'horaire se changent dans Google.
- Rappels : résumé du matin, et une notification avant chaque événement (60 minutes par défaut ; Réglages).

## Repas

- Deux repas par jour : **dîner** (le midi) et **souper** (le soir). Le souper est en général commun ; le dîner peut
  être par personne (« Pour qui »). Dans la base, ce sont les créneaux `lunch` et `dinner`.
- **Plusieurs plats par repas** : une entrée, un plat principal, un dessert, ou un plat par personne. La feuille du repas
  liste ce qui est prévu ; *Ajouter un plat* ou *Autre plat* en ajoute un.
- **Chercher en écrivant** : dès la première lettre, les plats de **Nos plats** qui correspondent s'affichent ; un toucher
  choisit le plat. On peut aussi continuer d'écrire et garder le texte tel quel (plat du jour, nom du resto), et cocher
  *L'ajouter à nos plats* pour le retrouver ensuite.
- **Restes** : ce type propose ce qui a été cuisiné à la maison dans les 7 jours avant le repas, ou une saisie libre.
- **Déplacer un plat** : on le glisse vers un autre repas, dans l'écran *Repas* comme sur le kiosque. À la souris, le
  glissement part tout de suite ; au doigt, il faut garder le plat appuyé un instant (un simple balayage fait défiler la
  page ; sur le kiosque, le plat part dès qu'on bouge). Le code est dans `src/lib/mealDrag.tsx`.
- **Nos plats** : nom, ingrédients, recette, tags, favori, **service** (entrée, plat principal, accompagnement, dessert,
  déjeuner, boisson ; plusieurs possibles), **source** (une personne, un livre) et lien. La liste se filtre par service
  et se cherche par nom, tag, source ou ingrédient.
- Type, avec son icône devant le plat : maison (une casserole qui fume), restes (une boîte à lunch), resto, à emporter. **Qui cuisine** : un adulte ou les deux ; on peut le décider avant de choisir le plat.
- Les repas ne vont jamais dans Google Agenda.
- Les enfants qui ne mangent pas encore à table n'apparaissent pas (seuls les adultes sont proposés dans « Pour qui »).

## Les gestes des listes

Au doigt, une case se coche par accident : tâches, courses, films, cadeaux et notes de séjour se **glissent**
(`src/components/SwipeRow.tsx`).

- **À droite : c'est réglé** (fait, au panier, vu, acheté, réglé), tout de suite. **À gauche : pas maintenant** ; ça ouvre
  un choix et n'agit jamais seul. Là où reporter n'a pas de sens (films, cadeaux, notes), la ligne résiste.
- **Toucher** ouvre la fiche, avec la même action en bouton : rien n'est réservé au geste.
- Le geste compte à partir de 35 % de la largeur (couleur pleine, petite vibration sur Android), ou d'un coup vif. Revenir
  en arrière l'annule. Les 24 px des bords restent au geste « retour » du téléphone.
- **Annuler** reste affiché 6 secondes et ne remet que ce que le geste a changé (`src/lib/undo.ts`).
- **Se faire comprendre** : une phrase en haut de la liste et une astuce dans la fiche, jusqu'au premier geste réussi sur cet
  écran ; les trois premières fois, la première ligne glisse un peu et revient (jamais si l'appareil réduit les animations).
- **Sur ordinateur**, la case reste, et « Plus tard » apparaît au survol. Un lecteur d'écran trouve les mêmes boutons au
  téléphone. Sur le kiosque, on touche toujours, avec « Annuler » en plus.

## Courses

- Une liste par magasin ; chaque liste a ses **rayons**, ordonnés comme on parcourt le magasin (Organiser la liste).
- Icône de la liste au choix, dont trois marques de magasin au trait, de la couleur de l'app : l'étincelle (Walmart),
  le C (Costco), le « a » sur sa flèche-sourire (Amazon). Dessins : `src/components/icons.tsx`.
- Un article reste dans sa liste pour toujours : il est « à acheter » ou non. Ajouter un article connu le remet à acheter,
  dans son rayon ; un nouvel article va dans « Autre » (toucher sa ligne pour le ranger).
- **À acheter** (au magasin) : ce qui est à acheter, par rayon. Glisser à droite met l'article **au panier** : il est acheté
  (journal : qui, quand). Glisser à gauche (**Pas ici**) le met sur une autre liste, ou dit « pas besoin cette fois »,
  sans noter d'achat.
- **Dans le panier** : ce qui est dans le chariot, le même sur tous les téléphones (`shopping_items.cart_at`). Il se vide
  3 heures après le **dernier** article ajouté (`src/lib/cart.ts`), ou d'un bouton à la fin des courses.
- **Tous les articles** (à la maison) : on fait le tour des armoires ; glisser à droite met l'article « À acheter », une
  deuxième fois l'enlève. La ligne reste à sa place, avec une étiquette.
- **Lien** (facultatif, Organiser la liste) : l'adresse de la liste chez le magasin (une liste Amazon…). Un bouton en
  haut de la liste l'ouvre. Claude peut le poser aussi (`courses_liste_enregistrer`, « lien »).
- Journal › Courses : les articles les plus achetés ; par Claude : la fréquence d'achat d'un article.

## Tâches ménagères

- **Tâches régulières** : titre, icône (à choisir parmi des pictogrammes au trait, jamais d'emoji), qui (une personne, plusieurs, « qui veut »), à tour de rôle ou non, rythme,
  moment de la journée, active ou en pause. L'éditeur montre la phrase (« le samedi (sinon le lendemain) ») et les
  prochaines dates. Rythmes : tous les (N) jours ; jours de la semaine (toutes les N semaines) ; jours du mois ; nième
  jour de semaine du mois ; dans le courant d'un mois de l'année ; une date par an. « Reporter de N jours » garde la
  tâche ouverte si elle n'est pas faite.
- **À faire** : aujourd'hui (ce qui est dû, ce qui est encore ouvert des jours d'avant, ce qui a été fait aujourd'hui),
  puis les 7 jours suivants. Une tâche non faite après son dernier jour disparaît (elle n'est pas marquée faite).
- **Tâches ponctuelles** : pour soi ou données à quelqu'un (notification) ; elles restent jusqu'à ce qu'elles soient faites.
- **Plus tard** (glisser à gauche) : demain, samedi, lundi, dans une semaine ou une date. Une tâche régulière se reporte
  seulement avant sa prochaine fois (`chore_occurrences.postponed_to`), ou se passe pour cette fois ; une tâche de tous les
  jours ne peut donc qu'être passée. Reportée, elle reste affichée au moins le jour choisi.
- Marquer une tâche faite note qui l'a fait. Rappel du soir (20 h par défaut) à qui il reste des tâches.

## Anniversaires

- Tableau de l'année, mois par mois ; les 30 prochains jours en tête, avec l'âge quand l'année est connue et les idées de
  cadeaux. Les dates « en mémoire » sont à part et ne sont pas annoncées comme des fêtes.
- Sur le kiosque : le jour même en haut de la colonne ; « Bientôt » pour les 3 semaines à venir.

## Je rentre

Plus › **Je rentre**, ou un appui long sur l'icône de Hestia sur Android (raccourci du manifeste, `vite.config.ts`).
Écrans : `src/pages/Leaving.tsx` (celui qui rentre), `src/pages/Trip.tsx` (les autres).

- **Une heure ronde** : l'heure d'arrivée est toujours sur 5 minutes (17 h 30, jamais 17 h 33). Proposée à partir du
  *trajet habituel* (25 min par défaut, réglable sur l'écran et retenu sur l'appareil), arrondie aux 5 minutes du dessus,
  avec « dans 29 min » à côté ; `−5`, `+5`, `+15` la déplacent de 5 en 5. « Je pars » (du bureau…), les personnes à
  prévenir et le choix de partager sa position sont retenus sur l'appareil.
- **Un mot** pour les autres, au départ ou en route (« Je passe chercher les pizzas ») : il part avec la nouvelle.
- **Une seule notification par série d'ajustements** : la nouvelle part 45 secondes après le dernier changement, et
  compare avec ce que les autres savaient déjà : « Alex rentre · arrivée vers 17 h 30 », « Alex arrivera un peu plus
  tard · Nouvelle heure : 17 h 45 (au lieu de 17 h 30) », « Alex a laissé un mot ». Revenir à l'heure déjà annoncée
  n'envoie rien. Toucher la notification ouvre le trajet.
- **Où il est, en direct** : pendant le trajet, ceux qu'on prévient (et le kiosque, en touchant la pastille du haut)
  voient une carte : sa position, le chemin à vélo jusqu'à la maison, la distance qui reste et le temps à vélo, depuis
  quand la position date (grisée au-delà de 3 minutes). Le chemin vient du serveur d'itinéraires OpenStreetMap (FOSSGIS,
  profil vélo) ; le fond de carte est celui d'OpenStreetMap, passé en gris et teinté de la couleur d'accent (sans clé).
  Sans réseau vers eux : une ligne droite en pointillés.
- **D'où vient la position** :
  - de Hestia, tant qu'elle est ouverte (n'importe quel écran ; l'écran reste allumé, sauf si OwnTracks a déjà envoyé
    une position : il prend le relais) : un point toutes les 20 secondes au plus, ou après 60 m
    (`src/components/TripSharer.tsx`) ;
  - d'**OwnTracks**, une app gratuite qui envoie la position même téléphone verrouillé : chacun crée son adresse secrète
    dans **Réglages › Position en arrière-plan** et la colle une fois dans OwnTracks ([SETUP.md](SETUP.md)). Hors d'un
    trajet, ce qu'envoie OwnTracks est ignoré.
    L'app ne compte sur OwnTracks que s'il a envoyé une position dans les 48 dernières heures. Au-delà, l'écran du trajet
    dit depuis quand il n'envoie plus rien et garde l'écran allumé, et Réglages explique quoi vérifier dans Android.
- **Partager ma position** : un interrupteur du trajet (`arrivals.share_location`). Coupé, le point déjà gardé est
  effacé et plus rien n'est gardé, ni depuis Hestia ni depuis OwnTracks ; les autres lisent « ne partage pas sa
  position ». L'arrivée près de la maison termine quand même le trajet (le point est lu, pas gardé).
- **Vie privée** : seul le dernier point est gardé, et seulement pendant le trajet. Il est effacé à l'arrivée, à
  l'annulation, et une heure après l'heure annoncée.
- **La maison sur la carte** : **Réglages › La maison › Je suis à la maison : la placer ici** (une fois). Elle sert au
  chemin et à l'arrivée : à moins de 150 m de la maison (passé les 2 premières minutes), le trajet se termine tout seul.
- En route : changer l'heure, ajouter un mot, couper le partage, « Je pars maintenant » (si on a prévenu avant de
  partir), « Je suis à la maison », ou annuler.
- **Mes trajets** (Plus › Mes trajets, `src/pages/Trips.tsx`) : l'évolution des trajets, sur 30 jours, 3 mois ou tout.
  Pour chaque trajet, quatre heures : quand on a prévenu, quand on est vraiment parti, l'heure annoncée d'abord (et la
  dernière si elle a changé), quand on est arrivé. En haut, le trajet habituel (médianes : prévenu, parti, annoncé,
  arrivé, durée, écart avec l'heure annoncée) ; puis un graphique, une colonne par trajet (gris : ce qui était dit ;
  bleu-vert : ce qui s'est passé, relié par le trajet), qu'on touche pour lire le détail ; puis la liste. Les autres
  adultes ont aussi leurs trajets (onglets). Claude lit les mêmes chiffres (outil `trajets`, avec les médianes par
  mois).
  - Le **départ réel** vient de la position : le premier point à 200 m de plus près de la maison qu'au début du trajet
    (seule cette distance est gardée, effacée avec le point) ; sinon du bouton « Je pars maintenant ». Partage coupé :
    seul le bouton compte.
  - L'**arrivée réelle** est l'heure du point près de la maison, ou du bouton « Je suis à la maison ».
    Sans position, un trajet encore ouvert 20 minutes après l'heure annoncée envoie à la personne une notification « Bien
    arrivé ? ». Elle a deux boutons, « Arrivé vers 17 h 50 » (l'heure écrite sur le bouton, même si elle a changé depuis) et « À l'instant », qui terminent le trajet
    sans ouvrir l'app (`functions/notify`, `_shared/notify-actions.ts`).
  - « **Corriger** » : à côté de chacun de ses trajets, on peut donner à la main l'heure de départ et l'heure d'arrivée
    quand la position les a manquées.
- Chez les autres, l'écran d'accueil montre « Alex arrive vers 17 h 30 », les minutes qui restent et le mot ; le
  kiosque aussi, en haut. Un compte à rebours dans la notification elle-même n'est pas possible pour une app web.

## Absences : séjours et vacances

Agenda › bouton valise. Fiche : `StaySheet` (`src/components/Away.tsx`).

- **À confirmer** : une absence peut être seulement envisagée ; elle s'affiche en pointillés, « À confirmer », et se
  confirme d'un bouton dans sa fiche. Tant qu'elle n'est pas confirmée, elle ne change ni les tâches ni les repas.
- **Pour quoi** : une note libre (un anniversaire, une fête) qui s'affiche dans l'agenda à côté du lieu.
- Les autres adultes reçoivent une **notification** quand on propose ou ajoute une absence, la confirme, change ses dates
  ou l'annule (`private.stay_notify`).
- **Séjour** (dans la famille, chez des amis ; les lieux déjà utilisés se choisissent d'un toucher) ou **Vacances**
  (destination libre), du… au…, qui part (toute la famille par défaut), comment (voiture, bus, train, avion) et, en
  voiture, s'il faut réserver une **Communauto** et si c'est fait.
- Mis en évidence : une ligne en tête de chaque jour de l'agenda, un trait sous les jours de la bande de semaine, un
  bandeau sur l'écran d'accueil à partir de 7 jours avant (en ambre si la Communauto reste à réserver), les colonnes
  teintées sur le kiosque.
- **Google Agenda** : chaque absence y apparaît aussi, en journée entière dans « Family » (« À Chelsea · la note », avec
  « (à confirmer) » tant qu'elle ne l'est pas, et le moyen de transport en description). La déplacer dans Google déplace
  l'absence ; la supprimer dans Google l'annule. Le titre, lui, vient toujours de Hestia. Dans Hestia, seule l'absence
  s'affiche (l'événement qui la porte, `events.stay_id`, est caché).
- Une fois confirmée, les **tâches** de ceux qui partent sont passées pendant ces jours (par le serveur : `private.chore_away`), et
  reviennent si le séjour change ou est annulé.
- Quand toute la famille part, il n'y a **pas de repas à prévoir** : la semaine des repas et le kiosque l'indiquent à la
  place du dîner et du souper.

## Carnets de séjour : notes et inventaire

Un lieu où la famille retourne a un **carnet**. Écran : `src/pages/Places.tsx` (Plus › Carnets de séjour, la fiche du séjour,
la carte de l'accueil), règles : `_shared/notebook.ts`, rappels : `_shared/notebook-reminders.ts`.

- **Ouvrir un carnet** : dans la fiche d'un séjour déjà enregistré, « Ouvrir un carnet pour ce lieu ». Tous les séjours du même nom s'y
  rattachent seuls (« Lac-Rond », « à Lac-Rond »). « Ne plus suivre ce lieu », en bas du carnet, l'arrête.
- **Notes** : écrites ou dictées, sur place, au retour ou de n'importe où (Claude aussi). Une note reste jusqu'à ce qu'on la
  coche : pas réglée, elle revient au départ suivant. Pendant un séjour, l'écran sépare celles écrites avant (*Pour ce
  séjour*) de celles écrites depuis l'arrivée (*Pour la prochaine fois*).
- **Inventaire** : ce qui est gardé là-bas, article par article : *Il y en a*, *Presque fini* ou *Plus rien*, avec une quantité si
  elle compte, et une précision. Ce qui est presque fini ou épuisé forme la liste **À apporter**.
- **Le dicter** : on parle en faisant le tour de la maison (l'écoute continue après un silence, jusqu'à « Arrêter »), on
  corrige le texte au besoin, puis « Enregistrer » : Claude le range par article (fonction `intercom`, outil
  `carnet_inventaire`). Il faut du réseau ; sans réseau, on coche à la main et tout part plus tard.
- **Le jour du départ** : chaque séjour confirmé a une tâche « Inventaire avant de partir », le dernier jour, pour les adultes
  qui y sont (`private.stay_inventory`). La toucher ouvre l'inventaire ; « Inventaire terminé » la coche. L'inventaire peut
  se faire dès l'avant-veille, et encore le lendemain, de mémoire. Le séjour déplacé déplace la tâche ; prolongé de plus de
  deux jours après l'inventaire, il la rouvre. Une notification le rappelle le matin du départ, si ce n'est pas déjà fait.
- **Avant d'y retourner** : les notes et l'inventaire arrivent en notification **une semaine avant, la veille et le jour
  même**, à l'heure du résumé du matin, à ceux qui partent. Un séjour décidé à moins d'une semaine est rappelé le premier matin qui
  suit ; un séjour à confirmer aussi, en le disant. Un carnet vide n'envoie rien. Le sujet se coupe dans Réglages › Mes
  notifications (« Carnets de séjour »).

## Cadeaux

Plus › **Cadeaux** (adultes seulement ; le kiosque ne les voit pas). Écran : `src/pages/Gifts.tsx`, règles : `src/lib/gifts.ts`.

- **Mes envies**, en tête de l'écran : ce qui me ferait plaisir (Noël, anniversaire ou n'importe quand), avec précision et
  lien. Les autres les voient ; ce qu'ils en font me reste caché.
- **Personnes** : celles à qui la famille offre des cadeaux, avec, pour chacune, *son anniversaire*, *Noël* ou les deux.
  La date d'anniversaire vient de la liste des anniversaires ; « Utilise Hestia » relie la personne à un membre.
- **Dans les 2 prochains mois** : chaque anniversaire et Noël qui approchent, avec, par personne, les cadeaux prévus (à
  cocher une fois achetés), ses idées en attente (un toucher les prévoit pour l'occasion) et une ligne pour en ajouter.
  « Rien de prévu » en ambre quand il reste à trouver. À Noël, deux groupes par personne : le **gros cadeau** (sous le
  sapin) et le **bas de Noël** (petites attentions).
- Une fiche par personne : ses idées, ce qui a été prévu et offert les années passées ; une fiche par cadeau : précision,
  lien, occasion.
- **Juste passés** : Noël et chaque anniversaire restent affichés **30 jours après leur date** (`KEEP_DAYS`), sous les
  prochaines occasions, pour cocher un achat ou remettre un cadeau en idée. Ensuite, tout reste dans la fiche de la personne.
- **Les liens** : un lien collé avec le nom (« Lampe https://… »), dans l'app ou par Claude, va dans le champ « Lien » et
  le nom reste propre (`_shared/gift-link.ts`) ; la ponctuation qui suit l'adresse n'en fait pas partie, sauf une parenthèse
  ouverte dans l'adresse (« …/Dune_(film) »). Une icône à côté de chaque idée, envie ou cadeau prévu ouvre la page, sans
  prévoir le cadeau ; la fiche a un bouton « Ouvrir le lien », même pour l'envie de quelqu'un d'autre.
- **Remettre en idée** (fiche d'un cadeau prévu) : on ne l'offre pas cette fois, mais on le garde. Il perd sa date et
  son « acheté », et revient parmi les idées de la personne. Si c'était la copie cachée d'une envie, la copie s'en va :
  l'envie, restée intacte, redevient l'idée.
- **L'âge** : quand l'année de naissance est connue (Anniversaires), l'anniversaire dit l'âge que la personne va avoir
  (« Anniversaire de Noah · 5 ans », et dans la liste des personnes). Claude le dit aussi.
- **Confidentialité** : ce qu'on prévoit pour une personne qui utilise Hestia lui est **caché** (le serveur le filtre :
  `private.gift_visible`). Ce qu'elle écrit pour elle-même est une **envie**, que les autres voient ; quand l'un d'eux la
  prévoit ou l'achète, Hestia en fait une copie cachée, et l'envie reste intacte chez elle. Les cadeaux ne passent pas
  par le journal, que toute la famille lit.
- **Avec Claude** (MCP et interphone, adultes, jamais au kiosque) : `cadeaux`, `cadeau_ajouter`, `cadeau_modifier`,
  `cadeau_personne_enregistrer` (« qu'est-ce qu'il reste à acheter pour Noël ? », « note une idée de cadeau pour Mamie :
  un livre de recettes », « le pull pour Sam est acheté »). Mêmes règles que l'écran : la surprise est gardée (rien
  n'est lu, ni compté, à la personne pour qui c'est), un souhait se reprend par une copie cachée. La vue d'ensemble
  (`hestia_aujourdhui`) dit, à trois semaines d'une occasion, combien de cadeaux restent à acheter.

## Films et séries

Plus › **Films et séries** (toute la famille et le kiosque). Écran : `src/pages/Films.tsx`, règles : `_shared/watch.ts`,
fiches : `_shared/tmdb.ts`, serveur : la fonction `watch`.

- **Le titre affiché est le titre original** (le titre québécois ou français juste en dessous), sauf s'il s'écrit dans un
  autre alphabet (japonais, coréen…) : alors le titre français (`titles`, `_shared/watch.ts`). Claude fait pareil.
- **Ajouter** : on cherche un titre (français ou original) ; la recherche passe par TMDB, la grande base de films et de
  séries. Un toucher l'ajoute, avec « Idée de » (qui l'a proposé). Pas trouvé ? On l'ajoute « sans fiche » (film ou série).
- **Les fiches** se remplissent seules, par le serveur : titre et résumé en français, année, durée, genres, réalisation et
  distribution, note TMDB, saisons d'une série. Affiches servies par TMDB.
- **Où le voir** : Netflix ou Crave (au Canada, données de JustWatch par TMDB), sinon **À télécharger**. La disponibilité est
  revérifiée chaque matin (`hestia-watch`, vers 4 h 30) : un film qui arrive sur Crave passe tout seul dans « Prêt ».
  La fiche dit aussi où le louer ou l'acheter.
- **À voir** est classé : *En cours* (séries commencées), *Prêt à regarder* (sur Netflix ou Crave, ou déjà téléchargé),
  *À télécharger* (ni sur Netflix ni sur Crave au Canada), *Disponibilité à vérifier* (pas encore vérifié, ou ajouté sans
  fiche), *À venir* (une série qui attend sa prochaine saison). **Vus** : les vus (avec la date)
  et les abandonnés.
- **Téléchargé** : une case sur la fiche d'un film à télécharger ; pour une série, par saison.
- **Vu** : glisser le titre à droite (pour une série : la prochaine saison) ; « Noter » ouvre alors Letterboxd.
- **Séries, par saison** : on glisse à droite les saisons vues, ou on les touche ; la série passe *En cours*, puis *Vu* quand toutes les saisons sorties
  le sont. Une nouvelle saison qui sort la remet *En cours* (vérification du matin).
- **Une saison pas encore sortie** (annoncée par TMDB) se marque **à voir** : la série, même vue, attend dans *À venir* avec
  la date de sortie, puis passe *En cours* le matin où la saison sort. Une série dont aucune saison n'est sortie y est aussi.
- **Vu** : à deux, une seule fois (`watched_on`). Sur le téléphone, marquer un film vu **ouvre sa page Letterboxd** pour le
  noter (Letterboxd n'a pas d'API d'écriture : c'est la page du film, par son numéro TMDB). Pas au kiosque.
- **Nouvel épisode** : pour une série suivie (*À voir*, *En cours*, ou vue avec une saison à venir marquée à voir), quand
  TMDB annonce un épisode de plus à la vérification du matin, toute la famille qui a un compte reçoit une notification
  (« Nouvel épisode : The Pitt · Saison 2, épisode 5 : … · Sur Crave » ; une saison sortie d'un coup : « épisodes 1 à 10 »).
  Elle arrive vers 7 h (fin des heures calmes). Chacun peut la couper (Réglages › Mes notifications).
- **Letterboxd** : chaque adulte peut relier son compte (son nom d'utilisateur, au bas de l'écran ; profil public).
  Letterboxd n'a pas d'API ouverte : le serveur lit le **journal** du profil (flux RSS) et sa **liste à voir** (pages
  publiques), toutes les deux heures (`hestia-letterboxd`) et à l'ouverture de l'écran (au plus tous les quarts d'heure),
  ou par « Synchroniser ». Un film noté sur Letterboxd et présent dans la liste passe *Vu* (au jour noté) ; un film de la
  liste à voir de Letterboxd arrive comme idée de cette personne. Seul ce qui est nouveau compte : un film remis à voir
  ici ne repasse pas vu, un film retiré ici ne revient pas. Au journal : « depuis Letterboxd ». Dans l'autre sens, rien ne
  s'écrit sur Letterboxd (le bouton « Vu » ouvre la page du film). Si Letterboxd refuse la lecture, l'erreur s'affiche
  et la suivante reprend du même jour ; un autre nom de compte repart du début de son journal.
- « Abandonner », « Reprendre », « Retirer » (gardé au journal). Une note libre par titre.
- **Avec Claude** (MCP et interphone) : `films`, `film_ajouter`, `film_modifier` (« qu'est-ce qu'on peut regarder ce soir
  sur Crave ? », « ajoute la série Quart de nuit, idée de Sam », « on a vu la saison 2 », « le film est téléchargé », « la
  saison 3 est à voir quand elle sortira »). Un
  film marqué vu par Claude donne le lien Letterboxd.
- Crédit demandé par TMDB, au bas de l'écran. Clé : `TMDB_API_KEY` ([SETUP.md](SETUP.md)) ; sans elle, l'ajout sans fiche
  marche encore.

## Risques de la famille (adultes)

Le suivi des risques qui pèsent sur la famille sur 5 ans, avec la méthode, les données et la confidentialité décrites
dans [RISKS.md](RISKS.md). Rien n'en paraît au kiosque ni dans les notifications.
- **Claude** (outils `risques`, `risques_dollars`, `risque_detail`, `risque_ajouter`, `risque_modifier`, `mesures`,
  `mesure_ajouter`, `mesure_modifier`, `mesure_statut`, `lien_risques_enregistrer`, `risques_revue`, `risques_roue`,
  `taxonomie_modifier`, `trousse`, `trousse_modifier`, `trousse_vers_courses`).
  - On demande par exemple : « quels sont nos risques les plus lourds ? », « passe les testaments en cours », « qu'est-ce
    qui manque à la trousse ? ».
  - Seulement pour un adulte, par son connecteur Claude. Pas à l'interphone (ni téléphone ni kiosque), trousse comprise : ces
    16 outils alourdissaient chaque demande d'un quart.
  - Le résumé du jour (`hestia_aujourdhui`) dit à un adulte combien de mesures sont en retard, sans détail.
- **Rappels discrets.** Une mesure à faire 7 jours avant son échéance, puis le jour même. La revue trimestrielle, le
  premier dimanche de chaque trimestre.
- **Les écrans**, dans Plus › **Risques** (adultes seulement ; une adresse par écran, `#/risques/…`).
  - **En haut de chaque écran** : la vue (Brut, Actuel, Cible), l'interrupteur « Ajuster pour les corrélations » et les
    familles. Gardés sur le téléphone. Au clavier : 1, 2, 3, A, et les flèches d'une fiche à l'autre.
  - **Vue d'ensemble** : d'abord **en dollars** sur 5 ans, pour la vue choisie : perte attendue (et par an), VaR 95,
    CVaR 95, probabilité de perdre plus que le seuil (100 k$ par défaut), et le chemin Brut → Actuel → Cible. L'interrupteur « Sans corrélation »
    montre la prime de corrélation. « Hypothèses » ouvre le modèle (probabilités, fourchettes, liens, tirages).
    « Comprendre les chiffres » (aussi sur la roue, le plan et chaque fiche) explique chaque mot (perte attendue, VaR 95,
    CVaR 95, part de la CVaR, gain d'une mesure, seuil, courbe, corrélation, Brut/Actuel/Cible, points ou dollars,
    montant si ça arrive, probabilité propre, condition et coût prévu) avec un exemple aux montants ronds et une phrase « Chez vous » tirée des chiffres du moment. La
    **courbe de dépassement** (une courbe par vue, échelle logarithmique, repères à 50 k$, 100 k$, 250 k$, 500 k$ ; au
    survol, les trois probabilités) et son tableau. **Qui pèse dans les coups durs** : les 8 plus fortes parts de la
    CVaR 95. Puis les expositions en points, le nombre de risques par zone, les mesures en place, les 5 risques les plus
    lourds, les mesures en retard ou à échéance dans 30 jours, et la **VaR 95 au fil des revues** (vue actuelle, jusqu'à
    aujourd'hui ; une revue faite avant les montants est recalculée sur son instantané avec les hypothèses du jour, point creux ; deux
    points calculés avec des hypothèses différentes ne sont pas reliés, un trait pointillé « recalibré » les sépare). Les montants se
    calculent dans un Web Worker (100 000 tirages) ; méthode dans [RISKS.md](RISKS.md), « En dollars ».
  - **Matrice** 5 × 5 : un jeton numéroté par risque, le score toujours écrit. Un anneau marque un risque déplacé par
    rapport au brut, ou par l'ajustement ; un petit losange, une condition (elle aggrave d'autres risques, sans dollars à
    elle ; aussi sur la roue). Sur ordinateur, la fiche s'ouvre à côté, avec la trajectoire Brut → Actuel →
    Cible.
  - **Roue** : les familles, leurs sous-catégories, puis un secteur par risque, coloré selon sa zone, et au centre, au
    choix, l'exposition en points, la CVaR 95 ou la perte attendue de la sélection. **Taille** : chaque risque la même
    largeur, ou une largeur selon ses points, sa part de la CVaR 95 ou sa perte attendue ; sous-catégories et familles
    prennent la somme de leurs risques, ce qui montre d'un coup d'œil ce qui pèse le plus (un risque presque nul garde
    un mince secteur pour rester cliquable). La liste des familles, triée par ce poids, en donne le montant et la part.
    Toucher une famille ou une sous-catégorie la sélectionne, toucher un risque ouvre sa fiche. Sur ordinateur, on
    peut l'exporter en PNG.
  - **Fiche** (`?r=16`) : les scores de Brut à Cible, avec les raisons de l'ajustement.
    - **En dollars**, pour la vue choisie : probabilité sur 5 ans, fourchette de perte, perte attendue du risque, sa part
      de la CVaR 95. « Montant et probabilité propres » : une fourchette propre au risque (bas et haut), « laisse vide
      pour utiliser l'échelle d'impact », et une probabilité sur 5 ans en %, « laisse vide pour la cote P ». Ce qui est
      donné se lit sans déplier, à côté du titre, après un point bleu-vert (« 50 k$ à 400 k$ · 8 % sur 5 ans » ; sinon
      « selon les cotes »), et « propre au risque » s'écrit sous le chiffre concerné. Pour une
      condition : « Condition : n'entre pas dans les dollars ; aggrave R… » ; pour un coût prévu : « Coût prévu :
      budgété, n'entre pas dans les dollars ».
    - Juste dessous, les **mesures** : pour chacune, son statut, ses responsables, son échéance (en retard en ambre),
      les autres risques qu'elle protège et son effet sur ce risque (P et I à 0, −1 ou −2), tout modifiable sur place.
      « Suivi » ouvre la mesure entière (responsables, échéance, réserve, coût, note). « Retirer » l'enlève de ce risque
      sans l'effacer du plan, après confirmation (un toucher à côté de « Suivi » en avait retiré sans qu'on le voie). « Ajouter une mesure » prend une mesure du plan ou en crée une, avec son effet.
    - Puis la **cotation brute** : deux curseurs de 1 à 5. En glissant, la valeur s'écrit avec son nom et son repère
      (« 4 · Majeur · 50 à 200 k$, change le plan de vie »), et le score brut suit.
    - Puis les détails (titre, sous-catégorie, nature : événement, condition ou coût prévu, description, à préciser), les corrélations et l'historique. On archive
      en deux temps.
    - **Rien ne s'enregistre sans confirmation** : chaque modification de la fiche (titre, sous-catégorie, curseurs,
      nature, description, à préciser, montant ou probabilité propres, effet ou statut d'une mesure, retrait d'une mesure, force, raison ou
      retrait d'un lien) ouvre une petite fenêtre qui dit ce qui change, « avant → après » (le score brut et sa zone
      quand un curseur bouge). « Annuler » ou Échap remet le champ comme avant. La création (risque, mesure, lien) ne
      demande rien.
  - **Plan** : les mesures, par statut puis par gain en dollars (ce qu'elles retireraient à la CVaR 95 actuelle, puis à
    la perte attendue ; les points en petit), filtrées par statut, responsable ou échéance. « Créer une tâche
    Hestia » en fait une tâche au titre discret (« Plan des risques : M11 ») ; une fois la tâche faite, l'app propose de
    passer la mesure en place.
  - **Corrélations** : la règle (contagion ou aggravation), les scénarios et leur score combiné sans puis avec
    ajustement, l'effet de l'ajustement risque par risque, les liens (modifiables) et, sur ordinateur, une carte des
    corrélations.
  - **Registre** : le tableau complet, trié au choix, en cartes sur téléphone. On y fait une revue (un instantané) : avant
    d'écrire la note, la feuille montre les totaux et les dollars face à la revue précédente, puis **tout ce qui a changé
    depuis**, par rubrique (risques, mesures, effets, liens, scores de la vue actuelle, hypothèses en dollars), chaque
    fois « avant → après » (`_shared/risk-review.ts`, le même calcul pour `risques_revue`, qui a un mode aperçu). On
    copie les données en JSON (avec la nature, la probabilité et la fourchette propres), on les importe (fusion par code,
    avec un aperçu ; un ancien export garde ce que le risque avait).
  - **Trousse** : la trousse d'autonomie de 10 jours, par type. Une liste de départ se calcule selon le foyer (âge de
    l'enfant compris) et le nombre de jours. On y voit la complétion et ce qui périme dans les 60 jours. « Envoyer ce qui
    manque aux courses » met sur la liste (Costco par défaut) seulement ce qui manque, sans doublon ; un article acheté est
    proposé au stock. Quand la trousse est complète, l'app propose de passer sa mesure en place. Un réchaud, un
    combustible ou une génératrice : « à l'extérieur seulement ».

## Immeuble (en construction)

Comptabilité de l'immeuble locatif et gestion locative, pour les adultes avec la double authentification, hors ligne
comme le reste. Les règles et l'avancement : [IMMEUBLE.md](IMMEUBLE.md). La base et les calculs existent (écritures
vérifiées par la base, exercices fermés, répartition par logement, balance, résultats, bilan).

- **Tableau de bord** (Plus › Immeuble, `#/immeuble`, adultes) : sans la double authentification, il renvoie aux
  réglages. Sinon : le **dessin de l'immeuble**, la façade d'un plex au trait (brique, balcons et escalier extérieur à gauche, oriel
  sur toute la hauteur à droite, linteaux en arc, porte d'entrée) où chaque logement est à sa place (étage, côté),
  avec son numéro, ses locataires (ou « Logement de la famille », « Libre »), son loyer et ce qu'il doit ou son crédit ;
  un clic ouvre son bail. Puis le solde de chaque compte courant (dernier relevé), les lignes à classer, les factures à
  payer, les loyers dus, le résultat de l'année, le solde de l'hypothèque ; les prochaines échéances (TAL, factures) et
  les dernières lignes de relevé. Chaque chiffre mène à son détail (`src/components/BuildingPlan.tsx`,
  `src/lib/building-plan.ts`).
- **Le menu de l'immeuble** (barre latérale sur ordinateur) en sections, comme dans Brique : Comptabilité (Journal, Grand
  livre, Balance, Banque, Hypothèque), Fournisseurs (Factures et fournisseurs), Gestion locative (Logements et baux,
  Travaux et DPA, Suivi des travaux, TAL), Rapports (Rapports, Configuration).
- **Chercher un compte en tapant** : partout où l'on choisit un compte (banque, règles, saisie, factures, fournisseurs,
  travaux, filtres du journal et du grand livre), on tape un bout de numéro ou de nom (« 54 », « assur ») ; tous les mots
  doivent s'y trouver, les accents ne comptent pas, un numéro qui commence par ce qu'on tape vient en premier. Flèches,
  Entrée, Échap, Tab (`src/components/AccountPicker.tsx`).
- **Colonnes triables et filtrables** (Journal, Banque sur ordinateur) : un clic sur un titre trie (croissant,
  décroissant, retour) ; sous chaque titre, une case filtre : pour un montant `>100`, `<=50`, `=1262,53`, `100:200` ou des
  chiffres qu'il contient ; pour une date `2025-07`, `2025-01-01:2025-03-31`, `>2025-06-30` ; pour un texte, chaque mot.
  Le tri et les filtres sont dans l'adresse : un tableau filtré peut être un onglet (`src/lib/table.tsx`).
- **Banque** (Immeuble › Banque, `#/immeuble/banque`) : par compte, les lignes à classer, classées ou mises de côté, et le
  solde. Pour chaque ligne à classer, la règle qui s'applique et ce qu'elle ferait (« 5500 Entretien, entre tous les
  logements »), ou pourquoi elle ne peut pas ; « Classer » écrit l'écriture, « Autrement » choisit le compte et la
  répartition à la main (et en fait une règle si on veut), ou met la ligne de côté avec une note. Une ligne classée montre
  son écriture, et on peut annuler le classement. « Importer un relevé » : le CSV de Desjardins (lu dans le
  navigateur), ou le PDF (lu par Claude, puis vérifié : les soldes doivent se suivre du solde reporté au solde final,
  sinon la section est montrée avec ses ruptures et n'est pas ajoutée), sans doublon, chaque compte du relevé vers le
  compte choisi. Tout marche hors ligne, sauf la lecture d'un PDF (`_shared/bank.ts`, `tests/bank.test.ts`,
  docs/IMMEUBLE.md). « Classer les N » classe d'un coup toutes les lignes qu'une règle sait classer, après
  confirmation. Sur ordinateur, les lignes sont en tableau (date, description, montant, solde, classement).
- **Logements et baux** (Immeuble › Logements et baux, `#/immeuble/baux?logement=…` ouvre un logement) : chaque logement loué, son bail et ses locataires, ce qu'il doit ou son crédit, et ses
  mois de l'année (payé, partiel, dû), lus dans les livres : les virements reçus pour le logement soldent les mois les plus
  anciens. « Constater les loyers » écrit les mois dus (loyer à recevoir), « Appliquer les avances » solde des mois
  entiers avec un crédit. Ajouter, renouveler, terminer un bail ; les locataires et les mots de leurs virements, qui font
  proposer à la banque le classement de leur loyer, avec le trop-perçu en avance (`_shared/rent.ts`, `tests/rent.test.ts`).
- **Factures** (Immeuble › Factures) : les factures à payer (et ce qui reste), les payées, les fournisseurs. Une facture a
  ses lignes (quantité, prix, TPS et TVQ calculées au cent, compte, répartition) et se tient au comptant (rien aux livres
  avant le paiement, puis la dépense au prorata de ce qui est payé) ou aux fournisseurs (la dépense à sa date, le paiement
  solde 2100). Un paiement s'ajoute dans la facture (virement, chèque, ou payé par nous deux : contributions 3220), ou
  depuis Banque : « Paiement d'une facture » sur un retrait, proposé quand il ressemble au fournisseur (les mots de ses
  prélèvements) ou au montant qui reste ; la ligne et le paiement restent liés (`_shared/bills.ts`, `tests/bills.test.ts`).
- **Travaux et DPA** (Immeuble › Travaux et DPA) : les travaux (réparation, amélioration, immobilisation), leur coût
  (donné, ou le total de leurs factures) ; la DPA par catégorie, année par année (FNACC, ajouts pour la seule part louée, maximum avec la règle de
  la demi-année, la DPA demandée, inscrite à la main).
- **Suivi des travaux** (Immeuble › Suivi des travaux, `#/immeuble/suivi-travaux?projet=…&annee=…&classe=capital`) : toutes
  les factures des travaux, comme le chiffrier de la famille : facture, date, fournisseur, description, travaux,
  classification (dépense en capital ou courante, et coût accessoire), avant taxes, frais de gestion, taxes, montant ;
  colonnes triables et filtrables, totaux avec la part en capital et la part courante. En tête, un tableau par travaux
  (capital, courant, total, nombre de factures) : un clic sur un nom filtre le détail. Une ligne par facture et par
  travaux (une facture qui mêle des travaux en capital et une réparation courante donne deux lignes). Dans une facture,
  chaque ligne peut nommer ses propres travaux, être un coût accessoire (permis, plans, évaluation) ou les frais de
  gestion de l'entrepreneur ; le compte de la ligne décide capital (compte d'actif) ou courant. Les colonnes vides (frais,
  taxes) se cachent (`projectExpenses`, `_shared/bills.ts`, `tests/bills.test.ts`).
- **Hypothèque** (Immeuble › Hypothèque, `#/immeuble/hypotheque`) : le solde et le taux en vigueur de chaque prêt ; par
  année, les intérêts, le capital remboursé et le solde lus dans les livres, à côté des mêmes chiffres lus sur les
  relevés du prêt (un écart est marqué) ; l'historique des taux (`mortgageYears`, `statementYears`, `_shared/bills.ts`).
- **Configuration** (Immeuble › Configuration, `#/immeuble/configuration?vue=…`) : les logements (ajouter, modifier, et
  leur place dans le dessin : étage, colonne, largeur) ; le plan comptable (ajouter un compte, le renommer, dire à quoi
  il sert, ce qui aide aussi à le trouver en tapant, le désactiver : il n'est plus proposé et les inactifs se cachent, mais
  ses écritures comptent toujours ; le numéro est fixé à la création, le type dès qu'il sert) ; les règles de classement de la banque (motif, priorité,
  ce qu'elles font, combien de lignes elles prennent, les tester) ; les exercices (fermer, rouvrir) ; les clés de
  répartition ; les comptes bancaires (lequel va dans quel compte des livres) ; les pièces.
- **TAL** (Immeuble › TAL) : « À venir », les échéances des dossiers en cours (formulaire RN, preuves de notification à
  chaque défendeur, audience, rappels), les plus proches d'abord, « Bientôt » à 21 jours et « En retard » ; un calendrier
  `.ics` à télécharger. Chaque dossier : ses parties, ses documents (genre, signature, transmis au TAL le…, lien vers le
  fichier), ses rappels (`_shared/tal.ts`, `tests/tal.test.ts`).
- **Rapports** (Immeuble › Rapports) : pour une année, les revenus de location comme la déclaration les veut (T776 : le
  logement de la famille à part, la DPA dans sa limite), par logement, le bilan, les capitaux propres attribuables à chaque propriétaire (ses comptes, plus sa part égale du commun : contributions conjointes et résultats ; à qui appartient un compte se choisit dans le plan comptable) ; l'état des flux de trésorerie (exploitation, investissement, financement, jusqu'au solde du compte courant ; ce qui ne passe pas par le compte est listé à part) ; l'analyse (valeur, hypothèque, avoir,
  rendement, coût du logement de la famille face à son loyer économique) avec les évaluations et le loyer économique à
  saisir ; les archives à télécharger : grand livre (CSV) et archive complète (JSON), notées au journal des accès
  (`_shared/reports.ts`, `_shared/cash-flow.ts`, `tests/reports.test.ts`, `tests/cash-flow.test.ts`).
- **Historique des modifications** (Immeuble › Rapports › Historique des modifications, `#/immeuble/historique`) : chaque
  création, modification, suppression ou effacement définitif dans les livres (écritures, banque, factures, baux, TAL,
  comptes, réglages), avec le jour et l'heure, **qui** et **par où** : dans l'app, Claude (connecteur), Claude Code,
  directement dans la base (une console SQL qui n'a pas dit qui), la reprise de Brique. Sur 7 jours, 30 jours, un an ou
  tout ; colonnes triables et filtrables, filtre rapide par provenance ; ce qui s'est fait hors de l'app est marqué
  « À vérifier ». Un clic sur une ligne montre chaque champ avant et après (les lignes d'une écriture : compte, débit,
  crédit). Téléchargeable en CSV (une ligne par champ changé). La page d'une écriture montre ses dernières modifications,
  avec un lien vers son historique complet (`?objet=`). Lu dans le journal du serveur : demande le réseau ; adultes avec
  les deux facteurs (`src/lib/books-audit.ts`, `tests/books-audit.test.ts`). Le journal de la famille (Plus › Journal) ne
  montre plus les livres.
- **Avec Claude** (MCP et interphone, adultes avec le domaine *Immeuble* ou la double authentification, jamais au
  kiosque) : `immeuble`, `immeuble_rapport`, `immeuble_ecritures`, en lecture seule (docs/IMMEUBLE.md).
- **Sur ordinateur, un poste de travail** : Immeuble s'ouvre en sous-menu dans la barre latérale (comme Risques), et
  chaque chiffre mène à ce qui le compose : un total du rapport au grand livre du compte, une ligne du grand livre à son
  écriture, l'écriture à sa ligne de relevé, à sa facture ou à l'écriture qu'elle corrige. Un clic ouvre le détail dans
  un nouvel onglet en haut de l'écran (gardés d'une séance à l'autre, sur l'appareil) ; Ctrl+clic ou le bouton du milieu
  l'ouvre dans une fenêtre à part. Chaque détail a son adresse, filtres compris (`src/lib/books-nav.tsx`). Sur téléphone,
  un lien va simplement à sa page.
- **Sur téléphone, tout reste à portée** : le module est fait pour l'ordinateur, mais aucune colonne n'est cachée. Un
  tableau large se fait glisser du doigt, sa première colonne (la date, le compte) reste en place. Une liste en haut de
  l'écran, rangée par sujet, mène à chaque écran ; les filtres et l'éditeur d'écriture prennent la largeur du téléphone,
  et une ligne de banque donne le solde du relevé.
- **Journal** (Immeuble › Journal) : toutes les écritures en tableau, filtrées par période, compte, origine (banque,
  loyer, facture, saisie, reprise) ou recherche (mots, ou un montant : « 1262,53 »).
- **Grand livre** (Immeuble › Grand livre) : un compte ligne par ligne sur une période, du solde reporté au solde de fin,
  avec la contrepartie de chaque ligne ; pour un compte réparti, la part d'un seul logement (`accountLedger`,
  `_shared/ledger.ts`).
- **Balance** (Immeuble › Balance) : les soldes au 31 décembre (les résultats des années passées calculés) ou les
  mouvements de l'année, équilibrée ou non ; chaque montant mène au grand livre.
- **Une écriture** (`#/immeuble/ecriture/…`) : ses lignes, une colonne par logement pour la répartition (et la clé dont
  elle vient), et ce qui s'y rattache (lignes de relevé, factures, paiements, corrections). Boutons : Modifier (exercice
  ouvert), Corriger ou Contrepasser (exercice fermé, une seule fois : ensuite, c'est la correction qui se modifie), Copier, Supprimer (une saisie sans relevé ni facture). Une écriture
  de facture se modifie avec la facture.
- **Saisir une écriture** (Journal › Nouvelle écriture, `#/immeuble/saisie`) : autant de lignes qu'il faut, débit ou
  crédit, un mémo ; chaque ligne de revenu ou de dépense se répartit entre les logements : tous, les loués, une clé, un
  seul logement, ou à la main en pourcentages ou en montants (au cent, `allocate`). L'écart s'affiche et une nouvelle
  ligne le reprend ; les règles de la base sont vérifiées pendant la saisie (`checkEntry`). Corriger une écriture d'un
  exercice fermé passe deux écritures datées du jour : sa contrepassation et la bonne, qui renvoient à l'originale
  (`src/lib/entry-form.ts`).
- **Partager une ligne de banque** (Banque › Autrement › « Partager entre plusieurs comptes ») : l'éditeur s'ouvre avec la
  ligne du compte bancaire telle que le relevé la donne, et le montant se partage entre autant de comptes qu'il faut ;
  la ligne de relevé est classée avec l'écriture.
- **Clés de répartition** (Immeuble › Configuration › Clés) : une façon de partager gardée sous un nom (Superficie, Chauffage…), à partir
  de parts par logement (pi², radiateurs, ou des pourcentages). Offertes partout où un montant se répartit : saisie,
  règles de banque, factures. Une écriture garde ses pourcentages et le nom de sa clé : modifier une clé ne change pas
  le passé.
- **Pièces** (relevés PDF, factures, papiers du TAL, baux) : gardées par Hestia dans un espace privé de Supabase (adultes
  avec deux facteurs ; rien ne s'y modifie ni ne s'y efface), une fois par contenu. Un montant de la banque, une ligne du
  grand livre (colonne « Pièce ») ou une écriture (section « Pièces ») ouvre son relevé **à la bonne page** ; une facture
  ouvre son fichier. La page de la pièce (`#/immeuble/piece/<id>?page=N`) montre aussi les lignes de relevé qu'elle
  porte ; « Télécharger » et « Fenêtre à part ». Une pièce ouverte une fois reste sur l'appareil (lisible hors ligne) ;
  la déconnexion l'efface. Envoyer une pièce demande le réseau (`src/lib/documents.ts`, `_shared/documents.ts`).
- **La liseuse des pièces** (`src/components/DocumentReader.tsx`) : Hestia dessine elle-même les pages, l'une sous l'autre,
  sans la liseuse du navigateur, pareil sur ordinateur et téléphone. Une barre fine : page précédente et suivante,
  agrandissement (aussi Ctrl+molette, ou deux doigts ; toucher le pourcentage revient à la largeur), plein écran (Échap ou
  « retour » en sort). Le texte se sélectionne et se copie. « Fenêtre à part » ouvre la même liseuse dans une fenêtre
  (`&plein=1`), à la page où on est ; l'adresse garde cette page (la recharger y revient). PDF et images ; un autre type de fichier se télécharge. Le moteur se charge à la
  première pièce ouverte, puis reste sur l'appareil, pour lire hors ligne.
- **Dans Google Drive aussi** : une pièce garde le lien vers le même fichier dans Google Drive et vers son dossier. « Ouvrir
  dans Drive » et « Dossier Drive » sur la page de la pièce ; deux icônes dans les pièces d'une facture, d'un papier du TAL
  et d'une écriture. Une pièce qui n'y est pas le dit ; « Relier à Drive » y colle les deux liens. Immeuble › Configuration
  › Pièces donne la liste, celles qui manquent dans Drive en premier (`src/components/DriveLinks.tsx`).
- **Copie automatique vers Google Drive** (Immeuble › Configuration › Pièces) : une fois Drive relié et un dossier choisi par
  sorte de pièce, chaque nouvelle pièce est copiée dans le bon dossier et reliée, tout de suite ; ce qui a raté est repris
  chaque heure. La carte dit la dernière erreur ; « Copier maintenant », « Délier » (`src/components/DriveSync.tsx`, fonction
  `drive`, règles de classement dans [IMMEUBLE.md](IMMEUBLE.md), mise en route dans [SETUP.md](SETUP.md)).
- **Joindre un fichier** à une facture (enregistrée), à un papier du TAL : la pièce s'ajoute à sa liste, « Retirer » la
  retire (au journal). Un relevé PDF lu par Claude est gardé avec ses lignes, chacune avec sa page.
- **Pièces de Brique** (Immeuble › Configuration › Pièces) : la reprise crée les fiches des relevés, factures et papiers du TAL ;
  on choisit ensuite les fichiers du dossier préparé par le script, l'app reconnaît chacun à son contenu et l'envoie. La
  carte dit combien de pièces sont gardées, la place prise sur 1 Go et ce qui attend.
- La démo (`?demo`) a un petit immeuble fictif, quelques lignes de
  banque à classer, deux locataires et leurs baux, deux fournisseurs (une facture payée depuis le relevé, une à payer
  dont le retrait attend dans Banque), des travaux, une catégorie de DPA, deux taux, un dossier au TAL, une évaluation municipale, un loyer économique une clé « Superficie » dont se sert la règle du gaz, et deux pièces (le relevé de juillet, dont la page 2 porte les taxes, et la facture du balcon), dessinées par l'app.

## Kiosque

- En haut : l'heure, la date, la météo du moment, « Qui est là ? », la semaine (flèches).
- La semaine à venir en 7 colonnes sur toute la largeur, à partir d'aujourd'hui (retour à aujourd'hui après 3 minutes).
  Par jour : météo, anniversaires, événements, tâches particulières du jour (chacune avec son icône : la poubelle, le
  compost…), puis **dîner** et **souper** en deux grandes
  cases. Les événements sont placés **selon l'heure** : le matin en haut, le soir en bas (l'espace libre est partagé en
  proportion des heures qui les séparent, de 7 h à 22 h ; ils ne se chevauchent jamais).
- **Balayer** la semaine vers la gauche ou la droite fait défiler les jours : elle suit le doigt et se pose toujours sur
  un jour entier ; un geste vif va plus loin (une semaine au plus). Les flèches avancent ou reculent d'une semaine.
  Après 3 minutes sans toucher, elle revient d'elle-même, en glissant, jusqu'à aujourd'hui. Les gestes s'enchaînent
  sans attendre : un doigt posé pendant que la semaine glisse la reprend là où elle est (et un simple toucher l'arrête
  sur le jour le plus proche). Mécanisme commun à l'agenda : `src/lib/swipe.ts`.
- Glisser un plat d'une case repas à une autre le déplace : il suit le doigt dès qu'on bouge (un simple toucher ouvre le
  repas).
- Les repas forment une bande continue en bas de chaque colonne, d'une autre teinte que l'agenda.
- Plein écran automatique à l'ouverture (ou au premier toucher) : voir [KIOSK.md](KIOSK.md).
- En bas : tâches du jour à cocher, à acheter (toucher : acheté ou pas besoin), anniversaires à venir et décomptes, puis
  quatre accès (Agenda, Repas, Courses, Tâches) et le bouton **Interphone**. Hors de la tablette, « Quitter » est en haut.
- L'écran reste allumé ; l'app se met à jour toute seule ; hors ligne, elle montre la dernière copie.

## Interphone

- Bouton micro (flottant dans l'app, grand sur le kiosque). On parle, le texte s'affiche, Claude agit et répond en une
  ou deux phrases, lues à voix haute. On peut enchaîner (« et aussi du lait »).
- Sans reconnaissance vocale sur l'appareil : on écrit, ou on dicte avec le micro du clavier.
- Il peut tout ce que peuvent les outils ([MCP.md](MCP.md)) : courses, repas, tâches, événements, anniversaires, questions.
- Il faut du réseau.

## Notifications

| Quand | Qui la reçoit |
|---|---|
| Demande d'approbation | Les adultes dont l'accord est demandé |
| Réponse à une demande | La personne qui a demandé |
| Commentaire sur un événement | Les autres adultes concernés |
| Tâche ponctuelle donnée | La personne à qui elle est donnée |
| Résumé du matin (événements, tâches, anniversaires, accords en attente) | Chaque adulte, s'il y a quelque chose |
| Rappel du soir | Qui a encore des tâches |
| Avant un événement | Les adultes concernés ou accompagnateurs |
| Quelqu'un rentre, une absence proposée ou changée | Les autres adultes |
| Nouvel épisode d'une série suivie (à voir, en cours, ou une saison à venir marquée à voir) | Toute la famille qui a un compte |

### Boutons des notifications

Sur Android et ordinateur, certaines notifications ont des boutons qui agissent sans ouvrir l'app (l'iPhone n'affiche pas
de boutons pour une app web : la notification ouvre l'écran concerné). Deux au plus : c'est ce qu'Android affiche.

| Notification | Boutons |
|---|---|
| Demande d'approbation | *Approuver*, *Refuser* |
| Tâches du soir | *Tout est fait* (coche les tâches nommées), *Demain* (encore à faire demain) |
| Nouvelle tâche | *Fait*, *Demain* |
| Quelqu'un rentre | *Voir le trajet* (ouvre la carte), *OK, vu* |
| Rappel d'événement | *Itinéraire* (Google Maps vers le lieu, s'il y en a un), *Dans 10 min* (la même notification revient) |

*Demain* : une tâche ponctuelle passe au lendemain ; une tâche récurrente reste à faire un jour de plus. Une réponse
courte confirme (« Fait : Vaisselle, Litière »). Code : `supabase/functions/_shared/notify-actions.ts`, `src/sw.ts`.

### Ce que chacun reçoit

**Réglages › Mes notifications**, pour chaque adulte et pour tous ses appareils (`src/components/NotifyPrefs.tsx`) :

- un interrupteur par sujet : demandes d'approbation, réponses à mes demandes, rappel avant un événement, commentaires,
  résumé du matin, nouvelle tâche pour moi, tâches du soir, quelqu'un rentre, séjours et vacances, nouvel épisode ;
- le délai du rappel avant un événement (15 min, 30 min, 1 h, 2 h ; par défaut celui de la maison, *La maison*) ;
- des **heures calmes**, par défaut de 21 h à 7 h (on peut les changer, même à cheval sur minuit, ou les couper) : ce qui arrive pendant ces heures est envoyé à la
  fin (au plus 15 minutes après), sauf si on l'a déjà lu dans l'app entre-temps.

Un sujet coupé n'empêche que l'envoi au téléphone : tout reste dans la boîte de réception. La notification de test
(Réglages) passe toujours. Choix rangés dans `members.notify_prefs` et appliqués par la fonction `notify` juste avant
l'envoi (`supabase/functions/_shared/notify-prefs.ts`).

Chaque notification a son image, qui dit de quoi il s'agit avant de la lire : sablier (accord demandé), coche ou croix
(accordé, refusé), agenda (événement qui approche), liste (tâches), soleil (résumé du matin), bulle (commentaire), maison
(quelqu'un rentre), valise (absence). Sur Android, l'image est à droite et sa silhouette dans la barre d'état ; l'iPhone
montre toujours l'icône de l'app. Les dates s'écrivent « ven. 20 nov. à 19 h ». Images : `public/icons/notify/`, faites
par `npm run icons` ; choix selon le type : `src/sw.ts`.

### Boîte de réception

La cloche de l'écran d'accueil et **Plus › Boîte de réception** ouvrent le même écran (`src/pages/Inbox.tsx`) :

- **À toi de répondre** : les demandes d'approbation qui attendent ta réponse ;
- **Tes demandes en attente** : celles que tu as faites et qui n'ont pas encore de réponse ;
- **Décisions** : les 30 dernières demandes approuvées ou refusées qui te concernent, avec qui a décidé, quand, et son mot ;
- **Notifications** : les 60 dernières reçues ; un point marque les nouvelles, un toucher ou *Tout marquer lu* les marque lues.

Les demandes et les décisions sont lues dans les événements eux-mêmes : elles restent visibles même quand la notification
a disparu (les notifications sont effacées après 90 jours). La pastille de l'onglet *Aujourd'hui* compte les demandes à
décider et les notifications non lues.

## Journal

Plus › Journal : qui a fait quoi, quand, et d'où, en phrases (`src/lib/journal.ts`, testé dans `tests/journal.test.ts`).
- **Par jour** (Aujourd'hui, Hier, puis la date), la plus récente en haut.
- **Chaque ligne** : l'icône de la partie de l'app (Courses, Tâches, Repas, Agenda, Je rentre, Absences, Anniversaires
  et décomptes, Risques, Famille et réglages), « **Qui** + ce qui s'est passé » tiré des champs changés (« Sam prévoit
  d'arriver à 17 h 45 », détail « au lieu de 17 h 30 · « Je pars du bureau » » ; « Alex a modifié le risque R6 »,
  détail « impact brut 5 → 4 »), puis la partie, l'heure et la provenance : dans l'app, au kiosque de la cuisine, par
  l'interphone, avec Claude (hors de l'app, par le connecteur), depuis Google Agenda, par Hestia.
- Ce qui n'est que de la mécanique (l'identifiant Google écrit par la synchro, l'ordre d'une liste) n'apparaît pas.
- **Filtres** sur une ligne qui défile (Tout, Courses, Tâches, Repas, Agenda, Je rentre, Absences, Dates, Risques,
  Famille) ; Je rentre et Risques pour les adultes. Courses montre aussi les articles les plus achetés sur 90 jours.
- En démonstration (`?demo`), quelques lignes fictives.

## Affiche pour la télé (écran de veille de la Chromecast)

Les jours qui viennent en une image, dans l'album Google Photos que l'écran de veille de la Chromecast projette. En
**1080p** (1920 × 1080) : l'écran de veille affiche les photos en 1080p, même sur une télé 4K, et une image 4K n'y
serait que réduite, un peu moins nette. La mise en page est faite pour 1920 × 1080 et sait aussi se prendre en 4K : la
variable de dépôt GitHub `HESTIA_POSTER_SCALE` = `2` (Settings › Secrets and variables › Actions › Variables). Écran : `src/pages/Poster.tsx` (`#/poster`) ; réglages : **Réglages › Télé**.

- **Ce qu'elle montre** (variante « Aujourd'hui en grand », thème sombre, choisie par la famille) : la carte du jour ne
  porte que l'essentiel, les rendez-vous **encore à venir** (ceux qui sont passés s'en vont) et le menu (dîner et souper,
  seulement le souper à partir de 16 h). Quand il ne reste plus rien à venir aujourd'hui, la carte du jour se réduit à
  une ligne (« Ce soir · Souper ») et une seconde carte montre **demain** (rendez-vous et menu) ; la colonne de droite
  commence alors au surlendemain. Dessous, deux lignes discrètes, sans étiquettes : les tâches du jour à ne pas oublier
  (pas celles qui reviennent presque chaque jour, 5 jours par semaine ou plus, comme la vaisselle ou la litière), puis
  les anniversaires des trois semaines à venir (prénom et initiale). Chaque ligne garde ce qui tient en entier, jamais
  un nom coupé par « … ». À droite, les jours suivants : autant qu'il en tient en entier (une semaine calme en montre 4 ou 5, une
  semaine chargée 2), jamais un jour coupé ; deux événements au plus par jour, puis dîner et souper.
- **Quelqu'un rentre** (« Je rentre ») : une carte en verre plus claire, tout en haut, « Alex arrive vers 17 h 30 »,
  avec le départ et son mot. L'image est refaite dès que la nouvelle part (45 s après le dernier ajustement), sans
  attendre la demi-heure ; la carte s'en va une demi-heure après l'heure annoncée (au passage suivant). Le logo en haut à gauche ; en haut à droite la date et les décomptes affichés sur le kiosque (« Noël dans
  33 jours »). Le bas de l'image reste vide : la télé l'assombrit (un dégradé) et y affiche son heure et sa météo. Les
  noms longs passent à la ligne ou sont coupés, jamais la mise en page. Chaque rendez-vous porte les pastilles des
  personnes concernées, et « avec » celle de l'adulte qui accompagne (« Pédiatre · L avec S »).
  Chaque plat porte les pastilles de ceux à qui il est destiné (rien s'il est pour tout le monde), puis une toque et la
  pastille de qui le cuisine, comme sur le kiosque.
- **Effet verre** (demandé pour la télé seulement) : la carte du jour est une plaque de verre dépoli sur un fond sombre
  où passent de grandes taches douces de bleu-vert et de braise ; reflet sur l'arête du haut, étiquettes en verre aussi.
  Ailleurs, l'app garde ses cartes unies. Les autres variantes restent pour essayer : `?v=semaine`, `?v=epure`, `&theme=light`.
- **Thème de Noël** (Réglages › Télé › Thème de l'affiche : « Par défaut » ou « Noël ») : le même verre sur une nuit
  d'hiver. Fond bleu nuit, taches de sapin, de braise dorée et de canneberge éteinte, heures et décomptes en or doux,
  « Joyeuses fêtes » à côté du logo, et de petits flocons au trait (cristaux et poussière de neige) qui tombent entre le
  fond et le verre. Les flocons sont tirés d'une graine fixe (toujours au même endroit), restent légers là où du texte
  est posé sur le fond, et laissent libre le coin de l'heure. Le choix est gardé dans `settings.household.poster_look`
  et entre dans l'empreinte de l'image : la télé change d'image au passage suivant (30 minutes au plus). On revient au
  thème habituel à la main après les fêtes. Pour voir sans changer le réglage : `#/poster?look=noel`.
- **Quand elle change** : à la nouvelle d'un trajet (voir ci-dessus), et toutes les 30 minutes (l'horloge de la base,
  `hestia-poster`, demande l'affiche à GitHub : le calendrier de GitHub saute des passages quand ses serveurs sont
  chargés, et ne reste qu'en secours) : une tâche GitHub (`.github/workflows/poster.yml`, `scripts/poster.mjs`)
  dessine l'affiche avec les données du moment (une image PNG, sans perte : pas de halo autour des lettres ; des traits de pixels entiers) et ne
  l'envoie que si son texte a changé (et donc au moins chaque matin,
  avec la date). Les journaux de cette tâche ne montrent jamais les données de la famille.
- **Les albums** : une app ne peut remplir qu'un album qu'elle a créé, et ne peut supprimer aucune photo. Hestia crée
  donc deux albums dans le compte relié : « Hestia · Télé » (l'image du moment, deux fois) et « Hestia · À supprimer »
  (les anciennes, à vider à la main de temps en temps : ouvrir l'album, tout sélectionner, supprimer).
- Fonction : `supabase/functions/poster` (`_shared/photos.ts` pour Google Photos). Mise en place : [SETUP.md](SETUP.md).

## Comme une app

Sur téléphone et tablette, Hestia se comporte comme une app et non comme une page web : un doigt ne sélectionne pas le
texte, un appui long n'ouvre pas le menu du navigateur, ni un double toucher ni un pincement ne zooment, les images ne se
détachent pas. Le texte reste sélectionnable dans les champs, et là où on peut vouloir le copier (lieu et description d'un événement :
classe `selectable`). Réglage : `index.html` (viewport), `src/styles.css` (début) et `src/main.tsx`.

Un appui long sur l'icône de Hestia (Android) ouvre ses raccourcis : Je rentre, Courses, Tâches et Kiosque. Chacun a sa
propre icône, carrée et opaque : le pictogramme de l'écran sur le bleu-vert, en 96 et 192 px
(`public/icons/shortcut-*.png`, refaites par `ONLY=shortcut- npm run icons`, déclarées dans `vite.config.ts`). Android
redessine les raccourcis quand Chrome met à jour l'app installée, ce qui peut prendre un jour après un changement.

## Lisible par tous

Revu avec les grilles d'audit frontend-design et ui-ux-pro-max (accessibilité d'abord), sans changer le style de la maison :

- **Contraste** : tout texte se lit à 4,5:1 au moins, en clair comme en sombre, y compris sur les fonds teintés (étiquettes,
  onglets) ; les dates passées s'estompent par la couleur, pas par la transparence.
- **Un doigt suffit** : sur écran tactile, les petits boutons, puces et onglets gardent leur taille mais se touchent sur
  44 px (zone invisible autour, `@media (pointer: coarse)` dans `src/styles.css`).
- **Clavier** : le focus se voit toujours (contour bleu-vert), seulement au clavier.
- **Lecteurs d'écran** : chaque champ est relié à son nom (`Field`, `src/components/ui.tsx`), un groupe de puces est un
  groupe nommé ; chaque écran a sa zone principale (`<main>`) et son titre ; le tri du registre des risques est annoncé.
- **Étiquettes en casse de phrase** (« Dîner », « Fruits & légumes »), pas en petites capitales espacées : plus calme, plus
  lisible. Seules les abréviations des jours du calendrier restent en capitales.

## Sur ordinateur

À partir de 1024 px de large (un ordinateur, ou une tablette tenue à l'horizontale), Hestia se met en page pour un grand
écran. C'est la même app, avec les mêmes données et la même adresse ; seule la mise en page change. Elle est réglée par
`@media (min-width: 1024px)` dans `src/styles.css`, et par `useDesktop()` (`src/lib/desktop.ts`) pour les écrans qui
montrent plus de choses.
- **Barre latérale** (`src/components/Sidebar.tsx`) au lieu de la barre d'onglets du bas. On y trouve les cinq écrans du
  quotidien, puis ce que « Plus » range sur téléphone, sans menu à ouvrir. Sous « Risques », ses sept écrans s'affichent
  dès qu'on y est. En bas : qui utilise l'app, et l'état de la synchro.
- **Aujourd'hui** sur deux colonnes : à gauche, l'agenda, les anniversaires et les décomptes ; à droite, les repas, les
  tâches et les courses.
- **Agenda** : toute la semaine d'un coup, en grille, jours vides compris. Chaque jour a son « Ajouter », et on change de
  semaine avec ‹ ›.
- **Repas** et **Tâches** : les jours en grille. **Courses** : les rayons en colonnes. **Plus** : des tuiles.
- **Risques** :
  - la fiche s'ouvre à côté de l'écran (matrice, registre, plan, corrélations, vue d'ensemble), au lieu de le couvrir ;
    Échap la ferme ;
  - le plan se lit en colonnes, une par statut ;
  - la vue d'ensemble est en grille, la courbe de dépassement à côté des montants ;
  - le registre a une recherche, et se resserre quand la fiche est ouverte ;
  - les raccourcis clavier restent : 1, 2, 3 pour les vues, A pour l'ajustement, les flèches d'un risque à l'autre.
- **À la souris**, les lignes et les boutons réagissent au survol. Les feuilles d'édition s'ouvrent en fenêtre au centre.

## Version de l'app

**Réglages › À propos** donne la version (« Hestia 1.80 ») et la date de sa construction. Le second nombre monte d'un à
chaque changement fusionné : deux appareils au même numéro ont la même app ([ARCHITECTURE.md](ARCHITECTURE.md), « Déploiement »).

## Hors ligne

Tout se lit et se modifie hors ligne, sauf : l'interphone, le journal, la synchro Google, la création d'une adresse de
connecteur. Un élément modifié de nouveau pendant que sa modification précédente part au serveur : la dernière version
part ensuite, rien ne se perd (`tests/store.test.ts`). La pastille en haut dit « À jour », « Hors ligne » ou « N en attente ».
