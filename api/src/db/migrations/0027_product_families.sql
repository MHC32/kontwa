-- One item in several versions: a T-shirt in S, M and L, red or blue. Each version stays a product of its own, with its
-- price, its barcode and its stock, so sales, purchases, counts and reports need to know nothing new.
-- The family only holds what the versions share. An item with a single version has no family.
CREATE TABLE product_families (
  id          serial PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id),
  name        text NOT NULL,
  options     text[] NOT NULL CHECK (cardinality(options) BETWEEN 1 AND 3 AND array_position(options, NULL) IS NULL) -- {Taille,Couleur}
);
CREATE INDEX product_families_business_idx ON product_families (business_id);

-- products.name is the full label, "T-shirt (M, Rouge)": whatever reads a product shows the right one.
ALTER TABLE products
  ADD COLUMN family_id     integer REFERENCES product_families(id),
  ADD COLUMN option_values text[] CHECK (cardinality(option_values) BETWEEN 1 AND 3 AND array_position(option_values, NULL) IS NULL),
  ADD CONSTRAINT products_family_check CHECK ((family_id IS NULL) = (option_values IS NULL)),
  ADD CONSTRAINT products_family_values_key UNIQUE (family_id, option_values);
