import { describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
const { initDb } = await import("../server/db/index.ts");
const { createApp } = await import("../server/app.ts");

describe("fleet: content security policy", () => {
  it("img-src gains only the OpenStreetMap tile host", async () => {
    await initDb();
    const app = createApp();
    const res = await app.request("/api/health", { headers: { host: "localhost" } });
    const csp = res.headers.get("content-security-policy") ?? "";
    const part = (name: string) => csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(`${name} `));
    expect(part("img-src")).toBe("img-src 'self' data: https://i.ytimg.com https://tile.openstreetmap.org");
    expect(part("script-src")).toBe("script-src 'self'");
    expect(part("connect-src")).toBe("connect-src 'self' 'self'");
  });
});
