ALTER TABLE "client_invoices" ADD COLUMN "replaces_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "client_invoices" ADD COLUMN "replaced_by_invoice_id" uuid;