-- Money is stored in HTG cents (integers) to avoid floating-point errors.

CREATE TABLE IF NOT EXISTS stores (
  id             serial PRIMARY KEY,
  name           text NOT NULL,
  address        text NOT NULL DEFAULT '',
  receipt_footer text NOT NULL DEFAULT 'Merci de nous avoir choisi. Passez une bonne journée.'
);

CREATE TABLE IF NOT EXISTS employees (
  id              serial PRIMARY KEY,
  store_id        integer NOT NULL REFERENCES stores(id),
  full_name       text NOT NULL,
  email           text UNIQUE,
  phone           text UNIQUE,
  password_hash   text NOT NULL,
  address         text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  commission_rate numeric(5, 2) NOT NULL DEFAULT 0 CHECK (commission_rate BETWEEN 0 AND 100),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS products (
  id          serial PRIMARY KEY,
  store_id    integer NOT NULL REFERENCES stores(id),
  name        text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents > 0),
  stock       integer NOT NULL CHECK (stock >= 0)
);
CREATE INDEX IF NOT EXISTS products_store_name_idx ON products (store_id, lower(name));

CREATE TABLE IF NOT EXISTS tickets (
  id                    serial PRIMARY KEY,
  code                  text NOT NULL UNIQUE,
  store_id              integer NOT NULL REFERENCES stores(id),
  employee_id           integer NOT NULL REFERENCES employees(id),
  total_cents           integer NOT NULL CHECK (total_cents > 0),
  amount_received_cents integer NOT NULL,
  change_cents          integer NOT NULL CHECK (change_cents >= 0),
  status                text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'deleted')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz
);
CREATE INDEX IF NOT EXISTS tickets_employee_created_idx ON tickets (employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ticket_items (
  ticket_id        integer NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  product_id       integer NOT NULL REFERENCES products(id),
  name             text NOT NULL,
  unit_price_cents integer NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (ticket_id, product_id)
);
