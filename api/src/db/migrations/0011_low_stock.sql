-- Alert level per item: the back-office lists tracked items whose stock is at or below it.
-- NULL means "alert only when nothing is left" (stock <= 0).
ALTER TABLE products ADD COLUMN low_stock_at numeric(12, 3) CHECK (low_stock_at >= 0);
