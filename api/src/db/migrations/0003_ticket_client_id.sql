-- The till creates the ticket id itself (a UUID), so it can resend a sale after a network
-- failure, or later sync sales made offline, without the server recording it twice.
-- Older tickets keep NULL: several NULLs never conflict in a UNIQUE constraint.
-- Scoped to the store, so one store can never read another store's ticket by guessing an id.
ALTER TABLE tickets
  ADD COLUMN client_id uuid,
  ADD CONSTRAINT tickets_store_client_key UNIQUE (store_id, client_id);
