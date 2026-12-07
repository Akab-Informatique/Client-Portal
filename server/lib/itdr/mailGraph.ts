import { M365Error, isGuid, m365Token } from "../m365Tenant.ts";
import type { TenantCreds } from "./graph.ts";

/**
 * Microsoft Graph calls for the mail forensics and purge features. Same rules as graph.ts: fixed host, a 429 is retried once,
 * 20 s timeout, stable error codes (`not_permitted`, `not_found`, `rate_limited`, `unauthorized`, `rejected`, `unreachable`).
 * Message bodies are never requested.
 */
const HOST = "https://graph.microsoft.com/";
const BASE = "https://graph.microsoft.com/v1.0";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function raw(c: TenantCreds, method: string, urlOrPath: string, body?: unknown, retried = false): Promise<any> {
  const url = urlOrPath.startsWith("https://") ? urlOrPath : `${BASE}${urlOrPath}`;
  if (!url.startsWith(HOST)) throw new M365Error("rejected", 400);
  const token = await m365Token(c);
  const res = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${token}`, accept: "application/json", ConsistencyLevel: "eventual", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429 && !retried) {
    const after = Number(res.headers.get("retry-after") ?? "5");
    await wait(Math.min(30_000, Math.max(1, Number.isFinite(after) ? after : 5) * 1000));
    return raw(c, method, urlOrPath, body, true);
  }
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  let j: any = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    if (res.status === 429) throw new M365Error("rate_limited", 429);
    if (res.status === 404) throw new M365Error("not_found", 404);
    if (res.status === 401) throw new M365Error("unauthorized", 403);
    if (res.status === 403 || res.status === 402) throw new M365Error("not_permitted", 403);
    if (res.status === 400 || res.status === 409) throw new M365Error("rejected", 400);
    throw new M365Error("unreachable", 502);
  }
  return j;
}

async function pages(c: TenantCreds, path: string, max: number, maxPages = 20): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = path;
  for (let i = 0; next && i < maxPages && out.length < max; i++) {
    const j: any = await raw(c, "GET", next);
    out.push(...((j?.value as any[]) ?? []));
    const nl: unknown = j?.["@odata.nextLink"];
    next = typeof nl === "string" && nl.startsWith(HOST) ? nl : null;
  }
  return out.slice(0, max);
}

const s = (v: unknown) => (v == null ? "" : String(v));
const addrs = (a: unknown): string[] => ((a as any[]) ?? []).map((x) => s(x?.emailAddress?.address).trim().toLowerCase()).filter(Boolean);

/** A Graph message id (base64url-ish with `=`) */
export const validMessageId = (k: string) => /^[A-Za-z0-9_=+.-]{1,400}$/.test(k);
/** An RFC 5322 message id as Graph returns it: `<...@...>`, no quote, control or space */
export const validInternetId = (k: string) => k.length >= 3 && k.length <= 400 && /^<[^<>\s'"\\\u0000-\u001f]+>$/.test(k);
const EMAIL_RE = /^[^\s@'"<>\\]{1,128}@[A-Za-z0-9.-]{1,200}$/;
export const validAddress = (k: string) => EMAIL_RE.test(k);

export type RawSent = { id: string; internetMessageId: string; sentAt: string; subject: string; to: string[]; cc: string[]; bcc: string[]; hasAttachments: boolean };
const toSent = (m: any): RawSent => ({
  id: s(m.id),
  internetMessageId: s(m.internetMessageId),
  sentAt: s(m.sentDateTime),
  subject: s(m.subject).slice(0, 300),
  to: addrs(m.toRecipients),
  cc: addrs(m.ccRecipients),
  bcc: addrs(m.bccRecipients),
  hasAttachments: Boolean(m.hasAttachments),
});
const SELECT = "subject,sentDateTime,toRecipients,ccRecipients,bccRecipients,internetMessageId,hasAttachments";

/** The messages a user sent since `sinceIso`, newest first (metadata only, never the body) */
export async function mgSentItems(c: TenantCreds, userId: string, sinceIso: string, max = 200): Promise<RawSent[]> {
  if (!isGuid(userId)) throw new M365Error("rejected", 400);
  const d = new Date(sinceIso);
  if (Number.isNaN(d.getTime())) throw new M365Error("rejected", 400);
  const filter = encodeURIComponent(`sentDateTime ge ${d.toISOString()}`);
  const list = await pages(c, `/users/${userId}/mailFolders/sentitems/messages?$filter=${filter}&$orderby=${encodeURIComponent("sentDateTime desc")}&$select=${SELECT}&$top=50`, max, 10);
  return list.map(toSent).filter((m) => m.id && m.internetMessageId);
}

/** One message of a folder (`sentitems` or all messages) found by its internet message id: [] when it is not there */
export async function mgFind(c: TenantCreds, userId: string, internetMessageId: string, folder: "sentitems" | "all"): Promise<RawSent[]> {
  if (!isGuid(userId) || !validInternetId(internetMessageId)) throw new M365Error("rejected", 400);
  const filter = encodeURIComponent(`internetMessageId eq '${internetMessageId.replace(/'/g, "''")}'`);
  const base = folder === "sentitems" ? `/users/${userId}/mailFolders/sentitems/messages` : `/users/${userId}/messages`;
  const j = await raw(c, "GET", `${base}?$filter=${filter}&$select=${SELECT}&$top=10`);
  return ((j?.value as any[]) ?? []).map(toSent).filter((m) => m.id);
}

/** Moves the message to Deleted Items, or deletes it for good (`hard`) */
export async function mgDelete(c: TenantCreds, userId: string, messageId: string, hard = false): Promise<void> {
  if (!isGuid(userId) || !validMessageId(messageId)) throw new M365Error("rejected", 400);
  const id = encodeURIComponent(messageId);
  if (hard) await raw(c, "POST", `/users/${userId}/messages/${id}/permanentDelete`, {});
  else await raw(c, "DELETE", `/users/${userId}/messages/${id}`);
}

/** The verified domains of the tenant, lower case */
export async function mgDomains(c: TenantCreds): Promise<string[]> {
  const j = await raw(c, "GET", "/organization?$select=id,verifiedDomains");
  const o = (j?.value as any[])?.[0];
  return ((o?.verifiedDomains as { name: string }[]) ?? []).map((d) => s(d.name).toLowerCase()).filter(Boolean);
}

/** The directory user id behind an address (user principal name, mail or an smtp alias), or null when it is not a user of the tenant */
export async function mgResolveUser(c: TenantCreds, address: string): Promise<string | null> {
  const a = address.trim().toLowerCase();
  if (!validAddress(a)) return null;
  try {
    const j = await raw(c, "GET", `/users/${encodeURIComponent(a)}?$select=id`);
    const id = s(j?.id);
    return isGuid(id) ? id : null;
  } catch (e) {
    if (!(e instanceof M365Error) || e.code !== "not_found") throw e;
  }
  const q = encodeURIComponent(`mail eq '${a}' or proxyAddresses/any(x:x eq 'smtp:${a}')`);
  const j = await raw(c, "GET", `/users?$filter=${q}&$count=true&$select=id&$top=1`);
  const id = s((j?.value as any[])?.[0]?.id);
  return isGuid(id) ? id : null;
}
