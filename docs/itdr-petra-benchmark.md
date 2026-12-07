# AKAB ITDR, benchmark Petra Security (référence de fonctionnalités et de visuel)

Rédigé le 2026-12-07 pour Jonathan, qui continue la section **AKAB ITDR** (Mes outils TI). But fixé par Alexandre : que notre ITDR offre presque toutes les fonctionnalités de Petra Security (petrasecurity.com) et suive la même logique d'écrans.

**Règle** : on reprend les **fonctionnalités, l'organisation des écrans et les principes de conception**. On ne copie pas le logo, le nom, les textes, les images ni la police payante de Petra. Notre ITDR garde la marque AKAB :
- encre `#0a0a0b`, papier `#f4f4f1`, dégradé or ;
- polices Bricolage Grotesque et Instrument Sans ;
- textes FR + EN dans `src/i18n`.

## Sources et méthode (trois vérifications)

1. **Agent 1** a lu le site public et la documentation (55 pages, index `https://www.petrasecurity.com/docs/llms.txt`), le changelog, G2, Capterra et les pages de comparaison des concurrents.
2. **Agent 2** a fait un inventaire indépendant : sitemap, chaque page, recherche web.
3. **Moi (navigateur)** :
   - lecture du site et des 52 pages de doc ;
   - relevé des descriptions de **toutes** les captures (alt) ;
   - examen de **9 vraies captures de l'application** (CDN de la doc, `mintcdn.com/petrasecurity-7f411ce9/...`) ;
   - relevé des couleurs et polices réelles du site (CSS calculé).

Légende : **[C]** confirmé par une source ou une capture, **[I]** déduit.

Pages utiles :
- `/docs/welcome`, `/docs/changelog`, `/docs/what-petra-alerts-on`, `/docs/remediation/how-to-remediate`, `/docs/reporting/posture-report` ;
- `/msps`, `/scan`, `/petra-vs-huntress`, `/petra-vs-blackpoint`, `/petra-vs-saas-alerts`.

L'application elle-même (`app.petrasecurity.com`) demande une connexion : rien n'y a été lu.

---

## 1. Positionnement

- **« ITDR 2.0 »** pour Microsoft 365 / Entra, pensé pour les MSP (multi-locataires). [C]
- **Trois piliers** [C] :
  - détection comportementale (« l'intention de l'attaquant », pas la géolocalisation) ;
  - remédiation de bout en bout ;
  - forensique complète avec rapports prêts pour le client.
- **Promesse** : très peu de faux positifs. Petra **n'alerte que sur une vraie compromission** de compte. [C]
- **Exemple de la page d'accueil** : accès de l'attaquant pendant 3 minutes, détection 5 secondes après la publication des journaux Microsoft, confinement 1 seconde plus tard. [C]
- **Offre d'entrée « Scan »** [C] :
  - analyse forensique des **6 derniers mois** de journaux M365 ;
  - 5 min d'installation, résultat en 48 h, PDF ;
  - 14 jours de surveillance inclus.
- **Facturation** [C] :
  - par utilisateur payant, soit une identité qui a au moins une licence M365 non gratuite (compté sur tous les locataires du MSP) ;
  - les utilisateurs sans licence sont quand même surveillés ;
  - environ 4 $/utilisateur/mois selon Capterra [I] ;
  - synchronisation de la facturation avec ConnectWise, Autotask et Halo.
- **Équipe de veille Petra 24/7** (option « Petra Response » par locataire) : elle fait elle-même les étapes 1 à 3 de la remédiation. [C]

## 2. Ce sur quoi Petra alerte, et ce qu'il ignore (principe clé)

**Alerte** [C] :
- une compromission **en direct**, tout de suite ;
- les compromissions **historiques** trouvées par le Scan d'un nouveau locataire, en un seul courriel résumé.

**N'alerte PAS** [C] :
- connexions échouées ;
- pulvérisation de mots de passe arrêtée par la MFA (visible dans une vue séparée, option bêta « Password Leaks ») ;
- clics de liens ;
- hameçonnage entrant seul ;
- connexion d'un endroit inattendu (la géolocalisation IP est jugée peu fiable) ;
- IP des centres de données Microsoft ;
- **persistance résiduelle** d'un incident déjà réglé : elle va dans une section « Leftover Persistence » sans notification.

**Conséquence pour nous** : aujourd'hui, nos 15 détections créent chacune une alerte. Petra sépare plutôt deux couches :
- **(a) les incidents**, peu nombreux et toujours un vrai compte compromis ;
- **(b) les vues d'information**, qui ne déclenchent pas d'alerte : attaques ratées, activité rare, risques Microsoft P1/P2, posture.

**Grille pour décider si un compte est compromis** (doc « Is A User Compromised? ») [C] :
- 14 jours de connexions, jusqu'à 30–60 si une IP revient.
- Signes de compromission :
  - connexion réussie d'un endroit inexpliqué ;
  - connexion depuis un hébergeur ou centre de données (pas Microsoft) ;
  - connexion depuis un appareil inconnu ;
  - **changement de comportement combiné à une action d'attaquant** : nouvelle règle de boîte, consentement OAuth, envoi d'hameçonnage, accès à des fichiers inhabituels.
- Faux positifs listés :
  - Wi-Fi d'avion ;
  - géolocalisation des opérateurs mobiles (vérifier l'ASN) ;
  - VPN ;
  - usurpation « Direct Send » ;
  - pulvérisation arrêtée par la MFA ;
  - défis MFA de précaution ;
  - IP Microsoft ;
  - clients bizarres (Tesla, IoT, M365 Chat Client).

## 3. Détections, étiquettes et sources de données

**Données lues** [C] :
- connexions Entra (utilisateurs **et principaux de service**) ;
- audit Exchange : lu, envoyé, créé, mis à jour, suppression douce ou définitive, règles de boîte, **dossier de courriel synchronisé** ;
- SharePoint / OneDrive : partage externe, permissions, fichiers ;
- Teams ;
- méthodes d'authentification ;
- inscriptions d'appareils ;
- permissions et inscriptions d'applications ;
- rôles d'annuaire ;
- DKIM, permissions de boîte aux lettres, **connecteurs entrants** ;
- clics d'URL.

**Enrichissement de chaque IP** [C] : FAI / ASN, ville, région, pays, étiquette **Data Center** ou **Proxy** (petite pastille à côté de l'IP), **IP partagée de l'entreprise**, géolocalisation corrigée.

**Types d'incident et étiquettes vus** [C] :
- Pastilles de résumé :
  - Caused by Phishing ;
  - Sent Out Emails ;
  - Sensitive Data Accessed ;
  - Used Inbox Rules ;
  - Malicious App ;
  - Account Weaponized For SharePoint Phishing Campaign.
- Types : Live (en direct) et Autopsy (trouvé après coup).
- Étiquettes :
  - Dwell Time ;
  - Email Folder Synced ;
  - « Attacker Retains Password » (sessions révoquées mais mot de passe pas changé) ;
  - Attacker Found Late ;
  - Phish ;
  - étoile SOC.
- Incidents « Rogue Apps » et « Remnant Inbox Rule ».
- **Méthode d'attaque** (comment les identifiants ont été volés) :
  - mot de passe + MFA volés (AiTM) ;
  - mot de passe volé sans MFA ;
  - hameçonnage par code d'appareil ;
  - pulvérisation puis connexion sans MFA.
- Attaques ratées étiquetées par type :
  - Legacy Auth, Password Spray, Highly Suspicious IP ;
  - trousses AiTM nommées « Hornet » ;
  - attaques visant les ressources Azure.

**Logique de détection** : non publiée (« contactez Petra »). Aucun seuil de voyage impossible n'est donné.

## 4. Écrans de l'application (vus sur les captures réelles)

### Navigation [C]
- **Une barre noire en haut, pas de menu latéral**, contenu sur fond blanc.
- Dans la barre, de gauche à droite :
  - logo ;
  - **sélecteur de locataire** (« All Tenants » ou « Acme Corp » avec une pastille bleue « Demo ») ;
  - onglets **Incidents · Reporting · Leaks · Policies · Posture · Marketing · Portal · Settings** (les versions plus anciennes n'ont que Incidents · Reporting · Settings) ;
  - à droite, **Search ⌘K** ;
  - bouton blanc **+ Add Tenant** ;
  - avatar.
- **Fil d'Ariane** sous la barre : Tenants › Acme Corp › Incidents › nom de l'utilisateur.

### Accueil multi-locataires (« All Tenants ») [C]
- **All Tenants Statistics** :
  - 4 tuiles (Total Logs 48.2M, Failed Attacks 1.3K, Uncommon 2.5K, Incidents 37 ; la tuile Incidents est en bleu) ;
  - **Log Sources** : 5 cartes Entra, Exchange, SharePoint, Teams, Others, chacune avec son nombre d'événements et un **point vert** quand la source arrive ;
  - « As of 0m ago » et « Last 90 days ».
- **Incident Response Overview** :
  - carte bleue « 24/7 SOC Response — Enabled (12/12) » ;
  - grille des **méthodes de notification** configurées : Slack, Email, Text, Teams, CW PSA, First Call, Second Call.
- **Cross tenant actions** : boutons Manage applications · Stale devices · Domain spoofing scan · Phish removal.
- **Tableau des locataires** :
  - recherche « Search by tenant name » et bouton « Manage tenants » ;
  - colonnes Name · Total Users · Billable Users · Entra Environment (Hybrid AD / Entra ID) · Tenant Status (barre de 4 segments verts + « Monitoring ») · **24/7 SOC Response** (interrupteur par locataire).
- **Suivi d'intégration du locataire** (« pizza tracker ») : les étapes d'un locataire en cours d'ajout.

### Liste des incidents [C]
- Titre « Acme Corp. Incidents » et recherche « by email, user name, or tenant ».
- Colonnes **User · Tenant · Raised At · Status** (pastille verte « Remediated ») **· Type** (Live / Autopsy) **· Analyst Summary**.
- La colonne Analyst Summary affiche les **pastilles colorées** de la section 3, chacune avec une icône (hameçon, courriel, fichier, entonnoir, bouclier).
- Une section « Leftover Persistence » est séparée.

### Page d'un incident (ordre de haut en bas) [C]
1. **En-tête** : nom de la personne, entreprise, pastille d'état (Remediated) ; boutons **Contact Support · Anonymize · Download Report** (noir).
2. **Incident Summary** :
   - les pastilles ;
   - 3 ou 4 puces en langage simple, avec liens sur les mots clés, par exemple « La personne a été hameçonnée par un courriel intitulé … », « L'attaquant a utilisé une application malveillante … », « L'attaquant a accédé à des données sensibles », « L'attaquant a créé une règle de boîte pour cacher son activité ».
3. **Attack Impact** :
   - phrase de durée : accès pendant X minutes, journaux Microsoft en retard de Y, attrapé Z secondes après, confiné W secondes plus tard ;
   - **4 cartes de couleur** : Accessed (bleu), Sent (jaune), Modified (violet), Deleted (rouge), chacune avec « n emails » et « n documents ».
4. **Remediation Actions**, panneau en étapes numérotées et cochées quand faites (avec la personne et l'heure) :
   1. Lock out the attacker : *Revoke Sessions & Lock Account*.
   2. Identify and quarantine other phish : liste des courriels semblables, *Mark as Phish*, retrait entre locataires, carte **Recover Deleted Emails** (Restored / Not restored / Unrecoverable).
   3. Disable persistence mechanisms : chaque règle de boîte (conditions / actions / exceptions, bouton *Re-enable Rule* une fois désactivée), App Registration (nom, App ID, Service Principal ID, *Disable Service Principal*), appareils, méthodes MFA malveillantes, connecteurs entrants, fichiers SharePoint, DKIM, permissions de boîte.
   4. Reset password : mot de passe généré et affiché ; avertissement pour les comptes hybrides (domaine local).
   5. Re-enable account.
   6. Classify incident : *Mark as Benign* / *Mark as Remediated*.

   En haut à droite du panneau : « Need help? Call a Petra analyst ».
5. **User Details** : UPN, courriel, création, titre, service, lieu, méthodes d'authentification.
6. **Activity** :
   - boutons Refresh, Export (Excel / zip par mois) et choix de dates ;
   - onglets **Timeline · Logins · Exchange · SharePoint · Teams · Auth Methods · Devices · Permissions · Apps · URL Clicks** ;
   - colonnes Timestamp · Attacker Action · Attacker Target · IP Address (+ pastille Proxy / Data Center) · ISP · City · Region · Country.
   - **Pastilles d'action colorées** : Phish: Read (orange), Login: Pending MFA Challenge (jaune), Login: Successful (rouge), File Previewed (vert-bleu), Email: Read (bleu), **MSFT: Log Published** (gris), **Petra: Flagged Attacker Activity / Killed current sessions / Locked account** (vert), Login: Failed (jaune).
   - **Lignes de l'attaquant sur fond rose**.
   - Vue Résumé (par service) et vue Complète.
   - **Superposition de l'activité réelle de la personne** sur la chronologie de l'attaquant.
   - Filtres à choix multiples, « différent de », clic droit sur une valeur pour l'inclure ou l'exclure, filtre Proxy oui/non.
7. Panneaux de vérification rapide : Devices Added, Permissions Added, App Registrations Added (en rouge si non autorisés). Panneau Cross-Tenant Phish. **Email Interactions** : qui a ouvert, transféré ou supprimé un courriel donné.

### Reporting [C]
- En-tête « Reporting », choix de dates et bouton noir **Report Builder**.
- Onglets **Uncommon Activity · Failed Attacks · Spotlighted Investigations (Benign) · P1/P2 Risk Detections** (BETA).
- **Failed Attacks** :
  - **carte du monde** colorée par pays d'origine (orangé), avec un encadré « What to know » ;
  - Failed Attack Statistics : total, principaux pays, tactiques observées ;
  - **Timeline of Attack Campaigns** en barres violettes ;
  - **Top Targeted Accounts** : compte, « Targeted N times », pays, période, bande orange à gauche.
- **Run a Report** : Tenant Activity, Posture, Scan.

### Posture [C]
- Liste des rapports de posture par locataire : type (référence ou suivi), score, statut (Ready / Generating / Failed), actions Fix / Open / Retry.
- **Fix posture · nom du locataire** :
  - « Settings are read live from Microsoft. Score 42 (D) » ;
  - compte vert « 14 Secure », compte rouge « 14 Open » ;
  - filtres **All · Quick wins · Critical · Needs consent** ;
  - « Compared against … · Follow-up » et bouton **Open report editor** ;
  - groupes Accounts, Global Administrators, etc. Chaque ligne a une sévérité (HIGH / MEDIUM), un titre, une explication, une métrique (« 14 accounts on SMS »), une pastille d'état (Weak / Active / Off / Too many) et un bouton **Review**, **Grant access**, Fix, Deploy ou Guide.
- **31 contrôles** ; sévérités Critical / High / Medium / Low (critique = 4 fois le poids de bas) ; score en % avec bandes Weak 0–30, Moderate 31–60, Strong 61–80, Very strong 81+ et note A–F ; un suivi marque chaque contrôle Improved ou Drifted.
- Éditeur de rapport : aperçu PDF à gauche, réglages de page à droite.

### Policies (accès conditionnel) [C]
- Vue entre locataires.
- **Quelle stratégie a bloqué telle connexion**.
- Historique des versions avec différences, et **restauration** d'une version.
- « Petra Policies » (recommandations).
- **Simulateur avec test sur l'historique** (« backtest »).
- Analyse des stratégies en mode rapport seul.
- Rapport de stratégie PDF : note au client, case « demander l'approbation ».

### Autres écrans [C]
- **Leaks** (fuites de mots de passe) : détail non documenté.
- **Marketing / Marketing Hub** : rapports d'exemple en marque blanche, rapport de prospection (Scan).
- **Portal** : portail client en marque blanche [I : détail non documenté].
- **Admin d'un locataire** :
  - tableaux Devices (avec nombre de connexions), Apps (connexions utilisateur et appli), Auth methods, Directory roles ;
  - onglet Email : recherche par objet, sélection multiple, suppression.
- **Domain Spoofing** : bouton sur la page du locataire ; vérifie Direct Send, SPF, DMARC et DKIM ; produit un rapport PDF.
- **Settings** :
  - Notification Methods (par locataire) ;
  - Usage ;
  - Billing ;
  - Branding (logo, images des rapports) ;
  - Members :
    - rôles Admin, Full Member, Sales, External Guest, Billing ;
    - droits « Can Manage Tenants », « Can View Sensitive Tenants », « Is Read Only » ;
  - SSO et JIT, MFA ;
  - locataires co-gérés ;
  - **Sensitive Tenants** (le locataire du MSP lui-même, caché aux non-autorisés) ;
  - pause ou retrait d'un locataire ;
  - applications du locataire.

## 5. Notifications et intégrations [C]

- **Par locataire** :
  - courriel (adresses ou listes) ;
  - texto (y compris international) ;
  - **appel téléphonique en séquence de garde** (First Call, Second Call) ;
  - Teams ;
  - Slack (en-tête, locataire, identité, heure UTC, étapes faites, prochaines étapes, bouton vers le portail) ;
  - **billet PSA** (ConnectWise, Autotask, Halo, avec association locataire → entreprise du PSA) ;
  - **webhooks** (Zapier, Make, n8n, Power Automate).
- Bouton **Test Notification Methods**.
- Sans aucune méthode configurée : l'incident est seulement enregistré.
- **API REST** : locataires, usage, utilisateurs payants, incidents (curseur, du plus récent au plus ancien, pour un SIEM), attaques ratées, rapports de posture.

## 6. Intégration d'un locataire [C]

- Bouton **Add Tenant** dans la barre.
- Option 1 (recommandée) : **Microsoft Partner Center / GDAP** ; ajout en lot par cases à cocher, aucune action du client ; mise à jour des relations GDAP.
- Option 2 : un admin global du client approuve l'application Azure (parfois deux fois).
- GCC pris en charge ; GCC High et locataires gérés par GoDaddy non pris en charge.
- **Journaux d'audit activés automatiquement** à l'intégration ; une bannière « audit logs recently enabled » et la date apparaissent dans les statistiques du locataire.
- Scan de 6 mois sous 24–48 h ; **recherche d'attaquants déjà présents** ; surveillance immédiate.

## 7. Rapports PDF (tous en marque blanche) [C]

- Rapport de remédiation de menace (incident) : chronologie améliorée, méthode d'attaque, hameçonnage, note de l'analyste modifiable. Il existe aussi en **version caviardée**.
- Rapport de locataire **automatique mensuel** (configurable, peut inclure l'incident complet).
- Rapport Scan / prospection.
- Autopsie de 6 mois.
- Posture.
- Stratégie d'accès conditionnel.
- **Activité d'un utilisateur**.
- Usurpation de domaine.
- Retrait d'hameçonnage entre locataires.
- **Anonymiser un incident** (pour une démo).

## 8. Visuel (à adapter, pas à copier)

**Application** [C] :
- barre noire, contenu blanc, beaucoup d'espace ;
- cartes blanches avec une fine bordure grise et un titre en gras dans l'en-tête de la carte ;
- tableaux denses en petite police ;
- **pastilles de couleur** pour les états et les actions ;
- boutons secondaires blancs bordés, bouton principal noir ;
- très peu de couleur ailleurs : rouge / rose pour l'attaquant, vert pour remédié et pour les actions de Petra, bleu pour l'information, jaune / orange pour l'avertissement ;
- carte du monde et graphiques en orangé et violet.

**Site public** [C] :
- fond crème `#fbf4eb` / `#fffbf2`, texte `#191c1b`, gris `#4b5563` ;
- violet `#60168c` pour l'accent ;
- polices Aeonik Pro (texte), Aeonik Fono (chasse fixe), Tiempos (titres à empattement) ;
- images de rochers (« Petra » veut dire pierre).

**Pour nous** : garder **la structure**, soit :
- la barre d'onglets ;
- les cartes et tableaux denses ;
- le panneau de remédiation en étapes ;
- la chronologie aux pastilles colorées ;
- les 4 cartes d'impact ;
- la carte du monde.

Mais avec **nos** couleurs (thème sombre AKAB par défaut, encre et papier, or pour l'accent, rouge / vert / ambre pour les états) et **nos** polices.

---

## 9. Écarts avec notre AKAB ITDR actuel

**Ce que nous avons déjà** (commits d8511c5 → b59b714 ; `src/pages/itdr/`, `server/lib/itdr/`) :
- onglets Aperçu, Alertes, Identités, Connexions, Posture, Analyse (suspects), Rétro-analyse (30 jours), Courriels envoyés, Réglages, Locataires ;
- 15 détections (voyage impossible, nouveau pays, pulvérisation, force brute, authentification héritée, MFA ajoutée, admin sans MFA, rôle privilégié, règle de transfert, consentement OAuth risqué, accès conditionnel changé, utilisateur et connexion à risque Entra, nouveau compte admin, jeton anormal) ;
- score de posture (11 contrôles) ;
- actions : révoquer les sessions, désactiver, forcer le mot de passe, confirmer compromis / ignorer le risque, supprimer une règle de boîte ;
- billet dans la file Alertes, fenêtre surgissante, carte Teams, playbooks (surveiller puis agir), purge des courriels envoyés ;
- mode aperçu.

| # | Écart (Petra a, nous non) | Priorité |
|---|---|---|
| 1 | **Modèle « incident »** : un incident par compte compromis qui regroupe les alertes, avec types Live / Autopsy, état (ouvert, remédié, bénin), pastilles de résumé et résumé en puces. Nos alertes restent des signaux internes. | Haute |
| 2 | **Page d'incident** dans l'ordre de la section 4 : résumé, impact (4 cartes), panneau de remédiation en 6 étapes cochées avec personne et heure, détails de l'utilisateur, activité. | Haute |
| 3 | **Chronologie d'attaque unifiée** : connexions + Exchange + SharePoint + Teams + méthodes d'auth + appareils + permissions + applis + clics d'URL, pastilles colorées, lignes de l'attaquant en rose, superposition de la vraie personne, inclure / exclure en un clic, export. | Haute |
| 4 | **Enrichissement IP** : FAI / ASN, étiquette Data Center / Proxy / VPN, IP partagée de l'entreprise, IP Microsoft ignorées. Nos détections se fient surtout au pays. | Haute |
| 5 | **N'alerter que sur une vraie compromission** : un changement de comportement **plus** une action d'attaquant. Le reste (attaques ratées, activité rare, risques P1/P2) dans des vues sans alerte. Section « persistance résiduelle » sans notification. | Haute |
| 6 | **Persistance à désactiver** : principaux de service et inscriptions d'applis, appareils, méthodes MFA malveillantes, connecteurs entrants, fichiers SharePoint, permissions de boîte, DKIM ; réactiver un élément (« Re-enable Rule »). | Haute |
| 7 | **Hameçonnage** : trouver les courriels semblables, « Mark as Phish », retrait entre locataires, **récupérer les courriels supprimés par l'attaquant**, « qui a interagi avec ce courriel ». Nous avons la purge des courriels envoyés seulement. | Moyenne |
| 8 | **Accueil multi-locataires** : statistiques de tous les locataires, sources de journaux avec point vert, résumé de la réponse 24/7 et des méthodes de notification, actions entre locataires, tableau des locataires (utilisateurs, payants, Hybrid / Entra, état en segments, interrupteur de réponse automatique). | Moyenne |
| 9 | **Reporting** : attaques ratées avec carte du monde, campagnes en barres et comptes les plus visés ; activité rare (proxy et centres de données) ; détections P1/P2. | Moyenne |
| 10 | **Posture étendue** : environ 31 contrôles, sévérités pondérées, note A–F, filtres « gains rapides / critiques / consentement requis », bouton de correction ou de revue par ligne, comparaison avec une référence (amélioré / dérivé). Nous en avons 11. | Moyenne |
| 11 | **Accès conditionnel** : quelle stratégie a bloqué une connexion, historique et restauration, simulateur avec test sur l'historique, mode rapport seul. | Moyenne |
| 12 | **Scan de 6 mois** à l'ajout d'un locataire. Notre rétro-analyse est limitée à 30 jours, la limite de Microsoft Graph pour les connexions ; Petra semble passer par l'audit unifié (Purview) pour aller plus loin [I]. | Moyenne |
| 13 | **Rapports PDF en marque blanche AKAB** : incident (normal et caviardé), mensuel par client, activité d'un utilisateur, posture, usurpation de domaine ; anonymiser un incident. | Moyenne |
| 14 | **Notifications par locataire** : appel en séquence de garde, Slack, webhooks, bouton « Tester », association avec notre billet (déjà fait par nous via la file Alertes). | Basse |
| 15 | **Usurpation de domaine** (Direct Send, SPF, DMARC, DKIM) par locataire. | Basse |
| 16 | **Recherche ⌘K** dans l'ITDR, **locataires sensibles** (le nôtre), invités externes en lecture pour un client co-géré. | Basse |
| 17 | **Intégration par GDAP / Partner Center** en lot, plutôt qu'une app Entra par client ; activation automatique des journaux d'audit ; suivi d'intégration par étapes. | Basse (gros chantier) |
| 18 | **Méthode d'attaque** dans l'incident : AiTM, code d'appareil, pulvérisation, sans MFA. | Basse |

### Ordre de travail proposé
1. **Phase A, le cœur** : écarts 1 à 5. Modèle d'incident + page d'incident + chronologie unifiée + enrichissement IP + règle « alerter seulement sur compromission ». C'est ce qui fait le « look Petra ».
2. **Phase B, la remédiation** : écarts 6 et 7.
3. **Phase C, la vue MSP** : écarts 8, 9 et 13.
4. **Phase D, la posture et les stratégies** : écarts 10 et 11.
5. **Phase E, le reste** : écarts 12 et 14 à 18.

Pour chaque phase, comme d'habitude :
- un plan dans `docs/` ;
- les migrations ;
- les droits (`itdr.view` / `itdr.respond` / `itdr.manage`) ;
- des tests (`tests/itdr*.test.ts`) ;
- les textes FR + EN ;
- une ligne dans `shared/whatsnew.ts` (identifiant unique) ;
- une section à jour dans `CLAUDE.md`.

Vérifier les permissions Graph nouvelles (par exemple `AuditLog.Read.All`, `Mail.ReadWrite`, `Policy.Read.All`, `Application.ReadWrite.All`, `DeviceManagementManagedDevices`) et les ajouter à `REQUIRED_APP_PERMISSIONS`.

## 10. Compléments du deuxième passage (détails confirmés)

### Détection
- **Uncommon Activity** (activité rare, sans alerte) : Impossible Travel, New Country, New ASN, Proxy Datacenter, Rare App, Rare OS, nouveau pays hors du pays d'origine.
- **Mise en place de la référence de comportement : environ 3 jours** après l'intégration.
- **Corrélation dans le temps** : une session volée peut dormir des semaines avant d'être utilisée. Petra relie la connexion malveillante d'origine à son usage plus tard.
- **Gestes anodins qui deviennent suspects ensemble**, par exemple une première connexion d'une nouvelle ville + une nouvelle appli de synchronisation + des courriels de bienvenue supprimés.
- **Faux positifs** : on ne monte le niveau que quand **2 signaux inexpliqués ou plus** concordent. Vérifier le type d'ASN : opérateur mobile, hébergeur, proxy résidentiel, centre de données Microsoft.
- **Correspondance des opérations d'audit pour l'impact** :

  | Carte | Opérations d'audit Exchange |
  |---|---|
  | Accessed | `MailItemsAccessed` |
  | Sent | `Send`, `SendAs`, `SendOnBehalf` |
  | Modified | `Create`, `Move` |
  | Deleted | `MoveToDeletedItems`, `SoftDelete`, `HardDelete` |

  Les règles de boîte se décodent à partir de `New-InboxRule`, `Set-InboxRule` et `UpdateInboxRules`.
- **Vitesse** : exemple de leur recherche publique. Journaux publiés 4,5 min après la connexion, signalement par Petra 64 s plus tard, courriel frauduleux environ 10 min après la connexion. Leur message : **réagir en 3 à 5 min** fait la différence entre un rapport et une attaque arrêtée.
- **Délai de Microsoft** : tout dépend du délai de publication des journaux. Petra n'est pas en ligne dans le flux. Pour nous, notre collecte toutes les 15 min est trop lente pour ce standard : viser une lecture de l'audit unifié plus rapprochée (Office 365 Management Activity API, abonnement par webhook).

### États d'un incident
Champ `remediationStatus` de leur API, à reprendre :
- REMEDIATED ;
- PARTIALLY_REMEDIATED ;
- UNREMEDIATED ;
- INCORRECT ;
- LOCKED_AWAITING_PASSWORD_RESET ;
- UNCOVERED_IN_BASELINING ;
- REMEDIATED_PRIOR_TO_ONBOARDING ;
- PEN_TEST ;
- ATTACKER_RETAINS_PASSWORD.

Autres champs : `isLive`, `dwellTimeMinutes`, `phishingEmail.similarPhishes` (correspondance « même message » ou « objet semblable »).

### Remédiation
- **Étape 0, « Publish Incident »** : quand la réponse automatique est éteinte, l'incident s'ouvre non publié et le technicien le publie.
- **Comptes hybrides** : Petra **reverrouille** le compte si l'AD local le réactive par synchronisation. Seul le bouton Re-enable lève ce verrou.
- **La fin d'un essai ne bloque jamais** la remédiation d'un incident actif.

### Rapport mensuel du locataire
- Sections : métriques, attaques ratées, activité rare, enquêtes mises en avant, annexe des incidents.
- Fenêtre de configuration :
  - comptes à haute valeur ;
  - comptes cachés ;
  - incidents cachés.
- Envoyé le 1er du mois.
- Marque blanche : nom de l'organisation, courriel de contact du PDF, fuseau horaire, devise, logo de la barre, logo du PDF.

### Anonymisation
- Préréglages None / Partial / Full.
- Interrupteur par champ.
- Lien à partager.

### Webhook personnalisé
- Variables : `{{text}}`, `{{tenant_name}}`, `{{user_name}}`, `{{incident_time_utc}}`, `{{incident_link}}`.

### Notes de posture
- A ≥ 93, B ≥ 80, C ≥ 65, D ≥ 40, F < 40.

### Locataire
- **Page d'un locataire** : panneau Activity (journaux) + panneau Admin.
  - Onglet Users : filtre « payants seulement ».
  - Onglet Emails.
  - Onglet Apps : nom, App ID, éditeur, interne Microsoft, audience, page d'accueil, activé, créé.
  - Bouton Export.
- **Tableau des locataires** : affiche aussi l'état « Audit Logs Not Enabled ».

### Liens de leur recherche publique (lecture conseillée pour la logique)
- `/research/residential-proxies`
- `/research/malicious-inactivity`
- `/research/device-code-phishing-part-1` (et part-2)
- `/research/when-attackers-modify-your-mail-flow`
- `/research/direct-send`
- `/research/entra-id-latency`
- `/research/microsoft-logs-missing-for-hours-after-attack`
- `/research/why-travel-allowlists-cause-more-pain-than-protection`
- `/research/when-are-legitimate-apps-actually-malicious`
- `/research/multi-stream-tracking-an-aitm-attack-from-lure-to-lockout`

## 11. Limites de ce document
- L'application de Petra n'a pas été utilisée : tout vient de la documentation publique, du changelog et des captures qu'ils publient.
- Les écrans **Leaks**, **Portal** et **Marketing** ne sont pas documentés en détail.
- La logique exacte des détections et des seuils n'est pas publiée.
- Pour aller plus loin, une **démo** (bouton « See a demo ») ou un essai sur un locataire de test permettrait de voir les écrans manquants.
