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
