# Flotte (suivi des véhicules) — design

Date : 2026-12-12. Statut : à approuver par Alexandre.

## Intention

AKAB veut savoir en tout temps où sont ses véhicules de service et dans quel état ils sont. Le premier est une Chevrolet Bolt EV 2019 avec un traceur OBD Teltonika FMM00A ; deux autres véhicules s'ajouteront bientôt. Le portail reçoit lui-même les données du traceur : pas de plateforme de flotte payante, pas de service externe à part les tuiles de carte.

Deux besoins :
1. **Où est le véhicule**, en direct et dans l'historique, 24 h sur 24. Le véhicule peut aller chez le technicien le soir, mais **hors des heures de travail il n'a le droit d'être qu'au bureau ou au domicile du technicien qui l'a**. Ailleurs = alerte.
2. **L'état du véhicule** lu par l'OBD : batterie haute tension (VÉ), codes d'erreur, batterie 12 V, odomètre, etc.

## Objectifs

- Carte en direct de tous les véhicules (position, en mouvement ou arrêté, vitesse, dernière nouvelle).
- Historique des trajets par véhicule et par jour (tracé sur la carte, départ, arrivée, km, durée).
- Fiche du véhicule : dernier état OBD connu et son évolution.
- Alertes à Alexandre et Jonathan Boisvert (cloche + courriel ; Teams en option) :
  - hors des heures de travail, véhicule hors des zones bureau / domicile ;
  - traceur débranché (tension externe à ~0) ;
  - silence : plus de messages depuis N heures alors que le véhicule n'est pas stationné dans une zone permise ;
  - nouveau code d'erreur (DTC) ;
  - batterie VÉ sous un seuil (20 % par défaut) ;
  - batterie 12 V faible.
- Prêt pour plusieurs véhicules (3 à court terme).

## Non-objectifs (pour cette version)

- Aucun lien avec les dépenses de kilométrage, les billets ou les feuilles de temps (prévu plus tard, une fois les vraies données vues).
- Aucune commande envoyée au traceur (pas de coupure moteur, pas de reconfiguration à distance).
- Rien pour le portail client, rien pour les techniciens (ils ne voient pas même leur position).
- Pas de géocodage d'adresses par un service externe.

## Anti-objectifs (ce qui en ferait un échec)

- Qu'une personne autre qu'Alexandre ou Jonathan puisse voir les positions.
- Qu'un paquet malformé ou un IMEI inconnu fasse tomber ou ralentir le portail.
- Des fausses alertes chaque soir (stationnement normal, trajet maison ↔ bureau, VÉ éteint qui coupe la prise OBD) : on cesserait de les lire.
- Perdre des positions pendant un déploiement.

## Contraintes

- Une seule instance de l'application (Docker Compose sur Debian, port 3000 derrière Nginx Proxy Manager pour le HTTP). Développement sur PGlite (une seule connexion, dans le processus).
- CSP stricte, aucun script externe ; polices et code hébergés par le portail.
- Règles du dépôt : module dans `shared/permissions.ts`, routes gardées côté API, textes FR + EN, migration Drizzle (journal `when` après la précédente, prochaine = `0235`), tests vitest, entrée What's new, section CLAUDE.md puis `npm run knowledge`, note dans le coffre Obsidian. Travail sur une branche `feat/fleet`, rien de poussé sans l'accord d'Alexandre.
- Loi 25 (Québec) : l'employé doit être averti par écrit de la géolocalisation en continu. Hors du code : une politique d'utilisation du véhicule signée, à faire par AKAB avant de brancher.

## Approches considérées

| | Approche | Pour | Contre |
|---|---|---|---|
| **A (choisie)** | Le portail écoute lui-même un port TCP (5027) et décode le Codec 8 / 8E | Une seule application et une seule base ; marche en dev avec PGlite ; une seule instance comme le reste | Connexions coupées quelques secondes à chaque déploiement (sans perte : le traceur renvoie ce qui n'a pas été accusé) ; le décodeur fait face à Internet → écrit défensivement |
| B | Même code dans un deuxième conteneur | Isolation du décodeur | Une pièce de plus ; complique le dev (PGlite) ; possible plus tard sans réécriture |
| C | Traccar + intégration | Supporte des centaines de traceurs | Serveur Java, base, comptes et écran en double ; démesuré pour 1 à 3 véhicules |

Choix d'Alexandre : **A**. Carte : **Leaflet empaqueté** (npm, pas de script externe) + tuiles **OpenStreetMap** (`https://tile.openstreetmap.org` ajouté à `img-src` seulement, attribution affichée ; politique OSM correcte pour 2 utilisateurs ; changeable plus tard pour un fournisseur à clé). Une carte sans tuiles externes demanderait d'héberger des gigaoctets : écarté.

## Décisions prises avec Alexandre

- Suivi **24/7**, aucune position masquée.
- Hors des heures de travail : seulement **bureau** ou **domicile du technicien assigné** ; sinon alerte.
- Accès : **Alexandre et Jonathan Boisvert seulement** (les administrateurs principaux). Les techniciens ne voient rien.
- Commencer par carte + historique + état + alertes ; liens avec dépenses / billets / feuilles de temps plus tard.
- Débranchement : alerte immédiate avec dernière position + alerte « silence ».

## Le design

### 1. Réception (serveur TCP)

- `server/lib/fleet/codec8.ts` : décodeur **pur** (Buffer → objets), testé à part. Gère le handshake IMEI (2 octets de longueur + IMEI ASCII, réponse `0x01` accepté / `0x00` refusé), les paquets AVL (préambule 4 octets zéro, longueur, codec `0x08` ou `0x8E`, N enregistrements, N répété, CRC-16/IBM), et répond par le nombre d'enregistrements acceptés (4 octets) **seulement après l'écriture en base**. Codec 8E : identifiants d'IO sur 2 octets et IO de longueur variable. CRC faux → aucun accusé (le traceur renverra).
- `server/lib/fleet/receiver.ts` : `net.createServer` démarré depuis `server/index.ts` quand l'intégration est active, port `FLEET_TCP_PORT` (défaut 5027). Une connexion par traceur.
- **Défense** : IMEI qui n'est pas exactement 15 chiffres ou qui n'est pas un traceur actif connu → `0x00` et fermeture ; paquet > 64 Ko, longueur incohérente, > 255 enregistrements → fermeture ; délai d'inactivité (ex. 15 min) ; 20 connexions simultanées max au total, 2 par IMEI (la plus vieille fermée) ; refus temporaire d'une adresse IP après 10 échecs en 1 min ; toute exception attrapée et journalisée sans contenu brut, jamais de plantage du processus. Pas d'authentification possible dans le Codec 8 : l'IMEI est l'identité ; on le dit dans la doc. TLS non visé dans cette version (à évaluer si le firmware du FMM00A le permet).
- **Docker** : ajouter `"${FLEET_PUBLISH:-5027}:5027"` dans `docker-compose.yml` et `EXPOSE`, `.env.example` documenté. Côté réseau, c'est à Alexandre : soit un Stream TCP dans Nginx Proxy Manager, soit une redirection de port du routeur vers le serveur. Documenté dans INSTALL.md.
- UDP : non (TCP seulement ; l'accusé de réception après écriture n'existe proprement qu'en TCP).

### 2. Stockage (migration 0235)

- `fleet_vehicles` : id, nom (« Bolt 2019 »), plaque, marque / modèle / année, VÉ oui/non, `driver_user_id` (technicien assigné, staff actif), domicile (lat, lon, rayon m, adresse texte libre), notes, actif.
- `fleet_trackers` : id, `vehicle_id`, IMEI (unique, 15 chiffres), modèle, actif, `last_seen_at`, `last_ip`, `firmware` si connu.
- `fleet_zones` : zone « bureau » (une ou plusieurs ; lat, lon, rayon, nom). Le domicile est sur le véhicule.
- `fleet_positions` : vehicle_id, tracker_id, `ts` (temps GPS), `received_at`, lat, lon, altitude, angle, satellites, vitesse km/h, `moving`/ignition si fourni, `io` jsonb (**tous les IO reçus, bruts**, clé = id IO), unique `(tracker_id, ts)` pour ignorer les doublons renvoyés. Index `(vehicle_id, ts desc)`.
- `fleet_state` : une ligne par véhicule, dernière position + derniers valeurs décodées (pour la carte sans scanner l'historique).
- `fleet_trips` : trajets découpés (début/fin ts et position, km, durée, vitesse max), calculés au fil de l'eau.
- `fleet_alerts` : véhicule, type, sévérité, début, fin, position, détails jsonb, accusé (par qui, quand).
- Volume : ~1 position / 30 s en mouvement, ~1 / heure à l'arrêt → quelques milliers de lignes par véhicule par jour. **Conservation : positions brutes 90 jours** (purge quotidienne) ; trajets, alertes et relevés OBD journaliers résumés **2 ans**. (Appel du concepteur, ajustable dans les réglages.)

### 3. Décodage des données OBD

- `server/lib/fleet/ioMap.ts` : table des IO Teltonika connus → nom lisible + unité + conversion (vitesse OBD, odomètre total, tension externe (IO 66), tension batterie interne, ignition, mouvement, SOC VÉ, état de charge, état de santé, nombre de DTC, codes DTC, etc.). Les identifiants exacts sont pris dans la doc Teltonika FMM00A / « OBDII EV Parameters » au moment de construire. Un IO inconnu reste dans `io` brut et s'affiche « IO n : valeur » dans un panneau « Données brutes » de la fiche.
- Ce que la Bolt 2019 donne réellement n'est pas connu : la fiche n'affiche que ce qui arrive. Après le premier branchement on ajustera la table.

### 4. Zones, heures de travail et alertes

- Heures de travail = réglages d'Opérations (`server/lib/pipeline.ts`, `workStart` / `workEnd`, lundi–vendredi), sans les fériés (`shared/holidays.ts`), heure du Québec. Une **tolérance** avant et après (45 min par défaut) couvre le trajet maison ↔ bureau.
- **Hors zone** : hors heures (tolérance incluse), position hors de toutes les zones permises (bureau(x) + domicile du véhicule) pendant plus de N minutes (10 par défaut) → alerte ouverte ; une seule alerte par sortie, fermée au retour dans une zone. Pas de technicien ou pas de domicile → seule la zone bureau est permise (et la fiche le signale).
- **Débranché** : tension externe sous ~1 V dans un message → alerte critique immédiate avec la dernière position.
- **Silence** : aucun message depuis N h (2 par défaut) **et** dernière position hors des zones permises → alerte. Dans une zone permise, le silence est seulement montré (« pas de nouvelles depuis… ») : une Bolt éteinte peut couper la prise OBD chaque soir.
- **DTC** nouveau, **SOC** sous le seuil, **12 V** faible : une alerte à l'apparition, pas de répétition tant que l'état reste le même.
- Évaluation : à chaque lot reçu, plus un tick chaque minute (`fleetTick` depuis `server/index.ts`) pour le silence. Destinataires : les détenteurs de `fleet.view` ; canaux cloche + courriel par défaut, Teams cochable (réglages). Notifications via `notify()` / `notifyTechs()` existants. Une alerte ouverte se voit en rouge sur la carte ; « Pris connaissance » l'accuse.

### 5. Droits

- Module `fleet` dans `shared/permissions.ts`, droits `fleet.view` (carte, historique, état, alertes) et `fleet.manage` (véhicules, traceurs, zones, réglages). Les deux dans **`MASTER_ONLY`** : seuls les administrateurs principaux les ont ; `lockMasterRights()` les retire de tout autre rôle. Interdits aux clés d'API (ajout à la liste des droits qu'une clé ne peut porter) et absents du MCP.
- Toutes les routes `/api/fleet/*` : staff seulement + `requirePermission`. Audit : véhicule / traceur / zone créé, modifié, supprimé ; réglages ; alerte accusée.

### 6. Écrans

- Entrée de menu **Flotte** (section Centre de commande ; `/fleet`), visible seulement avec `fleet.view`.
- **Carte** (`/fleet`) : tous les véhicules (pastille vert = roule, gris = arrêté, rouge = alerte ouverte), liste à gauche (nom, conducteur, état, vitesse, dernière nouvelle, SOC si connu), rafraîchissement toutes les 15 s ; zones dessinées.
- **Fiche véhicule** (`/fleet/:id` ou fenêtre) : onglets *Trajets* (choix du jour, liste des trajets, tracé sur la carte), *État* (dernières valeurs OBD avec l'heure, DTC, petit graphique SOC sur 7 jours), *Alertes*, *Données brutes*.
- **Réglages** (`fleet.manage`) : véhicules (domicile posé en cliquant sur la carte + rayon), traceurs (IMEI), zones bureau, seuils et délais d'alerte, canaux, conservation, état du récepteur (écoute oui/non, port, connexions actives, dernière trame reçue par traceur, derniers refus d'IMEI inconnus).
- Textes `src/i18n/fleet.ts` FR + EN. Leaflet : CSS importé localement, icônes de marqueurs empaquetées (pas d'URL externe).

### 7. CSP

- `img-src` : ajouter `https://tile.openstreetmap.org`. Rien d'autre. Test qui vérifie l'en-tête.

### 8. Configuration du traceur (documentée dans le guide, pas dans le code)

Avec Teltonika Configurator (USB) ou par SMS :
- APN de la carte SIM ; domaine / IP publique du serveur et port 5027 ; protocole **TCP** ; codec **8 Extended**.
- Collecte : en mouvement ~30 s / 200 m / 15° ; à l'arrêt 1 h ; envoi par lots court en mouvement.
- Activer les IO : tension externe, ignition, mouvement, odomètre, paramètres OBD (vitesse, DTC), paramètres VÉ (SOC, état de charge, état de santé).
- Le guide liste aussi les commandes SMS équivalentes (`setparam`) et comment vérifier dans le portail (page Réglages › état du récepteur).

### 9. Tests

- `tests/fleetCodec8.test.ts` : trames Codec 8 et 8E réelles de la doc Teltonika (exemples publics), CRC, trames tronquées / trop longues / CRC faux.
- `tests/fleet.test.ts` : handshake IMEI connu / inconnu / mal formé sur un vrai socket local, accusé après écriture, doublons ignorés, droits (technicien 403, admin global 403, master 200), clé d'API refusée, alertes (hors zone hors heures, tolérance, fériés, débranché, silence dans / hors zone, DTC), purge, CSP.

### 10. Livrables de documentation

- Entrée `WHATS_NEW`, section « Flotte » dans CLAUDE.md puis `npm run knowledge` (en vérifiant que `server/knowledge/access.ts` réserve cette section à `fleet.view`), INSTALL.md (port, NPM Stream / routeur), guide de configuration du traceur, note dans le coffre Obsidian (`C:\ObsidianAKAB`).

## Précisions après relecture

- **Premier véhicule** : créé dans Réglages (véhicule + IMEI) avant de brancher le traceur ; aucun seed. Les IMEI refusés restent listés dans l'état du récepteur pour les reconnaître.
- **Écriture en base échouée ou lente** : pas d'accusé, connexion gardée ouverte (fermée seulement après l'inactivité) ; le traceur renvoie. Jamais d'accusé avant l'écriture.
- **Heures de travail** : globales (réglages d'Opérations, pas par personne). Fins de semaine et fériés = hors heures en entier.
- **Heure** : `ts` = temps GPS pour l'ordre et les trajets ; un `ts` à plus de 24 h de `received_at` (dans un sens ou l'autre) est remplacé par `received_at` et marqué. Le silence se calcule sur `received_at`.
- **Débranché vs Bolt éteinte** : si la Bolt coupe la prise OBD à l'arrêt, ça ressemble à un débranchement. Donc l'alerte « débranché » sonne seulement si la tension tombe **en mouvement / contact mis** ou **hors d'une zone permise** ; dans une zone permise, contact coupé, c'est seulement noté.
- **Trajets** : recalculables depuis les positions brutes tant qu'elles existent (90 jours) ; figés ensuite.
- **Destinataires** : détenteurs de `fleet.view` (administrateurs principaux). Aucun avec courriel → cloche seulement ; l'état du récepteur le signale.
- **Sorties autorisées (choix d'Alexandre)** : bouton « Autoriser la sortie » (`fleet.manage`) sur un véhicule : une **période** (début–fin, ex. samedi 8 h–18 h ; tout lieu permis pendant ce temps) ou un **lieu temporaire** (point + rayon posé sur la carte, avec date de fin, ex. le garage). Raison obligatoire, auditée, listée sur la fiche ; peut être annulée. Pendant une autorisation, pas d'alerte hors zone ni de silence ; débranché et alertes OBD restent actives. Une alerte hors zone déjà ouverte peut être « autorisée après coup » (elle se ferme avec la raison). Table `fleet_permits` (vehicle, kind period|place, starts_at, ends_at, lat, lon, rayon, raison, créé par).
- **Réseau** : le récepteur est livré même si le chemin réseau n'est pas prêt ; la page Réglages montre « aucune connexion reçue ».

## Laissé au constructeur

- Découpage exact des trajets (seuils d'arrêt), structure interne des fichiers, détails de l'interface dans le style du portail (skill `design-taste-frontend`), table complète des IO, valeurs par défaut fines.

## Appels du concepteur (à vérifier par Alexandre)

- Conservation 90 jours (positions brutes) / 2 ans (trajets, alertes, résumés).
- Tolérance 45 min autour des heures de travail ; 10 min hors zone avant l'alerte ; silence 2 h ; SOC 20 %.
- Domicile posé sur la carte (pas de géocodage externe), stocké sur le véhicule et non dans le profil de l'employé.
- Pas d'UDP, pas de TLS dans cette version.
- Menu Flotte dans Centre de commande.
