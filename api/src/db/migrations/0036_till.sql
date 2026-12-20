-- The till: several discounts and a note on a ticket, tickets put aside, and sales made without a connection.

-- Each ticket keeps its own copy of what was given. Their sum stays on the ticket and is shared between its lines.
CREATE TABLE ticket_discounts (
  ticket_id   integer NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  discount_id integer NOT NULL REFERENCES discounts(id),
  name        text NOT NULL,
  cents       integer NOT NULL CHECK (cents >= 0),
  PRIMARY KEY (ticket_id, discount_id)
);
INSERT INTO ticket_discounts (ticket_id, discount_id, name, cents)
  SELECT id, discount_id, discount_name, discount_cents FROM tickets WHERE discount_id IS NOT NULL;
ALTER TABLE tickets
  DROP COLUMN discount_id,
  DROP COLUMN discount_name,
  ADD COLUMN note        text CHECK (length(note) BETWEEN 1 AND 200),
  ADD COLUMN recorded_at timestamptz; -- sold without a connection: created_at is the sale, this is when it arrived

-- A basket put aside. Nothing is sold yet: no stock leaves, no money is counted, prices are read when it is paid.
CREATE TABLE open_tickets (
  id           serial PRIMARY KEY,
  store_id     integer NOT NULL REFERENCES stores(id),
  client_id    uuid NOT NULL, -- created by the till: resending it never puts aside twice
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  note         text CHECK (length(note) BETWEEN 1 AND 200),
  employee_id  integer NOT NULL REFERENCES employees(id),
  customer_id  integer REFERENCES customers(id),
  discount_ids integer[] NOT NULL DEFAULT '{}',
  version      integer NOT NULL DEFAULT 1, -- two tills on the same ticket: the second one is told
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, client_id)
);
CREATE TABLE open_ticket_lines (
  id               serial PRIMARY KEY,
  open_ticket_id   integer NOT NULL REFERENCES open_tickets(id) ON DELETE CASCADE,
  product_id       integer NOT NULL REFERENCES products(id),
  quantity         numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit_price_cents integer CHECK (unit_price_cents > 0), -- only for an item without a price
  option_ids       integer[] NOT NULL DEFAULT '{}'
);
CREATE INDEX open_ticket_lines_ticket_idx ON open_ticket_lines (open_ticket_id);
