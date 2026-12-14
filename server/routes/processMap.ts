import { Hono } from "hono";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { ensureProcessRoot, loadMap } from "../lib/processMap.ts";

/** Carte des processus: master administrators only (processMap.view / processMap.edit are MASTER_ONLY). */
export const processMapRoutes = new Hono<AppEnv>();
processMapRoutes.use("*", requireStaff);

processMapRoutes.get("/", requirePermission("processMap.view"), async (c) => {
  await ensureProcessRoot();
  return c.json(await loadMap(auth(c).realUser.id));
});
