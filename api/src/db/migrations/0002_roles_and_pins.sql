-- Roles: existing accounts become sellers, the least privileged role.
ALTER TABLE employees
  ADD COLUMN role     text NOT NULL DEFAULT 'seller' CHECK (role IN ('owner', 'manager', 'seller')),
  ADD COLUMN pin_hmac text;

-- The PIN is the only thing typed at the till, so it must identify one person per store.
-- A keyed hash (HMAC) is deterministic, which is what makes this constraint possible.
ALTER TABLE employees ADD CONSTRAINT employees_store_pin_key UNIQUE (store_id, pin_hmac);

-- Failed PIN attempts per store and device, to stop someone trying all 10,000 PINs.
-- No foreign key on store_id: an attempt on a made-up store must be counted, not crash.
CREATE TABLE pin_attempts (
  store_id     integer NOT NULL,
  client_key   text NOT NULL,
  failures     integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  PRIMARY KEY (store_id, client_key)
);
