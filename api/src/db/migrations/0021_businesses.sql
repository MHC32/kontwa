-- One owner, several shops. The business owns what the shops share (items, people, cards);
-- each shop keeps what happens inside it (sales, payment methods, stock).
CREATE TABLE businesses (
  id                     serial PRIMARY KEY,
  name                   text NOT NULL,
  card_pin_from_cents    integer NOT NULL DEFAULT 100000 CHECK (card_pin_from_cents >= 0),
  card_pinless_max_cents integer NOT NULL DEFAULT 200000 CHECK (card_pinless_max_cents >= 0),
  card_design            text NOT NULL DEFAULT 'soley'
    CHECK (card_design IN ('auvan', 'gwo-k', 'soley', 'panyen', 'madras', 'taptap', 'lanme', 'bannann'))
);

-- Until now a shop was its own business. It keeps the same number on purpose: every PIN hash includes it,
-- and a hash cannot be computed again without the PIN.
INSERT INTO businesses (id, name, card_pin_from_cents, card_pinless_max_cents, card_design)
SELECT id, name, card_pin_from_cents, card_pinless_max_cents, card_design FROM stores;
SELECT setval('businesses_id_seq', greatest((SELECT max(id) FROM businesses), 1), EXISTS (SELECT 1 FROM businesses));

ALTER TABLE stores
  ADD COLUMN business_id integer REFERENCES businesses(id),
  DROP COLUMN card_pin_from_cents, DROP COLUMN card_pinless_max_cents, DROP COLUMN card_design;
UPDATE stores SET business_id = id;
ALTER TABLE stores ALTER COLUMN business_id SET NOT NULL;
CREATE INDEX stores_business_idx ON stores (business_id);

-- Shared by the shops. Same numbers, so only the meaning of the column changes; the unique indexes follow it.
ALTER TABLE products DROP CONSTRAINT products_store_id_fkey;
ALTER TABLE products RENAME COLUMN store_id TO business_id;
ALTER TABLE products ADD FOREIGN KEY (business_id) REFERENCES businesses(id);
ALTER TABLE categories DROP CONSTRAINT categories_store_id_fkey;
ALTER TABLE categories RENAME COLUMN store_id TO business_id;
ALTER TABLE categories ADD FOREIGN KEY (business_id) REFERENCES businesses(id);
ALTER TABLE images DROP CONSTRAINT images_store_id_fkey;
ALTER TABLE images RENAME COLUMN store_id TO business_id;
ALTER TABLE images ADD FOREIGN KEY (business_id) REFERENCES businesses(id);
ALTER TABLE store_cards DROP CONSTRAINT store_cards_store_id_fkey;
ALTER TABLE store_cards RENAME COLUMN store_id TO business_id;
ALTER TABLE store_cards ADD FOREIGN KEY (business_id) REFERENCES businesses(id);

-- What an item is in one shop. Rows exist for every item in every shop, so a join never loses one.
CREATE TABLE store_products (
  store_id     integer NOT NULL REFERENCES stores(id),
  product_id   integer NOT NULL REFERENCES products(id),
  stock        numeric(12, 3) NOT NULL DEFAULT 0,
  low_stock_at numeric(12, 3) CHECK (low_stock_at >= 0),
  price_cents  integer CHECK (price_cents > 0), -- NULL: the price common to every shop
  available    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (store_id, product_id)
);
CREATE INDEX store_products_product_idx ON store_products (product_id);
INSERT INTO store_products (store_id, product_id, stock, low_stock_at) SELECT business_id, id, stock, low_stock_at FROM products;
ALTER TABLE products DROP COLUMN stock, DROP COLUMN low_stock_at;

-- store_id stays as the shop a person opens by default; employee_stores lists all of them. An owner needs no row.
ALTER TABLE employees ADD COLUMN business_id integer REFERENCES businesses(id);
UPDATE employees SET business_id = store_id;
ALTER TABLE employees ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE employees DROP CONSTRAINT employees_store_pin_key;
ALTER TABLE employees ADD CONSTRAINT employees_store_pin_key UNIQUE (business_id, pin_hmac);
CREATE TABLE employee_stores (
  employee_id integer NOT NULL REFERENCES employees(id),
  store_id    integer NOT NULL REFERENCES stores(id),
  PRIMARY KEY (employee_id, store_id)
);
CREATE INDEX employee_stores_store_idx ON employee_stores (store_id);
INSERT INTO employee_stores (employee_id, store_id) SELECT id, store_id FROM employees;

-- A card works in every shop of the business: each movement now says where it happened.
-- The table refuses any change, so the lock is lifted for this one statement.
ALTER TABLE store_card_movements ADD COLUMN store_id integer REFERENCES stores(id);
ALTER TABLE store_card_movements DISABLE TRIGGER store_card_movements_append_only;
UPDATE store_card_movements m SET store_id = c.business_id FROM store_cards c WHERE c.id = m.card_id;
ALTER TABLE store_card_movements ENABLE TRIGGER store_card_movements_append_only;
ALTER TABLE store_card_movements ALTER COLUMN store_id SET NOT NULL;
