import { HTTPException } from "hono/http-exception";
import { audit } from "../audit.ts";
import { M365Error, isGuid } from "../m365Tenant.ts";
import { OWN_TENANT, type PurgeResult, type SentMessage } from "../../../shared/itdr.ts";
import { credsOf, isDemoOwn } from "./tenants.ts";
import { mgDelete, mgDomains, mgFind, mgResolveUser, mgSentItems, validInternetId, type RawSent } from "./mailGraph.ts";
import { logAction } from "./actions.ts";

/** Sent-mail forensics (metadata only) and the purge of a sent message from the tenant's internal mailboxes */

export const PURGE_MAX_MESSAGES = 50;
export const PURGE_MAX_RECIPIENTS = 200;
const SENT_MAX = 200;

const domainOf = (a: string) => a.slice(a.lastIndexOf("@") + 1).toLowerCase();
const uniq = (a: string[]) => [...new Set(a)];

function toSentMessage(m: RawSent, domains: Set<string>): SentMessage {
  const all = uniq([...m.to, ...m.cc, ...m.bcc]);
  return {
    id: m.id,
    internetMessageId: m.internetMessageId,
    sentAt: m.sentAt,
    subject: m.subject,
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    internal: all.filter((a) => domains.has(domainOf(a))),
    external: all.filter((a) => !domains.has(domainOf(a))),
    hasAttachments: m.hasAttachments,
  };
}

// ── Demo: believable sample data so the screens work locally (own tenant in sample mode only) ──
const DEMO_DOMAIN = "akab-demo.onmicrosoft.com";
function demoSent(userId: string, hours: number, now = Date.now()): SentMessage[] {
  const seed = [...userId].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const own = (n: string) => `${n}@${DEMO_DOMAIN}`;
  const rows: { subject: string; to: string[]; cc?: string[]; att?: boolean }[] = [
    { subject: "Facture à valider avant vendredi", to: [own("sbelanger")], cc: [own("jtremblay")], att: true },
    { subject: "Re: Réunion d'équipe de lundi", to: [own("khaddad"), own("lgauthier")] },
    { subject: "Mise à jour du dossier client", to: [own("hpelletier")], att: true },
    { subject: "Documents confidentiels — à lire", to: [own("magagnon"), "contact.externe@gmail.com"], att: true },
    { subject: "Question sur le contrat", to: [own("mcote")] },
    { subject: "Rappel : formation sécurité", to: [own("iruel"), own("dbergeron")] },
  ];
  return rows.map((r, i) => {
    const age = Math.min(hours * 3_600_000 - 60_000, ((seed % 17) + 1 + i * 37) * 60_000 * 4);
    const to = r.to;
    const cc = r.cc ?? [];
    const all = uniq([...to, ...cc]);
    return {
      id: `demo-${userId.slice(0, 8)}-${i + 1}`,
      internetMessageId: `<demo-${i + 1}-${seed.toString(16)}@${DEMO_DOMAIN}>`,
      sentAt: new Date(now - Math.max(60_000, age)).toISOString(),
      subject: r.subject,
      to,
      cc,
      bcc: [],
      internal: all.filter((a) => domainOf(a) === DEMO_DOMAIN),
      external: all.filter((a) => domainOf(a) !== DEMO_DOMAIN),
      hasAttachments: Boolean(r.att),
    };
  });
}

async function demoActive(tenant: string): Promise<boolean> {
  return tenant === OWN_TENANT && (await isDemoOwn());
}

/** The messages a user sent in the last `hours` hours (1..168), newest first; metadata only */
export async function sentMail(tenant: string, userId: string, hours: number): Promise<SentMessage[]> {
  if (!isGuid(userId)) throw new HTTPException(400, { message: "invalid_user" });
  const h = Math.min(168, Math.max(1, Math.floor(Number(hours) || 24)));
  if (await demoActive(tenant)) return demoSent(userId, h).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const creds = await credsOf(tenant);
  if (!creds) throw new M365Error("tenant_not_ready", 409);
  const domains = new Set(await mgDomains(creds));
  const raw = await mgSentItems(creds, userId, new Date(Date.now() - h * 3_600_000).toISOString(), SENT_MAX);
  return raw.map((m) => toSentMessage(m, domains));
}

/** Runs `fn` over `items`, `n` at a time */
async function polite<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(fn));
}

/**
 * Deletes the copies of the sender's sent messages from each INTERNAL recipient mailbox (Deleted Items, or for good with `hard`).
 * The recipients are read from the sender's own Sent Items (never from the browser). External recipients cannot be recalled: they are listed.
 */
export async function purgeSent(a: { actorId: string; tenant: string; userId: string; internetMessageIds: string[]; hard?: boolean }): Promise<PurgeResult> {
  if (!isGuid(a.userId)) throw new HTTPException(400, { message: "invalid_user" });
  const ids = uniq(a.internetMessageIds.map((x) => x.trim()));
  if (ids.length === 0) throw new HTTPException(400, { message: "nothing_to_purge" });
  if (ids.length > PURGE_MAX_MESSAGES) throw new HTTPException(400, { message: "too_many_messages" });
  if (ids.some((x) => !validInternetId(x))) throw new HTTPException(400, { message: "invalid_message_id" });
  const hard = a.hard === true;
  const result: PurgeResult = { requested: ids.length, recipientsChecked: 0, deleted: 0, notFound: 0, failed: 0, external: [], items: [] };

  if (await demoActive(a.tenant)) {
    const known = demoSent(a.userId, 168);
    const external = new Set<string>();
    let checked = 0;
    for (const id of ids) {
      const m = known.find((k) => k.internetMessageId === id);
      if (!m) {
        result.notFound++;
        result.items.push({ recipient: "", subject: "", result: "not_found" });
        continue;
      }
      for (const r of m.internal) {
        checked++;
        result.deleted++;
        result.items.push({ recipient: r, subject: m.subject, result: "deleted" });
      }
      for (const x of m.external) external.add(x);
    }
    result.recipientsChecked = checked;
    result.external = [...external];
    await finish(a, result, hard, true);
    return result;
  }

  const creds = await credsOf(a.tenant);
  if (!creds) throw new M365Error("tenant_not_ready", 409);
  const domains = new Set(await mgDomains(creds));
  const resolved = new Map<string, string | null>();
  const external = new Set<string>();
  type Job = { recipient: string; imid: string; subject: string };
  const jobs: Job[] = [];

  for (const imid of ids) {
    let found: RawSent[] = [];
    try {
      found = await mgFind(creds, a.userId, imid, "sentitems");
    } catch (e) {
      result.failed++;
      result.items.push({ recipient: "", subject: "", result: "failed", error: e instanceof M365Error ? e.code : "unreachable" });
      continue;
    }
    const m = found[0];
    if (!m) {
      result.notFound++;
      result.items.push({ recipient: "", subject: "", result: "not_found" });
      continue;
    }
    for (const r of uniq([...m.to, ...m.cc, ...m.bcc])) {
      if (!domains.has(domainOf(r))) {
        external.add(r);
        continue;
      }
      if (jobs.length >= PURGE_MAX_RECIPIENTS) {
        result.items.push({ recipient: r, subject: m.subject, result: "skipped", error: "recipient_cap" });
        continue;
      }
      jobs.push({ recipient: r, imid, subject: m.subject });
    }
  }

  // resolve each distinct internal address to a user, a few at a time
  const addresses = uniq(jobs.map((j) => j.recipient));
  await polite(addresses, 4, async (addr) => {
    try {
      resolved.set(addr, await mgResolveUser(creds, addr));
    } catch {
      resolved.set(addr, null);
    }
  });

  await polite(jobs, 4, async (j) => {
    const uid = resolved.get(j.recipient) ?? null;
    if (!uid) {
      result.items.push({ recipient: j.recipient, subject: j.subject, result: "skipped", error: "not_a_user" });
      return;
    }
    result.recipientsChecked++;
    try {
      const copies = await mgFind(creds, uid, j.imid, "all");
      if (copies.length === 0) {
        result.notFound++;
        result.items.push({ recipient: j.recipient, subject: j.subject, result: "not_found" });
        return;
      }
      for (const cp of copies) await mgDelete(creds, uid, cp.id, hard);
      result.deleted++;
      result.items.push({ recipient: j.recipient, subject: j.subject, result: "deleted" });
    } catch (e) {
      result.failed++;
      result.items.push({ recipient: j.recipient, subject: j.subject, result: "failed", error: e instanceof M365Error ? e.code : "unreachable" });
    }
  });
  result.external = [...external];
  await finish(a, result, hard, false);
  return result;
}

async function finish(a: { actorId: string; tenant: string; userId: string }, r: PurgeResult, hard: boolean, demo: boolean) {
  // counts only: never subjects or addresses in the audit
  await audit(a.actorId, "itdr.purge", a.tenant, { user: a.userId, requested: r.requested, recipientsChecked: r.recipientsChecked, deleted: r.deleted, notFound: r.notFound, failed: r.failed, external: r.external.length, hard, demo });
  await logAction({ tenant: a.tenant, userId: a.userId, action: "purge_sent", mode: "manual", ok: r.failed === 0, error: r.failed ? "some_failed" : null, actorId: a.actorId, detail: { requested: r.requested, deleted: r.deleted, notFound: r.notFound, failed: r.failed, external: r.external.length, hard } });
}
