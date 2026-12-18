-- A refund is a ticket of its own, linked to the sale it pays back. The sale is never changed.
ALTER TABLE tickets
  ADD COLUMN kind      text NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale', 'refund')),
  ADD COLUMN refund_of integer REFERENCES tickets(id),
  ADD CONSTRAINT tickets_refund_link CHECK ((kind = 'refund') = (refund_of IS NOT NULL));

CREATE INDEX tickets_refund_of_idx ON tickets (refund_of);
