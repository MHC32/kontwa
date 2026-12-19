-- A real provider next to the simulator. A request sent twice by the till (bad network) is one request.
ALTER TABLE payment_intents
  ADD COLUMN provider       text NOT NULL DEFAULT 'simulator' CHECK (provider IN ('simulator', 'moncash')),
  ADD COLUMN client_id      uuid, -- nobody: asked before the till named its requests
  ADD COLUMN transaction_id text, -- the provider's own number, to find the payment in its records
  ADD CONSTRAINT payment_intents_client_key UNIQUE (store_id, client_id);
