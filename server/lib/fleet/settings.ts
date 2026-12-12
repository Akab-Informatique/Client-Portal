import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

const PROVIDER = "fleet";

export type FleetSettings = {
  receiverEnabled: boolean;
  /** Minutes a vehicle may be idle before a stop counts (reserved) */
  idleTimeoutMin: number;
  /** Work-hours tolerance, minutes either side of the work day */
  toleranceMin: number;
  /** Minutes outside every allowed zone, off hours, before the off-zone alert */
  offZoneMin: number;
  silenceHours: number;
  silenceGraceMin: number;
  socPct: number;
  /** 12 V battery threshold (designer call: 11.8 V, flagged in the settings help) */
  v12Volts: number;
  unplugVolts: number;
  channels: { bell: boolean; email: boolean; teams: boolean };
  /** Raw positions kept this many days */
  retentionDays: number;
  /** Trips, alerts and daily summaries kept this many days */
  archiveDays: number;
  /** Québec day (YYYY-MM-DD) of the last purge */
  lastPurgeDay: string | null;
};

export const DEFAULT_FLEET: FleetSettings = {
  receiverEnabled: true,
  idleTimeoutMin: 15,
  toleranceMin: 45,
  offZoneMin: 10,
  silenceHours: 2,
  silenceGraceMin: 10,
  socPct: 20,
  v12Volts: 11.8,
  unplugVolts: 1,
  channels: { bell: true, email: true, teams: false },
  retentionDays: 90,
  archiveDays: 730,
  lastPurgeDay: null,
};

export async function getFleetSettings(): Promise<FleetSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, PROVIDER));
  const c = (row?.config ?? {}) as Partial<FleetSettings>;
  return { ...DEFAULT_FLEET, ...c, channels: { ...DEFAULT_FLEET.channels, ...(c.channels ?? {}) } };
}

export async function saveFleetSettings(patch: Partial<FleetSettings>): Promise<FleetSettings> {
  const cur = await getFleetSettings();
  const next: FleetSettings = { ...cur, ...patch, channels: { ...cur.channels, ...(patch.channels ?? {}) } };
  await db()
    .insert(schema.integrations)
    .values({ provider: PROVIDER, enabled: true, config: next })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: next, updatedAt: new Date() } });
  return next;
}
