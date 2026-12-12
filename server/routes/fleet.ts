import { Hono } from "hono";
import { requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";

/**
 * Flotte: vehicle tracking. Master administrators only (fleet.view / fleet.manage are MASTER_ONLY, never carried by an API key).
 * Routes that change things add requirePermission("fleet.manage").
 */
export const fleetRoutes = new Hono<AppEnv>()
  .use("*", requireStaff, requirePermission("fleet.view"))

  .get("/status", (c) => c.json({ ok: true }));
