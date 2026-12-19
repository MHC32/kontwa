-- Why a stock is what it is. store_products.stock is the running total; every change leaves a line here that says
-- who, when and why, and links to what caused it. The two are written by one function only (src/stock.ts).

-- Goods sent from one shop to another. Off the shelf when they leave, on the other shelf when they arrive.
CREATE TABLE stock_transfers (
  id            serial PRIMARY KEY,
  client_id     uuid UNIQUE, -- made by the screen: a form sent twice moves the goods once
  from_store_id integer NOT NULL REFERENCES stores(id),
  to_store_id   integer NOT NULL REFERENCES stores(id),
  status        text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'received', 'cancelled')),
  note          text CHECK (length(note) <= 200),
  created_by    integer NOT NULL REFERENCES employees(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_by     integer REFERENCES employees(id),
  closed_at     timestamptz,
  CHECK (from_store_id <> to_store_id),
  CHECK ((status = 'sent') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX stock_transfers_from_idx ON stock_transfers (from_store_id, id DESC);
CREATE INDEX stock_transfers_to_idx ON stock_transfers (to_store_id, id DESC);
CREATE TABLE stock_transfer_items (
  transfer_id integer NOT NULL REFERENCES stock_transfers(id),
  product_id  integer NOT NULL REFERENCES products(id),
  quantity    numeric(12, 3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (transfer_id, product_id)
);

-- Counting the shelves. `expected` is the stock at the moment a line is counted, so the gap stays true
-- whatever is sold before the count is closed.
CREATE TABLE stock_counts (
  id          serial PRIMARY KEY,
  store_id    integer NOT NULL REFERENCES stores(id),
  category_id integer REFERENCES categories(id) ON DELETE SET NULL,
  label       text NOT NULL, -- what is counted, as it was called that day
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  created_by  integer NOT NULL REFERENCES employees(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_by   integer REFERENCES employees(id),
  closed_at   timestamptz,
  CHECK ((status = 'open') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
-- Two counts of the same shelves at once would each correct the stock.
CREATE UNIQUE INDEX stock_counts_one_open_key ON stock_counts (store_id) WHERE status = 'open';
CREATE TABLE stock_count_items (
  count_id   integer NOT NULL REFERENCES stock_counts(id),
  product_id integer NOT NULL REFERENCES products(id),
  expected   numeric(12, 3),
  counted    numeric(12, 3) CHECK (counted >= 0),
  counted_by integer REFERENCES employees(id),
  PRIMARY KEY (count_id, product_id),
  CHECK ((counted IS NULL) = (expected IS NULL) AND (counted IS NULL) = (counted_by IS NULL))
);

CREATE TABLE stock_movements (
  id          serial PRIMARY KEY,
  store_id    integer NOT NULL,
  product_id  integer NOT NULL,
  quantity    numeric(12, 3) NOT NULL,
  stock_after numeric(12, 3) NOT NULL,
  reason      text NOT NULL,
  employee_id integer REFERENCES employees(id), -- nobody: the stock was there before movements were kept
  note        text CHECK (length(note) <= 200),
  client_id   uuid,
  ticket_id   integer REFERENCES tickets(id),
  transfer_id integer REFERENCES stock_transfers(id),
  count_id    integer REFERENCES stock_counts(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_id, product_id) REFERENCES store_products (store_id, product_id),
  -- The reason says which way the goods go, and what must be linked.
  CONSTRAINT stock_movements_reason_check CHECK (CASE reason
    WHEN 'initial' THEN true
    WHEN 'sale' THEN quantity < 0 AND ticket_id IS NOT NULL
    WHEN 'refund' THEN quantity > 0 AND ticket_id IS NOT NULL
    WHEN 'cancel' THEN quantity > 0 AND ticket_id IS NOT NULL
    WHEN 'receipt' THEN quantity > 0
    WHEN 'loss' THEN quantity < 0
    WHEN 'breakage' THEN quantity < 0
    WHEN 'count' THEN quantity <> 0
    WHEN 'transfer_out' THEN quantity < 0 AND transfer_id IS NOT NULL
    WHEN 'transfer_in' THEN quantity > 0 AND transfer_id IS NOT NULL
    WHEN 'transfer_cancel' THEN quantity > 0 AND transfer_id IS NOT NULL
    ELSE false END),
  CHECK (employee_id IS NOT NULL OR reason = 'initial')
);
CREATE INDEX stock_movements_shelf_idx ON stock_movements (store_id, product_id, id DESC);
CREATE INDEX stock_movements_store_idx ON stock_movements (store_id, id DESC);
CREATE UNIQUE INDEX stock_movements_client_key ON stock_movements (client_id, product_id) WHERE client_id IS NOT NULL;

INSERT INTO stock_movements (store_id, product_id, quantity, stock_after, reason)
SELECT store_id, product_id, stock, stock, 'initial' FROM store_products WHERE stock <> 0 ORDER BY store_id, product_id;

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION refuse_change();
