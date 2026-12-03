-- The right to manage shared drives is new: client groups that already manage Google users or groups and see the drives get it once
-- (a group an admin edits afterwards keeps what they choose).
UPDATE "roles"
SET "permissions" = "permissions" || '["clientGoogle.manageDrives"]'::jsonb
WHERE "audience" = 'client'
  AND "permissions" ? 'clientGoogle.drive'
  AND ("permissions" ? 'clientGoogle.manageUsers' OR "permissions" ? 'clientGoogle.manageGroups')
  AND NOT ("permissions" ? 'clientGoogle.manageDrives');
