import { describe, expect, it } from "vitest";
import { evaluate, activePermit, allowedZones, type RuleInput, type PermitRow, type StateRow, type AlertType } from "../server/lib/fleet/rules.ts";
import { DEFAULT_FLEET } from "../server/lib/fleet/settings.ts";

const OFFICE = { id: "o", name: "Bureau", lat: 46.0, lon: -73.0, radiusM: 200 };
const HOME = { id: "home", name: "home", lat: 46.2, lon: -73.2, radiusM: 150 };
const BAR = { lat: 46.5, lon: -73.5 };
const OFFICE_PT = { lat: 46.0, lon: -73.0 };
const HOME_PT = { lat: 46.2, lon: -73.2 };

const utc = (s: string) => new Date(s);
// Friday 2026-12-11, Québec = UTC-5 in winter
const FRI_1930 = utc("2026-12-12T00:30:00Z");
const FRI_1600 = utc("2026-12-11T21:00:00Z");
const PROC = utc("2026-12-01T00:00:00Z");

type Over = { now?: Date; state?: Partial<StateRow> | null; vehicle?: Partial<RuleInput["vehicle"]>; permits?: PermitRow[]; receiverOn?: boolean; open?: RuleInput["open"]; settings?: Partial<typeof DEFAULT_FLEET>; proc?: Date };
function input(o: Over = {}): RuleInput {
  const now = o.now ?? FRI_1930;
  const state: StateRow | null =
    o.state === null
      ? null
      : {
          vehicleId: "v", ts: now, receivedAt: now, lat: BAR.lat, lon: BAR.lon, speedKmh: 0, angle: 0, moving: false, ignition: false,
          outsideSince: FRI_1600, values: {}, dtcKnown: [], updatedAt: now, ...(o.state ?? {}),
        };
  return {
    now, processStartedAt: o.proc ?? PROC, receiverOn: o.receiverOn, settings: { ...DEFAULT_FLEET, ...(o.settings ?? {}) },
    work: { workStart: "08:00", workEnd: "17:00" },
    vehicle: { id: "v", ev: false, home: HOME, driverId: "u", ...(o.vehicle ?? {}) },
    zones: [OFFICE], permits: o.permits ?? [], state, open: o.open ?? [],
  };
}
const permit = (o: Partial<PermitRow>): PermitRow => ({
  id: "p1", vehicleId: "v", kind: "period", startsAt: utc("2026-12-11T00:00:00Z"), endsAt: utc("2026-12-13T00:00:00Z"),
  lat: null, lon: null, radiusM: null, reason: "x", createdBy: null, createdAt: PROC, canceledAt: null, canceledBy: null, ...o,
});
const opened = (a: ReturnType<typeof evaluate>, t: AlertType) => a.filter((x) => x.op === "open" && x.type === t);
const val = (v: unknown, unit?: string) => ({ value: v, ...(unit ? { unit } : {}), at: "2026-12-12T00:00:00Z" });

describe("fleet rules: off_zone", () => {
  it("Friday 19:30 at the bar opens (17:45 + 10 min passed)", () => {
    const a = opened(evaluate(input()), "off_zone");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ severity: "high", key: "" });
  });
  it("waits 10 minutes after 17:45, and nothing at 17:40 (tolerance)", () => {
    const at = (iso: string) => opened(evaluate(input({ now: utc(iso), state: { ts: utc(iso), receivedAt: utc(iso) } })), "off_zone");
    expect(at("2026-12-11T22:40:00Z")).toHaveLength(0); // 17:40
    expect(at("2026-12-11T22:50:00Z")).toHaveLength(0); // 17:50, 5 min after 17:45
    expect(at("2026-12-11T22:56:00Z")).toHaveLength(1); // 17:56
  });
  it("at home or in the office: none", () => {
    expect(evaluate(input({ state: { ...HOME_PT } }))).toEqual([]);
    expect(evaluate(input({ state: { ...OFFICE_PT } }))).toEqual([]);
  });
  it("Saturday afternoon at a lake opens; a period permit stops it", () => {
    const now = utc("2026-12-12T20:00:00Z");
    const st = { ts: now, receivedAt: now, outsideSince: utc("2026-12-12T19:00:00Z") };
    expect(opened(evaluate(input({ now, state: st })), "off_zone")).toHaveLength(1);
    expect(opened(evaluate(input({ now, state: st, permits: [permit({})] })), "off_zone")).toHaveLength(0);
  });
  it("a place permit containing the point stops it; one elsewhere does not; an ended one does not", () => {
    const place = permit({ kind: "place", lat: BAR.lat, lon: BAR.lon, radiusM: 300 });
    expect(opened(evaluate(input({ permits: [place] })), "off_zone")).toHaveLength(0);
    expect(opened(evaluate(input({ permits: [{ ...place, lat: 47, lon: -70 }] })), "off_zone")).toHaveLength(1);
    const ended = permit({ endsAt: new Date(FRI_1930.getTime() - 5 * 60000) });
    expect(opened(evaluate(input({ permits: [ended] })), "off_zone")).toHaveLength(1);
    expect(opened(evaluate(input({ permits: [permit({ canceledAt: PROC })] })), "off_zone")).toHaveLength(1);
  });
  it("Christmas Day (holiday) is off-hours in full", () => {
    const now = utc("2026-12-25T15:00:00Z"); // 10:00 local
    expect(opened(evaluate(input({ now, state: { ts: now, receivedAt: now, outsideSince: utc("2026-12-25T13:00:00Z") } })), "off_zone")).toHaveLength(1);
  });
  it("summer vs winter local hour: the same UTC instant is work time in winter, off hours in summer", () => {
    const mk = (iso: string) => {
      const now = utc(iso);
      return opened(evaluate(input({ now, state: { ts: now, receivedAt: now, outsideSince: new Date(now.getTime() - 5 * 3600000) } })), "off_zone");
    };
    expect(mk("2026-12-11T22:10:00Z")).toHaveLength(0); // 17:10 EST
    expect(mk("2026-07-10T22:10:00Z")).toHaveLength(1); // 18:10 EDT
  });
  it("no home / no driver: only the offices are allowed and the alert says so", () => {
    const base = { vehicle: { home: null, driverId: null } };
    const a = opened(evaluate(input({ ...base, state: { ...HOME_PT } })), "off_zone");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ details: { noHome: true } });
    expect(evaluate(input({ ...base, state: { ...OFFICE_PT } }))).toEqual([]);
  });
  it("an invalid fix (no position) never opens off_zone or silence", () => {
    const now = FRI_1930;
    const a = evaluate(input({ state: { lat: null, lon: null, outsideSince: null, receivedAt: new Date(now.getTime() - 5 * 3600000) } }));
    expect(opened(a, "off_zone")).toHaveLength(0);
    expect(opened(a, "silence")).toHaveLength(0);
  });
  it("no repeat while open; closes on return, permit and work hours", () => {
    const open = [{ id: "a1", type: "off_zone" as const, key: "" }];
    expect(evaluate(input({ open }))).toEqual([]);
    expect(evaluate(input({ open, state: { ...HOME_PT } }))).toEqual([{ op: "close", alertId: "a1", reason: "returned" }]);
    expect(evaluate(input({ open, permits: [permit({})] }))).toEqual([{ op: "close", alertId: "a1", reason: "permit" }]);
    const mon = utc("2026-12-14T15:00:00Z"); // Monday 10:00
    expect(evaluate(input({ open, now: mon, state: { ts: mon, receivedAt: mon } }))).toEqual([{ op: "close", alertId: "a1", reason: "work_hours" }]);
  });
  it("inactive state / no state: no actions", () => {
    expect(evaluate(input({ state: null }))).toEqual([]);
  });
});

describe("fleet rules: unplugged", () => {
  const ext = (v: number) => ({ externalVoltageV: val(v, "V") });
  it("moving with 0.2 V opens a critical alert", () => {
    const a = opened(evaluate(input({ state: { ...OFFICE_PT, moving: true, values: ext(0.2) } })), "unplugged");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ severity: "critical" });
  });
  it("parked in the office, ignition off: none", () => {
    expect(opened(evaluate(input({ state: { ...OFFICE_PT, moving: false, ignition: false, values: ext(0.2) } })), "unplugged")).toHaveLength(0);
  });
  it("outside the zones with 0.2 V opens, even with a permit", () => {
    expect(opened(evaluate(input({ state: { moving: false, ignition: false, values: ext(0.2) } })), "unplugged")).toHaveLength(1);
    expect(opened(evaluate(input({ permits: [permit({})], state: { moving: false, ignition: false, values: ext(0.2) } })), "unplugged")).toHaveLength(1);
  });
  it("a missing voltage key never triggers", () => {
    expect(opened(evaluate(input({ state: { moving: true, values: {} } })), "unplugged")).toHaveLength(0);
  });
  it("the voltage back at 12 V closes it", () => {
    const open = [{ id: "u1", type: "unplugged" as const, key: "" }];
    const a = evaluate(input({ open, state: { ...OFFICE_PT, values: ext(12.2) } }));
    expect(a).toEqual([{ op: "close", alertId: "u1", reason: "restored" }]);
  });
  it("closes when the IO 252 flag reads false and there is no voltage", () => {
    const open = [{ id: "u1", type: "unplugged" as const, key: "" }];
    expect(evaluate(input({ open, state: { ...OFFICE_PT, values: { unplugged: val(false) } } }))).toEqual([{ op: "close", alertId: "u1", reason: "restored" }]);
    expect(evaluate(input({ open, state: { ...OFFICE_PT, values: {} } }))).toEqual([]);
  });
  it("is not repeated while open", () => {
    const open = [{ id: "u1", type: "unplugged" as const, key: "" }];
    expect(evaluate(input({ open, state: { moving: true, values: ext(0.2) } })).filter((x) => x.op === "open" && x.type === "unplugged")).toHaveLength(0);
  });
});

describe("fleet rules: silence", () => {
  const rec = (h: number) => ({ receivedAt: new Date(FRI_1930.getTime() - h * 3600000) });
  it("3 h of silence outside, grace passed: opens", () => {
    expect(opened(evaluate(input({ state: rec(3) })), "silence")).toHaveLength(1);
  });
  it("inside a zone: none", () => {
    expect(opened(evaluate(input({ state: { ...rec(3), ...OFFICE_PT } })), "silence")).toHaveLength(0);
  });
  it("process started 3 minutes ago (deploy): none", () => {
    expect(opened(evaluate(input({ state: rec(3), proc: new Date(FRI_1930.getTime() - 3 * 60000) })), "silence")).toHaveLength(0);
  });
  it("receiver started 3 minutes ago, or receiver off: none", () => {
    expect(opened(evaluate(input({ state: rec(3), proc: new Date(FRI_1930.getTime() - 3 * 60000) })), "silence")).toHaveLength(0);
    expect(opened(evaluate(input({ state: rec(3), receiverOn: false })), "silence")).toHaveLength(0);
  });
  it("a permit: none", () => {
    expect(opened(evaluate(input({ state: rec(3), permits: [permit({})] })), "silence")).toHaveLength(0);
  });
  it("less than the threshold: none; a new message closes it", () => {
    expect(opened(evaluate(input({ state: rec(1) })), "silence")).toHaveLength(0);
    const open = [{ id: "s1", type: "silence" as const, key: "" }];
    expect(evaluate(input({ open, state: rec(0) })).filter((x) => x.op === "close")).toEqual([{ op: "close", alertId: "s1", reason: "message" }]);
  });
});

describe("fleet rules: dtc, soc, 12 V", () => {
  const dtc = (codes: string[]) => ({ dtcCodes: val(codes) });
  it("a new code opens once, not again when it is open, closes when gone", () => {
    const st = { ...OFFICE_PT, values: dtc(["P0300"]) };
    const a = opened(evaluate(input({ state: st })), "dtc");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ key: "P0300" });
    const open = [{ id: "d1", type: "dtc" as const, key: "P0300" }];
    expect(opened(evaluate(input({ state: st, open })), "dtc")).toHaveLength(0);
    expect(evaluate(input({ state: { ...OFFICE_PT, values: dtc([]) }, open }))).toEqual([{ op: "close", alertId: "d1", reason: "cleared" }]);
  });
  it("a known code is not announced again", () => {
    expect(opened(evaluate(input({ state: { ...OFFICE_PT, values: dtc(["P0300"]), dtcKnown: ["P0300"] } })), "dtc")).toHaveLength(0);
  });
  it("SOC 19 % opens, 22 % stays open, 26 % closes; a non-EV ignores it", () => {
    const soc = (n: number) => ({ ...OFFICE_PT, values: { socPct: val(n, "%") } });
    const ev = { vehicle: { ev: true } };
    expect(opened(evaluate(input({ ...ev, state: soc(19) })), "soc_low")).toHaveLength(1);
    const open = [{ id: "c1", type: "soc_low" as const, key: "" }];
    expect(evaluate(input({ ...ev, state: soc(22), open }))).toEqual([]);
    expect(evaluate(input({ ...ev, state: soc(26), open }))).toEqual([{ op: "close", alertId: "c1", reason: "recovered" }]);
    expect(evaluate(input({ state: soc(10) }))).toEqual([]);
  });
  it("12 V: opens under 11.8, hysteresis 0.3 V, an unplugged tracker is not a weak battery", () => {
    const v = (n: number) => ({ ...OFFICE_PT, values: { vehicleVoltageV: val(n, "V") } });
    expect(opened(evaluate(input({ state: v(11.5) })), "v12_low")).toHaveLength(1);
    const open = [{ id: "b1", type: "v12_low" as const, key: "" }];
    expect(evaluate(input({ state: v(11.9), open }))).toEqual([]);
    expect(evaluate(input({ state: v(12.2), open }))).toEqual([{ op: "close", alertId: "b1", reason: "recovered" }]);
    expect(opened(evaluate(input({ state: v(0.2) })), "v12_low")).toHaveLength(0);
  });
});

describe("fleet rules: permits and zones", () => {
  it("allowedZones: offices + home; no home: offices only; place permit in force adds a zone", () => {
    const veh = { id: "v", ev: false, home: HOME, driverId: "u" };
    expect(allowedZones(veh, [OFFICE], [], FRI_1930).map((z) => z.id)).toEqual(["o", "home"]);
    expect(allowedZones({ ...veh, home: null }, [OFFICE], [], FRI_1930).map((z) => z.id)).toEqual(["o"]);
    const p = permit({ kind: "place", lat: 1, lon: 1, radiusM: 100 });
    expect(allowedZones({ ...veh, home: null }, [OFFICE], [p], FRI_1930)).toHaveLength(2);
    expect(allowedZones({ ...veh, home: null }, [OFFICE], [{ ...p, endsAt: PROC }], FRI_1930)).toHaveLength(1);
  });
  it("activePermit: period covers now; place needs the point inside", () => {
    expect(activePermit([permit({})], FRI_1930, null)?.id).toBe("p1");
    const place = permit({ kind: "place", lat: BAR.lat, lon: BAR.lon, radiusM: 100 });
    expect(activePermit([place], FRI_1930, BAR)?.id).toBe("p1");
    expect(activePermit([place], FRI_1930, OFFICE_PT)).toBeNull();
    expect(activePermit([place], FRI_1930, null)).toBeNull();
  });
});
