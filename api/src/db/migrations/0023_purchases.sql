-- Who the goods come from, what was ordered, and what really arrived.
CREATE TABLE suppliers (
  id          serial PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  phone       text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  note        text CHECK (length(note) <= 200),
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX suppliers_name_key ON suppliers (business_id, lower(name));

CREATE TABLE purchase_orders (
  id          serial PRIMARY KEY,
  store_id    integer NOT NULL REFERENCES stores(id), -- where the goods are delivered
  supplier_id integer NOT NULL REFERENCES suppliers(id),
  client_id   uuid NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ordered', 'closed', 'cancelled')),
  note        text CHECK (length(note) <= 200),
  expected_on date,
  created_by  integer NOT NULL REFERENCES employees(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  ordered_at  timestamptz,
  closed_at   timestamptz,
  CHECK (status <> 'ordered' OR ordered_at IS NOT NULL),
  CHECK ((status IN ('closed', 'cancelled')) = (closed_at IS NOT NULL))
);
CREATE INDEX purchase_orders_store_idx ON purchase_orders (store_id, id DESC);
CREATE INDEX purchase_orders_supplier_idx ON purchase_orders (supplier_id, id DESC);

-- Bought by the case, sold by the unit: a line counts cases, `pack_size` says what one holds (24 bottles, 25 kg).
CREATE TABLE purchase_order_items (
  order_id        integer NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id      integer NOT NULL REFERENCES products(id),
  packs           integer NOT NULL CHECK (packs > 0),
  pack_size       numeric(12, 3) NOT NULL CHECK (pack_size > 0),
  pack_cost_cents integer NOT NULL CHECK (pack_cost_cents >= 0),
  PRIMARY KEY (order_id, product_id)
);
CREATE INDEX purchase_order_items_product_idx ON purchase_order_items (product_id, order_id DESC);

-- One delivery. An order can take several, and the price on the delivery note is the one that counts.
CREATE TABLE purchase_receipts (
  id         serial PRIMARY KEY,
  order_id   integer NOT NULL REFERENCES purchase_orders(id),
  client_id  uuid NOT NULL UNIQUE,
  created_by integer NOT NULL REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_receipts_order_idx ON purchase_receipts (order_id);
CREATE TABLE purchase_receipt_items (
  receipt_id      integer NOT NULL REFERENCES purchase_receipts(id),
  product_id      integer NOT NULL REFERENCES products(id),
  packs           integer NOT NULL CHECK (packs > 0),
  pack_size       numeric(12, 3) NOT NULL CHECK (pack_size > 0),
  pack_cost_cents integer NOT NULL CHECK (pack_cost_cents >= 0),
  PRIMARY KEY (receipt_id, product_id)
);

ALTER TABLE stock_movements ADD COLUMN receipt_id integer REFERENCES purchase_receipts(id);
