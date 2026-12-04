import { describe, expect, it } from "vitest";
import { fileNameFor, styleOf } from "../shared/invoiceFileName.ts";

describe("fileNameFor", () => {
  it("defaults to MM-DD Vendor 51.72 with no sample", () => {
    expect(fileNameFor([], "2026-08-15", "Restaurant", 5172, "pdf")).toBe("08-15 Restaurant 51.72.pdf");
  });
  it("learns month-year when every sample's second number is the year", () => {
    const samples = ["07-26 Resto Le Bon 20.00.pdf", "06-26 Hydro 118.40.pdf"];
    expect(styleOf(samples, 2026).date).toBe("MM-YY");
    expect(fileNameFor(samples, "2026-08-15", "Restaurant", 5172, "pdf")).toBe("08-26 Restaurant 51.72.pdf");
  });
  it("learns month-day when the second number varies", () => {
    const samples = ["07-03 Resto 20.00.pdf", "06-21 Hydro 118.40.pdf"];
    expect(fileNameFor(samples, "2026-08-15", "Restaurant", 5172, "pdf")).toBe("08-15 Restaurant 51.72.pdf");
  });
  it("learns day-month when a first number is above 12", () => {
    expect(fileNameFor(["21-06 Hydro 118.40.pdf", "03-07 Resto 20.00.pdf"], "2026-08-15", "Restaurant", 5172, "pdf")).toBe("15-08 Restaurant 51.72.pdf");
  });
  it("copies the decimal comma and ignores names that do not follow the pattern", () => {
    expect(fileNameFor(["07-03 Resto 20,00.pdf", "notes.txt", "Facture finale.pdf"], "2026-08-15", "Restaurant", 5172, "pdf")).toBe("08-15 Restaurant 51,72.pdf");
  });
  it("cleans the vendor name and keeps the extension lowercase", () => {
    expect(fileNameFor([], "2026-01-02", 'A/B: "Café" <inc>?', 100, ".PNG")).toBe("01-02 A B Café inc 1.00.png");
    expect(fileNameFor([], "2026-01-02", "   ", 100, "jpg")).toBe("01-02 Fournisseur 1.00.jpg");
  });
});
