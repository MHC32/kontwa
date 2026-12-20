-- Restaurants and bars: rooms and tables, how the order is served, notes on a dish, and what the kitchen has to make.
-- Built on the tickets put aside (0036). A shop that does not switch it on sees none of it.
ALTER TABLE stores ADD COLUMN restaurant boolean NOT NULL DEFAULT false;

CREATE TABLE dining_tables (
  id       serial PRIMARY KEY,
  store_id integer NOT NULL REFERENCES stores(id),
  room     text NOT NULL CHECK (length(room) BETWEEN 1 AND 30),
  name     text NOT NULL CHECK (length(name) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX dining_tables_name_key ON dining_tables (store_id, lower(name));

ALTER TABLE open_tickets
  ADD COLUMN service  text CHECK (service IN ('here', 'takeaway', 'delivery')),
  ADD COLUMN table_id integer UNIQUE REFERENCES dining_tables(id) ON DELETE SET NULL; -- one order at a time on a table
ALTER TABLE open_ticket_lines ADD COLUMN note text CHECK (length(note) BETWEEN 1 AND 100);

ALTER TABLE tickets
  ADD COLUMN service    text CHECK (service IN ('here', 'takeaway', 'delivery')),
  ADD COLUMN order_name text CHECK (length(order_name) BETWEEN 1 AND 40); -- "Table 4": the table may be renamed, or gone, later
ALTER TABLE ticket_items ADD COLUMN note text CHECK (length(note) BETWEEN 1 AND 100);

-- A tax may spare what is taken away. A sale that says nothing of how it is served pays them all.
ALTER TABLE taxes ADD COLUMN services text[] NOT NULL DEFAULT '{here,takeaway,delivery}'
  CHECK (cardinality(services) > 0 AND services <@ ARRAY['here', 'takeaway', 'delivery']);

-- Where things are made: the kitchen, the bar. Each category of items goes to one of them, or to none.
CREATE TABLE stations (
  id       serial PRIMARY KEY,
  store_id integer NOT NULL REFERENCES stores(id),
  name     text NOT NULL CHECK (length(name) BETWEEN 1 AND 30)
);
CREATE UNIQUE INDEX stations_name_key ON stations (store_id, lower(name));
CREATE TABLE station_categories (
  store_id    integer NOT NULL REFERENCES stores(id),
  category_id integer NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  station_id  integer NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  PRIMARY KEY (store_id, category_id)
);

-- One slip per station each time an order is sent. It only says what changed since the last one.
CREATE TABLE kitchen_orders (
  id             serial PRIMARY KEY,
  store_id       integer NOT NULL REFERENCES stores(id),
  station_id     integer NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  open_ticket_id integer REFERENCES open_tickets(id) ON DELETE SET NULL,
  name           text NOT NULL,
  service        text,
  note           text,
  employee_id    integer NOT NULL REFERENCES employees(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  done_at        timestamptz,
  printed_at     timestamptz
);
CREATE INDEX kitchen_orders_waiting_idx ON kitchen_orders (store_id, created_at) WHERE done_at IS NULL;
CREATE INDEX kitchen_orders_ticket_idx ON kitchen_orders (open_ticket_id);
CREATE TABLE kitchen_lines (
  id       serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES kitchen_orders(id) ON DELETE CASCADE,
  name     text NOT NULL,
  options  text[] NOT NULL DEFAULT '{}',
  note     text,
  quantity numeric(12, 3) NOT NULL CHECK (quantity <> 0), -- below zero: taken off the order, stop making it
  done_at  timestamptz
);
CREATE INDEX kitchen_lines_order_idx ON kitchen_lines (order_id);
