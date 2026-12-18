-- A mobile money payment is asked for before the ticket exists. The provider answers later
-- (accepted or declined); only an accepted one can pay a ticket, and only one ticket.
CREATE TABLE payment_intents (
  id           serial PRIMARY KEY,
  store_id     integer NOT NULL REFERENCES stores(id),
  method_id    integer NOT NULL REFERENCES payment_methods(id),
  employee_id  integer NOT NULL REFERENCES employees(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  provider_ref text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz
);

-- UNIQUE: one accepted payment can never be counted on two tickets, even if both sales arrive at once.
ALTER TABLE payments
  ADD COLUMN intent_id integer REFERENCES payment_intents(id),
  ADD CONSTRAINT payments_intent_key UNIQUE (intent_id);
