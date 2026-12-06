ALTER TABLE "cash_accounts" ADD COLUMN "credit_limit_cents" bigint;--> statement-breakpoint
ALTER TABLE "cash_accounts" ADD COLUMN "balance_cents" bigint;--> statement-breakpoint
ALTER TABLE "cash_accounts" ADD COLUMN "balance_on" text;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "source" text DEFAULT 'quickbooks' NOT NULL;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "account_label" text;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "account_kind" text;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "looks_payroll" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD COLUMN "sample" text;--> statement-breakpoint
ALTER TABLE "recurring_payments" ADD COLUMN "paid_from" text;