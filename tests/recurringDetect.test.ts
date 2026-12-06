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

import { detectFromStatements, isCardKind, payeeOf, sameVendor, stmtName, type StmtLine } from "../server/lib/recurringDetect.ts";

describe("recurring spending from statements", () => {
  const L = (description: string, date: string, dollars: number, kind = "bank", extra: Partial<StmtLine> = {}): StmtLine => ({ date, cents: Math.round(dollars * 100), description, counterparty: null, category: "other", accountId: kind, accountLabel: kind === "bank" ? "Compte" : "Visa", accountKind: kind, ...extra });

  it("cleans a name: references, invoice numbers, dates and store codes are dropped", () => {
    expect(stmtName(null, "Paiement facture / FACT 12345 Nov05")).toBe("fact");
    expect(stmtName("Name-Cheap.com Fuc3jj", "x")).toBe("name-cheap.com");
    expect(stmtName("TELUS #4411 QC", "x")).toBe("telus qc");
  });

  it("finds a monthly charge with a varying amount (Telus-like), a weekly one and a yearly one (two years apart by a year)", () => {
    const rows = [
      ...["2026-06-28", "2026-07-29", "2026-08-28", "2026-09-28", "2026-10-28", "2026-11-28"].map((d, i) => L("TELUS MOBILITE", d, 120 + (i % 3) * 5)),
      ...["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"].map((d) => L("Paiement internet a / Marie", d, 500, "bank", { category: "payroll_candidate" })),
      L("Namecheap renouvellement", "2025-12-02", 18.16, "card"),
      L("Namecheap renouvellement", "2026-12-02", 19.5, "card"),
    ];
    const f = Object.fromEntries(detectFromStatements(rows, "2026-12-06").map((d) => [d.name, d]));
    expect(f["telus mobilite"]).toMatchObject({ cadence: "monthly", day: 28, accountKind: "bank" });
    expect(Object.values(f).find((x) => x.looksPayroll)).toMatchObject({ cadence: "weekly", looksPayroll: true });
    expect(f["namecheap renouvellement"]).toMatchObject({ cadence: "yearly", month: 12, amountCents: 1950 });
  });

  it("needs a second yearly occurrence about a year apart; a few purchases in one year are nothing", () => {
    expect(detectFromStatements([L("Permis annuel", "2026-03-10", 300)], "2026-12-06")).toEqual([]);
    const few = ["2026-01-05", "2026-02-20", "2026-04-02"].map((d) => L("Resto Rare", d, 60, "card"));
    expect(detectFromStatements(few, "2026-12-06")).toEqual([]);
  });

  it("reads the payee between the first two slashes, so each payee is its own group", () => {
    expect(payeeOf("Paiement internet à / Alex/Nov05")).toBe("alex");
    expect(payeeOf("Paiement internet à / Cam/NV12")).toBe("cam");
    expect(payeeOf("Paiement internet à / Jonathan B/Nov13")).toBe("jonathan b");
    expect(payeeOf("Paiement internet à / NEX-IT/60090")).toBe("nex-it");
    expect(payeeOf("Paiement internet à / Ingram/196980626")).toBe("ingram");
    expect(payeeOf("Virement Interac à / MARIE DUPONT/")).toBe("marie dupont");
    expect(payeeOf("Amazon.ca*B21442ID0 866-216-1072 ON")).toBeNull();
    expect(stmtName(null, "Paiement internet à / Fr/Nov05")).not.toBe(stmtName(null, "Paiement internet à / Cam/Nov05"));
  });

  it("a vendor with several charges a month is monthly when it is there in 4 of the last 6 months (amount: median of the monthly totals, variable)", () => {
    const rows = [
      ["2026-06-03", 400], ["2026-06-20", 500], ["2026-07-10", 1200], ["2026-09-02", 300], ["2026-09-25", 700], ["2026-09-26", 90], ["2026-11-14", 1000],
    ].map(([d, c]) => L("ITCloud Montreal", d as string, c as number, "card"));
    const [x] = detectFromStatements(rows, "2026-12-06");
    expect(x).toMatchObject({ cadence: "monthly", variable: true, amountCents: 69833, key: "s:card:itcloud montreal" });
    expect(x.day).toBeGreaterThan(0); // (900 + 1200 + 1090 + 1000 + 0 + 0) / 6: the empty months count as zero, not the median of the others
    // only 3 months of 6 and not 8 of 12: not monthly
    expect(detectFromStatements(rows.filter((r) => r.date < "2026-10-01" && r.date !== "2026-06-20" && r.date > "2026-06-30"), "2026-12-06")).toEqual([]);
  });

  it("a weekly payee is the mean of the last 12 full weeks (empty weeks count); small frequent shops are found but flagged personal", () => {
    const pay = ["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"].map((d) => L("Paiement internet à / Marie/Nov", d, 500, "bank", { category: "payroll_candidate" }));
    expect(detectFromStatements(pay, "2026-12-06")[0]).toMatchObject({ cadence: "weekly", amountCents: Math.round(200000 / 12), looksPayroll: true, personal: false });
    const cafe = ["2026-06-04", "2026-07-06", "2026-08-05", "2026-09-04", "2026-10-06", "2026-11-04"].map((d) => L("Cafe du Coin", d, 12, "card", { category: "meals" }));
    expect(detectFromStatements(cafe, "2026-12-06")[0]).toMatchObject({ cadence: "monthly", personal: true });
    const marche = ["2026-07-04", "2026-08-05", "2026-09-04", "2026-10-06", "2026-11-04"].map((d) => L("Epicerie Locale", d, 90, "card", { personal: true }));
    expect(detectFromStatements(marche, "2026-12-06").find((x) => x.name.includes("epicerie"))).toMatchObject({ personal: true });
  });

  it("money out in the same calendar month (±1) in two different years is yearly, amount = median of those months' totals", () => {
    const rows = [L("Licence Annuelle Outil", "2025-03-02", 400), L("Licence Annuelle Outil", "2025-03-05", 100), L("Licence Annuelle Outil", "2026-04-20", 520)];
    const [x] = detectFromStatements(rows, "2026-12-06");
    expect(x).toMatchObject({ cadence: "yearly", month: 4, amountCents: 51000 });
    // two charges in one year only: nothing
    expect(detectFromStatements(rows.slice(0, 2), "2026-12-06")).toEqual([]);
  });

  it("a monthly charge that moved from the credit line to the card is one (they are one group), and a missed month is tolerated", () => {
    const rows = [L("Bell Canada", "2026-05-10", 103, "credit_line"), L("Bell Canada", "2026-06-10", 103, "credit_line"), L("Bell Canada", "2026-08-10", 103, "credit_line"), L("Bell Canada", "2026-10-13", 103, "card"), L("Bell Canada", "2026-11-10", 103, "card")];
    const [d] = detectFromStatements(rows, "2026-12-06");
    expect(d).toMatchObject({ cadence: "monthly", accountKind: "card", key: "s:card:bell canada" });
    expect(isCardKind("credit_line")).toBe(true);
  });

  it("matches vendor names loosely", () => {
    expect(sameVendor("Telus", "Telus Communications")).toBe(true);
    expect(sameVendor("Bell", "Bellevue")).toBe(false);
  });
});
