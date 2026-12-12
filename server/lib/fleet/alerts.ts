import { and, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { config } from "../../config.ts";
import { sendMail } from "../mail.ts";
import { notify, usersWith } from "../notify.ts";
import { pipelineSettings } from "../pipeline.ts";
import { sendTeamsCard, teamsReady } from "../teams.ts";
import type { Zone } from "./geo.ts";
import { ingestHooks } from "./ingest.ts";
import { receiverStartedAt, receiverStatus } from "./receiver.ts";
import { evaluate, type AlertType } from "./rules.ts";
import { getFleetSettings, saveFleetSettings, type FleetSettings } from "./settings.ts";


const TZ_DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
const TZ_HOUR = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", hourCycle: "h23" });
const DAY_MS = 86_400_000;

const KIND_FR: Record<AlertType, string> = {
  off_zone: "hors zone en dehors des heures de travail",
  unplugged: "traceur débranché",
  silence: "plus aucun signal du traceur",
  dtc: "code d'erreur du moteur",
  soc_low: "charge de la batterie du véhicule électrique basse",
  v12_low: "batterie 12 V faible",
};

type AlertRow = typeof schema.fleetAlerts.$inferSelect;

/** What the alert says. Never a position: it goes to the bell, a push, an email and Teams. */
function messageOf(a: Pick<AlertRow, "type" | "key" | "details">): string {
  const d = (a.details ?? {}) as Record<string, unknown>;
  const base = KIND_FR[a.type as AlertType] ?? a.type;
  if (a.type === "dtc") return `${base} ${a.key}`;
  if (a.type === "soc_low" && typeof d.socPct === "number") return `${base} (${Math.round(d.socPct)} %)`;
  if (a.type === "v12_low" && typeof d.volts === "number") return `${base} (${d.volts.toFixed(1)} V)`;
  return base;
}

/** Bell for every holder of fleet.view, then email / Teams as set. Never throws. */
export async function announce(alert: AlertRow): Promise<void> {
  try {
    const s = await getFleetSettings();
    const [vehicle] = await db().select().from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, alert.vehicleId)).limit(1);
    const name = vehicle?.name ?? "Véhicule";
    const message = messageOf(alert);
    const link = `/fleet?vehicle=${alert.vehicleId}&tab=alerts`;
    const ids = await usersWith("staff", "fleet.view");
    if (!ids.length) return;
    // the bell is never optional: email and Teams are
    await notify(ids, { type: "fleet.alert", data: { vehicle: name, kind: alert.type, severity: alert.severity, message }, link });
    const url = `${config.publicUrl}${link}`;
    if (s.channels.email) {
      const users = await db().select({ email: schema.users.email }).from(schema.users).where(inArray(schema.users.id, ids));
      const when = alert.startedAt.toLocaleString("fr-CA", { timeZone: "America/Toronto" });
      const subject = `Alerte flotte : ${name}`;
      const text = `${name} : ${message}.\nQuand : ${when}.\nOuvrir dans le portail : ${url}\n`;
      const html = `<p><strong>${esc(name)}</strong> : ${esc(message)}.</p><p>Quand : ${esc(when)}.</p><p><a href="${esc(url)}">Ouvrir dans le portail</a></p>`;
      for (const u of users) {
        if (!u.email) continue;
        await sendMail({ to: u.email, subject, text, html }).catch(() => false);
      }
    }
    if (s.channels.teams && (await teamsReady())) {
      await sendTeamsCard({
        title: `Alerte flotte : ${name}`,
        severity: alert.severity,
        lines: [message],
        actions: url.startsWith("http") ? [{ title: "Ouvrir", url }] : [],
      }).catch(() => undefined);
    }
  } catch {
    console.warn("[fleet] announce failed");
  }
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

export async function evaluateVehicle(vehicleId: string, now: Date = new Date()): Promise<void> {
  const d = db();
  const [vehicle] = await d.select().from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, vehicleId)).limit(1);
  if (!vehicle) return;
  if (!vehicle.active) {
    await d
      .update(schema.fleetAlerts)
      .set({ endedAt: now, closeReason: "inactive" })
      .where(and(eq(schema.fleetAlerts.vehicleId, vehicleId), isNull(schema.fleetAlerts.endedAt)));
    return;
  }
  // no active tracker left: nothing can confirm an alert any more, so the open ones close
  const [tracker] = await d.select({ id: schema.fleetTrackers.id }).from(schema.fleetTrackers).where(and(eq(schema.fleetTrackers.vehicleId, vehicleId), eq(schema.fleetTrackers.active, true))).limit(1);
  if (!tracker) {
    await d
      .update(schema.fleetAlerts)
      .set({ endedAt: now, closeReason: "no_tracker" })
      .where(and(eq(schema.fleetAlerts.vehicleId, vehicleId), isNull(schema.fleetAlerts.endedAt)));
    return;
  }
  const [state] = await d.select().from(schema.fleetState).where(eq(schema.fleetState.vehicleId, vehicleId)).limit(1);
  if (!state) return;
  const [settings, pipe, zoneRows, permits, openRows] = await Promise.all([
    getFleetSettings(),
    pipelineSettings(),
    d.select().from(schema.fleetZones).where(eq(schema.fleetZones.active, true)),
    d.select().from(schema.fleetPermits).where(and(eq(schema.fleetPermits.vehicleId, vehicleId), isNull(schema.fleetPermits.canceledAt))),
    d.select().from(schema.fleetAlerts).where(and(eq(schema.fleetAlerts.vehicleId, vehicleId), isNull(schema.fleetAlerts.endedAt))),
  ]);
  const zones: Zone[] = zoneRows.map((z) => ({ id: z.id, name: z.name, lat: z.lat, lon: z.lon, radiusM: z.radiusM }));
  const home: Zone | null =
    vehicle.homeLat != null && vehicle.homeLon != null ? { id: "home", name: "home", lat: vehicle.homeLat, lon: vehicle.homeLon, radiusM: vehicle.homeRadiusM } : null;

  const actions = evaluate({
    now,
    processStartedAt: receiverStartedAt() ?? now,
    receiverOn: settings.receiverEnabled && receiverStatus().listening,
    settings,
    work: { workStart: pipe.workStart, workEnd: pipe.workEnd },
    vehicle: { id: vehicle.id, ev: vehicle.ev, home, driverId: vehicle.driverUserId },
    zones,
    permits,
    state,
    open: openRows.map((o) => ({ id: o.id, type: o.type as AlertType, key: o.key })),
  });

  for (const a of actions) {
    if (a.op === "close") {
      await d
        .update(schema.fleetAlerts)
        .set({ endedAt: now, closeReason: a.reason })
        .where(and(eq(schema.fleetAlerts.id, a.alertId), isNull(schema.fleetAlerts.endedAt)));
    } else {
      const [row] = await d
        .insert(schema.fleetAlerts)
        .values({ vehicleId, type: a.type, key: a.key, severity: a.severity, startedAt: now, lat: a.lat, lon: a.lon, details: a.details })
        .onConflictDoNothing()
        .returning();
      if (row) await announce(row);
    }
  }

  // remember the codes seen, so a code is announced once
  const raw = ((state.values ?? {}) as Record<string, { value?: unknown } | undefined>).dtcCodes?.value;
  if (Array.isArray(raw)) {
    const codes = raw.map(String);
    if (codes.length !== state.dtcKnown.length || codes.some((c) => !state.dtcKnown.includes(c))) {
      await d.update(schema.fleetState).set({ dtcKnown: codes }).where(eq(schema.fleetState.vehicleId, vehicleId));
    }
  }
}

export async function purgeOld(now: Date, s: FleetSettings): Promise<void> {
  const d = db();
  const cut = (days: number) => new Date(now.getTime() - days * DAY_MS);
  await d.delete(schema.fleetPositions).where(lt(schema.fleetPositions.ts, cut(s.retentionDays)));
  await d.delete(schema.fleetTrips).where(lt(schema.fleetTrips.startedAt, cut(s.archiveDays)));
  await d.delete(schema.fleetAlerts).where(and(isNotNull(schema.fleetAlerts.endedAt), lt(schema.fleetAlerts.startedAt, cut(s.archiveDays))));
  await d.delete(schema.fleetDaily).where(lt(schema.fleetDaily.day, TZ_DAY.format(cut(s.archiveDays))));
}

/** Name / code of an error, never its message (it could carry data) */
export const errName = (e: unknown): string => {
  const x = e as { code?: unknown; name?: unknown } | null;
  return String(x?.code ?? x?.name ?? "error").slice(0, 40);
};

let ticking = false;
export async function fleetTick(now: Date = new Date()): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const rows = await db()
      .selectDistinct({ id: schema.fleetVehicles.id })
      .from(schema.fleetVehicles)
      .innerJoin(schema.fleetTrackers, and(eq(schema.fleetTrackers.vehicleId, schema.fleetVehicles.id), eq(schema.fleetTrackers.active, true)))
      .where(eq(schema.fleetVehicles.active, true));
    // vehicles turned off, or left with no active tracker, while an alert was still open: evaluate them so the alert can close
    const openIds = await db().selectDistinct({ id: schema.fleetAlerts.vehicleId }).from(schema.fleetAlerts).where(isNull(schema.fleetAlerts.endedAt));
    const tracked = new Set(rows.map((r) => r.id));
    const stale = openIds.filter((r) => !tracked.has(r.id));
    for (const r of [...rows, ...stale]) {
      try {
        await evaluateVehicle(r.id, now);
      } catch (e) {
        console.warn(`[fleet] evaluation failed: ${errName(e)}`);
      }
    }
    const s = await getFleetSettings();
    const today = TZ_DAY.format(now);
    if (Number(TZ_HOUR.format(now)) >= 3 && s.lastPurgeDay !== today) {
      try {
        await purgeOld(now, s);
        await saveFleetSettings({ lastPurgeDay: today }); // once a day, only after a purge that worked
      } catch (e) {
        console.warn(`[fleet] purge failed: ${errName(e)}`);
      }
    }
  } finally {
    ticking = false;
  }
}

// After each ingest: evaluate without holding the tracker's acknowledgement.
ingestHooks.afterIngest = async (vehicleId, now) => {
  void evaluateVehicle(vehicleId, now).catch((e) => console.warn(`[fleet] evaluation failed: ${errName(e)}`));
};
