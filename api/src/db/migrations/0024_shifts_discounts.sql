-- A shift: one person, one drawer, from the cash put in at opening to the cash counted at closing.
CREATE TABLE shifts (
  id             serial PRIMARY KEY,
  store_id       integer NOT NULL REFERENCES stores(id),
  employee_id    integer NOT NULL REFERENCES employees(id),
  client_id      uuid NOT NULL UNIQUE,
  float_cents    integer NOT NULL CHECK (float_cents >= 0),
  opened_at      timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  closed_by      integer REFERENCES employees(id),
  expected_cents integer, -- written once, at closing
  counted_cents  integer CHECK (counted_cents >= 0),
  note           text CHECK (length(note) <= 200),
  CHECK ((closed_at IS NULL) = (counted_cents IS NULL)),
  CHECK ((closed_at IS NULL) = (expected_cents IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX shifts_open_key ON shifts (store_id, employee_id) WHERE closed_at IS NULL;
CREATE INDEX shifts_store_idx ON shifts (store_id, id DESC);

-- Cash put in or taken out without a sale: change brought from the bank, a delivery paid from the drawer.
CREATE TABLE shift_movements (
  id           serial PRIMARY KEY,
  shift_id     integer NOT NULL REFERENCES shifts(id),
  client_id    uuid NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents <> 0), -- negative when it leaves the drawer
  reason       text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  employee_id  integer NOT NULL REFERENCES employees(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shift_movements_shift_idx ON shift_movements (shift_id, id);
CREATE TRIGGER shift_movements_append_only BEFORE UPDATE OR DELETE ON shift_movements FOR EACH ROW EXECUTE FUNCTION refuse_change();

ALTER TABLE stores ADD COLUMN shift_required boolean NOT NULL DEFAULT false;

CREATE TABLE discounts (
  id          serial PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  kind        text NOT NULL CHECK (kind IN ('percent', 'amount')),
  value       integer NOT NULL CHECK (value > 0), -- hundredths of a percent (1000 = 10 %), or cents
  restricted  boolean NOT NULL DEFAULT false, -- given by a manager only
  archived_at timestamptz,
  CHECK (kind <> 'percent' OR value < 10000)
);
CREATE UNIQUE INDEX discounts_name_key ON discounts (business_id, lower(name)) WHERE archived_at IS NULL;

-- total_cents and line_total_cents stay what the customer really pays; the discount is written beside them.
ALTER TABLE tickets
  ADD COLUMN discount_id     integer REFERENCES discounts(id),
  ADD COLUMN discount_name   text,
  ADD COLUMN discount_cents  integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  ADD COLUMN shift_id        integer REFERENCES shifts(id), -- whose drawer the cash went into, or out of
  ADD COLUMN cancel_shift_id integer REFERENCES shifts(id); -- whose drawer gave it back
ALTER TABLE ticket_items ADD COLUMN discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0);
ALTER TABLE store_card_movements ADD COLUMN shift_id integer REFERENCES shifts(id);
CREATE INDEX tickets_shift_idx ON tickets (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX tickets_cancel_shift_idx ON tickets (cancel_shift_id) WHERE cancel_shift_id IS NOT NULL;
CREATE INDEX store_card_movements_shift_idx ON store_card_movements (shift_id) WHERE shift_id IS NOT NULL;
