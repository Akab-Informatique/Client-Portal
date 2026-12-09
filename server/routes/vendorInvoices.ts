import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { fileNameFor, safeFolderName } from "../../shared/invoiceFileName.ts";
import { categoriesOf, cleanFields, cleanSenders, fileInvoice, InvoiceError, invoiceSettings, kindOf, listDropped, MAX_INVOICE_BYTES, readInvoice, saveInvoiceSettings, setPaid, type FileKind } from "../lib/vendorInvoices.ts";

const fail = (e: unknown): never => {
  if (e instanceof InvoiceError) throw new HTTPException(e.status as 400, { message: e.code });
  throw e;
};

const decode = (data: string): { bytes: Buffer; kind: FileKind } => {
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0 || bytes.length > MAX_INVOICE_BYTES) throw new HTTPException(400, { message: "invoice_file_size" });
  const kind = kindOf(bytes);
  if (!kind) throw new HTTPException(400, { message: "invoice_file_type" });
  return { bytes, kind };
};
const fileSchema = z.object({ data: z.string().min(8).max(14_500_000) });
const fieldsSchema = z.object({
  vendorName: z.string().trim().min(1).max(120),
  docNumber: z.string().trim().max(60).nullable().optional(),
  issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  subtotalCents: z.number().int().min(0).max(1e11).optional(),
  taxCents: z.number().int().min(0).max(1e11).optional(),
  totalCents: z.number().int().min(1).max(1e11),
  currency: z.string().trim().length(3).optional(),
  paymentMethod: z.string().trim().max(60).nullable().optional(),
  clientId: z.string().uuid().nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  reason: z.string().trim().max(300).nullable().optional(),
});

/** Suivi du cash flow › Déposer une facture: read by the AI, filed in SharePoint, counted as money out, emailed to accounting */
export const vendorInvoiceRoutes = new Hono<AppEnv>()
  .get("/", requirePermission("accounting.view"), async (c) => {
    const st = c.req.query("status");
    return c.json({ items: await listDropped(st === "paid" ? "paid" : st === "to_pay" ? "to_pay" : undefined) });
  })
  .get("/settings", requirePermission("accounting.view"), async (c) => c.json(await invoiceSettings()))
  .put("/settings", requirePermission("admin.billing"), async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        siteHostname: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^([a-z0-9-]+\.)+sharepoint\.com$/)
          .or(z.literal("")),
        sitePath: z.string().trim().regex(/^(\/(sites|teams)\/[A-Za-z0-9._-]+)?$/),
        library: z.string().trim().max(120),
        basePath: z.string().trim().min(1).max(200),
        accountingEmail: z.string().trim().email().max(200).or(z.literal("")),
        inboxEnabled: z.boolean(),
        inboxMailbox: z.string().trim().email().max(200).or(z.literal("")),
        /** addresses or @domains allowed to send invoices to the mailbox; left out = unchanged */
        inboxSenders: z.array(z.string().max(254)).max(200).optional(),
      }),
    );
    if (p.inboxEnabled && !p.inboxMailbox) throw new HTTPException(400, { message: "inbox_mailbox_required" });
    const senders = p.inboxSenders === undefined ? (await invoiceSettings()).inboxSenders : cleanSenders(p.inboxSenders);
    if (!senders) throw new HTTPException(400, { message: "inbox_senders_invalid" });
    // the mailbox trusts nobody by default: it cannot be switched on before its senders are named
    if (p.inboxEnabled && senders.length === 0) throw new HTTPException(400, { message: "inbox_senders_required" });
    await saveInvoiceSettings(a.user.id, { ...p, inboxSenders: senders, basePath: p.basePath.split("/").map(safeFolderName).filter(Boolean).join("/") || "Factures AKAB" });
    await audit(a.user.id, "cash_flow.invoice_settings", null, { site: p.siteHostname, inbox: p.inboxEnabled, senders });
    return c.json(await invoiceSettings());
  })
  .get("/categories", requirePermission("accounting.manage"), async (c) => {
    const year = Number(c.req.query("year")) || new Date().getFullYear();
    if (year < 2000 || year > 2100) throw new HTTPException(400, { message: "year_invalid" });
    try {
      return c.json(await categoriesOf(year));
    } catch (e) {
      return fail(e);
    }
  })
  /** Step 1: the AI reads the file (nothing is saved yet) */
  .post("/read", requirePermission("accounting.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`vinv-read:${a.user.id}`, 20, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const f = await body(c, fileSchema);
    const file = decode(f.data);
    let cats: { year: number; path: string; categories: string[] } | null = null;
    let sharepointError: string | null = null;
    try {
      cats = await categoriesOf(new Date().getFullYear());
    } catch (e) {
      sharepointError = e instanceof HTTPException ? e.message : e instanceof InvoiceError ? e.code : "sharepoint_failed";
    }
    const read = await readInvoice(file, cats?.categories ?? [], a.user.id);
    // the folders of the invoice's own year when it differs from this year's
    const year = read.fields.issuedOn ? Number(read.fields.issuedOn.slice(0, 4)) : new Date().getFullYear();
    if (cats && year !== cats.year) {
      try {
        cats = await categoriesOf(year);
        if (read.fields.category && !cats.categories.some((x) => x.toLowerCase() === read.fields.category!.toLowerCase())) read.fields.category = null;
      } catch {
        /* the first list stays */
      }
    }
    return c.json({
      ...read,
      kind: file.kind.ext,
      categories: cats?.categories ?? [],
      folder: cats?.path ?? null,
      sharepointError,
      suggestedName: read.fields.vendorName && read.fields.totalCents ? fileNameFor([], read.fields.issuedOn ?? new Date().toISOString().slice(0, 10), read.fields.vendorName, read.fields.totalCents, file.kind.ext) : null,
    });
  })
  /** Step 2: the person confirmed the fields: filed, counted, emailed */
  .post("/confirm", requirePermission("accounting.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`vinv-confirm:${a.user.id}`, 20, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(c, fileSchema.extend({ fields: fieldsSchema }));
    const file = decode(p.data);
    try {
      const out = await fileInvoice({ ...file, fields: cleanFields(p.fields), source: "drop", actor: { id: a.user.id, name: a.realUser.name } });
      return c.json({ id: out.row.id, fileName: out.fileName, folder: out.folder, webUrl: out.webUrl, emailed: out.emailed }, 201);
    } catch (e) {
      return fail(e);
    }
  })
  .post("/:id/paid", requirePermission("accounting.manage"), async (c) => {
    const a = auth(c);
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ paid: z.boolean() }));
    try {
      return c.json(await setPaid(id, p.paid, a.user.id));
    } catch (e) {
      return fail(e);
    }
  });
