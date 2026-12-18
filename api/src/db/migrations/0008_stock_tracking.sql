-- The goods are already in the customer's hands: a sale beyond the stock goes through with a warning,
-- and a negative stock tells the manager to count again. Some items (services, bulk) are not counted at all.
ALTER TABLE products DROP CONSTRAINT products_stock_check;
ALTER TABLE products ADD COLUMN track_stock boolean NOT NULL DEFAULT true;
