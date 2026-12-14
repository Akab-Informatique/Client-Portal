import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, permissionsOf, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { seal } from "../lib/crypto.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { ticketScopeOf } from "../lib/selfManaged.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { lookup } from "./tickets.ts";
import { saveVoiceSettings, testVoice, voiceReady, voiceSettings, type VoiceSettings } from "../lib/voipmsVoice.ts";
import { extensionOf, lastTen, phoneReady, phoneSettings, savePhoneSettings, validDomain, validExtension, validIce, validWss, type PhoneSettings } from "../lib/phone.ts";

const adminView = (s: PhoneSettings) => ({
  enabled: s.enabled,
  ready: phoneReady(s),
  wssUrl: s.wssUrl,
  domain: s.domain,
  stun: s.stun,
  turnUrl: s.turnUrl,
  turnUser: s.turnUser,
  hasTurnCredential: Boolean(s.turnCredential),
  dialPrefix: s.dialPrefix,
  lastTest: s.lastTest ?? null,
});

const voiceView = (s: VoiceSettings) => ({ enabled: s.enabled, ready: voiceReady(s), username: s.username, hasPassword: Boolean(s.password), lastTest: s.lastTest ?? null });

/** Admin › Intégrations › Téléphonie (admin.integrations): the WSS address, SIP domain, STUN / TURN; and each technician's extension (phone.manage, user sheet) */
export const phoneAdminRoutes = new Hono<AppEnv>()
  // the connection settings: Admin › Intégrations (master administrators); each person's extension: phone.manage
  .get("/", requirePermission("admin.integrations"), async (c) => c.json(adminView(await phoneSettings())))
  .put("/", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        enabled: z.boolean(),
        wssUrl: z.string().trim().max(300),
        domain: z.string().trim().max(200),
        stun: z.array(z.string().trim().max(200)).max(5),
        turnUrl: z.string().trim().max(200),
        turnUser: z.string().trim().max(200),
        /** only sent when it changes; "" removes it */
        turnCredential: z.string().max(300).optional(),
        dialPrefix: z.string().trim().max(6).regex(/^[0-9*#]*$/),
      }),
    );
    if (p.wssUrl && !validWss(p.wssUrl)) throw new HTTPException(400, { message: "phone_bad_wss" });
    if (p.domain && !validDomain(p.domain)) throw new HTTPException(400, { message: "phone_bad_domain" });
    if (p.stun.some((s) => !validIce(s)) || (p.turnUrl && !validIce(p.turnUrl))) throw new HTTPException(400, { message: "phone_bad_ice" });
    if (p.enabled && (!p.wssUrl || !p.domain)) throw new HTTPException(400, { message: "phone_incomplete" });
    const now = await phoneSettings();
    const turnCredential = p.turnCredential === undefined ? now.turnCredential : p.turnCredential || null;
    await savePhoneSettings(a.user.id, { enabled: p.enabled, wssUrl: p.wssUrl, domain: p.domain, stun: p.stun, turnUrl: p.turnUrl, turnUser: p.turnUser, turnCredential, dialPrefix: p.dialPrefix, lastTest: undefined });
    await audit(a.user.id, "integration.phone.updated", null, { enabled: p.enabled, wssUrl: p.wssUrl, domain: p.domain, turnCredentialChanged: p.turnCredential !== undefined });
    return c.json(adminView(await phoneSettings()));
  })
  /** Opens the secure WebSocket to the PBX (SIP subprotocol): says whether the address, the certificate and the port answer */
  .post("/test", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`phone-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await phoneSettings();
    if (!validWss(s.wssUrl)) throw new HTTPException(409, { message: "phone_incomplete" });
    const result = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      let done = false;
      const end = (r: { ok: boolean; error?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          /* already closed */
        }
        resolve(r);
      };
      const timer = setTimeout(() => end({ ok: false, error: "phone_timeout" }), 8000);
      const ws = new WebSocket(s.wssUrl, "sip");
      ws.onopen = () => end({ ok: true });
      ws.onerror = () => end({ ok: false, error: "phone_unreachable" });
      ws.onclose = () => end({ ok: false, error: "phone_unreachable" });
    });
    await savePhoneSettings(a.user.id, { lastTest: { ok: result.ok, at: new Date().toISOString(), ...(result.error ? { error: result.error } : {}) } });
    await audit(a.user.id, "integration.phone.tested", null, { ok: result.ok });
    return c.json(result);
  })
  // ── VoIP.ms, the voice side: the account the PBX's trunks come from (apart from the text-message card)
  .get("/voipms", requirePermission("admin.integrations"), async (c) => c.json(voiceView(await voiceSettings())))
  .put("/voipms", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ enabled: z.boolean(), username: z.string().trim().max(200), /** only sent when it changes */ password: z.string().min(1).max(200).optional() }));
    const now = await voiceSettings();
    const password = p.password ?? now.password;
    if (p.enabled && (!p.username || !password)) throw new HTTPException(400, { message: "voipms_incomplete" });
    await saveVoiceSettings(a.user.id, { enabled: p.enabled, username: p.username, password, ...(p.username !== now.username || p.password ? { lastTest: undefined } : {}) });
    await audit(a.user.id, "integration.voipms_voice.updated", null, { enabled: p.enabled, username: p.username, passwordChanged: Boolean(p.password) });
    return c.json(voiceView(await voiceSettings()));
  })
  .post("/voipms/test", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`voipms-voice-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await voiceSettings();
    if (!s.username || !s.password) throw new HTTPException(409, { message: "voipms_incomplete" });
    const r = await testVoice(s);
    await saveVoiceSettings(a.user.id, { lastTest: { ...r, at: new Date().toISOString() } });
    await audit(a.user.id, "integration.voipms_voice.tested", null, { ok: r.ok });
    return c.json(r);
  })
  /** Every active technician with the extension they have (the secret is never listed) */
  .get("/extensions", requirePermission("phone.manage"), async (c) => {
    const users = await db().select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
    const rows = await db().select({ userId: schema.phoneExtensions.userId, extension: schema.phoneExtensions.extension }).from(schema.phoneExtensions);
    const by = new Map(rows.map((r) => [r.userId, r.extension]));
    return c.json(users.map((u) => ({ ...u, extension: by.get(u.id) ?? null })).sort((x, y) => x.name.localeCompare(y.name)));
  })
  .get("/extensions/:userId", requirePermission("phone.manage"), async (c) => {
    const [row] = await db().select({ extension: schema.phoneExtensions.extension }).from(schema.phoneExtensions).where(eq(schema.phoneExtensions.userId, c.req.param("userId")));
    return c.json({ extension: row?.extension ?? null });
  })
  .put("/extensions/:userId", requirePermission("phone.manage"), async (c) => {
    const a = auth(c);
    const userId = c.req.param("userId");
    const p = await body(c, z.object({ extension: z.string().trim(), /** only sent when it changes */ secret: z.string().min(1).max(200).optional() }));
    if (!validExtension(p.extension)) throw new HTTPException(400, { message: "phone_bad_extension" });
    const [u] = await db().select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, userId), eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
    if (!u) throw new HTTPException(404, { message: "not_found" });
    const [mine] = await db().select().from(schema.phoneExtensions).where(eq(schema.phoneExtensions.userId, userId));
    // an extension belongs to one person
    const [dup] = await db().select({ userId: schema.phoneExtensions.userId }).from(schema.phoneExtensions).where(eq(schema.phoneExtensions.extension, p.extension));
    if (dup && dup.userId !== userId) throw new HTTPException(409, { message: "phone_extension_taken" });
    if (!mine && !p.secret) throw new HTTPException(400, { message: "phone_secret_required" });
    const values = { extension: p.extension, ...(p.secret ? { secret: seal(p.secret) } : {}), updatedBy: a.user.id, updatedAt: new Date() };
    if (mine) await db().update(schema.phoneExtensions).set(values).where(eq(schema.phoneExtensions.userId, userId));
    else await db().insert(schema.phoneExtensions).values({ userId, extension: p.extension, secret: seal(p.secret!), updatedBy: a.user.id });
    await audit(a.user.id, "phone.extension_set", userId, { extension: p.extension, secretChanged: Boolean(p.secret) });
    return c.json({ ok: true });
  })
  .delete("/extensions/:userId", requirePermission("phone.manage"), async (c) => {
    const a = auth(c);
    const userId = c.req.param("userId");
    await db().delete(schema.phoneExtensions).where(eq(schema.phoneExtensions.userId, userId));
    await audit(a.user.id, "phone.extension_removed", userId);
    return c.json({ ok: true });
  });

const TERMINAL = new Set(["complete"]);

/** The softphone itself (phone.use): one's own credentials, and who is calling */
export const phoneRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("phone.use"))
  /** What the browser needs to register: given only to the signed-in person, only their own extension, never stored by the browser */
  .get("/config", async (c) => {
    const a = auth(c);
    if (!rateLimit(`phone-config:${a.user.id}`, 30, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    c.header("Cache-Control", "no-store");
    const s = await phoneSettings();
    if (!phoneReady(s)) return c.json({ ready: false, reason: "phone_not_configured" });
    const ext = await extensionOf(a.user.id);
    if (!ext) return c.json({ ready: false, reason: "phone_no_extension" });
    const iceServers: { urls: string[]; username?: string; credential?: string }[] = [];
    if (s.stun.length) iceServers.push({ urls: s.stun });
    if (s.turnUrl) iceServers.push({ urls: [s.turnUrl], ...(s.turnUser ? { username: s.turnUser } : {}), ...(s.turnCredential ? { credential: s.turnCredential } : {}) });
    return c.json({ ready: true, wssUrl: s.wssUrl, domain: s.domain, extension: ext.extension, secret: ext.secret, displayName: a.user.name, iceServers, dialPrefix: s.dialPrefix });
  })
  /**
   * The call just ended, written by the browser that handled it (the PBX is only reached by the browser, so the portal learns
   * of a call from it). One row per call; the person is always the signed-in one. Who the other party is gets worked out here
   * from the number, never taken from the browser.
   */
  .post("/calls", async (c) => {
    const a = auth(c);
    if (!rateLimit(`phone-calls:${a.user.id}`, 120, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(
      c,
      z.object({
        direction: z.enum(["in", "out"]),
        number: z.string().trim().max(40),
        name: z.string().trim().max(120).default(""),
        outcome: z.enum(["answered", "missed", "declined", "busy", "no_answer", "failed", "canceled", "unknown"]),
        startedAt: z.string().datetime(),
        answeredAt: z.string().datetime().nullable().default(null),
        endedAt: z.string().datetime().nullable().default(null),
      }),
    );
    const started = new Date(p.startedAt);
    const answered = p.answeredAt ? new Date(p.answeredAt) : null;
    const ended = p.endedAt ? new Date(p.endedAt) : null;
    if (Math.abs(Date.now() - started.getTime()) > 24 * 3_600_000) throw new HTTPException(400, { message: "invalid_time" });
    const seconds = answered && ended && ended > answered ? Math.min(24 * 3600, Math.round((ended.getTime() - answered.getTime()) / 1000)) : 0;
    // the same call is only kept once (a retry of the browser)
    const dup = await db().select({ id: schema.phoneCalls.id }).from(schema.phoneCalls).where(and(eq(schema.phoneCalls.userId, a.user.id), eq(schema.phoneCalls.startedAt, started), eq(schema.phoneCalls.number, p.number)));
    if (dup[0]) return c.json({ id: dup[0].id, duplicate: true });
    let clientName: string | null = null;
    let companyId: number | null = null;
    let name = p.name;
    const last = lastTen(p.number);
    if (last.length >= 10) {
      const src = await ticketSource(ticketScopeOf(c));
      const contact = await src.contactByPhone(last).catch(() => null);
      if (contact) {
        clientName = contact.companyName ?? null;
        companyId = contact.companyId ?? null;
        name = contact.contactName || name;
      } else {
        const rows = await db().select({ name: schema.clients.name, phone: schema.clients.phone, companyId: schema.clients.autotaskId }).from(schema.clients).where(eq(schema.clients.active, true));
        const hit = rows.find((x) => x.phone && lastTen(x.phone) === last && x.companyId != null);
        if (hit) {
          clientName = hit.name;
          companyId = hit.companyId;
        }
      }
    }
    const [row] = await db()
      .insert(schema.phoneCalls)
      .values({ userId: a.user.id, direction: p.direction, number: p.number, name, clientName, companyId, outcome: p.outcome, startedAt: started, answeredAt: answered, endedAt: ended, durationSec: seconds })
      .returning({ id: schema.phoneCalls.id });
    return c.json({ id: row.id }, 201);
  })
  /** The call log: one's own calls (newest first, 50 a page, `before` = the started time of the last one seen); a phone manager may look at someone's with `userId`. */
  .get("/calls", async (c) => {
    const a = auth(c);
    const asked = c.req.query("userId");
    let userId = a.user.id;
    if (asked && asked !== a.user.id) {
      if (!(await permissionsOf(a.user)).includes("phone.manage")) throw new HTTPException(403, { message: "forbidden" });
      userId = z.string().uuid().parse(asked);
    }
    const before = c.req.query("before");
    const conds = [eq(schema.phoneCalls.userId, userId), ...(before ? [lt(schema.phoneCalls.startedAt, new Date(z.string().datetime().parse(before)))] : [])];
    const rows = await db().select().from(schema.phoneCalls).where(and(...conds)).orderBy(desc(schema.phoneCalls.startedAt)).limit(50);
    return c.json(rows);
  })
  /** Remember the ticket made from a call (only one's own call; the ticket must be one this person can see). */
  .patch("/calls/:id", async (c) => {
    const a = auth(c);
    const id = z.string().uuid().parse(c.req.param("id"));
    const p = await body(c, z.object({ ticketId: z.number().int().positive() }));
    const src = await ticketSource(ticketScopeOf(c));
    const t = await src.get(p.ticketId).catch(() => null);
    if (!t) throw new HTTPException(404, { message: "not_found" });
    const [row] = await db().update(schema.phoneCalls).set({ ticketId: p.ticketId, ticketNumber: t.number }).where(and(eq(schema.phoneCalls.id, id), eq(schema.phoneCalls.userId, a.user.id))).returning({ id: schema.phoneCalls.id });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    return c.json({ ok: true });
  })
  /** Who is calling: the contact or client with this number, their last tickets and how many are open. Tickets of self-managed clients that our team does not see stay hidden. */
  .get("/lookup", async (c) => {
    const a = auth(c);
    if (!rateLimit(`phone-lookup:${a.user.id}`, 60, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const number = (c.req.query("number") ?? "").slice(0, 40);
    const last = lastTen(number);
    if (last.length < 10) return c.json({ known: false, tickets: [], openCount: 0 });
    const src = await ticketSource(ticketScopeOf(c));
    const contact = await src.contactByPhone(last).catch(() => null);
    let companyId: number | null = contact?.companyId ?? null;
    let companyName: string | null = contact?.companyName ?? null;
    let clientUuid: string | null = null;
    if (companyId == null) {
      // a number that is a company's main line
      const rows = await db().select({ id: schema.clients.id, name: schema.clients.name, phone: schema.clients.phone, companyId: schema.clients.autotaskId }).from(schema.clients).where(eq(schema.clients.active, true));
      const hit = rows.find((r) => r.phone && lastTen(r.phone) === last && r.companyId != null);
      if (hit) {
        companyId = hit.companyId;
        companyName = hit.name;
        clientUuid = hit.id;
      }
    } else {
      const [cl] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.autotaskId, companyId));
      clientUuid = cl?.id ?? null;
    }
    if (companyId == null) return c.json({ known: false, tickets: [], openCount: 0 });
    const [all, options] = await Promise.all([src.list(), src.options()]);
    const L = lookup(options);
    const ofCompany = all.filter((t) => t.company.id === companyId);
    // the caller's own tickets first, then the company's
    const mine = contact ? ofCompany.filter((t) => t.contactId === contact.contactId) : [];
    const rest = ofCompany.filter((t) => !mine.includes(t));
    const byDate = (x: { createdAt: string }, y: { createdAt: string }) => y.createdAt.localeCompare(x.createdAt);
    const ordered = [...mine.sort(byDate), ...rest.sort(byDate)];
    const tickets = ordered.slice(0, 5).map((t) => ({
      id: t.id,
      number: t.number,
      title: t.title,
      status: t.status,
      statusLabel: L.statusLabel(t.status),
      statusKind: L.statusKind(t.status),
      createdAt: t.createdAt,
      contact: t.contact,
      theirs: mine.includes(t),
    }));
    return c.json({
      known: true,
      contact: contact ? { id: contact.contactId, name: contact.contactName } : null,
      client: { companyId, name: companyName, clientId: clientUuid },
      tickets,
      openCount: ofCompany.filter((t) => !TERMINAL.has(L.statusKind(t.status))).length,
    });
  });
