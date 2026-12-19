-- Two buttons with the same name at the till would be a coin toss for the seller.
CREATE UNIQUE INDEX payment_methods_store_name_key ON payment_methods (store_id, lower(name));
-- One cash drawer, and it is always open: cash also pays back refunds.
CREATE UNIQUE INDEX payment_methods_store_cash_key ON payment_methods (store_id) WHERE kind = 'cash';
ALTER TABLE payment_methods ADD CONSTRAINT payment_methods_cash_active CHECK (kind <> 'cash' OR active);
