import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { hashPassword, temporaryPassword } from "./crypto.ts";
import { revokeUserSessions } from "./auth.ts";

type Client = typeof schema.clients.$inferSelect;
type Contact = typeof schema.clientContacts.$inferSelect;
type User = typeof schema.users.$inferSelect;

/**
 * The client account a contact would use: the one it already holds, else an account of this same client with the contact's
 * email that no contact holds yet. `conflict` = that email belongs to someone else (staff, another company, another contact).
 */
export async function findContactUser(client: Client, contact: Contact): Promise<{ user: User | null; conflict: boolean }> {
  const d = db();
  const email = contact.email?.trim().toLowerCase() ?? "";
  if (contact.userId) {
    const [u] = await d.select().from(schema.users).where(eq(schema.users.id, contact.userId));
    if (u) return { user: u, conflict: false };
  }
  if (!email) return { user: null, conflict: false };
  const [same] = await d.select().from(schema.users).where(sql`lower(${schema.users.email}) = ${email}`);
  if (!same) return { user: null, conflict: false };
  const [held] = await d.select({ id: schema.clientContacts.id }).from(schema.clientContacts).where(eq(schema.clientContacts.userId, same.id));
  if (same.kind !== "client" || same.clientId !== client.id || held) return { user: null, conflict: true };
  return { user: same, conflict: false };
}

/**
 * Makes (or reactivates) the client account of a contact, "create" style: a random temporary password nobody knows,
 * a password change required, every session ended, no email. Shared by the contact's portal route and the billing access.
 * `existing` is what `findContactUser` found; a conflict must be refused by the caller before.
 */
export async function provisionContactAccount(client: Client, contact: Contact, roleId: string | null, existing: User | null): Promise<{ user: User; outcome: "created" | "reactivated" }> {
  const d = db();
  const email = contact.email!.trim().toLowerCase();
  const name = `${contact.firstName} ${contact.lastName}`.trim() || email;
  const passwordHash = await hashPassword(temporaryPassword());
  let user: User;
  let outcome: "created" | "reactivated";
  if (existing) {
    [user] = await d
      .update(schema.users)
      .set({ active: true, name, roleId: roleId ?? existing.roleId, passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(schema.users.id, existing.id))
      .returning();
    await revokeUserSessions(user.id);
    outcome = "reactivated";
  } else {
    [user] = await d
      .insert(schema.users)
      .values({ email, name, kind: "client", clientId: client.id, roleId, title: contact.title, phone: contact.mobile ?? contact.phone, passwordHash, mustChangePassword: true })
      .returning();
    outcome = "created";
  }
  await d.update(schema.clientContacts).set({ userId: user.id, updatedAt: new Date() }).where(eq(schema.clientContacts.id, contact.id));
  return { user, outcome };
}
