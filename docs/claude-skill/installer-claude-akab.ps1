# installer-claude-akab.ps1 - Installe Claude + le portail AKAB (MCP) + la competence akab-portail.
# FICHIER GENERE : ne pas modifier a la main. Pour le regenerer apres un changement de
# akab-portail\SKILL.md ou reference\outils.md : powershell -File .\build-installer.ps1
# Aucun secret dans ce fichier. Peut etre relance sans danger (chaque etape verifie ce qui est deja fait).
param([string]$Portail = 'https://portail.akab.ca')
$ErrorActionPreference = 'Continue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$Origin = $Portail.TrimEnd('/')
$McpUrl = $Origin + '/api/mcp'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Summary = New-Object System.Collections.ArrayList

function Say($Message, $Color = 'Gray') { Write-Host $Message -ForegroundColor $Color }
function Title($Number, $Text) { Write-Host ''; Write-Host ("Étape {0} : {1}" -f $Number, $Text) -ForegroundColor Cyan }
function Ok($Label, $Message) { Say ("  [OK] " + $Message) 'Green'; [void]$Summary.Add(@('Installé', $Label)) }
function Done($Label, $Message) { Say ("  [déjà fait] " + $Message) 'DarkGray'; [void]$Summary.Add(@('Déjà en place', $Label)) }
function Manual($Label, $Message) { Say ("  [à faire à la main] " + $Message) 'Yellow'; [void]$Summary.Add(@('À faire à la main', $Label)) }
function Write-Utf8($Path, $Text) { [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false))) }
function Read-Utf8($Path) { return [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) }
function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

$SkillMd = @'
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
'@
$OutilsMd = @'
# Référence des outils MCP du portail AKAB

Droit = droit que la clé doit porter. Écr. = nécessite l'interrupteur écriture de la clé. Montants : dollars pour les arguments des outils, cents quand le nom finit par `Cents`.

## Clients et billets
| Outil | Droit | Écr. | Arguments | Rôle |
|---|---|---|---|---|
| search_clients | crm.view | non | q | Clients (20 max) avec leur id |
| get_client | crm.view | non | id | Infos, contacts (`contactId`), contrats |
| list_ticket_options | tickets.view | non | — | Statuts, priorités, files, techniciens |
| search_tickets | tickets.view | non | q?, view (mine/all/unassigned/due), assigneeId?, companyId?, status?, overdue? | Recherche de billets |
| get_ticket | tickets.view | non | id (id ou numéro T…) | Billet complet : notes, temps, charges |
| create_ticket | tickets.edit | oui | clientId, title, description?, contactId?, priority?, assigneeId?, dueDate?, queue? | Crée un billet (défauts : priorité moyenne, échéance demain) |
| update_ticket | tickets.edit | oui | id, status?, priority?, assigneeId?, dueDate? | Modifie ; noté « par la clé » |
| add_ticket_note | tickets.edit | oui | id, text, internal=true, emailClient=false | Note interne ; courriel seulement si emailClient |
| search_products | tickets.edit | non | q | Produits d'inventaire |
| create_product | store.manage | oui | name, sku?, description?, manufacturer?, category?, price, cost?, serialized | Nouveau produit |
| add_ticket_charge | tickets.edit | oui | ticketId, name, storeProductId?, quantity, unitPrice, unitCost?, billable, description? | Charge → approbation (en attente) |

## Comptabilité
| Outil | Droit | Écr. | Arguments | Rôle |
|---|---|---|---|---|
| list_billables | accounting.view | non | status (pending/approved), clientId? | Travail à facturer (60 lignes) |
| approve_billables | accounting.manage | oui | ids[] | Approuve (saute les « montant à saisir ») |
| invoice_preview | accounting.view | non | clientId, itemIds?, poNumber?, notes? | Aperçu de facture |
| create_invoice | accounting.manage | oui | clientId, itemIds?, poNumber?, notes? | Crée la facture (n'envoie pas de courriel) |
| list_invoices | accounting.view | non | status?, clientId?, q?, dates | Factures (40) |
| list_contracts | accounting.view | non | clientId?, activeOnly, q? | Contrats et résumé |
| list_services | services.view | non | q?, activeOnly | Catalogue de services |
| list_vendors | services.view | non | — | Fournisseurs |
| list_vendor_bills | accounting.view | non | status, q?, from?, to? | Factures fournisseurs (QuickBooks) |
| list_dropped_invoices | accounting.view | non | status? (to_pay/paid) | Factures déposées (SharePoint) |
| cost_check_report | accounting.view | non | days? (30–365) | Coûts vs facturation |
| cost_check_targets | accounting.view | non | clientId | Contrats/lignes/charges où lier un coût |

## Cash flow
| Outil | Droit | Écr. | Arguments |
|---|---|---|---|
| cash_flow_forecast | accounting.view | non | month? (YYYY-MM) |
| cash_actuals | accounting.view | non | from?, to?, accountId? |
| cash_accounts | accounting.view | non | — |
| create_cash_account | accounting.manage | oui | label, kind (bank/card/credit_line), last4? |
| import_cash_lines | accounting.manage | oui | accountId, lines[{date, amount (dollars, négatif = sortie), description, occurrence?, category?, flag?}] (2000 max) |
| cash_detections | accounting.view | non | source?, status? |
| refresh_cash_detections | accounting.manage | oui | — |
| confirm_cash_detection | accounting.manage | oui | id, name?, amountCents?, frequency?, dayOfMonth?, month? |
| ignore_cash_detection | accounting.manage | oui | id |
| update_cash_line | accounting.manage | oui | id, category?, flag?, personal? |

## Soumissions
| Outil | Droit | Écr. | Arguments |
|---|---|---|---|
| search_quotes | quotes.view | non | q?, status?, clientId? |
| get_quote | quotes.view | non | id |
| search_quote_items | quotes.view | non | q |
| create_quote | quotes.manage | oui | clientId ou prospectName, contactName?, contactEmail?, title?, saleType (fixed/bank/hourly)?, validUntil?, notes?, internalNotes?, preparedById?, lines[] |
| update_quote | quotes.manage | oui | id + champs à changer ; `lines` remplace tout |
| set_quote_status | quotes.manage | oui | id, status (draft/sent/accepted/declined) — n'envoie rien |
| list_staff | quotes.view | non | — |

Ligne de soumission : description (nom), details?, quantity, unitPrice, unitCost, discountPercent, taxable, optional, recurrence (once/monthly/yearly), serviceId?, productId?, sku?.

## Projets, tâches, journée
| Outil | Droit | Écr. | Arguments |
|---|---|---|---|
| search_projects | proj.view | non | q?, status (open/delivered/done/all) |
| get_project | proj.view | non | id |
| add_project_note | proj.edit | oui | id, text, internal=true |
| list_my_tasks | pipeline.view | non | q?, status (open/done/all) |
| create_task | pipeline.edit | oui | title, notes?, listId?, assigneeIds? |
| get_my_day | pipeline.view | non | date? |
| search_opportunities | opps.view | non | q?, status (open/closed/all), clientId? |

## Commandes d'équipement
| Outil | Droit | Écr. | Arguments |
|---|---|---|---|
| search_orders | orders.view | non | q?, status (open/draft/received/canceled/all) |
| get_order | orders.view | non | id |
| receive_order_line | orders.edit | oui | orderId, lineId, quantity, serials[] |

## Documentation et parc (lecture seule)
list_client_devices (crm.view, clientId), list_devices (crm.view, q?, online?, clientId?), unifi_overview (unifi.view), backups_overview (uniview.view, q?, problemsOnly?), inky_usage (inky.view), inky_team_overview (inky.view, team, days?), search_kb / get_kb_article (kb.view), search_procedures / get_procedure (sops.view).

## Outils génériques (toute clé)
- `list_api_routes { prefix?, method? }` : sans préfixe, les groupes de routes avec leur nombre ; avec préfixe (`/api/store`, `/api/crm`, `/api/proj`, `/api/orders`, `/api/hour-banks`, `/api/billables`), les routes.
- `portal_api_get { path, query? }` : GET, réponse coupée à ~100 Ko.
- `portal_api_call { method, path, query?, body? }` : POST/PUT/PATCH/DELETE ; exige l'écriture ; destructif et peut courriel­ler / envoyer à QuickBooks.

Zones jamais accessibles : /api/admin, /api/auth, /api/microsoft, /api/outlook, /api/chat, /api/view-as, /api/pay, /api/me (sauf GET), /api/phone/config, /api/tv/bots, /api/noc/settings. Droits jamais portables : admin.*, hr.*, phone.*, outlook.*, chat.*, clientview.*, timesheets.manage, crm.delete, tickets.delete.

## Routes brutes utiles (via les outils génériques, montants en cents)
- Contrats : `POST /api/crm/clients/:id/contracts` (name, typeKey, startDate, endDate **obligatoires**, billingPeriod, services[{serviceId, addedOn, quantity, priceCents?}], hourlyRate, description…), `PATCH …/contracts/:kid`, `PATCH …/services/:sid` (prix : `scope` line/service/all), `POST …/services/:sid/adjust { quantity, effectiveOn }`.
- Approbation : `POST /api/billables/import` (rafraîchir), `PATCH /api/billables/:id` (montant, quantité, prix).
- Banque d'heures prépayée : `POST /api/hour-banks`.
- Commandes : `/api/orders` (créer, placer `POST /:id/place`).
- Projets : `/api/proj` (créer, `/:id/deliver`, `/:id/bill`).
'@

Write-Host ''
Say '=== Claude + portail AKAB : installation ===' 'Cyan'
Say ("Portail : " + $Origin) 'Gray'

# ---------------------------------------------------------------- 1
Title 1 'Vérification de winget'
$winget = Get-Command winget -ErrorAction SilentlyContinue
if ($winget) { Done 'winget' 'winget est disponible.' } else { Manual 'winget' "winget est absent : installe « App Installer » depuis le Microsoft Store, ou installe Node.js et Claude à la main." }

function Install-App($Id, $Label, [scriptblock]$IsInstalled) {
  if (& $IsInstalled) { Done $Label "$Label est déjà installé."; return }
  if (-not $winget) { Manual $Label "winget est absent : installe $Label à la main."; return }
  try {
    & winget install --id $Id -e --accept-package-agreements --accept-source-agreements | Out-Host
    Update-SessionPath
    if (& $IsInstalled) { Ok $Label "$Label installé." }
    elseif ($LASTEXITCODE -eq 0) { Ok $Label "$Label installé (ferme et rouvre PowerShell si une commande reste introuvable)." }
    else { Manual $Label "L'installation de $Label a échoué (code $LASTEXITCODE). Installe-le à la main." }
  } catch { Manual $Label "L'installation de $Label a échoué : $($_.Exception.Message)" }
}

# ---------------------------------------------------------------- 2
Title 2 'Node.js (LTS)'
Install-App 'OpenJS.NodeJS.LTS' 'Node.js' { [bool](Get-Command node -ErrorAction SilentlyContinue) }
Update-SessionPath

# ---------------------------------------------------------------- 3
Title 3 'Claude Desktop et Claude Code'
Install-App 'Anthropic.Claude' 'Claude Desktop' {
  (Test-Path (Join-Path $env:LOCALAPPDATA 'AnthropicClaude')) -or (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\Claude')) -or (Test-Path (Join-Path $env:APPDATA 'Claude')) -or [bool](Get-Process -Name 'claude' -ErrorAction SilentlyContinue)
}
try {
  if (Get-Command claude -ErrorAction SilentlyContinue) { Done 'Claude Code' 'Claude Code est déjà installé.' }
  else {
    try { Invoke-RestMethod 'https://claude.ai/install.ps1' | Invoke-Expression } catch { Say "  L'installateur officiel a échoué ($($_.Exception.Message)), j'essaie avec npm." 'Yellow' }
    Update-SessionPath
    $localBin = Join-Path $env:USERPROFILE '.local\bin'
    if ((Test-Path $localBin) -and ($env:Path -notlike "*$localBin*")) { $env:Path += ';' + $localBin }
    if (-not (Get-Command claude -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
      & npm install -g '@anthropic-ai/claude-code' | Out-Host
      Update-SessionPath
    }
    if (Get-Command claude -ErrorAction SilentlyContinue) { Ok 'Claude Code' 'Claude Code installé.' }
    else { Manual 'Claude Code' "Claude Code n'est pas installé : ferme et rouvre PowerShell puis relance ce script, ou lance  npm install -g @anthropic-ai/claude-code" }
  }
} catch { Manual 'Claude Code' "Claude Code : $($_.Exception.Message)" }

# ---------------------------------------------------------------- 4
Title 4 'Clé d''API du portail'
$key = $null
$tested = $false
Say '  Tu as besoin de ta clé d''API personnelle (commence par akab_), faite pour toi par Alexandre. Elle ne s''affiche pas et n''est écrite dans aucun journal.' 'Gray'
for ($try = 1; $try -le 3 -and -not $tested; $try++) {
  try {
    $sec = Read-Host ("  Colle ta clé d'API (essai $try/3, Entrée vide = passer)") -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ([string]::IsNullOrWhiteSpace($key)) { $key = $null; Say '  Étape ignorée : relance le script quand tu auras ta clé.' 'DarkGray'; break }
    $found = [regex]::Matches($key, 'akab_[A-Za-z0-9_-]+')
    if ($found.Count -ge 1) { $key = $found[$found.Count - 1].Value } else { $key = ($key -replace '\s', '').Trim() }
    if (-not $key.StartsWith('akab_') -or $key.Length -lt 40) { Say "  Cette clé n'a pas le bon format (akab_ suivi d'environ 43 caractères, sur une seule ligne)." 'Yellow'; $key = $null; continue }

    $headers = @{ Authorization = ('Bearer ' + $key); Accept = 'application/json, text/event-stream' }
    $init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"installateur-akab","version":"1"}}}'
    [void](Invoke-RestMethod -Method Post -Uri $McpUrl -Headers $headers -ContentType 'application/json' -Body $init)
    $r = Invoke-RestMethod -Method Post -Uri $McpUrl -Headers $headers -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
    $count = @($r.result.tools).Count
    Say "  [OK] Clé acceptée : $count outil(s) disponible(s) pour elle." 'Green'
    if ($count -eq 0) { Say "  Attention : aucun droit n'est coché sur cette clé. Demande à Alexandre de l'ajuster." 'Yellow' }
    $tested = $true
    [void]$Summary.Add(@('Installé', 'Clé d''API vérifiée'))
  } catch {
    $code = $null
    if ($_.Exception.Response) { try { $code = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($code -eq 401) { Say "  Le portail refuse la clé (401) : clé mal copiée (texte en trop), révoquée ou expirée." 'Yellow' }
    else { Say "  Le portail ne répond pas comme prévu : $($_.Exception.Message)" 'Yellow' }
    $key = $null
  }
}
if (-not $tested) { if ($key -ne $null) { $key = $null }; Manual 'Connexion au portail (MCP)' "Pas de clé valide : relance le script avec ta clé pour brancher Claude au portail." }

# ---------------------------------------------------------------- 5
Title 5 'Claude Code : brancher le portail'
if ($tested) {
  try {
    if (Get-Command claude -ErrorAction SilentlyContinue) {
      try { & claude mcp remove akab-portail -s user 2>&1 | Out-Null } catch {}
      & claude mcp add --transport http akab-portail $McpUrl --header ('Authorization: Bearer ' + $key) -s user | Out-Host
      if ($LASTEXITCODE -eq 0) { Ok 'Claude Code branché au portail' 'Claude Code branché au portail (akab-portail).' }
      else { Manual 'Claude Code (MCP)' "claude mcp add a échoué : vois la procédure pour la commande à la main." }
    } else { Manual 'Claude Code (MCP)' "Claude Code est introuvable : relance le script après avoir rouvert PowerShell." }
  } catch { Manual 'Claude Code (MCP)' "Claude Code (MCP) : $($_.Exception.Message)" }
} else { Say '  Ignoré (pas de clé valide).' 'DarkGray' }

# ---------------------------------------------------------------- 6
Title 6 'Claude Desktop : brancher le portail'
if ($tested) {
  try {
    $configs = @()
    $appCfg = Join-Path $env:APPDATA 'Claude\claude_desktop_config.json'
    if (Test-Path $appCfg) { $configs += Get-Item $appCfg }
    $localRoot = Join-Path $env:LOCALAPPDATA 'Claude-Data'
    if (Test-Path $localRoot) { $configs += Get-ChildItem -Path $localRoot -Filter 'claude_desktop_config.json' -Recurse -Depth 4 -ErrorAction SilentlyContinue }
    $configs = @($configs | Where-Object { $_ } | Sort-Object FullName -Unique)
    if ($configs.Count -eq 0) {
      $dir = Join-Path $env:APPDATA 'Claude'
      if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
      Write-Utf8 $appCfg '{}'
      $configs = @(Get-Item $appCfg)
      Say "  Aucun fichier de configuration trouvé : $appCfg créé." 'Gray'
    }
    if (Get-Process -Name 'claude' -ErrorAction SilentlyContinue) {
      $a = Read-Host '  Claude Desktop est ouvert : le fermer maintenant ? (O/n)'
      if ($a -notmatch '^[nN]') {
        Get-Process -Name 'claude' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        Say '  Claude fermé.' 'Gray'
      } else { Say '  Ferme-le toi-même avant de continuer, sinon il réécrit sa configuration.' 'Yellow'; Read-Host "  Appuie sur Entrée quand c'est fait" | Out-Null }
    }
    foreach ($file in $configs) {
      try {
        $cfgText = Read-Utf8 $file.FullName
        $cfg = $null
        if ($cfgText.Trim().Length -eq 0) { $cfg = New-Object PSObject } else { $cfg = $cfgText.TrimStart([char]0xFEFF) | ConvertFrom-Json }
        if ($null -eq $cfg) { $cfg = New-Object PSObject }
        if (-not $cfg.PSObject.Properties['mcpServers']) { Add-Member -InputObject $cfg -NotePropertyName 'mcpServers' -NotePropertyValue (New-Object PSObject) }
        $server = [pscustomobject]@{
          command = 'npx'
          args = @('-y', 'mcp-remote', $McpUrl, '--header', 'Authorization:${AUTH_HEADER}')
          env = [pscustomobject]@{ AUTH_HEADER = ('Bearer ' + $key) }
        }
        Copy-Item $file.FullName ($file.FullName + '.bak-' + $Stamp) -Force
        Add-Member -InputObject $cfg.mcpServers -NotePropertyName 'akab-portail' -NotePropertyValue $server -Force
        Write-Utf8 $file.FullName (ConvertTo-Json -InputObject $cfg -Depth 50)
        Ok ('Claude Desktop : ' + $file.DirectoryName) "akab-portail ajouté dans $($file.FullName) (copie : .bak-$Stamp)"
      } catch { Manual ('Claude Desktop : ' + $file.FullName) "Claude Desktop ($($file.FullName)) : $($_.Exception.Message)" }
    }
  } catch { Manual 'Claude Desktop (MCP)' "Claude Desktop : $($_.Exception.Message)" }
} else { Say '  Ignoré (pas de clé valide).' 'DarkGray' }

# ---------------------------------------------------------------- 7
Title 7 'Compétence akab-portail'
try {
  $skillDir = Join-Path $env:USERPROFILE '.claude\skills\akab-portail'
  $refDir = Join-Path $skillDir 'reference'
  New-Item -ItemType Directory -Path $refDir -Force | Out-Null
  $skillText = $SkillMd.Trim() + "`n"
  $outilsText = $OutilsMd.Trim() + "`n"
  $same = (Test-Path (Join-Path $skillDir 'SKILL.md')) -and ((Read-Utf8 (Join-Path $skillDir 'SKILL.md')) -eq $skillText) -and (Test-Path (Join-Path $refDir 'outils.md')) -and ((Read-Utf8 (Join-Path $refDir 'outils.md')) -eq $outilsText)
  if ($same) { Done 'Compétence (Claude Code)' "La compétence est déjà à jour dans $skillDir" }
  else {
    Write-Utf8 (Join-Path $skillDir 'SKILL.md') $skillText
    Write-Utf8 (Join-Path $refDir 'outils.md') $outilsText
    Ok 'Compétence (Claude Code)' "Compétence écrite dans $skillDir"
  }

  # zip pour Claude Desktop (entrées avec des / pour être lues partout)
  $desktop = [Environment]::GetFolderPath('Desktop')
  $zipPath = Join-Path $desktop 'akab-portail.zip'
  Add-Type -AssemblyName System.IO.Compression
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  $fs = [IO.File]::Open($zipPath, [IO.FileMode]::Create)
  $zip = New-Object System.IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
  foreach ($e in @(@('akab-portail/SKILL.md', $skillText), @('akab-portail/reference/outils.md', $outilsText))) {
    $entry = $zip.CreateEntry($e[0])
    $st = $entry.Open()
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($e[1])
    $st.Write($bytes, 0, $bytes.Length)
    $st.Dispose()
  }
  $zip.Dispose(); $fs.Dispose()
  Ok 'Zip pour Claude Desktop' "Fichier créé : $zipPath"
} catch { Manual 'Compétence' "Compétence : $($_.Exception.Message)" }

# ---------------------------------------------------------------- 8
$key = $null
Remove-Variable key -ErrorAction SilentlyContinue
Write-Host ''
Say '=== Résumé ===' 'Cyan'
foreach ($row in $Summary) {
  $color = 'Green'
  if ($row[0] -eq 'Déjà en place') { $color = 'DarkGray' } elseif ($row[0] -eq 'À faire à la main') { $color = 'Yellow' }
  Say ("  {0,-20} {1}" -f $row[0], $row[1]) $color
}
Write-Host ''
Say 'Dans Claude Desktop, il reste 3 clics pour la compétence :' 'Yellow'
Say '  1. Paramètres > Capacités > Compétences (l''exécution de code doit être activée).' 'White'
Say '  2. « Téléverser une compétence » (+).' 'White'
Say '  3. Choisis akab-portail.zip sur ton Bureau.' 'White'
Write-Host ''
Say 'Redémarre Claude Desktop, puis essaie ce message dans une nouvelle conversation :' 'Gray'
Say '  cherche le client Icodev dans le portail' 'White'
Write-Host ''
Read-Host 'Appuie sur Entrée pour fermer' | Out-Null
