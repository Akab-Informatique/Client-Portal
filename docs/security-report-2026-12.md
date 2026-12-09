# Rapport de sécurité — Portail AKAB (5 décembre 2026)

## Portée et méthode
Revue « boîte blanche » du code (API, droits, sessions, intégrations, portail client), tests d'intrusion automatisés sur une copie locale (appel de ~460 routes GET et ~660 routes d'écriture avec différents profils : anonyme, mot de passe seul sans MFA, client, technicien, vue-comme-client, clé d'API), recherche d'injection (SQL, commandes, SSRF, XSS), audit des dépendances (`npm audit`) et des secrets commités. Rien n'a été testé contre la production ni contre les vrais comptes tiers (QuickBooks, Microsoft, etc.).

## Verdict
Les fondations sont solides : **aucune fuite entre clients, aucune route staff accessible à un client, aucune injection SQL ou exécution de commande, MFA appliqué partout, aucun secret dans git**. Les risques réels viennent surtout de **la confiance accordée aux courriels entrants**, de **droits administratifs très puissants** et de **quelques réglages de déploiement**.

## Ce qui a été vérifié et est sain
- Isolation des clients (billets, factures, contrats, utilisateurs, intégrations) : testée avec deux entreprises, tout est 404 entre elles.
- Contrôle d'accès : chaque route est protégée côté serveur ; vue-comme-client en lecture seule ; clés d'API limitées à l'intersection de leurs droits et de ceux du propriétaire.
- Sessions (jeton aléatoire hashé, expiration 12 h / 4 h d'inactivité), mots de passe (scrypt), liens de réinitialisation à usage unique, CSRF, cookies httpOnly/Secure, push d'approbation (numéro à comparer + passkey).
- Hôtes externes fixes (pas de SSRF depuis un champ client), téléchargements en pièce jointe, nettoyage HTML strict, Stripe/OAuth/liens de paiement signés.
- Pas de traces d'erreur exposées.

## Trouvailles et état

| # | Gravité | Problème | État |
|---|---|---|---|
| 1 | **Élevée** | **Usurpation par courriel** : un courriel dont le sujet contient un numéro de billet (devinable) ajoutait une note visible du client sur le billet de n'importe quelle entreprise, et rouvrait le billet. L'expéditeur n'est jamais vérifié (pas de SPF/DKIM). | **Corrigé** : une réponse n'est acceptée que si l'expéditeur est un contact ou le domaine de l'entreprise du billet. Reste vrai : un nouveau billet est attribué par adresse/nom/téléphone/domaine sans preuve — les techniciens doivent traiter un courriel comme non vérifié (ex. « réinitialiser mon MFA »). |
| 2 | **Élevée** | `admin.staff` équivaut à administrateur global : peut se donner le rôle global-admin, réinitialiser mots de passe/MFA du personnel non principal. | **À décider** : ne donner ce droit qu'aux administrateurs principaux. |
| 3 | **Élevée** | `admin.clients` peut prendre le contrôle de n'importe quel compte client (mot de passe, courriel, rôles). | **À décider** : même règle, très peu de personnes. |
| 4 | Moyenne | Un usager client sans fiche contact pouvait lire les billets d'un collègue de son entreprise en changeant son propre nom. | **Corrigé** (plus de rattachement par nom). |
| 5 | Moyenne | Une clé d'API portant `phone.use` lisait le mot de passe SIP du technicien ; `tv.manage` donnait les clés des écrans. | **Corrigé** (droits et routes interdits aux clés). |
| 6 | Moyenne | Le rôle Technicien par défaut a `inky.release` : peut libérer la quarantaine de n'importe quel client INKY. | **Corrigé** (décision : les techniciens libèrent chez tous les clients ; la quarantaine d'AKAB même demande le nouveau droit `inky.releaseAkab`, administrateurs seulement). |
| 7 | Moyenne | Les fichiers de billets ne sont jamais « internes » : un technicien délégué du client peut télécharger tous les fichiers d'un billet (y compris envoyés/téléversés par AKAB). | **À corriger** (prévoir un drapeau interne à l'ajout). |
| 8 | Moyenne | `clientview.use` (voir comme client) lit les données de tout client sans droit comptabilité/CRM ; audité mais très large. | **À décider** : réserver aux administrateurs. |
| 9 | Moyenne | Boîte de réception des factures fournisseurs : accepte n'importe quel expéditeur (désactivée par défaut). | **Corrigé** : liste d'expéditeurs permis (adresses ou @domaines), obligatoire pour activer la boîte ; tout autre expéditeur est mis de côté sans être lu. |
| 10 | Basse | L'IP affichée sur le téléphone lors d'une approbation push pouvait être falsifiée (en-tête X-Forwarded-For). | **Corrigé**. |
| 11 | Basse | Clé d'API non révoquée au changement de mot de passe/MFA du propriétaire, sans limite d'IP, contourne le MFA. | **Corrigé** : toutes les clés du propriétaire sont révoquées à un changement ou une réinitialisation de mot de passe, une réinitialisation du MFA ou une désactivation (journalisé). Reste : pas de limite d'IP. |
| 12 | Basse | MFA : 8 essais / 15 min en mémoire seulement ; un attaquant connaissant le mot de passe peut verrouiller l'usager. | Acceptable ; surveiller. |
| 13 | Basse | Liens externes (INKY, SharePoint) non validés. | **Corrigé** (https seulement). |
| 14 | Basse | Un client avec `clientAdmin.manageUsers` peut réactiver un compte désactivé par AKAB. | À décider. |
| 15 | Info | Liens publics signés (paiement, carte, infolettre) n'expirent jamais ; SSRF aveugle possible par un administrateur principal (test téléphonie/SMTP) ; audit : lecture limitée aux 100 dernières lignes ; CSP avec `unsafe-inline` pour les styles. | Connu, faible risque. |

## Dépendances (CVE)
`npm audit` : 12 vulnérabilités au départ (hono, @hono/node-server, nodemailer, zod, react-router, sanitize-html…). **Mises à jour appliquées** : il en reste 5 (1 faible, 4 modérées) : `@simplewebauthn/server` (faible, saut de version majeure à évaluer) et des outils de développement seulement (`drizzle-kit`/`esbuild`, jamais en production).

## Actions pour vous (déploiement)
1. **Port 3000** (voir INSTALL.md, « Network security ») : `docker-compose.yml` le publie sur toutes les interfaces si `APP_PUBLISH` n'est pas défini. Définir `APP_PUBLISH=<IP du serveur>:3000` et bloquer le port au pare-feu, pour que seul Nginx Proxy Manager y accède (sinon on peut falsifier les en-têtes d'IP).
2. **`TRUSTED_PROXY_IPS`** : mettre l'IP de Nginx Proxy Manager, sinon toutes les limites par IP et les journaux voient une seule adresse.
3. Courriel entrant : ajouter SPF/DKIM/DMARC stricts sur le domaine, et envisager de n'accepter que les expéditeurs connus.
4. Garder « Boîte des factures fournisseurs » désactivée tant que l'expéditeur n'est pas restreint.
5. Faire tourner les clés d'API et la clé du téléphone si elles ont déjà été exposées.
6. Décider les points « À décider » ci-dessus (je n'ai pas modifié les droits par défaut sans votre accord).
