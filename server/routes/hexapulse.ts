import { Hono } from "hono";
import { requirePermission, type AppEnv } from "../lib/auth.ts";
import { pulseFleet } from "../lib/hexapulse.ts";

/** My IT tools › HexaPulse (hexapulse.view): the fleet, Datto RMM and the HexaPulse agent side by side, read only */
export const hexapulseRoutes = new Hono<AppEnv>().use("*", requirePermission("hexapulse.view")).get("/overview", async (c) => {
  const { devices, datto, agents } = await pulseFleet();
  // the client drop-down: every client that has at least one computer, with its count ("none" = not tied to a client yet)
  const byClient = new Map<string, { id: string; name: string; count: number; offline: number }>();
  for (const d of devices) {
    const id = d.clientId ?? "none";
    const row = byClient.get(id) ?? { id, name: d.clientName ?? "", count: 0, offline: 0 };
    row.count += 1;
    if (!d.online) row.offline += 1;
    byClient.set(id, row);
  }
  const wanted = c.req.query("clientId");
  const list = wanted ? devices.filter((d) => (d.clientId ?? "none") === wanted) : devices;
  const sources = { datto: 0, hexapulse: 0, both: 0 };
  for (const d of list) sources[d.source] += 1;
  return c.json({ datto, agents, sources, clients: [...byClient.values()].sort((a, b) => a.name.localeCompare(b.name)), devices: list });
});
