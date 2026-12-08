# HexaPulse : le RMM d'AKAB et son agent — analyse et recommandations

État : la **page** HexaPulse (Mes outils TI) existe et la table `hexapulse_agents` est prête. **L'agent n'est pas encore écrit** ; ce document décide comment le faire.

## 1. CouchDB + LiveSync pour l'agent ? Non.

LiveSync réplique des *documents* entre appareils de confiance (parfait pour un coffre Obsidian). Pour un agent installé chez des clients, c'est le mauvais outil :

| Besoin de l'agent | CouchDB / LiveSync | HTTPS + WebSocket vers le portail |
|---|---|---|
| Un poste ne voit **que** ses propres données | Possible (rôles par base, validation des documents) mais lourd : une base par poste ; un poste compromis garde un accès en écriture à des données partagées | Le serveur contrôle chaque requête (jeton par poste, droits dans l'API) |
| Commandes en direct (script, redémarrage, élévation) avec réponse | Pas de notion de commande/réponse/délai ; il faut l'inventer | Canal WebSocket : le serveur pousse, l'agent répond, avec accusé et expiration |
| Audit, droits, journal d'activité du portail | Contourne tout cela | Tout passe par les mêmes routes et le même journal |
| Révocation immédiate d'un poste volé | Supprimer un utilisateur CouchDB + purger | Un jeton révoqué = 401 à la prochaine requête |
| Un poste hors ligne | La réplication rattrape seule (point fort) | Le poste garde une petite file locale et renvoie au retour (facile) |
| Ressources | Réplication continue = plus de mémoire et de trafic | Un battement de cœur de quelques Ko par minute |

**Décision : l'agent parle à l'API du portail (HTTPS pour l'enregistrement et les rapports, WebSocket sortant pour les commandes), les données vont dans PostgreSQL.** Rien n'est ouvert vers le poste (pas de port entrant), donc compatible pare-feu client. CouchDB resterait utile seulement pour le coffre Obsidian.

## 2. Quel langage ? Rust (Go en solution de repli)

| Critère | **Rust** | Go | PHP / Node / Python |
|---|---|---|---|
| Taille du binaire | 2–5 Mo | 8–12 Mo | Il faut embarquer un runtime (30–100 Mo) |
| Mémoire au repos (ordre de grandeur, **à mesurer** avec un prototype) | ~5–15 Mo | ~5–20 Mo | 40–150 Mo |
| CPU en veille | quasi nul | faible (pauses du ramasse-miettes sous la milliseconde) | variable |
| Sécurité mémoire (agent **élevé**) | Garantie par le compilateur | Bonne (GC) | Dépend du runtime |
| API Windows (service, registre, WMI, jetons, UAC) | Crate `windows` officielle de Microsoft | Correct (`x/sys/windows`) | Faible |
| Multiplateforme (Windows, macOS, Linux) | Oui, un seul code | Oui | Oui mais runtime à installer |
| Vitesse de développement | Plus lente | Plus rapide | Rapide |
| Exemples du marché | Plusieurs agents récents | Tactical RMM, Tailscale, Datadog | — |

**PHP : non.** Il n'a pas été conçu pour un processus qui tourne 24 h/24 sur un poste, sans serveur web, et il faudrait livrer l'interpréteur chez chaque client.

**Verdict nuancé (après revue critique)** : le langage n'est pas le vrai risque. Les gels viennent d'appels WMI / Windows Update bloquants et de travail non borné, pas du ramasse-miettes ; et la sécurité d'un agent SYSTÈME dépend surtout de la conception de la signature et de l'élévation (sections 4, 5 et 8). **Rust** reste défendable (binaire minuscule, bugs mémoire interdits en code sûr, mais les appels à l'API Windows restent du `unsafe`) **si quelqu'un l'entretient à l'interne ; sinon Go** (Tactical RMM, Tailscale, Datadog) réduit le risque de maintenance. Les chiffres du tableau sont des ordres de grandeur : écrire un prototype de 1 jour dans chaque langage et mesurer avant de trancher.

## 3. Principes pour que l'agent soit léger et ne gèle jamais un poste

- Un seul processus, deux ou trois fils : **boucle de battement de cœur** (toutes les 60 s, quelques Ko), **inventaire** (matériel et logiciels une fois par jour, correctifs toutes les heures), **canal de commandes** (WebSocket, reconnexion avec attente croissante et aléa).
- **Priorité basse** pour tout travail (priorité de processus et d'E/S « arrière-plan » sous Windows), jamais deux tâches lourdes en parallèle, plafond de mémoire et de CPU **imposé par le système** (Job Object Windows avec limite de mémoire et de taux CPU), pas par l'agent sur lui-même.
- Aucune analyse de disque complète, aucun scan de fichiers : on lit les compteurs du système (WMI/ETW, `/proc`) qui sont déjà là.
- Mises à jour de l'agent **signées** et progressives (anneaux : 1 poste test → 5 % → tous), avec retour arrière automatique si le nouvel agent ne se reconnecte pas.
- Si le serveur est injoignable, **l'agent ne fait rien de plus** : file locale bornée (ex. 1 Mo), puis on jette le plus ancien.

## 4. Sécurité (l'agent sera une porte d'entrée : on le conçoit comme tel)

1. **Enrôlement** : un code à usage unique, lié à un client et expirant (ex. 24 h), généré par un technicien dans le portail. L'agent l'échange contre un **jeton d'appareil** aléatoire ; seul son SHA-256 est gardé côté serveur (`hexapulse_agents.token_hash`, déjà prévu). Révoquer = supprimer le hachage.
2. **Transport** : TLS uniquement, vérification stricte du certificat, épinglage de l'autorité du portail ; aucun port entrant sur le poste.
3. **Commandes signées** : chaque commande est signée par le portail (clé Ed25519), avec identifiant unique, expiration courte et droit exigé ; l'agent refuse ce qui n'est pas signé, expiré ou rejoué. **Pas de shell arbitraire par défaut** : des actions nommées (redémarrer, installer un correctif, exécuter un script *approuvé et versionné*), chaque exécution **journalisée** (qui, quel poste, quoi, résultat) dans le journal d'activité du portail.
4. **Droits dans le portail** (à ajouter avec les actions) : `hexapulse.view` (déjà là), `hexapulse.enroll`, `hexapulse.run` (scripts), `hexapulse.elevate` (réservé aux administrateurs) ; une clé d'API ne peut jamais porter les droits d'exécution (même règle que pour `admin.*`).
5. **Données** : l'agent envoie matériel, correctifs, antivirus, espace disque. **Jamais** de contenu de fichiers, de frappes ni de captures d'écran sans fonction explicite, visible par l'utilisateur et consignée.
6. **Anti-altération** : service Windows sous SYSTÈME, répertoire protégé (ACL), détection d'arrêt/suppression signalée au portail.

## 5. « Auto-élévation » (type AutoElevate) — approche proposée

Principe : un utilisateur standard demande à exécuter un programme qui exige les droits d'administrateur ; **le service de l'agent (SYSTÈME) décide**, pas l'utilisateur.
1. Un petit programme dans la barre des tâches (ou un clic droit « Exécuter avec approbation AKAB ») envoie la demande au service par un canal local protégé (tube nommé accessible à l'utilisateur, mais le service vérifie le jeton de l'appelant).
2. Le service applique **les règles du portail** : programme connu (empreinte SHA-256 + éditeur signé) sur liste autorisée du client → exécuté avec élévation **sans demander** ; inconnu → demande d'approbation au technicien (notification + bouton Approuver/Refuser, avec expiration) ; interdit → refusé.
3. Élévation faite par le service pour **cette exécution seulement** (processus enfant avec jeton élevé), jamais en donnant l'administrateur à l'utilisateur. Toute demande et décision est journalisée.
4. Cette fonction se construit **après** l'inventaire et les commandes simples : c'est la plus sensible de toutes et elle demande une revue de sécurité à part.

## 6. Feuille de route proposée

1. **Fait** : page HexaPulse (client, source Datto / HexaPulse / les deux, détails par source), table des agents, API de lecture.
2. **Prototype d'agent (Rust, Windows)** : enrôlement par code, battement de cœur, inventaire de base ; l'appareil apparaît dans la page avec la pastille « H ». Cible : binaire < 5 Mo, < 15 Mo de mémoire.
3. Correspondance automatique avec Datto (par nom + client, déjà prise en charge) et pastille « les deux ».
4. Canal de commandes signées (redémarrer, vérifier les correctifs), journal d'activité, droits `hexapulse.run`.
5. Mises à jour automatiques signées par anneaux.
6. macOS et Linux.
7. Auto-élévation (section 5) avec revue de sécurité indépendante.
8. Quand HexaPulse couvre Datto : choisir quoi garder, sans urgence (les deux fonctionnent côte à côte).

## 7. Ce qu'il faut décider avant de commencer l'agent

- Rust (recommandé) ou Go ? Qui maintiendra le code ? Si personne ne connaît Rust à l'interne, Go réduit le risque de maintenance.
- Signature de code Windows (certificat EV ou OV) : sans elle, SmartScreen et certains antivirus se méfieront de l'installeur — à budgéter dès le départ.
- Hébergement de l'adresse publique du portail pour les agents (déjà `PUBLIC_URL`) et son certificat.

## 8. Corrections après revue critique (à intégrer avant d'écrire l'agent)

**Commandes signées (4.3)**
- L'enveloppe signée lie : identifiant d'agent cible, client, action **et ses arguments**, empreinte du script, demandeur, approbateur, expiration, numéro de séquence. Une commande valide ne doit jamais fonctionner sur un autre poste.
- Anti-rejeu **persistant** (séquence par agent gardée sur disque), pas seulement en mémoire ; tolérance à la dérive d'horloge.
- **Où vit la clé de signature** : jamais sur le serveur web seul. Clé de commandes ≠ clé de mises à jour, stockées dans un KMS/HSM ou signées hors ligne, avec rotation prévue. Sinon une compromission du portail = exécution à distance sur tout le parc.
- Un « script approuvé » est un shell en pratique : signer l'**empreinte du contenu**, approbation par **deux personnes** pour les scripts.

**Enrôlement et jeton (4.1)**
- Code de 256 bits, échangé **une seule fois** de façon atomique, limité en débit. Jeton d'appareil protégé par DPAPI (ou TPM), jamais dans un fichier lisible. Révoquer coupe aussi le WebSocket ouvert.
- Épinglage TLS : épingler la clé publique (SPKI) avec des clés de secours, pas l'autorité ; prévoir le comportement derrière les pare-feu qui inspectent TLS et les proxys (WinHTTP/WPAD).

**Auto-élévation (5)**
- Un utilisateur standard n'a pas de jeton élevé à « donner » : le service (session 0) lance le processus **dans la session de l'utilisateur** (`WTSQueryUserToken` + `CreateProcessAsUser`) avec un jeton élevé qu'il fabrique lui-même. À concevoir avec soin.
- Tube nommé : DACL explicite, vérification de l'appelant (PID, chemin de l'image, signataire, session), pas le PID seul (course possible).
- **TOCTOU** : ne pas calculer l'empreinte puis lancer le chemin d'origine ; copier dans un dossier protégé, vérifier, lancer la copie. Arguments liés à l'approbation. Interdire les interpréteurs et programmes détournables (cmd, powershell, rundll32, msiexec, mshta). Épingler l'empreinte du **certificat** du signataire, pas son nom. Environnement et chemins de DLL nettoyés.
- Une règle « autoriser sans demander » est un point de défaillance unique (liste compromise, fatigue d'approbation) : limiter la liste, journaliser, alerter sur toute nouvelle entrée, expiration des règles.

**Mises à jour (6)**
- Signature vérifiée sur le binaire **et** le manifeste ; version minimale **anti-retour-arrière** (un retour arrière automatique ne doit pas permettre de réinstaller une version vulnérable) ; dossier du service non modifiable par les utilisateurs, chemin entre guillemets.

**Ne jamais geler un poste**
- Délai maximal et arrêt forcé sur chaque appel WMI, Windows Update et sous-processus (une recherche WUA peut durer des minutes : hors heures de travail, avec aléa).
- Surveillant interne (watchdog), politique de récupération du service avec attente croissante en cas de plantage en boucle.
- Veille, hibernation, changements de réseau.
- File hors ligne : jeter d'abord les rapports, **jamais** les résultats de commandes ni l'audit.
- Faux positifs antivirus pour un binaire SYSTÈME qui se met à jour et lance des processus : signature de code (un certificat EV ne donne plus de réputation SmartScreen instantanée ; vérifier l'état actuel et envisager la signature dans le nuage) et dépôt auprès de Microsoft Defender.
- Essais de longue durée (plusieurs jours) sur un poste à peu de mémoire en surveillant poignées et fils ; **interrupteur d'arrêt à distance** et désinstallation testée.
