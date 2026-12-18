-- The till finds a SKU whatever its case, so "riz-5lb" and "RIZ-5LB" must not be two items. Same for category names.
ALTER TABLE products DROP CONSTRAINT products_store_sku_key;
CREATE UNIQUE INDEX products_store_sku_key ON products (store_id, lower(sku));
ALTER TABLE categories DROP CONSTRAINT categories_store_name_key;
CREATE UNIQUE INDEX categories_store_name_key ON categories (store_id, lower(name));
