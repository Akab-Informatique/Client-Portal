import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { accountUsable, type AuthContext } from "./auth.ts";
import { audit } from "./audit.ts";
import { CLIENT_TEMPLATES } from "./clientRoles.ts";
import { rememberContact } from "./crm.ts";
import { ensureSoleContact } from "./contactDefaults.ts";
import { ticketSource } from "./ticketSource.ts";
import { statementTargets } from "./invoiceMail.ts";
import { findContactUser, provisionContactAccount } from "./portalAccount.ts";

const ACCOUNTING = "client-accounting";
/** What the billing contact must at least see in the client portal. */
const NEEDED = ["clientInvoices.view", "clientContracts.view"];

type Role = typeof schema.roles.$inferSelect;
type Contact = typeof schema.clientContacts.$inferSelect;

export type BillingAccessResult = {
  clientId: string;
  clientName: string;
  contactEmail: string | null;
  contactCreated: boolean;
  account: "kept" | "created" | "reactivated" | null;
  roleGiven: boolean;
  portalOpened: boolean;
  issue: null | "no_email" | "email_taken" | "client_inactive" | "not_usable";
};

/** The client's "Comptabilité client" role (made when missing), carrying at least the invoice and contract rights. */
async function accountingRole(clientId: string, write: boolean): Promise<Role | null> {
  const d = db();
  const find = async () => (await d.select().from(schema.roles).where(and(eq(schema.roles.clientId, clientId), eq(schema.roles.slug, ACCOUNTING))))[0] ?? null;
  let role = await find();
  if (!role) {
    if (!write) return null;
    const tpl = CLIENT_TEMPLATES.find((t) => t.slug === ACCOUNTING);
    await d
      .insert(schema.roles)
      .values({
        slug: ACCOUNTING,
        audience: "client",
        clientId,
        name: tpl?.name.fr ?? "Comptabilité client",
        description: tpl?.description.fr ?? "Factures et contrats de l'entreprise",
        permissions: [...new Set([...(tpl?.permissions ?? []), ...NEEDED])],
        defaultsApplied: tpl?.permissions ?? [],
        isSystem: true,
        locked: false,
      })
      .onConflictDoNothing();
    role = await find();
  }
  if (role && write) {
    const missing = NEEDED.filter((p) => !role!.permissions.includes(p));
    if (missing.length) {
      [role] = await d.update(schema.roles).set({ permissions: [...role.permissions, ...missing], updatedAt: new Date() }).where(eq(schema.roles.id, role.id)).returning();
    }
  }
  return role;
}

/** The contact that receives the invoices; made from the billing email when nobody holds it. */
async function billingContact(client: typeof schema.clients.$inferSelect, actor: AuthContext, write: boolean): Promise<{ contact: Contact | null; created: boolean; email: string | null }> {
  const d = db();
  const contacts = await d.select().from(schema.clientContacts).where(and(eq(schema.clientContacts.clientId, client.id), eq(schema.clientContacts.active, true)));
  const withEmail = (x: Contact) => Boolean(x.email?.trim());
  const billingEmail = (client.invoice?.billingEmail || "").trim().toLowerCase();
  const byId = contacts.find((x) => x.id === client.invoice?.billingContactId && withEmail(x));
  const byEmail = billingEmail ? contacts.find((x) => x.email?.trim().toLowerCase() === billingEmail) : undefined;
  const main = contacts.find((x) => x.isPrimary && withEmail(x));
  const found = byId ?? byEmail ?? main;
  if (found) return { contact: found, created: false, email: found.email!.trim() };
  const email = billingEmail || (client.email || "").trim().toLowerCase();
  if (!email) return { contact: null, created: false, email: null };
  const sameEmail = contacts.find((x) => x.email?.trim().toLowerCase() === email);
  if (sameEmail) return { contact: sameEmail, created: false, email };
  if (!write) return { contact: null, created: true, email };
  const fields = { firstName: "Facturation", lastName: client.name.slice(0, 60), email, phone: null, mobile: null, title: null };
  if (client.autotaskId != null) {
    const made = await (await ticketSource()).addContact(client.autotaskId, fields, actor);
    await rememberContact(client.autotaskId, { id: made.id, ...fields });
  } else {
    await d.insert(schema.clientContacts).values({ clientId: client.id, ...fields });
  }
  await ensureSoleContact(client.id);
  const [row] = await d.select().from(schema.clientContacts).where(and(eq(schema.clientContacts.clientId, client.id), eq(schema.clientContacts.email, email)));
  return { contact: row ?? null, created: true, email };
}

/**
 * Makes sure the billing contact of each client that owes money has an active client account with the invoice and
 * contract rights, so "Mot de passe oublié" works for them. Never emails; an existing active account is left untouched.
 */
export async function billingAccess(actor: AuthContext, p: { clientIds?: string[]; dryRun?: boolean }): Promise<{ dryRun: boolean; results: BillingAccessResult[]; summary: Record<string, number> }> {
  const write = !p.dryRun;
  const d = db();
  const ids = p.clientIds?.length ? p.clientIds : (await statementTargets()).map((t) => t.id);
  const clients = ids.length ? await d.select().from(schema.clients).where(inArray(schema.clients.id, ids)) : [];
  clients.sort((a, b) => a.name.localeCompare(b.name));
  const results: BillingAccessResult[] = [];

  for (const client of clients) {
    const r: BillingAccessResult = { clientId: client.id, clientName: client.name, contactEmail: null, contactCreated: false, account: null, roleGiven: false, portalOpened: false, issue: null };
    results.push(r);
    if (!client.active) {
      r.issue = "client_inactive";
      continue;
    }
    const bc = await billingContact(client, actor, write);
    r.contactEmail = bc.email;
    if (!bc.email) {
      r.issue = "no_email";
      continue;
    }
    r.contactCreated = bc.created;
    const contact = bc.contact;
    // no contact yet (dry run): the address must not already belong to some other account
    const taken = !contact ? (await d.select({ id: schema.users.id }).from(schema.users).where(sql`lower(${schema.users.email}) = ${bc.email.toLowerCase()}`)).length > 0 : false;
    const found = contact ? await findContactUser(client, contact) : { user: null, conflict: taken };
    if (found.conflict) {
      r.issue = "email_taken";
      continue;
    }
    // an existing active account is kept as it is (password, sessions)
    let user = found.user && found.user.active && found.user.kind === "client" ? found.user : null;
    if (user) {
      r.account = "kept";
      if (write && contact && contact.userId !== user.id) await d.update(schema.clientContacts).set({ userId: user.id, updatedAt: new Date() }).where(eq(schema.clientContacts.id, contact.id));
    } else {
      r.account = found.user ? "reactivated" : "created";
    }
    r.portalOpened = !client.portalEnabled;
    const role = await accountingRole(client.id, write);

    if (!write) {
      r.roleGiven = true; // computed below for an existing account
      if (user) {
        const [links] = role ? await d.select({ r: schema.userRoles.roleId }).from(schema.userRoles).where(and(eq(schema.userRoles.userId, user.id), eq(schema.userRoles.roleId, role.id))) : [];
        r.roleGiven = !(role && (user.roleId === role.id || links));
      }
      continue;
    }

    if (r.portalOpened) {
      await d.update(schema.clients).set({ portalEnabled: true, updatedAt: new Date() }).where(eq(schema.clients.id, client.id));
      await audit(actor.user.id, "crm.portal_opened", client.id, { by: "billing_access", contact: contact?.id });
    }
    if (!user) {
      const row = contact ?? (await d.select().from(schema.clientContacts).where(and(eq(schema.clientContacts.clientId, client.id), eq(schema.clientContacts.email, bc.email))))[0];
      if (!row) {
        r.account = null;
        r.issue = "no_email";
        continue;
      }
      user = (await provisionContactAccount(client, row, null, found.user)).user;
    }
    if (role) {
      const [link] = await d.select({ r: schema.userRoles.roleId }).from(schema.userRoles).where(and(eq(schema.userRoles.userId, user.id), eq(schema.userRoles.roleId, role.id)));
      if (!user.roleId) {
        await d.update(schema.users).set({ roleId: role.id, updatedAt: new Date() }).where(eq(schema.users.id, user.id));
        r.roleGiven = true;
      } else if (user.roleId !== role.id && !link) {
        await d.insert(schema.userRoles).values({ userId: user.id, roleId: role.id }).onConflictDoNothing();
        r.roleGiven = true;
      }
    }
    const [fresh] = await d.select().from(schema.users).where(eq(schema.users.id, user.id));
    if (!fresh || !(await accountUsable(fresh))) r.issue = "not_usable";
  }

  const count = (f: (x: BillingAccessResult) => boolean) => results.filter(f).length;
  const summary = {
    clients: results.length,
    created: count((x) => x.account === "created"),
    reactivated: count((x) => x.account === "reactivated"),
    kept: count((x) => x.account === "kept"),
    rolesGiven: count((x) => x.roleGiven),
    portalsOpened: count((x) => x.portalOpened),
    contactsCreated: count((x) => x.contactCreated),
    issues: count((x) => x.issue != null),
  };
  if (write) await audit(actor.user.id, "crm.billing_access", null, summary);
  return { dryRun: !write, results, summary };
}
