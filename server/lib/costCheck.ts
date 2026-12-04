import { and, eq, gte, inArray, like, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { combineBps, netCents } from "../../shared/rebate.ts";
import { CONNECTORS, sinceOf, type CostItem } from "./costConnectors.ts";
import { addDays } from "./recurringDetect.ts";

/**
 * Coûts fournisseurs vs facturation: what we pay, tied to what bills it. Read only. Three lists:
 * `unmatched` (a cost nothing is billed for), `notBilled` (linked, but the billing is missing or stopped) and
 * `belowCost` (billed under what it costs).
 */
export const EXPIRY_ALERT_DAYS = 45;
const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
type Kind = "contract_service" | "charge" | "contract" | "internal";
type LinkRow = typeof schema.vendorCostLinks.$inferSelect;
type Line = typeof schema.contractServices.$inferSelect;
type Contract = typeof schema.clientContracts.$inferSelect;
/** A link as the report sees it (auto = tied by itself, no row; rule = a vendor rule) */
type Lk = { id: string | null; kind: Kind; clientId: string | null; targetId: string | null; shareCents: number | null; auto: boolean; rule: boolean };

export type Target = { kind: Exclude<Kind, "internal">; id: string; label: string };
const lk = (l: LinkRow, rule: boolean): Lk => ({ id: l.id, kind: l.kind as Kind, clientId: l.clientId, targetId: l.targetId, shareCents: l.shareCents, auto: false, rule });
const uuidOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export async function costReport(opts: { days?: number } = {}) {
  const d = db();
  const days = Math.max(30, Math.min(365, Math.round(opts.days ?? 90)));
  const today = todayQc();
  const since = sinceOf(days);

  // the cost items
  const connectors = await Promise.all(CONNECTORS.map(async (c) => ({ c, ready: await c.ready().catch(() => false) })));
  const items: CostItem[] = [];
  for (const { c, ready } of connectors) {
    if (!ready) continue;
    try {
      items.push(...(await c.items({ since })));
    } catch {
      /* a failing source never stops the others */
    }
  }

  // the links
  const allLinks = await d.select().from(schema.vendorCostLinks);
  const byItem = new Map<string, LinkRow[]>();
  const byVendor = new Map<string, LinkRow[]>();
  for (const l of allLinks) {
    if (l.itemKey) byItem.set(l.itemKey, [...(byItem.get(l.itemKey) ?? []), l]);
    else if (l.vendorKey) byVendor.set(l.vendorKey, [...(byVendor.get(l.vendorKey) ?? []), l]);
  }
  const linksOf = (it: CostItem): Lk[] => {
    const own = (byItem.get(it.key) ?? []).map((l) => lk(l, false));
    const rule = (byVendor.get(it.vendorKey) ?? []).map((l) => lk(l, true));
    const auto: Lk[] = it.auto ? [{ id: null, kind: it.auto.kind, clientId: it.auto.clientId, targetId: it.auto.targetId, shareCents: null, auto: true, rule: false }] : [];
    return [...own, ...rule, ...auto];
  };

  // what the links point at
  const contractIds = new Set<string>();
  const lineIds = new Set<string>();
  const chargeIds = new Set<string>();
  const perItem = items.filter((i) => !i.covered).map((it) => ({ it, links: linksOf(it) }));
  for (const { links } of perItem)
    for (const l of links) {
      if (!l.targetId || !uuidOk(l.targetId)) continue;
      if (l.kind === "contract") contractIds.add(l.targetId);
      else if (l.kind === "contract_service") lineIds.add(l.targetId);
      else if (l.kind === "charge") chargeIds.add(l.targetId);
    }
  const lineRows = lineIds.size ? await d.select().from(schema.contractServices).where(inArray(schema.contractServices.id, [...lineIds])) : [];
  for (const l of lineRows) contractIds.add(l.contractId);
  const cIds = [...contractIds];
  const contractRows = cIds.length ? await d.select().from(schema.clientContracts).where(inArray(schema.clientContracts.id, cIds)) : [];
  const contractsLines = cIds.length ? await d.select().from(schema.contractServices).where(inArray(schema.contractServices.contractId, cIds)) : [];
  const chargeRows = chargeIds.size ? await d.select().from(schema.ticketCharges).where(inArray(schema.ticketCharges.id, [...chargeIds])) : [];
  const lineById = new Map(lineRows.map((l) => [l.id, l]));
  const contractById = new Map(contractRows.map((k) => [k.id, k]));
  const chargeById = new Map(chargeRows.map((c) => [c.id, c]));
  const clientName = new Map((await d.select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients)).map((c) => [c.id, c.name]));

  // what is billed
  const contractItems = cIds.length
    ? (
        await d
          .select({ sourceId: schema.billingItems.sourceId, date: schema.billingItems.date, amount: schema.billingItems.amountCents })
          .from(schema.billingItems)
          .where(and(like(schema.billingItems.sourceId, "contract:%"), inArray(schema.billingItems.status, ["approved", "posted"]), gte(schema.billingItems.date, addDays(today, -400))))
      ).flatMap((r) => {
        const p = (r.sourceId ?? "").split(":");
        // a credit line ("...:credit") is no billing
        return p.length === 4 && r.amount > 0 ? [{ contractId: p[1], lineId: p[2], date: r.date }] : [];
      })
    : [];
  const chargeItems = chargeIds.size
    ? await d
        .select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status })
        .from(schema.billingItems)
        .where(inArray(schema.billingItems.sourceId, [...chargeIds].map((i) => `pcharge:${i}`)))
    : [];
  const chargeItemOf = new Map(chargeItems.map((r) => [r.sourceId, r.status]));
  const billedLine = (contractId: string, lineId: string, yearly: boolean) => {
    const from = addDays(today, yearly ? -400 : -62);
    return contractItems.some((x) => x.contractId === contractId && (x.lineId === lineId || x.lineId === "bundle") && x.date >= from);
  };

  const lineLabel = (l: Line) => `${l.name}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`;
  const linePriceMonthly = (l: Line, k: Contract | undefined) => {
    const net = netCents(netCents(l.priceCents, l.rebateBps), k?.rebateBps) * l.quantity;
    return l.kind === "recurring_yearly" ? Math.round(net / 12) : net;
  };
  const isLive = (l: Line) => !l.endedOn || l.endedOn >= today;

  type Described = { target: Target | null; client: { id: string; name: string } | null; reason: string | null; monthlyPriceCents: number | null };
  const describe = (l: Lk): Described => {
    const client = l.clientId ? { id: l.clientId, name: clientName.get(l.clientId) ?? "" } : null;
    if (l.kind === "internal") return { target: null, client, reason: null, monthlyPriceCents: null };
    if (l.kind === "contract_service") {
      const line = l.targetId ? lineById.get(l.targetId) : undefined;
      if (!line) return { target: { kind: "contract_service", id: l.targetId ?? "", label: "?" }, client, reason: "line_missing", monthlyPriceCents: null };
      const k = contractById.get(line.contractId);
      const target: Target = { kind: "contract_service", id: line.id, label: `${k?.name ?? ""} — ${lineLabel(line)}` };
      const price = linePriceMonthly(line, k);
      if (!k?.active) return { target, client, reason: "contract_inactive", monthlyPriceCents: price };
      if (!isLive(line)) return { target, client, reason: "line_ended", monthlyPriceCents: 0 };
      if (line.addedOn <= today && !billedLine(line.contractId, line.id, line.kind === "recurring_yearly")) return { target, client, reason: "no_billing_item", monthlyPriceCents: price };
      return { target, client, reason: null, monthlyPriceCents: price };
    }
    if (l.kind === "contract") {
      const k = l.targetId ? contractById.get(l.targetId) : undefined;
      if (!k) return { target: { kind: "contract", id: l.targetId ?? "", label: "?" }, client, reason: "contract_missing", monthlyPriceCents: null };
      const target: Target = { kind: "contract", id: k.id, label: k.name };
      const yearly = k.billingPeriod === "yearly";
      const lines = contractsLines.filter((x) => x.contractId === k.id && isLive(x));
      const price = k.bundlePriceCents != null ? Math.round((netCents(k.bundlePriceCents, k.rebateBps) * k.bundleQuantity) / (yearly ? 12 : 1)) : lines.reduce((s, x) => s + linePriceMonthly(x, k), 0);
      if (!k.active) return { target, client, reason: "contract_inactive", monthlyPriceCents: price };
      const from = addDays(today, yearly ? -400 : -62);
      if (!contractItems.some((x) => x.contractId === k.id && x.date >= from)) return { target, client, reason: "no_billing_item", monthlyPriceCents: price };
      return { target, client, reason: null, monthlyPriceCents: price };
    }
    // charge
    const c = l.targetId ? chargeById.get(l.targetId) : undefined;
    if (!c) return { target: { kind: "charge", id: l.targetId ?? "", label: "?" }, client, reason: "charge_missing", monthlyPriceCents: null };
    const target: Target = { kind: "charge", id: c.id, label: c.name };
    if (!c.billable) return { target, client, reason: "charge_not_billable", monthlyPriceCents: null };
    const st = chargeItemOf.get(`pcharge:${c.id}`);
    if (!st) return { target, client, reason: "charge_not_in_billing", monthlyPriceCents: null };
    if (st === "excluded") return { target, client, reason: "charge_excluded", monthlyPriceCents: null };
    return { target, client, reason: null, monthlyPriceCents: null };
  };

  const base = (it: CostItem) => ({
    itemKey: it.key,
    connector: it.connector,
    vendorKey: it.vendorKey,
    vendorName: it.vendorName,
    label: it.label,
    amountCents: it.amountCents,
    cadence: it.cadence,
    monthlyCents: it.monthlyCents,
    date: it.date,
    clientHint: it.clientHint ?? null,
    amountUnknown: it.amountUnknown ?? false,
    expires: it.expires ?? null,
  });

  const unmatched: ReturnType<typeof base>[] = [];
  const notBilled: (ReturnType<typeof base> & { linkId: string | null; auto: boolean; reason: string; client: Described["client"]; target: Target | null })[] = [];
  const belowCost: Record<string, any>[] = [];
  const seenRules = new Set<string>();
  for (const { it, links } of perItem) {
    if (!links.length) {
      unmatched.push(base(it));
      continue;
    }
    for (const l of links) {
      if (l.rule && l.id) {
        if (seenRules.has(l.id)) continue;
        seenRules.add(l.id);
      }
      const dsc = describe(l);
      if (dsc.reason) notBilled.push({ ...base(it), linkId: l.id, auto: l.auto, reason: dsc.reason, client: dsc.client, target: dsc.target });
    }
    // a recurring cost against the monthly price of what it is tied to
    if (it.cadence === "once") continue;
    const real = links.filter((l) => l.kind !== "internal" && l.kind !== "charge" && !l.rule);
    if (!real.length) continue;
    const descs = real.map(describe);
    if (descs.some((x) => x.monthlyPriceCents == null)) continue;
    const price = descs.reduce((s, x) => s + (x.monthlyPriceCents ?? 0), 0);
    const shared = real.filter((l) => l.shareCents != null);
    const cost = shared.length ? shared.reduce((s, l) => s + (l.shareCents ?? 0), 0) : it.monthlyCents;
    if (cost > price) {
      belowCost.push({
        type: "link",
        itemKey: it.key,
        clientId: descs[0].client?.id ?? null,
        clientName: descs[0].client?.name ?? "",
        label: it.label,
        priceCents: price,
        costCents: cost,
        lossCents: cost - price,
        target: descs.map((x) => x.target?.label).filter(Boolean).join(" + "),
      });
    }
  }

  // a domain (or anything with an expiry) expiring within 45 days that no client pays for, or tied to an inactive contract
  const expiring: (ReturnType<typeof base> & { reason: "unlinked" | "contract_inactive"; daysLeft: number })[] = [];
  const soon = addDays(today, EXPIRY_ALERT_DAYS);
  for (const { it } of perItem) {
    if (!it.expires || it.expires > soon) continue;
    const daysLeft = Math.round((Date.parse(`${it.expires}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
    const un = unmatched.some((u) => u.itemKey === it.key);
    const inactive = notBilled.some((n) => n.itemKey === it.key && n.reason === "contract_inactive");
    if (un) expiring.push({ ...base(it), reason: "unlinked", daysLeft });
    else if (inactive) expiring.push({ ...base(it), reason: "contract_inactive", daysLeft });
  }
  expiring.sort((a, b) => a.daysLeft - b.daysLeft);

  // contract lines priced under their cost
  const activeContracts = await d.select().from(schema.clientContracts).where(eq(schema.clientContracts.active, true));
  if (activeContracts.length) {
    const lines = await d.select().from(schema.contractServices).where(inArray(schema.contractServices.contractId, activeContracts.map((k) => k.id)));
    const kById = new Map(activeContracts.map((k) => [k.id, k]));
    for (const l of lines) {
      const k = kById.get(l.contractId);
      if (!k || k.bundlePriceCents != null || l.costCents <= 0 || !isLive(l) || l.addedOn > today) continue;
      const net = netCents(l.priceCents, combineBps(l.rebateBps, k.rebateBps));
      if (net < l.costCents) {
        belowCost.push({ type: "line", itemKey: null, clientId: k.clientId, clientName: clientName.get(k.clientId) ?? "", label: `${k.name} — ${lineLabel(l)}`, priceCents: net, costCents: l.costCents, lossCents: (l.costCents - net) * l.quantity, target: l.id });
      }
    }
  }
  // charges priced under their cost
  const sinceTs = new Date(`${since}T00:00:00Z`);
  const recent = await d
    .select({ c: schema.ticketCharges, ticketNumber: schema.tickets.number, companyId: schema.tickets.companyId })
    .from(schema.ticketCharges)
    .leftJoin(schema.tickets, eq(schema.tickets.id, schema.ticketCharges.ticketId))
    .where(or(gte(schema.ticketCharges.date, since), and(sql`${schema.ticketCharges.date} is null`, gte(schema.ticketCharges.createdAt, sinceTs))));
  if (recent.length) {
    const byLegacy = new Map((await d.select({ id: schema.clients.id, name: schema.clients.name, aid: schema.clients.autotaskId }).from(schema.clients)).map((c) => [String(c.aid), c]));
    for (const { c, ticketNumber, companyId } of recent) {
      if (!c.billable || c.unitPriceCents == null || c.unitCostCents == null || c.unitCostCents <= 0) continue;
      const net = netCents(c.unitPriceCents, c.rebateBps);
      if (net >= c.unitCostCents) continue;
      const cl = companyId != null ? byLegacy.get(String(companyId)) : undefined;
      belowCost.push({ type: "charge", itemKey: null, clientId: cl?.id ?? null, clientName: cl?.name ?? "", label: `${c.name}${ticketNumber ? ` (${ticketNumber})` : ""}`, priceCents: net, costCents: c.unitCostCents, lossCents: Math.round(((c.unitCostCents - net) * c.quantityX100) / 100), target: c.id });
    }
  }

  const sum = (rows: { monthlyCents: number }[]) => rows.reduce((s, r) => s + r.monthlyCents, 0);
  const byConnector = connectors.map(({ c, ready }) => {
    const mine = items.filter((i) => i.connector === c.key);
    const um = unmatched.filter((i) => i.connector === c.key);
    return { key: c.key, label: c.label, ready, items: mine.length, monthlyCents: sum(mine), unmatched: um.length, unmatchedMonthlyCents: sum(um) };
  });
  // every link, newest first, so the screen can list and unlink them
  const linkTargets = new Map<string, string>();
  {
    const ids = (k: Kind) => allLinks.filter((l) => l.kind === k && l.targetId && uuidOk(l.targetId)).map((l) => l.targetId!);
    const [cs, ks, ch] = await Promise.all([
      ids("contract_service").length ? d.select().from(schema.contractServices).where(inArray(schema.contractServices.id, ids("contract_service"))) : [],
      ids("contract").length ? d.select().from(schema.clientContracts).where(inArray(schema.clientContracts.id, ids("contract"))) : [],
      ids("charge").length ? d.select().from(schema.ticketCharges).where(inArray(schema.ticketCharges.id, ids("charge"))) : [],
    ]);
    for (const l of cs) linkTargets.set(l.id, lineLabel(l));
    for (const k of ks) linkTargets.set(k.id, k.name);
    for (const c of ch) linkTargets.set(c.id, c.name);
  }
  const links = [...allLinks]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((l) => ({
      id: l.id,
      itemKey: l.itemKey,
      vendorKey: l.vendorKey,
      vendorName: (l.itemKey ? items.find((i) => i.key === l.itemKey)?.vendorName : items.find((i) => i.vendorKey === l.vendorKey)?.vendorName) ?? null,
      kind: l.kind,
      clientId: l.clientId,
      clientName: l.clientId ? (clientName.get(l.clientId) ?? null) : null,
      targetId: l.targetId,
      targetLabel: l.targetId ? (linkTargets.get(l.targetId) ?? null) : null,
      shareCents: l.shareCents,
      note: l.note,
      createdAt: l.createdAt.toISOString(),
    }));
  return {
    days,
    since,
    today,
    totals: {
      items: items.length,
      monthlyCents: sum(items),
      unmatched: { count: unmatched.length, monthlyCents: sum(unmatched) },
      notBilled: { count: notBilled.length, monthlyCents: sum(notBilled) },
      belowCost: { count: belowCost.length, lossCents: belowCost.reduce((s, r) => s + r.lossCents, 0) },
      expiring: { count: expiring.length },
    },
    unmatched,
    links,
    notBilled,
    belowCost,
    expiring,
    byConnector,
    connectors: connectors.map(({ c, ready }) => ({ key: c.key, label: c.label, ready })),
  };
}

/** A client's active contracts with their live lines, and its recent charges: what a cost can be tied to */
export async function costTargets(clientId: string) {
  const d = db();
  const today = todayQc();
  const since = addDays(today, -180);
  const sinceTs = new Date(`${since}T00:00:00Z`);
  const recentCharge = or(gte(schema.ticketCharges.date, since), and(sql`${schema.ticketCharges.date} is null`, gte(schema.ticketCharges.createdAt, sinceTs)));
  const contracts = await d.select().from(schema.clientContracts).where(and(eq(schema.clientContracts.clientId, clientId), eq(schema.clientContracts.active, true)));
  const lines = contracts.length ? await d.select().from(schema.contractServices).where(inArray(schema.contractServices.contractId, contracts.map((k) => k.id))) : [];
  const [client] = await d.select({ aid: schema.clients.autotaskId }).from(schema.clients).where(eq(schema.clients.id, clientId));
  const aid = client?.aid ? Number(client.aid) : NaN;
  const charges = Number.isFinite(aid)
    ? await d
        .select({ c: schema.ticketCharges, number: schema.tickets.number })
        .from(schema.ticketCharges)
        .innerJoin(schema.tickets, eq(schema.tickets.id, schema.ticketCharges.ticketId))
        .where(and(eq(schema.tickets.companyId, aid), recentCharge))
    : [];
  const projCharges = await d
    .select({ c: schema.ticketCharges, number: schema.projProjects.number })
    .from(schema.ticketCharges)
    .innerJoin(schema.projProjects, eq(schema.projProjects.id, schema.ticketCharges.projId))
    .where(and(eq(schema.projProjects.clientId, clientId), recentCharge));
  return {
    contracts: contracts.map((k) => ({
      id: k.id,
      label: k.name,
      billingPeriod: k.billingPeriod,
      bundlePriceCents: k.bundlePriceCents,
      lines: lines
        .filter((l) => l.contractId === k.id && (!l.endedOn || l.endedOn >= today))
        .map((l) => ({ id: l.id, label: `${l.name}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`, quantity: l.quantity, priceCents: l.priceCents, costCents: l.costCents, kind: l.kind, source: l.source })),
    })),
    charges: [...charges, ...projCharges].map(({ c, number }) => ({ id: c.id, label: `${c.name} (${number})`, quantity: c.quantityX100 / 100, priceCents: c.unitPriceCents, costCents: c.unitCostCents, billable: c.billable, date: c.date ?? c.createdAt.toISOString().slice(0, 10) })),
  };
}

/** A link target must belong to the client (checked by the route) */
export async function targetBelongs(kind: Exclude<Kind, "internal">, targetId: string, clientId: string): Promise<boolean> {
  if (!uuidOk(targetId)) return false;
  const d = db();
  if (kind === "contract") {
    const [k] = await d.select({ id: schema.clientContracts.id }).from(schema.clientContracts).where(and(eq(schema.clientContracts.id, targetId), eq(schema.clientContracts.clientId, clientId)));
    return !!k;
  }
  if (kind === "contract_service") {
    const [r] = await d
      .select({ id: schema.contractServices.id })
      .from(schema.contractServices)
      .innerJoin(schema.clientContracts, eq(schema.clientContracts.id, schema.contractServices.contractId))
      .where(and(eq(schema.contractServices.id, targetId), eq(schema.clientContracts.clientId, clientId)));
    return !!r;
  }
  const t = await costTargets(clientId);
  return t.charges.some((c) => c.id === targetId);
}
