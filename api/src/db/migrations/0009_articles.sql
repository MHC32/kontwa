-- Items as a shop really has them: categories, a reference and a barcode, a purchase cost,
-- items sold by weight, items whose price is typed at the till, and items taken out of sale.
CREATE TABLE categories (
  id       serial PRIMARY KEY,
  store_id integer NOT NULL REFERENCES stores(id),
  name     text NOT NULL,
  color    text CHECK (color ~ '^#[0-9a-f]{6}$'),
  CONSTRAINT categories_store_name_key UNIQUE (store_id, name)
);

ALTER TABLE products
  ADD COLUMN category_id integer REFERENCES categories(id),
  ADD COLUMN sku         text,
  ADD COLUMN barcode     text,
  ADD COLUMN cost_cents  integer CHECK (cost_cents >= 0),
  ADD COLUMN sold_by     text NOT NULL DEFAULT 'unit' CHECK (sold_by IN ('unit', 'weight')),
  ADD COLUMN archived_at timestamptz,
  -- No price means the till types it at each sale (top-ups, services).
  ALTER COLUMN price_cents DROP NOT NULL,
  -- Kilograms for items sold by weight, to the gram.
  ALTER COLUMN stock TYPE numeric(12, 3),
  ADD CONSTRAINT products_store_sku_key UNIQUE (store_id, sku),
  ADD CONSTRAINT products_store_barcode_key UNIQUE (store_id, barcode);

ALTER TABLE ticket_items
  ALTER COLUMN quantity TYPE numeric(12, 3),
  ADD COLUMN cost_cents       integer, -- copied at the sale: margins stay right when the cost changes
  ADD COLUMN line_total_cents integer;
UPDATE ticket_items SET line_total_cents = unit_price_cents * quantity;
ALTER TABLE ticket_items ALTER COLUMN line_total_cents SET NOT NULL;
