# Flotte : configurer un traceur Teltonika FMM00A

Guide pour Alexandre. Le portail (Centre de commande › Flotte) reçoit les positions d'un traceur Teltonika FMM00A branché sur le port OBD d'un véhicule (premier cas : Chevrolet Bolt 2019). Les numéros de paramètres viennent du wiki Teltonika, pages FMM00A (« Parameter list », « GPRS settings », « Data acquisition settings », « SMS/Call settings »). Ce qui n'a pas pu être confirmé est marqué **à vérifier dans Configurator**.

## 1. Avant de commencer

- Une carte SIM avec données et son **APN** (auprès de l'opérateur).
- Une adresse que le traceur atteint : un nom DNS (recommandé) ou l'IP publique du bureau.
- Le port **TCP 5027** ouvert vers le serveur Debian du portail. Préférer une **redirection de port du routeur directement vers l'hôte Debian, port 5027**. Un « Stream » de Nginx Proxy Manager cache l'IP réelle des traceurs : toutes les connexions semblent venir de l'hôte NPM, donc les limites et blocages par IP du récepteur s'appliquent à tous les traceurs à la fois. Voir INSTALL.md, « Fleet tracker port ».
- Dans le portail : Flotte › Réglages, créer le véhicule et ajouter le traceur avec son **IMEI (15 chiffres)**. Un IMEI inconnu est refusé.
- **Loi 25** : avant de brancher, l'employé doit avoir été avisé par écrit de la géolocalisation continue et avoir signé la politique d'utilisation du véhicule.

## 2. Configurator (USB)

Dans Teltonika Configurator (traceur branché en USB), onglet **System / GPRS** :

| Réglage | Valeur | ID du paramètre |
|---|---|---|
| GPRS context | Enable | 2000 |
| APN | celui de la SIM | 2001 |
| Server domain | nom DNS ou IP du portail | 2004 |
| Port | 5027 | 2005 |
| Protocol | **TCP** (0 = TCP, 1 = UDP ; la valeur par défaut du wiki est 1, UDP : à changer) | 2006 |
| Data protocol (Protocol Settings) | **Codec 8 Extended** (0 = Codec 8, 1 = Codec 8 Extended) | 113 |
| Open link timeout | valeur par défaut (5 s selon le wiki) | 1000 |

**Acquisition des données** (réseau « Home », secondes) :

| État | Réglage | Valeur voulue | ID |
|---|---|---|---|
| Arrêté | Min Period | 3600 (1 h) | 10000 |
| Arrêté | Min Saved Records | 1 | 10004 |
| Arrêté | Send period | 3600 | 10005 (le wiki indique 120 par défaut) |
| En mouvement | Min Period | 30 | 10050 |
| En mouvement | Min Distance | 200 m | 10051 |
| En mouvement | Min Angle | 15° | 10052 |
| En mouvement | Min Speed Delta | valeur par défaut (10) | 10053 |
| En mouvement | Min Saved Records | 1 | 10054 |
| En mouvement | Send period | court, par exemple 30 | 10055 |

« Movement source » (paramètre **138**) : 1 = Ignition, 2 = Movement, 4 = GPS. Choisir l'allumage ou le mouvement selon le comportement du port OBD de la Bolt.

Les réseaux Roaming (10105, 10155) et Unknown (10205, 10255) ont leurs propres périodes : les régler de la même façon si le véhicule peut sortir du réseau de l'opérateur.

**Éléments d'E/S (I/O) à activer** (Priority « Low » suffit, ajouter aussi « Send on change » pour l'allumage et le débranchement) : tension externe (66), allumage (239), mouvement (240), odomètre (16 ou 389), vitesse OBD (37 ; le 24 est la vitesse GNSS, visible seulement dans « Brut »), signal GSM (21), tension du véhicule (51), batterie du traceur (67), indicateur de débranchement (252), nombre de codes d'erreur (30) et codes (281), état de charge (410), SOC % (411), SOH % (1151), tension HV (1381). Ces IDs sont ceux que le portail décode ; **les identifiants de paramètres de chaque élément d'E/S (activation, priorité) sont à vérifier dans Configurator**, onglet I/O, car ils n'ont pas pu être confirmés. Les éléments OBD / VÉ dépendent du firmware et du protocole de la Bolt : ce que le véhicule envoie vraiment ne sera connu qu'à la première connexion.

## 3. Équivalent par SMS

Format d'un SMS de configuration : `<login> <mot de passe> setparam <id>:<valeur>;<id>:<valeur>`, ou deux espaces au début si aucun login n'est défini (wiki « SMS/Call settings » et exemple « Parameter list » : `setparam 1600:...`). Exemple pour les réglages réseau :

```
setparam 2001:<apn>;2004:<domaine>;2005:5027;2006:0;113:1
```

Acquisition en mouvement : `setparam 10050:30;10051:200;10052:15;10055:30`. Arrêté : `setparam 10000:3600;10005:3600`. La syntaxe exacte de `setparam` avec plusieurs paramètres et de `getparam` n'est pas détaillée par ces pages : **à vérifier dans Configurator** (ou la page des commandes SMS du wiki) avant de s'y fier. Les numéros de téléphone autorisés se règlent dans « SMS/Call settings ».

## 4. Vérifier dans le portail

Flotte › Réglages › état du récepteur : l'IMEI du traceur et l'heure de la dernière trame apparaissent. Ensuite, l'onglet « Brut » du véhicule montre les éléments d'E/S reçus, y compris ceux que le portail ne décode pas encore. Branché au véhicule, la carte doit montrer la position dans quelques minutes.

## 5. Comportement connu de la Bolt

Le port OBD peut être mis hors tension quand le véhicule est éteint : le traceur se tait alors. C'est pourquoi l'alerte « débranché » ne se déclenche que si le véhicule roule, a le contact ou est hors des zones, et l'alerte « silence » (2 h) que hors des zones.

## 6. Dépannage

| Symptôme | Piste |
|---|---|
| Rien n'arrive, IMEI absent du récepteur | Port 5027 non joignable (redirection, pare-feu), mauvais domaine, protocole resté en UDP (2006), APN erroné, SIM sans données |
| Le récepteur refuse l'IMEI | IMEI inconnu ou traceur inactif dans Réglages ; IMEI doit avoir 15 chiffres |
| Connexions bloquées | Plus de 10 échecs en 1 min depuis la même IP : si NPM Stream est utilisé, tous les traceurs partagent l'IP de NPM |
| Positions sans I/O OBD ou VÉ | Éléments d'E/S non activés, ou la Bolt ne les envoie pas (voir « Brut ») |
| Alerte silence après un redémarrage du portail | Délai de grâce de 10 min après le démarrage du récepteur |
| Trames reçues mais pas de ack | CRC invalide : aucun accusé, le traceur renvoie |
