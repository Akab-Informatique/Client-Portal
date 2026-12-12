import { describe, expect, it } from "vitest";
import { decodeIo } from "../server/lib/fleet/ioMap";
import { haversineM, inZone, inAnyZone } from "../server/lib/fleet/geo";
import { isWorkTime, nextWorkStart, offHoursSince } from "../server/lib/fleet/workHours";
import { segmentTrips, type Pt } from "../server/lib/fleet/trips";

describe("decodeIo", () => {
  it("converts known ids and leaves absent ones out", () => {
    const { values, unknown } = decodeIo({ "66": 12300, "67": 4100, "239": 1, "240": 0, "21": 4, "16": 123456, "30": 2, "37": 55, "9999": 7 });
    expect(values.externalVoltageV).toEqual({ value: 12.3, unit: "V" });
    expect(values.batteryVoltageV?.value).toBe(4.1);
    expect(values.ignition?.value).toBe(true);
    expect(values.movement?.value).toBe(false);
    expect(values.odometerKm).toEqual({ value: 123.456, unit: "km" });
    expect(values.dtcCount?.value).toBe(2);
    expect(values.obdSpeedKmh?.value).toBe(55);
    expect(unknown).toEqual([{ id: 9999, value: 7 }]);
  });
  it("OBD / EV ids and fallbacks", () => {
    const hex = Buffer.from("P0300, P0171,", "latin1").toString("hex");
    const { values, unknown } = decodeIo({ "51": 12600, "66": 9000, "389": 5000, "16": 1000, "281": hex, "410": 1, "411": 80, "1151": 97, "1381": 3855, "252": 1 });
    expect(values.vehicleVoltageV?.value).toBe(12.6);
    expect(values.externalVoltageV?.value).toBe(9);
    expect(values.odometerKm).toEqual({ value: 5000, unit: "km" });
    expect(values.dtcCodes?.value).toEqual(["P0300", "P0171"]);
    expect(values.chargeState?.value).toBe(true);
    expect(values.socPct?.value).toBe(80);
    expect(values.sohPct?.value).toBe(97);
    expect(values.hvBatteryVoltageV?.value).toBeCloseTo(385.5);
    expect(values.unplugged?.value).toBe(true);
    expect(unknown).toEqual([]);
    const fb = decodeIo({ "66": 12300, "16": 2500, "410": 0, "252": 0 }).values;
    expect(fb.externalVoltageV?.value).toBe(12.3);
    expect(fb.vehicleVoltageV?.value).toBe(12.3);
    const unplug = decodeIo({ "51": 12600, "66": 200 }).values;
    expect(unplug.externalVoltageV?.value).toBe(0.2);
    expect(unplug.vehicleVoltageV?.value).toBe(12.6);
    const only66 = decodeIo({ "66": 12400 }).values;
    expect(only66.externalVoltageV?.value).toBe(12.4);
    expect(only66.vehicleVoltageV?.value).toBe(12.4);
    expect(fb.odometerKm?.value).toBe(2.5);
    expect(fb.chargeState?.value).toBe(false);
    expect(fb.unplugged?.value).toBe(false);
    expect(decodeIo({ "281": "" }).values.dtcCodes?.value).toEqual([]);
  });
  it("never produces a key for a missing io", () => {
    const { values } = decodeIo({ "67": 4000 });
    expect("externalVoltageV" in values).toBe(false);
    expect("socPct" in values).toBe(false);
  });
});

describe("geo", () => {
  it("haversine Montréal–Québec", () => {
    const d = haversineM({ lat: 45.5017, lon: -73.5673 }, { lat: 46.8139, lon: -71.208 });
    expect(Math.abs(d - 233000)).toBeLessThan(1500);
  });
  it("zone radius", () => {
    const z = { id: "z", name: "z", lat: 45, lon: -73, radiusM: 150 };
    const at = (m: number) => ({ lat: 45 + m / 111195, lon: -73 });
    expect(inZone(at(149), z)).toBe(true);
    expect(inZone(at(151), z)).toBe(false);
    expect(inAnyZone(at(151), [z])).toBe(false);
    expect(inAnyZone(at(10), [z])).toBe(true);
  });
});

describe("work hours", () => {
  const cfg = { workStart: "08:00", workEnd: "17:00", toleranceMin: 45 };
  // winter: Québec = UTC-5
  const w = (hhmm: string, day = "2026-12-09") => new Date(`${day}T${hhmm}:00-05:00`);
  it("tolerance edges", () => {
    expect(isWorkTime(w("07:30"), cfg)).toBe(true);
    expect(isWorkTime(w("07:10"), cfg)).toBe(false);
    expect(isWorkTime(w("17:44"), cfg)).toBe(true);
    expect(isWorkTime(w("17:46"), cfg)).toBe(false);
  });
  it("weekend and holiday", () => {
    expect(isWorkTime(w("12:00", "2026-12-12"), cfg)).toBe(false);
    expect(isWorkTime(new Date("2027-06-24T16:00:00Z"), cfg)).toBe(false);
  });
  it("DST", () => {
    expect(isWorkTime(new Date("2026-11-02T13:00:00Z"), cfg)).toBe(true); // 08:00 EST
    expect(isWorkTime(new Date("2026-11-02T12:00:00Z"), cfg)).toBe(false); // 07:00 EST
    expect(isWorkTime(new Date("2026-07-06T12:00:00Z"), cfg)).toBe(true); // 08:00 EDT
    expect(isWorkTime(new Date("2027-03-14T16:00:00Z"), cfg)).toBe(false); // Sunday spring forward
    expect(isWorkTime(new Date("2027-03-15T12:00:00Z"), cfg)).toBe(true); // Monday 08:00 EDT
  });
  it("offHoursSince", () => {
    const fri1745 = w("17:45", "2026-12-11").getTime();
    expect(offHoursSince(w("19:00", "2026-12-11"), cfg)?.getTime()).toBe(fri1745);
    expect(offHoursSince(w("12:00", "2026-12-12"), cfg)?.getTime()).toBe(fri1745);
    expect(offHoursSince(w("10:00"), cfg)).toBeNull();
    // Tuesday 2027-06-29 noon after Monday... use Tuesday after the Monday holiday 2027-06-24? (Thu) -> check Fri 2027-06-25 ok;
    // Saint-Jean 2027-06-24 is a Thursday: noon Thursday is off, window began Wednesday 17:45
    expect(offHoursSince(new Date("2027-06-24T16:00:00Z"), cfg)?.getTime()).toBe(new Date("2027-06-23T21:45:00Z").getTime());
  });
  it("nextWorkStart: the next work day's start less the tolerance, weekends and holidays skipped", () => {
    const sat = new Date("2026-12-12T20:00:00Z");
    expect(nextWorkStart(sat, cfg).getTime()).toBe(w("07:15", "2026-12-14").getTime()); // Monday 08:00 - 45 min
    expect(nextWorkStart(w("19:00", "2026-12-10"), cfg).getTime()).toBe(w("07:15", "2026-12-11").getTime());
    expect(nextWorkStart(w("05:00", "2026-12-10"), cfg).getTime()).toBe(w("07:15", "2026-12-10").getTime()); // same day, not started yet
    // Good Friday 2027-03-26 and Easter Monday 2027-03-29 are holidays: Thursday evening -> Tuesday
    expect(nextWorkStart(new Date("2027-03-25T23:00:00Z"), cfg).getTime()).toBe(new Date("2027-03-30T11:15:00Z").getTime());
  });
  it("Easter stretch: Good Friday to Easter Monday", () => {
    // Thursday 2027-03-25 17:45 EDT = 21:45Z is the last work minute before Good Friday 2027-03-26
    expect(offHoursSince(new Date("2027-03-29T16:00:00Z"), cfg)?.getTime()).toBe(new Date("2027-03-25T21:45:00Z").getTime());
    expect(offHoursSince(new Date("2027-03-30T11:00:00Z"), cfg)?.getTime()).toBe(new Date("2027-03-25T21:45:00Z").getTime());
  });
  it("Monday holiday: Tuesday-morning window starts the Friday before", () => {
    // Victoria Day 2026-05-18 (Monday); Tuesday 07:00 EDT is off, last work minute = Friday 17:45 EDT
    expect(offHoursSince(new Date("2026-05-19T11:00:00Z"), cfg)?.getTime()).toBe(new Date("2026-05-15T21:45:00Z").getTime());
  });
});

describe("segmentTrips", () => {
  const t0 = Date.UTC(2026, 11, 9, 14, 0, 0);
  const pt = (min: number, lat: number, speed: number, moving: boolean | null = null): Pt => ({ ts: new Date(t0 + min * 60000), lat, lon: -73, speedKmh: speed, moving });
  const drive = (start: number, lat0: number) => [0, 1, 2, 3].map((i) => pt(start + i, lat0 + i * 0.005, 50 + i * 5));
  it("two trips separated by a 10 min stop", () => {
    const pts = [...drive(0, 45), pt(4, 45.015, 0), pt(8, 45.015, 0), pt(13, 45.015, 0), ...drive(14, 45.015), pt(18, 45.03, 0), pt(24, 45.03, 0)];
    const trips = segmentTrips(pts);
    expect(trips).toHaveLength(2);
    expect(trips[0].endedAt).toEqual(new Date(t0 + 3 * 60000));
    expect(trips[0].durationS).toBe(180);
    expect(trips[0].maxSpeedKmh).toBe(65);
    expect(trips[0].km).toBeGreaterThan(1.6);
    expect(trips[1].startedAt).toEqual(new Date(t0 + 14 * 60000));
    expect(trips[1].endedAt).not.toBeNull();
  });
  it("a 3 min stop does not split", () => {
    const pts = [...drive(0, 45), pt(6, 45.015, 0), ...drive(7, 45.015), pt(12, 45.03, 0), pt(20, 45.03, 0)];
    const trips = segmentTrips(pts);
    expect(trips).toHaveLength(1);
    expect(trips[0].durationS).toBe(10 * 60);
  });
  it("open trip when still moving at the last point", () => {
    const trips = segmentTrips(drive(0, 45));
    expect(trips).toHaveLength(1);
    expect(trips[0].endedAt).toBeNull();
  });
  it("moving flag counts as movement", () => {
    const trips = segmentTrips([pt(0, 45, 0, true), pt(1, 45.01, 0, true), pt(10, 45.01, 0, false)]);
    expect(trips).toHaveLength(1);
  });
  it("drops trips under 100 m, empty input", () => {
    expect(segmentTrips([pt(0, 45, 10), pt(1, 45.0004, 10), pt(10, 45.0004, 0)])).toEqual([]);
    expect(segmentTrips([])).toEqual([]);
  });
});
