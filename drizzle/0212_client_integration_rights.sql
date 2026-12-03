-- One right per integration (Monday, Google, Microsoft 365…): client groups that already see the integrations keep seeing all of them.
UPDATE "roles"
SET "permissions" = (
  SELECT COALESCE(jsonb_agg(DISTINCT p), '[]'::jsonb)
  FROM jsonb_array_elements_text("permissions" || '["clientIntegrations.monday","clientIntegrations.google","clientIntegrations.microsoft365","clientIntegrations.cloudflare","clientIntegrations.godaddy","clientIntegrations.namecheap"]'::jsonb) AS p
)
WHERE "audience" = 'client' AND "permissions" ? 'clientIntegrations.view';
