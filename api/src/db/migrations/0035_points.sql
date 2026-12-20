-- Points: a share of each purchase, kept by the customer and spent like money in any shop of the business. One point is one gourde.
ALTER TABLE businesses
  ADD COLUMN points_rate integer NOT NULL DEFAULT 0 CHECK (points_rate BETWEEN 0 AND 2000); -- hundredths of a percent; 0: no points

ALTER TABLE customers
  ADD COLUMN email   text CHECK (length(email) BETWEEN 3 AND 120),
  ADD COLUMN address text CHECK (length(address) BETWEEN 1 AND 160),
  ADD COLUMN points  integer NOT NULL DEFAULT 0; -- below zero when goods come back after their points were spent

-- On a sale, the points it earned. On a refund, how many of them were taken back.
ALTER TABLE tickets ADD COLUMN points_earned integer NOT NULL DEFAULT 0 CHECK (points_earned >= 0);

CREATE TABLE point_movements (
  id            serial PRIMARY KEY,
  customer_id   integer NOT NULL REFERENCES customers(id),
  kind          text NOT NULL CHECK (kind IN ('earned', 'spent', 'refund', 'cancel', 'adjust')),
  points        integer NOT NULL CHECK (points <> 0),
  balance_after integer NOT NULL,
  store_id      integer NOT NULL REFERENCES stores(id),
  employee_id   integer NOT NULL REFERENCES employees(id),
  ticket_id     integer REFERENCES tickets(id),
  reason        text CHECK (length(reason) BETWEEN 1 AND 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'adjust') = (ticket_id IS NULL) AND (kind = 'adjust') = (reason IS NOT NULL)),
  CHECK (kind <> 'spent' OR (points < 0 AND balance_after >= 0))
);
CREATE INDEX point_movements_customer_idx ON point_movements (customer_id, id DESC);
CREATE INDEX point_movements_ticket_idx ON point_movements (ticket_id);

ALTER TABLE payment_methods DROP CONSTRAINT payment_methods_kind_check;
ALTER TABLE payment_methods ADD CONSTRAINT payment_methods_kind_check CHECK (kind IN ('cash', 'mobile', 'card', 'store_card', 'points', 'other'));
CREATE UNIQUE INDEX payment_methods_points_key ON payment_methods (store_id) WHERE kind = 'points';

-- The whole history of a customer, a page at a time.
CREATE INDEX IF NOT EXISTS tickets_customer_history_idx ON tickets (customer_id, id DESC) WHERE customer_id IS NOT NULL;
