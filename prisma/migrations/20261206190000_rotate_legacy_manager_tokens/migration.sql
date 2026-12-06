-- Rotate legacy RegistrationParty.managerToken values that were backfilled as
-- mgr_<attendeeId>_<ticketTokenPrefix> (derivable from a ticket bearer token).
-- New registrations already use opaque random tokens from the application.
UPDATE "RegistrationParty" rp
SET
  "managerToken" = 'pgc_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  "updatedAt" = CURRENT_TIMESTAMP
WHERE rp."managerToken" LIKE 'mgr_%';
