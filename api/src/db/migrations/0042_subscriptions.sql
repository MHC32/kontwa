-- What a business pays Kontwa: one price per shop, by the month or the week. The rules are in src/subscription.ts.
ALTER TABLE businesses
  ADD COLUMN plan             text NOT NULL DEFAULT 'month' CHECK (plan IN ('month', 'week')),
  ADD COLUMN trial_started_on date, -- the day of the first sale, in Haiti: the 7 free days count from it
  ADD COLUMN paid_until       date, -- the due date; NULL: never paid
  ADD COLUMN suspended_at     timestamptz, -- by the team, with two founders' agreement, whatever the dates say
  ADD COLUMN suspended_reason text,
  ADD CONSTRAINT businesses_suspension_reason CHECK ((suspended_at IS NULL) = (suspended_reason IS NULL));

-- The first sale starts the trial, the day it reaches the server: a sale made offline counts when it arrives.
-- Businesses that sold before this file start theirs at their next sale, like a new one.
CREATE FUNCTION start_trial() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE businesses b SET trial_started_on = (now() AT TIME ZONE 'America/Port-au-Prince')::date
  FROM stores s WHERE s.id = NEW.store_id AND b.id = s.business_id AND b.trial_started_on IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER tickets_start_trial AFTER INSERT ON tickets FOR EACH ROW WHEN (NEW.kind = 'sale') EXECUTE FUNCTION start_trial();

-- Money received outside Kontwa and typed in by the team, months offered, money given back. Only added to.
CREATE TABLE subscription_payments (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business_id       int NOT NULL REFERENCES businesses(id),
  kind              text NOT NULL CHECK (kind IN ('payment', 'gift', 'refund')),
  plan              text CHECK (plan IN ('month', 'week')),
  periods           int CHECK (periods > 0), -- as paid: 12 months give 13
  stores            int CHECK (stores > 0),
  amount_cents      int NOT NULL CHECK (amount_cents >= 0),
  method            text CHECK (method IN ('moncash', 'natcash', 'transfer', 'cash')),
  reference         text CHECK (length(reference) BETWEEN 1 AND 80), -- the proof: transaction, transfer or receipt number
  received_on       date NOT NULL,
  paid_until_before date,
  paid_until_after  date,
  refund_of         int REFERENCES subscription_payments(id),
  recorded_by       int NOT NULL REFERENCES team_members(id),
  recorded_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'refund') = (refund_of IS NOT NULL)),
  CHECK (kind <> 'payment' OR (plan IS NOT NULL AND periods IS NOT NULL AND stores IS NOT NULL AND method IS NOT NULL AND reference IS NOT NULL))
);
CREATE INDEX subscription_payments_business_idx ON subscription_payments (business_id, id DESC);
-- The same transaction typed twice is refused, even by two people at the same moment.
CREATE UNIQUE INDEX subscription_payments_reference_key ON subscription_payments (business_id, method, lower(reference)) WHERE kind = 'payment';
CREATE TRIGGER subscription_payments_append_only BEFORE UPDATE OR DELETE ON subscription_payments FOR EACH ROW EXECUTE FUNCTION refuse_change();
