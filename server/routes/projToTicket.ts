import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { applyConversion, planConversion } from "../lib/projToTicket.ts";
import { body } from "../lib/validate.ts";

/**
 * Admin › Facturation (temporary): projects become long-term tickets. A dry run first, then the conversion.
 * Master administrators only (`admin.integrations`). Nothing is deleted, nothing is emailed, nothing is billed.
 */
export const projToTicketRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/plan", async (c) => c.json(await planConversion()))
  .post("/apply", async (c) => {
    const a = auth(c);
    await body(c, z.object({ confirm: z.literal(true) }));
    try {
      const r = await applyConversion(a.realUser.id);
      await audit(a.realUser.id, "project.conversion_run", null, { converted: r.converted.length, failures: r.failures.length });
      return c.json(r);
    } catch (e) {
      const m = e instanceof Error ? e.message : "failed";
      if (m === "tickets_not_local" || m === "conversion_busy") throw new HTTPException(409, { message: m });
      throw e;
    }
  });
