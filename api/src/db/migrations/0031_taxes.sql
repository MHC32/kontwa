-- A tax is either inside the price on the label, or put on top of it at the till.
CREATE TABLE taxes (
  id          serial PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id),
  name        text NOT NULL,
  rate        integer NOT NULL CHECK (rate BETWEEN 1 AND 10000), -- hundredths of a percent: 1000 = 10 %
  included    boolean NOT NULL,
  by_default  boolean NOT NULL DEFAULT false, -- new items take it
  archived_at timestamptz
);
CREATE UNIQUE INDEX taxes_name_key ON taxes (business_id, lower(name)) WHERE archived_at IS NULL;

-- Where it applies: an item pays a tax only in the shops that collect it.
CREATE TABLE tax_stores (
  tax_id   integer NOT NULL REFERENCES taxes(id),
  store_id integer NOT NULL REFERENCES stores(id),
  PRIMARY KEY (tax_id, store_id)
);
CREATE TABLE product_taxes (
  product_id integer NOT NULL REFERENCES products(id),
  tax_id     integer NOT NULL REFERENCES taxes(id),
  PRIMARY KEY (product_id, tax_id)
);
CREATE INDEX product_taxes_tax_idx ON product_taxes (tax_id);

-- Copied on the line the day of the sale, like the price: a new rate never rewrites an old receipt.
CREATE TABLE ticket_item_taxes (
  line_id  integer NOT NULL REFERENCES ticket_items(id) ON DELETE CASCADE,
  tax_id   integer NOT NULL REFERENCES taxes(id),
  name     text NOT NULL,
  rate     integer NOT NULL,
  included boolean NOT NULL,
  cents    integer NOT NULL CHECK (cents >= 0),
  PRIMARY KEY (line_id, tax_id)
);

-- line_total_cents stays the price of the goods. An added tax is on top: the customer pays it, the shop does not earn it.
ALTER TABLE ticket_items
  ADD COLUMN included_tax_cents integer NOT NULL DEFAULT 0 CHECK (included_tax_cents >= 0),
  ADD COLUMN added_tax_cents    integer NOT NULL DEFAULT 0 CHECK (added_tax_cents >= 0);
-- Already inside total_cents.
ALTER TABLE tickets ADD COLUMN added_tax_cents integer NOT NULL DEFAULT 0 CHECK (added_tax_cents >= 0);

-- What the law or the customer may ask to read on a receipt.
ALTER TABLE stores
  ADD COLUMN phone            text,
  ADD COLUMN tax_number       text,
  ADD COLUMN receipt_header   text NOT NULL DEFAULT '',
  ADD COLUMN receipt_language text NOT NULL DEFAULT 'fr' CHECK (receipt_language IN ('fr', 'ht'));
