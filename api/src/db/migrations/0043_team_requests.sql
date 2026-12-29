-- The grave actions (suspend a business, offer months, give money back) are asked by one founder and applied
-- only once the other one agrees. Nobody decides on their own request, and the database says so too.
CREATE TABLE team_requests (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('suspend', 'gift_months', 'refund')),
  business_id  int NOT NULL REFERENCES businesses(id),
  months       int CHECK (months BETWEEN 1 AND 12),
  payment_id   int REFERENCES subscription_payments(id),
  amount_cents int CHECK (amount_cents > 0),
  reason       text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  requested_by int NOT NULL REFERENCES team_members(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- ponytail: a request waits as long as it takes; give it an expiry if one founder is often away for long.
  state        text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'refused', 'cancelled')),
  decided_by   int REFERENCES team_members(id), -- the other founder; NULL while pending, and when cancelled by its author
  decided_at   timestamptz,
  CHECK (decided_by <> requested_by),
  CHECK ((state IN ('approved', 'refused')) = (decided_by IS NOT NULL)),
  CHECK ((state = 'pending') = (decided_at IS NULL)),
  CHECK ((kind = 'gift_months') = (months IS NOT NULL)),
  CHECK ((kind = 'refund') = (payment_id IS NOT NULL AND amount_cents IS NOT NULL))
);
CREATE INDEX team_requests_pending_idx ON team_requests (id) WHERE state = 'pending';

-- Months offered and money given back say which agreement they come from.
ALTER TABLE subscription_payments ADD COLUMN request_id int REFERENCES team_requests(id);
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_agreed CHECK ((kind = 'payment') = (request_id IS NULL));
