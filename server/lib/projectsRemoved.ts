import { HTTPException } from "hono/http-exception";

/**
 * Projects are removed: every project is turned into a long-term ticket (server/lib/projToTicket.ts) and nothing new is made.
 * The creation routes answer 410 `projects_removed`; `ALLOW_PROJECT_CREATION=1` (tests only, never set in production) keeps the
 * old handlers working so the billing paths of existing projects stay tested.
 */
export function projectsRemoved(): void {
  if (process.env.ALLOW_PROJECT_CREATION === "1") return;
  throw new HTTPException(410, { message: "projects_removed" });
}
