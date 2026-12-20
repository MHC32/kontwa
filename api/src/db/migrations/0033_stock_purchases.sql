-- What the shelf should hold once refilled. Empty: twice the alert level, as before.
ALTER TABLE store_products ADD COLUMN ideal_stock numeric(12, 3) CHECK (ideal_stock >= 0);

-- Transport, customs, the porter: paid to someone else than the supplier, but part of what the goods really cost.
CREATE TABLE purchase_receipt_costs (
  id           serial PRIMARY KEY,
  receipt_id   integer NOT NULL REFERENCES purchase_receipts(id),
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  amount_cents integer NOT NULL CHECK (amount_cents > 0)
);
CREATE INDEX purchase_receipt_costs_receipt_idx ON purchase_receipt_costs (receipt_id);

-- A composite item with track_stock is made ahead: ten pâtés in the morning take their flour then, and each sale takes a pâté.
-- Both sides of a production carry the same client_id, so the form sent twice cooks once.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_reason_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_reason_check CHECK (CASE reason
    WHEN 'initial' THEN true
    WHEN 'sale' THEN quantity < 0 AND ticket_id IS NOT NULL
    WHEN 'refund' THEN quantity > 0 AND ticket_id IS NOT NULL
    WHEN 'cancel' THEN quantity > 0 AND ticket_id IS NOT NULL
    WHEN 'receipt' THEN quantity > 0
    WHEN 'loss' THEN quantity < 0
    WHEN 'breakage' THEN quantity < 0
    WHEN 'count' THEN quantity <> 0
    WHEN 'production' THEN quantity <> 0 AND client_id IS NOT NULL
    WHEN 'transfer_out' THEN quantity < 0 AND transfer_id IS NOT NULL
    WHEN 'transfer_in' THEN quantity > 0 AND transfer_id IS NOT NULL
    WHEN 'transfer_cancel' THEN quantity > 0 AND transfer_id IS NOT NULL
    ELSE false END);
