import { describe, expect, it } from "vitest";
import { detectRecurring, projectDetection, vendorKeyOf, type SpendTxn } from "../server/lib/recurringDetect.ts";

const t = (vendor: string, date: string, cents: number, kind: SpendTxn["kind"] = "purchase", vendorId: string | null = null): SpendTxn => ({ vendorId, vendorName: vendor, date, cents, kind });
const today = "2026-12-04";

describe("recurring spending detection", () => {
  it("finds a monthly payment, its usual amount and day", () => {
    const rows = [t("Hydro", "2026-08-15", 10000), t("Hydro", "2026-09-16", 12000), t("Hydro", "2026-10-15", 11000), t("Hydro", "2026-11-14", 11000)];
    const [d] = detectRecurring(rows, today);
    expect(d).toMatchObject({ cadence: "monthly", amountCents: 11000, day: 15, lastDate: "2026-11-14", occurrences: 4 });
  });

  it("needs three different months and ignores one-off purchases", () => {
    expect(detectRecurring([t("Bureau", "2026-10-01", 500), t("Bureau", "2026-11-01", 500)], today)).toEqual([]);
    expect(detectRecurring([t("Garage", "2026-03-05", 90000)], today)).toEqual([]);
  });

  it("finds weekly, quarterly and yearly payments", () => {
    const weekly = ["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"].map((d) => t("Ménage", d, 8000));
    const quarterly = ["2026-03-10", "2026-06-10", "2026-09-10"].map((d) => t("Assurance", d, 30000));
    const yearly = [t("Nom de domaine", "2025-12-20", 4500), t("Nom de domaine", "2026-12-18", 4800)];
    const found = Object.fromEntries(detectRecurring([...weekly, ...quarterly, ...yearly], today).map((d) => [d.vendorName, d]));
    expect(found["Ménage"]).toMatchObject({ cadence: "weekly", day: 5 });
    expect(found["Assurance"]).toMatchObject({ cadence: "quarterly", day: 10 });
    expect(found["Nom de domaine"]).toMatchObject({ cadence: "yearly", month: 12 });
  });

  it("drops a recurrence that stopped long ago", () => {
    const rows = ["2026-01-05", "2026-02-05", "2026-03-05", "2026-04-05"].map((d) => t("Ancien", d, 1000));
    expect(detectRecurring(rows, today)).toEqual([]);
  });

  it("reads a vendor from its bills, not from the payments of those bills", () => {
    const bills = ["2026-09-01", "2026-10-01", "2026-11-01"].map((d) => t("Loyer", d, 200000, "bill", "7"));
    const pays = ["2026-09-20", "2026-10-22", "2026-11-19"].map((d) => t("Loyer", d, 200000, "payment", "7"));
    const found = detectRecurring([...bills, ...pays], today);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ occurrences: 3, day: 1, vendorKey: "v:7" });
  });

  it("keys a vendor without an id by its normalized name", () => {
    expect(vendorKeyOf(null, "Café  Étoile Inc.")).toBe(vendorKeyOf(null, "cafe etoile"));
  });

  it("projects the next days of each cadence", () => {
    expect(projectDetection({ cadence: "monthly", day: 31, lastDate: "2026-11-30" }, "2026-12-04", "2027-03-01")).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
    expect(projectDetection({ cadence: "weekly", day: 5, lastDate: "2026-11-27" }, "2026-12-04", "2026-12-20")).toEqual(["2026-12-04", "2026-12-11", "2026-12-18"]);
    expect(projectDetection({ cadence: "quarterly", day: 10, lastDate: "2026-09-10" }, "2026-12-04", "2027-12-31")).toEqual(["2026-12-10", "2027-03-10", "2027-06-10", "2027-09-10", "2027-12-10"]);
    expect(projectDetection({ cadence: "yearly", day: 18, lastDate: "2026-12-18" }, "2026-12-04", "2028-01-01")).toEqual(["2027-12-18"]);
  });
});
