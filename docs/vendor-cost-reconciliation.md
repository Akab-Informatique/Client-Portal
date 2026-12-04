# Vendor costs vs client billing (Coûts fournisseurs vs facturation)

Goal: no money slips. Every recurring vendor cost the company pays and resells must be tied to something actually
billed to the right client, at a price not below the cost. A cost the company keeps for itself is marked internal.
QuickBooks is read only; nothing here writes to a vendor or to QuickBooks.

## 1. Cost items (what we pay)

A **cost item** is one recurring or recent vendor cost, gathered by **connectors** (read only, `server/lib/costConnectors.ts`):

| Connector | Key of an item | Amount, cadence | Notes |
|---|---|---|---|
| `recurring` | `recurring:<recurring_payments.id>` | `amount_cents`, its frequency | active ones only |
| `detection` | `detection:<cashflow_detections.id>` | median amount, cadence | **pending** only (confirmed ones are a recurring payment) |
| `bill` | `bill:<vendor_bills.quickbooks_id>` | `total_cents`, one-off | bills issued in the last *N* days (90 by default) |
| `itcloud` | `itcloud:<itcloud_services.service_id>` | `amount_cents`, its billing cycle | active services; **auto-linked** to their contract line (`contract_services.source = itcloud`, `external_id`), and *covered* when the customer is billed directly by ITCloud |

Each item also carries a **vendor key** (`v:<QuickBooks vendor id>` or `n:<normalized name>`), so a rule can cover every bill of one vendor.
Amounts are compared **per month** (weekly × 52 / 12, biweekly × 26 / 12, quarterly / 3, yearly / 12; a one-off bill is shown as is).

### Connector interface (for vendor portals later)

```ts
interface CostConnector {
  key: string;                       // "recurring", "bill", "itcloud", later "godaddy"…
  label: { fr: string; en: string };
  ready(): Promise<boolean>;         // configured and switched on
  items(opts: { since: string }): Promise<CostItem[]>; // read only, never writes to the vendor
}
```

A vendor portal (GoDaddy invoices, Microsoft partner billing, Pax8…) plugs in by adding one connector to the list:
it reads that vendor's invoices / subscriptions and returns cost items with a stable key (`godaddy:<invoice line id>`),
a vendor key, an amount, a cadence and, when the vendor knows it, a hint of the client (domain name, tenant). Nothing
is built for GoDaddy: its API access (key + secret, production account) is needed first.

## 2. Mapping (cost → what bills it)

Table `vendor_cost_links` (one cost may have several links: a cost split between clients):

- `item_key` (a cost item key) **or** `vendor_key` (a rule: every bill / detection of that vendor)
- `kind`: `contract_service` (a line of a client contract), `charge` (a ticket / project charge), `contract` (a whole contract, e.g. a bundle), or `internal` (the company's own cost, not resold)
- `client_id`, `target_id` (contract line / charge / contract id; checked against the client), optional `share_cents` (part of the cost), `note`, who and when

## 3. Report

`GET /api/cost-check/report?days=90` (`accounting.view`):

- **Sans facturation** — cost items with no link and no vendor rule (and not auto-linked): money paid that nobody is billed for.
- **Lié mais non facturé** — linked to a contract line that ended or whose contract is inactive, or with no work to bill (`billing_items`) in its last period that is approved or invoiced; a charge not billable, set aside or missing from Approbation.
- **Sous le coût** — client lines billed below cost: active contract lines whose price after rebates is under their cost, charges whose net price is under their cost, and linked costs whose monthly amount is above the monthly price of the lines tied to them.
- Totals per section (count, monthly amount) and per connector.

## 4. Screens, API, Claude

- Accounting › Suivi du cash flow › **Coûts vs facturation** (`?tab=costs`): tiles, the three lists, **Associer** (pick a client, then one of its contract lines / charges / contracts, or mark internal; apply to this item or to every cost of the vendor), unlink. `accounting.manage` to change links.
- API `/api/cost-check`: `GET /report`, `GET /targets?clientId=`, `POST /links`, `DELETE /links/:id` (audited `cost_check.linked` / `unlinked`).
- MCP (read only): `cost_check_report` and `cost_check_targets`, so Claude can cross-check with an API key holding `accounting.view`.
