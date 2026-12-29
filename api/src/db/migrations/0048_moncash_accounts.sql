-- Each business connects its own MonCash merchant account: the money goes to the shop, never through Kontwa.
CREATE TABLE moncash_accounts (
  business_id   integer PRIMARY KEY REFERENCES businesses(id),
  client_id     text NOT NULL,
  secret_sealed bytea NOT NULL, -- AES-256-GCM with ENCRYPTION_KEY (src/secrets.ts); never sent back, sealed or not
  secret_end    text NOT NULL,  -- its last 3 characters, so the screen can name it without opening it
  mode          text NOT NULL CHECK (mode IN ('sandbox', 'live')),
  verified_at   timestamptz NOT NULL DEFAULT now(), -- when MonCash last gave a token for these keys
  connected_by  integer NOT NULL REFERENCES employees(id)
);

-- The till can give up on a request. MonCash has no cancel: the customer may still confirm, and that money stays counted.
ALTER TABLE payment_intents
  DROP CONSTRAINT payment_intents_status_check,
  ADD CONSTRAINT payment_intents_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  ADD COLUMN cancelled_at   timestamptz, -- kept when a late payment turns it into accepted
  ADD COLUMN moncash_client text;        -- the account asked: after a change of keys, never checked with another one
