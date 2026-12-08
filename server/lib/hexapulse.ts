import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { allDevices, dattoReady, dattoSettings } from "./dattoRmm.ts";

/** An agent that has not reported for this long is offline (the agent checks in about every minute) */
export const AGENT_ONLINE_MS = 5 * 60_000;
/** An enrolment code is good for a day */
export const ENROL_MS = 24 * 3600_000;

/** Where a computer's data comes from: Datto RMM only, the HexaPulse agent only, or both (tied together) */
export type Source = "datto" | "hexapulse" | "both";

export type PulseDevice = {
  /** Stable key for the screen: the Datto device id and / or the agent id */
  key: string;
  source: Source;
  clientId: string | null;
  clientName: string | null;
  hostname: string;
  os: string;
  ip: string;
  lastUser: string;
  kind: string;
  online: boolean;
  /** An agent made in the portal that has not reported yet (waiting for the install); expires a day after it was made */
  pending: null | { expiresAt: string };
  lastSeen: string | null;
  datto: null | { uid: string; siteName: string; patchesPending: number; patchStatus: string; rebootRequired: boolean; antivirus: string; antivirusStatus: string; remoteUrl: string | null; portalUrl: string | null; lastSeen: string | null };
  agent: null | { id: string; version: string; platform: string; arch: string; cpu: string; ramMb: number; diskTotalGb: number; diskFreeGb: number; rebootRequired: boolean; lastSeen: string | null };
};

const norm = (h: string) => h.trim().toLowerCase().replace(/\..*$/, "");
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Every computer of the fleet, Datto and HexaPulse merged: an agent is tied to a Datto device by its uid, else by the same client and host name */
export async function pulseFleet(now = Date.now()): Promise<{ devices: PulseDevice[]; datto: { connected: boolean; syncedAt: string | null }; agents: number }> {
  const [dev, agents, s] = await Promise.all([
    allDevices(),
    db()
      .select({ a: schema.hexapulseAgents, clientName: schema.clients.name })
      .from(schema.hexapulseAgents)
      .leftJoin(schema.clients, eq(schema.clients.id, schema.hexapulseAgents.clientId))
      .orderBy(asc(schema.hexapulseAgents.hostname)),
    dattoSettings(),
  ]);
  const out: PulseDevice[] = [];
  const used = new Set<string>();
  for (const d of dev) {
    const mine = agents.find(({ a }) => !used.has(a.id) && (a.rmmDeviceUid === d.uid || (!a.rmmDeviceUid && a.clientId && a.clientId === d.clientId && a.hostname && norm(a.hostname) === norm(d.hostname))));
    if (mine) used.add(mine.a.id);
    const a = mine?.a ?? null;
    const agentOnline = a?.lastSeen ? now - a.lastSeen.getTime() < AGENT_ONLINE_MS : false;
    out.push({
      key: d.id,
      source: a ? "both" : "datto",
      clientId: a?.clientId ?? d.clientId,
      clientName: (a ? mine?.clientName : null) ?? d.clientName,
      hostname: d.hostname || a?.hostname || d.uid,
      os: d.os || a?.os || "",
      ip: d.ip || a?.ip || "",
      lastUser: d.lastUser || a?.lastUser || "",
      kind: d.kind || d.category || a?.kind || "",
      // the agent reports every minute, Datto every 15: when both exist the fresher word wins
      online: a ? agentOnline || d.online : d.online,
      pending: null,
      lastSeen: iso([d.lastSeen, a?.lastSeen ?? null].filter((x): x is Date => !!x).sort((x, y) => y.getTime() - x.getTime())[0] ?? null),
      datto: { uid: d.uid, siteName: d.siteName, patchesPending: d.patchesPending, patchStatus: d.patchStatus, rebootRequired: d.rebootRequired, antivirus: d.antivirus, antivirusStatus: d.antivirusStatus, remoteUrl: d.remoteUrl, portalUrl: d.portalUrl, lastSeen: iso(d.lastSeen) },
      agent: a ? { id: a.id, version: a.agentVersion, platform: a.platform, arch: a.arch, cpu: a.cpu, ramMb: a.ramMb, diskTotalGb: a.diskTotalGb, diskFreeGb: a.diskFreeGb, rebootRequired: a.rebootRequired, lastSeen: iso(a.lastSeen) } : null,
    });
  }
  for (const { a, clientName } of agents) {
    if (used.has(a.id)) continue;
    out.push({
      key: a.id,
      source: "hexapulse",
      clientId: a.clientId,
      clientName: clientName ?? null,
      hostname: a.hostname || a.id.slice(0, 8),
      os: [a.os, a.osVersion].filter(Boolean).join(" "),
      ip: a.ip,
      lastUser: a.lastUser,
      kind: a.kind,
      online: a.lastSeen ? now - a.lastSeen.getTime() < AGENT_ONLINE_MS : false,
      pending: a.lastSeen ? null : { expiresAt: new Date(a.createdAt.getTime() + ENROL_MS).toISOString() },
      lastSeen: iso(a.lastSeen),
      datto: null,
      agent: { id: a.id, version: a.agentVersion, platform: a.platform, arch: a.arch, cpu: a.cpu, ramMb: a.ramMb, diskTotalGb: a.diskTotalGb, diskFreeGb: a.diskFreeGb, rebootRequired: a.rebootRequired, lastSeen: iso(a.lastSeen) },
    });
  }
  return { devices: out, datto: { connected: dattoReady(s), syncedAt: s.lastSync?.ok ? s.lastSync.at : null }, agents: agents.filter(({ a }) => a.lastSeen).length };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const token = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;

/** What an agent says about itself (enrolment and every report); all optional, cut to a sane size */
export type AgentFacts = Partial<{
  hostname: string; os: string; osVersion: string; arch: string; platform: string; kind: string; agentVersion: string;
  ip: string; lastUser: string; cpu: string; ramMb: number; diskTotalGb: number; diskFreeGb: number; rebootRequired: boolean;
}>;
const facts = (f: AgentFacts) => ({
  ...(f.hostname !== undefined && { hostname: f.hostname }),
  ...(f.os !== undefined && { os: f.os }),
  ...(f.osVersion !== undefined && { osVersion: f.osVersion }),
  ...(f.arch !== undefined && { arch: f.arch }),
  ...(f.platform !== undefined && { platform: f.platform }),
  ...(f.kind !== undefined && { kind: f.kind }),
  ...(f.agentVersion !== undefined && { agentVersion: f.agentVersion }),
  ...(f.ip !== undefined && { ip: f.ip }),
  ...(f.lastUser !== undefined && { lastUser: f.lastUser }),
  ...(f.cpu !== undefined && { cpu: f.cpu }),
  ...(f.ramMb !== undefined && { ramMb: f.ramMb }),
  ...(f.diskTotalGb !== undefined && { diskTotalGb: f.diskTotalGb }),
  ...(f.diskFreeGb !== undefined && { diskFreeGb: f.diskFreeGb }),
  ...(f.rebootRequired !== undefined && { rebootRequired: f.rebootRequired }),
});

/**
 * An agent enrols with a code: `hp_…` (one computer, made by "Add a device", good for a day, claimed once) or `hpk_…` (a client's deployment key,
 * reusable until it expires, is revoked or reaches its limit). Either way the computer gets its OWN device token (`hpd_…`, shown once; only its SHA-256 is kept).
 * Returns null for any bad code (the caller answers one generic error: nothing says which part was wrong).
 */
export async function enrol(code: string, f: AgentFacts, now = new Date()): Promise<{ agentId: string; token: string; clientId: string | null } | null> {
  const hash = sha(code);
  const device = token("hpd_");
  if (code.startsWith("hp_")) {
    const [row] = await db()
      .update(schema.hexapulseAgents)
      .set({ ...facts(f), tokenHash: sha(device), lastSeen: now })
      .where(and(eq(schema.hexapulseAgents.tokenHash, hash), isNull(schema.hexapulseAgents.lastSeen), gt(schema.hexapulseAgents.createdAt, new Date(now.getTime() - ENROL_MS))))
      .returning({ id: schema.hexapulseAgents.id, clientId: schema.hexapulseAgents.clientId });
    return row ? { agentId: row.id, token: device, clientId: row.clientId } : null;
  }
  if (code.startsWith("hpk_")) {
    // one statement counts the use, so two computers cannot take the last place together
    const [k] = await db()
      .update(schema.hexapulseDeployKeys)
      .set({ uses: sql`${schema.hexapulseDeployKeys.uses} + 1` })
      .where(
        and(
          eq(schema.hexapulseDeployKeys.keyHash, hash),
          isNull(schema.hexapulseDeployKeys.revokedAt),
          or(isNull(schema.hexapulseDeployKeys.expiresAt), gt(schema.hexapulseDeployKeys.expiresAt, now)),
          or(isNull(schema.hexapulseDeployKeys.maxUses), lt(schema.hexapulseDeployKeys.uses, schema.hexapulseDeployKeys.maxUses)),
        ),
      )
      .returning({ clientId: schema.hexapulseDeployKeys.clientId });
    if (!k) return null;
    const [a] = await db()
      .insert(schema.hexapulseAgents)
      .values({ ...facts(f), clientId: k.clientId, tokenHash: sha(device), lastSeen: now })
      .returning({ id: schema.hexapulseAgents.id });
    return { agentId: a.id, token: device, clientId: k.clientId };
  }
  return null;
}

/** A report from an enrolled agent: its device token says who it is */
export async function report(deviceToken: string, f: AgentFacts, now = new Date()): Promise<boolean> {
  if (!deviceToken.startsWith("hpd_")) return false;
  const rows = await db().update(schema.hexapulseAgents).set({ ...facts(f), lastSeen: now }).where(eq(schema.hexapulseAgents.tokenHash, sha(deviceToken))).returning({ id: schema.hexapulseAgents.id });
  return rows.length > 0;
}

export const newDeployKey = () => token("hpk_");
export const hashOf = sha;
