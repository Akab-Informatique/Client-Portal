import { describe, expect, it } from "vitest";
import { code128Bars, code128Modules, code128Values, code128Widths } from "../src/lib/code128";

describe("Code 128 (subset B)", () => {
  it("start, characters, checksum and stop (the textbook example)", () => {
    const v = code128Values("P1042");
    // P=48, 1=17, 0=16, 4=20, 2=18 ; start B = 104
    expect(v.slice(0, 6)).toEqual([104, 48, 17, 16, 20, 18]);
    const sum = 104 + 48 * 1 + 17 * 2 + 16 * 3 + 20 * 4 + 18 * 5;
    expect(v[6]).toBe(sum % 103);
    expect(v[7]).toBe(106);
    expect(v).toHaveLength(8);
  });
  it("every symbol is 11 modules wide, the stop 13", () => {
    const w = code128Widths("P1042");
    expect(w.reduce((a, b) => a + b, 0)).toBe(7 * 11 + 13);
    expect(code128Modules("P1042")).toBe(90);
    // symbols start with a bar, so bars sit at even indices and the barcode starts and ends with a bar
    expect(code128Bars("P1042")).toHaveLength(8 * 3 + 1);
    expect(code128Bars("P1042")[0]).toEqual({ x: 0, w: 2 });
  });
  it("start B pattern is 211214 and refuses non printable characters", () => {
    expect(code128Widths("A").slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
    expect(() => code128Values("é")).toThrow();
  });
});
