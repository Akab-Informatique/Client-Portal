---
name: akab-portail
description: Utiliser le portail AKAB (MSP AKAB Informatique, Lanaudière) par ses outils MCP `akab-portail`. À activer pour toute demande sur les clients et leurs contacts, billets, notes et charges, contrats (récurrents, annuels, domaines), approbation et facturation, soumissions, projets, tâches et « ma journée », inventaire et commandes d'équipement, cash flow et coûts fournisseurs, ou la documentation technique (appareils RMM, sauvegardes, UniFi, INKY, base de connaissances, procédures). Donne les règles d'or (ids toujours issus d'une recherche, confirmer avant tout envoi externe), les enchaînements d'outils exacts par tâche, l'usage des outils génériques `list_api_routes` / `portal_api_get` / `portal_api_call` et les pièges connus.
---

# Portail AKAB — utiliser le portail avec Claude

Le portail est l'outil interne d'**AKAB Informatique** (fournisseur de services TI géré, Lanaudière, Québec). Il contient les clients (CRM), les billets, les contrats, l'approbation et la facturation (liée à QuickBooks), les soumissions, les projets, les tâches, l'inventaire, les commandes d'équipement et le suivi du cash flow. Tout est **en français par défaut** : réponds en français (Québec), de façon concise et pratique.

Les outils s'appellent `akab-portail` dans Claude (ils apparaissent comme `search_clients`, `create_ticket`, etc.). Liste complète avec arguments : [reference/outils.md](reference/outils.md).

## Règles d'or

1. **Les ids viennent toujours d'un outil de recherche.** Ne jamais inventer ni deviner un id : `search_clients` → `id` client, `get_client` → `contactId`, `search_tickets` → id ou numéro de billet, `list_ticket_options` → statuts, priorités, files, techniciens, `search_quote_items` → `serviceId` / `productId`, `search_products` → `storeProductId`.
2. **Chercher avant de créer.** Avant de créer un client, un produit, un billet ou une soumission, vérifier qu'il n'existe pas déjà (même nom, accents et casse ignorés par la recherche).
3. **Confirmer avant tout ce qui sort vers l'extérieur ou engage de l'argent** : courriel au client (`add_ticket_note` avec `emailClient: true`), `create_invoice`, `set_quote_status` en `accepted`, `approve_billables`, tout appel `portal_api_call`. Montrer d'abord l'aperçu (`invoice_preview`, `get_quote`) et attendre le oui de l'utilisateur.
4. **Les outils d'écriture n'existent que si la clé d'API l'autorise** (interrupteur « écriture » + droits cochés). Si un outil manque ou répond 403 `api_key_read_only`, le dire à l'utilisateur : il faut demander à l'administrateur principal d'ajuster la clé. Ne jamais contourner.
5. **Une clé agit au nom de la personne qui l'a créée, jamais plus que ses droits.** Chaque écriture est inscrite au journal d'activité sous le nom de la clé.
6. **Montants** : les outils dédiés prennent et rendent des **dollars** (`unitPrice: 12.5`) ; les routes brutes et plusieurs rapports (`…Cents`) sont en **cents**. Toujours lire le nom du champ.
7. **Dates** : `YYYY-MM-DD`, jour du Québec. Par défaut un billet est dû demain.
8. **Jamais de secret** : ne jamais écrire, afficher ni demander une clé d'API, un mot de passe ou un jeton dans une conversation, une note, un billet ou un fichier.
9. **Ne pas inventer de données** : si un champ n'est pas connu, le demander ou le laisser vide.

## Lire une erreur d'outil

Les erreurs sont des codes de la route. Les plus fréquents : `api_key_read_only` (clé sans écriture), `api_key_forbidden_path` (zone inaccessible aux clés), 403 `forbidden` (le droit manque à la clé ou à la personne), 404 (id inexistant ou invisible pour cette personne), 409 (règle métier : ex. `project_billed`, `amount_required`, `contract_active`), 429 `rate_limited` (120 appels par minute par clé : ralentir), `bad_path` (chemin générique mal formé). Rapporter le code et le message à l'utilisateur en clair, ne pas réessayer en boucle.

## Flux de travail par tâche

### Trouver un client, ses contacts et contrats
- `search_clients { q }` (nom, code, courriel ou téléphone ; 20 résultats max).
- `get_client { id }` → infos, **contacts avec leur `contactId`**, contrats.
- Contrats détaillés : `list_contracts { clientId, activeOnly }`. Services du catalogue : `list_services`. Fournisseurs : `list_vendors`.

### Créer un billet
1. `search_clients` puis `get_client` (pour le `contactId`).
2. `list_ticket_options` si une priorité, une file ou un technicien est demandé (utiliser le champ `value` ou `id`).
3. `create_ticket { clientId, title, description?, contactId?, priority?, assigneeId?, dueDate?, queue? }`. Par défaut : priorité moyenne, échéance demain, non assigné. **Ne courrielle personne.**
4. Retrouver un billet : `search_tickets { q, view: mine|all|unassigned|due, status?, overdue? }` puis `get_ticket { id }` (id numérique ou numéro `T20261012.0001`).
5. Modifier : `update_ticket { id, status?, priority?, assigneeId?, dueDate? }` (n'envoyer que ce qui change ; `assigneeId: null` = désassigner). Le changement est noté sur le billet comme fait par la clé.

### Note interne vs réponse au client
- `add_ticket_note { id, text }` : **note interne par défaut** (équipe seulement).
- Réponse visible au client : `internal: false` — elle reste dans le portail. Elle n'est **courriellée au contact que si `emailClient: true`** : demander confirmation (texte exact + destinataire) avant.
- Les notes de projet : `add_project_note { id, text, internal }` ; une note publique de projet n'est jamais courriellée par l'outil.

### Charges (matériel, frais) sur un billet
1. `search_products { q }` pour un produit d'inventaire (le stock n'est pas déduit ici), ou donner juste un `name` pour un frais ponctuel.
2. `add_ticket_charge { ticketId, name, storeProductId?, quantity, unitPrice, unitCost?, billable, description? }` (prix en dollars).
3. Une charge facturable arrive **en attente** dans Comptabilité › Approbation ; rien n'est facturé ni courrielé. Un produit manquant : `create_product` (droit `store.manage`, prix et coût en dollars).

### Contrats (via les outils génériques)
Il n'y a pas d'outil dédié à l'écriture des contrats : utiliser `list_api_routes { prefix: "/api/crm" }` pour confirmer les routes, puis `portal_api_call` (après confirmation). Rappels du portail :
- Contrat récurrent de services : facturé **mensuellement ou annuellement** (`billingPeriod`), à partir de ses services (catalogue `list_services`, quantité, prix, date de début).
- **Dates de début ET de fin obligatoires** (`endDate`) à la création, sinon erreur `contract_dates`.
- Un service ajouté en cours de période est **prorata** (au jour près) ; un contrat annuel se facture à sa date de départ, les lignes ajoutées plus tard sont proratisées jusqu'à la prochaine échéance.
- **Domaines (40 $ / an)** : un contrat annuel **par date de renouvellement** (un domaine = une ligne de service annuel dans le contrat de sa date).
- Champ **description** : texte interne (jamais sur facture, PDF, courriel ni portail client), 2000 caractères.
- **Changer le prix d'une ligne de contrat** (`PATCH /api/crm/clients/:id/contracts/:kid/services/:sid`) : la route demande une portée `scope` : `"line"` (ce contrat seulement), `"service"` (ce contrat + prix du service pour les ajouts futurs) ou `"all"` (aussi les autres contrats actifs). Sans `scope`, 409 `price_scope_required` : demander à l'utilisateur laquelle choisir.
- Retirer / ajouter des unités à partir d'un jour : `POST …/services/:sid/adjust { quantity (nouveau total), effectiveOn }`.
- Banque d'heures prépayée, taux horaire par défaut, rabais : voir les routes `/api/crm` et `/api/hour-banks`.

### Approbation et facturation
1. `list_billables { status: "pending", clientId? }` : le travail à facturer (temps, charges, lignes de contrat…). Les lignes « montant à saisir » (consommation Azure, etc.) doivent d'abord recevoir leur montant dans le portail (elles sont ignorées par l'approbation).
2. Rafraîchir l'approbation si une ligne manque : `portal_api_call POST /api/billables/import`.
3. `approve_billables { ids }` (après confirmation) → lignes approuvées. Ne facture pas.
4. `invoice_preview { clientId, itemIds?, poNumber?, notes? }` : montrer le total (taxes TPS/TVQ calculées ligne par ligne).
5. `create_invoice { … }` après le oui. **Ne courrielle jamais elle-même**, mais le réglage d'envoi automatique du portail et la synchro QuickBooks s'appliquent comme d'habitude.
6. Consulter : `list_invoices { status, clientId, q (numéro, BC, nom, montant) }`.
- Annuler une facture, note de crédit, changement de client : routes `/api/crm/invoices/…` via `portal_api_call` seulement sur demande explicite (opérations lourdes, confirmer).

### Soumissions
- `search_quotes`, `get_quote { id }`.
- Chercher les lignes à soumissionner : `search_quote_items { q }` (services mensuels / annuels / uniques et produits).
- `create_quote { clientId | prospectName, title?, saleType?, validUntil?, notes?, lines[] }` : **brouillon**, rien n'est envoyé. Ligne : `description` (le nom), `quantity`, `unitPrice` et `unitCost` en dollars, `discountPercent` 0–100, `taxable`, `recurrence: once|monthly|yearly`, `serviceId` / `productId` / `sku`. Valide 30 jours par défaut. La soumission apparaît aussi dans le pipeline des ventes.
- `update_quote { id, … }` : si `lines` est fourni, il **remplace toutes les lignes** → faire `get_quote` d'abord et renvoyer la liste complète. Soumission acceptée ou refusée = verrouillée.
- `set_quote_status { id, status }` : `draft | sent | accepted | declined`. **Enregistre seulement le statut, n'envoie pas la soumission au client.** Accepter fait aussi les banques d'heures prépayées vendues et passe la carte du pipeline à « gagné » : confirmer d'abord. Une soumission vide ne peut être envoyée ni acceptée.

### Projets (nouveau format)
- `search_projects { q, status: open|delivered|done|all }`, `get_project { id }` (tâches, notes, chiffres).
- `add_project_note`. Les **heures vendues** sont ce qui se facture (jamais les heures travaillées) ; livrer ou compléter un projet l'envoie à l'approbation. Créer/livrer un projet : `list_api_routes { prefix: "/api/proj" }` puis `portal_api_call`.

### Tâches et « ma journée »
- `list_my_tasks { q?, status }` : les tâches ouvertes de la personne de la clé. `create_task { title, notes?, listId?, assigneeIds? }` (ids de `list_ticket_options.technicians`; vide = non assignée).
- `get_my_day { date? }` : le plan du jour (ce qu'elle a ajouté à la journée, blocs, éléments en retard à réévaluer).

### Inventaire et commandes d'équipement
- `search_products`, `create_product`.
- Commandes (C-1001…) : `search_orders { q, status: open|draft|received|canceled|all }` → `get_order { id }` (lignes, reçu, restant, état de la charge).
- `receive_order_line { orderId, lineId, quantity, serials[] }` : entre les unités en inventaire (emplacement « Réservé clients », liées au billet). Un produit sérialisé exige un numéro de série par unité. Jamais plus que le restant. Ne courrielle rien.
- Créer ou placer une commande : routes `/api/orders` via les outils génériques.

### Cash flow et coûts fournisseurs
- Lecture : `cash_flow_forecast { month? }`, `cash_actuals { from, to }` (YYYY-MM), `cash_accounts`, `cash_detections { source?, status? }`, `list_vendor_bills`, `list_dropped_invoices`.
- Écriture (droit comptabilité) : `create_cash_account` (jamais plus que les 4 derniers chiffres), `import_cash_lines` (montants en **dollars**, négatif = sortie ; réimporter le même relevé n'ajoute rien ; deux lignes identiques le même jour → `occurrence` 0, 1, 2…), `refresh_cash_detections`, `confirm_cash_detection`, `ignore_cash_detection`, `update_cash_line`.
- Coûts vs facturation : `cost_check_report { days }` (coûts sans facturation, liés mais non facturés, facturés sous le coût) et `cost_check_targets { clientId }`. Montants en cents.

### Documentation technique (lecture seule)
`list_client_devices { clientId }` et `list_devices` (Datto RMM), `unifi_overview`, `backups_overview { problemsOnly }`, `inky_usage` puis `inky_team_overview { team }`, `search_kb` / `get_kb_article`, `search_procedures` / `get_procedure`, `list_staff`, `search_opportunities`. Pratique pour documenter un client ou répondre à « quel est l'état des sauvegardes de X ? ». Une intégration non configurée répond par une erreur d'outil : le dire simplement.

## Outils génériques (tout ce qui n'a pas d'outil dédié)

1. **Découvrir** : `list_api_routes` sans argument donne les groupes avec leur nombre de routes ; avec `prefix: "/api/store"` (et `method`) il liste les routes de ce groupe. Le fichier `/api/openapi.json` décrit les principales.
2. **Lire** : `portal_api_get { path, query }` (GET seulement ; réponse coupée à ~100 Ko → utiliser des filtres).
3. **Écrire** : `portal_api_call { method: POST|PUT|PATCH|DELETE, path, query?, body? }` — demande l'interrupteur écriture, peut courriel­ler un client, envoyer à QuickBooks, supprimer ou annuler. **Toujours confirmer avec l'utilisateur avant.**
4. Le chemin doit commencer par `/api/` (pas `/api/mcp`, pas de `..`, `?` ni hôte : mettre les paramètres dans `query`). Les montants des routes brutes sont souvent en **cents**.
5. **Inaccessible avec une clé, quoi qu'on fasse** : `/api/admin`, `/api/auth`, `/api/outlook`, `/api/microsoft`, `/api/chat`, `/api/pay`, `/api/view-as`, `/api/me` (sauf lecture), `/api/phone/config`, `/api/tv/bots`, `/api/noc/settings`. Une clé ne peut jamais porter les droits `admin.*`, `hr.*`, `phone.*`, `outlook.*`, `chat.*`, `clientview.*`, `timesheets.manage`, `crm.delete`, `tickets.delete`. Donc : pas de gestion d'usagers ni de rôles, pas de RH ni salaires, pas de courriels Outlook, pas de suppression de client ou de billet. Si l'utilisateur le demande, expliquer que cela se fait dans le portail, par la personne autorisée.

## Pièges connus

- **Contrat** : `endDate` obligatoire (`contract_dates`) ; la fin ne peut précéder le début.
- **Prix d'une ligne de contrat** : le `PATCH` exige `scope: "line"` (ou `service` / `all`) sinon 409 `price_scope_required` ; ce n'est pas un bogue, demander la portée.
- **Contrats annuels** : facturés à leur date de départ ; une ligne ajoutée après est proratisée jusqu'à la prochaine échéance, puis pleine.
- **Approbation obsolète** : si les lignes d'un contrat ne reflètent pas un changement récent, `POST /api/billables/import` rafraîchit.
- **Lignes « montant à saisir »** : jamais approuvées automatiquement ; `approve_billables` les saute et les compte.
- **`update_quote` avec `lines`** remplace tout ; sans `lines`, les lignes restent.
- **`set_quote_status: sent`** ne l'envoie pas au client ; l'envoi du PDF se fait hors de l'outil.
- **Facture déjà dans QuickBooks** : ne pas tenter de la corriger par un script ; annuler (void) passe par la route dédiée et ne marche que sans paiement.
- **Billets de clients autogérés** : certains billets sont invisibles à notre équipe (404) ; ce n'est pas une erreur de recherche.
- **Billing-access, rôles, usagers clients, intégrations** : routes `/api/admin` ou `/api/crm/portal/…` non atteignables par une clé : ne pas essayer de contourner.
- **Droits de la clé** : si `tools/list` ne montre pas un outil, la clé n'a pas le droit coché (ou la personne l'a perdu). Il faut modifier la clé (Admin › Intégrations › Clés d'API, administrateur principal) sans en refaire une.
- Tout ce qui est temps de travail (minuteur de billet) n'a pas d'outil ; le faire dans le portail.

## Bon réflexe de réponse

Résume ce qui a été fait avec les numéros utiles (billet T…, soumission S-…, facture n°, projet P-…), dis ce qui reste à faire par un humain (envoi du courriel, acceptation) et propose la prochaine étape. Ne jamais afficher d'identifiant technique brut si un numéro lisible existe.
