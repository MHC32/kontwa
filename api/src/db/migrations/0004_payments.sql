-- Payment methods each store offers at the till. Rounding applies to cash only.
CREATE TABLE payment_methods (
  id                  serial PRIMARY KEY,
  store_id            integer NOT NULL REFERENCES stores(id),
  name                text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('cash', 'mobile', 'card', 'other')),
  active              boolean NOT NULL DEFAULT true,
  rounding_step_cents integer CHECK (rounding_step_cents > 0),
  rounding_rule       text NOT NULL DEFAULT 'nearest' CHECK (rounding_rule IN ('nearest', 'up', 'down')),
  CHECK (kind = 'cash' OR rounding_step_cents IS NULL)
);

-- One ticket, one or more payments. Name and kind are copied: renaming a method later
-- must not rewrite what old receipts say.
CREATE TABLE payments (
  id             serial PRIMARY KEY,
  ticket_id      integer NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
  method_id      integer NOT NULL REFERENCES payment_methods(id),
  method_name    text NOT NULL,
  kind           text NOT NULL,
  amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
  tendered_cents integer,                 -- cash handed over, NULL for other kinds
  change_cents   integer NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  status         text NOT NULL DEFAULT 'accepted' CHECK (status IN ('pending', 'accepted', 'declined')),
  provider_ref   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (tendered_cents IS NULL OR tendered_cents = amount_cents + change_cents)
);
CREATE INDEX payments_ticket_idx ON payments (ticket_id);

-- Difference between the cash collected and the items total (cash rounding), kept for the books.
ALTER TABLE tickets ADD COLUMN rounding_cents integer NOT NULL DEFAULT 0;

-- Existing data: every store gets a cash method, every old ticket becomes one cash payment.
INSERT INTO payment_methods (store_id, name, kind) SELECT id, 'Espèces', 'cash' FROM stores;
INSERT INTO payments (ticket_id, method_id, method_name, kind, amount_cents, tendered_cents, change_cents, created_at)
SELECT t.id, m.id, m.name, 'cash', t.total_cents, t.amount_received_cents, t.change_cents, t.created_at
FROM tickets t JOIN payment_methods m ON m.store_id = t.store_id AND m.kind = 'cash';

-- The payments table is now the only place that says how a ticket was paid.
ALTER TABLE tickets DROP COLUMN amount_received_cents, DROP COLUMN change_cents;
