# Flotte — bilan de construction (2026-12-12)

Branche locale `feat/fleet` (worktree `C:\Github Dev Folder\portail-fleet`), partie de `master` abcc625. Rien n'est poussé ni fusionné.
Design : `docs/superpowers/specs/2026-12-12-flotte-design.md` · Plan : `docs/superpowers/plans/2026-12-12-flotte.md` · Guide du traceur : `docs/fleet-tracker-setup.md` · Section « Flotte » de CLAUDE.md.

## Ce qui est fait
- Droits `fleet.view` / `fleet.manage`, réservés aux administrateurs principaux ; jamais par clé d'API ni MCP.
- Migration 0235 (9 tables), récepteur TCP 5027 (Codec 8 / 8E, IMEI connus seulement, protections, accusé après écriture), enregistrement des positions / état / trajets / résumés journaliers.
- Règles d'alerte (hors zone hors heures, débranché, silence, code d'erreur, VÉ < 20 %, 12 V < 11,8 V), autorisations de sortie, purge (positions 90 j, le reste 2 ans), cloche toujours + courriel / Teams.
- Écrans : carte en direct (Leaflet + tuiles OpenStreetMap), fiche du véhicule (Trajets, État, Alertes, Données brutes), réglages (véhicules, zones, seuils, récepteur), autorisations.
- Tests : 880 passent, `npm run build` passe. Chaque tâche relue, plus une revue finale de toute la branche et sa vague de corrections.

## Décisions prises pendant la construction (à vérifier)
| Décision | Si c'est faux |
|---|---|
| Positions sans GPS gardées (`gps_valid = false`), jamais utilisées comme position, trajet ou zone | rien de perdu |
| Date de trame invalide → remplacée par l'heure de réception (+1 ms par enregistrement), l'originale gardée dans `io._tsRaw` | ordre approximatif pour ces trames |
| Débranchement lu sur IO 66 (tension de la prise du traceur) ; 12 V lu sur IO 51 (repli 66) | alerte manquée ou en trop |
| Écritures d'un même véhicule faites une à la fois (une seule instance) | aucun |
| Cloche toujours envoyée, impossible à couper | aucune |
| Silence ignoré quand le récepteur est arrêté ; période de grâce après son démarrage | une vraie panne au démarrage détectée 10 min plus tard |
| « Autoriser après coup » crée une autorisation jusqu'au début de la prochaine journée de travail | véhicule non surveillé hors zone cette nuit-là |
| Heures des autorisations saisies en heure du Québec | aucun pour une équipe au Québec |
| Liste des conducteurs par une route propre à la Flotte (`/api/fleet/staff`) | aucun |
| Nginx Proxy Manager (Stream) cache l'adresse des traceurs : préférer une redirection de port du routeur | limites par adresse appliquées à tous les traceurs |

## À faire avant ou au premier branchement
1. Politique d'utilisation du véhicule signée (Loi 25).
2. Ouvrir le port 5027 vers le serveur Debian (redirection du routeur de préférence) ; `FLEET_PUBLISH` dans `.env` si besoin.
3. Créer le véhicule et l'IMEI dans Flotte › Réglages avant de brancher.
4. Configurer le traceur (`docs/fleet-tracker-setup.md`) : **le protocole par défaut est UDP, le mettre en TCP** ; codec 8 Extended. Certains identifiants sont marqués « à vérifier dans Configurator ».
5. Regarder Flotte › Données brutes : ce que la Bolt 2019 envoie vraiment (SOC, codes d'erreur), et si la prise OBD se coupe à l'arrêt.

## Petites choses laissées pour plus tard (non bloquantes)
Calendrier strict sur `?day=`, 404 pour un véhicule inconnu sur les lectures, double clic sur « Autoriser après coup » = deux autorisations, quelques polissages d'écran (attribution non réactive à la langue, titre de marqueur au renommage), test d'échec de purge.
