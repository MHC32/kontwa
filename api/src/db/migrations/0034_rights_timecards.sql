-- What each role may do, chosen by the owner, who may always do everything. The defaults are what the roles could do until now.
ALTER TABLE businesses
  ADD COLUMN seller_rights text[] NOT NULL DEFAULT '{cash}'
    CHECK (seller_rights <@ ARRAY['discount', 'cancel', 'refund', 'tickets', 'cash']),
  ADD COLUMN manager_rights text[] NOT NULL
    DEFAULT '{discount,cancel,refund,tickets,cash,reports,items,stock,customers,team,settings}'
    CHECK (manager_rights <@ ARRAY['discount', 'cancel', 'refund', 'tickets', 'cash',
                                   'reports', 'items', 'stock', 'customers', 'team', 'settings']);

-- Who typed their PIN at the till to allow what the seller may not do alone. NULL: the seller had the right.
ALTER TABLE tickets
  ADD COLUMN approved_by        integer REFERENCES employees(id), -- the discount, or the refund
  ADD COLUMN cancel_approved_by integer REFERENCES employees(id);
ALTER TABLE shift_movements ADD COLUMN approved_by integer REFERENCES employees(id);

-- Failures are forgotten after an hour without a lock: two typing mistakes a day must never add up to one.
ALTER TABLE attempts ADD COLUMN since timestamptz NOT NULL DEFAULT now();

-- Hours worked, apart from the drawer: the person who stocks the shelves never opens one.
CREATE TABLE timecards (
  id          serial PRIMARY KEY,
  store_id    integer NOT NULL REFERENCES stores(id),
  employee_id integer NOT NULL REFERENCES employees(id),
  in_at       timestamptz NOT NULL DEFAULT now(),
  out_at      timestamptz,
  removed_at  timestamptz,
  CHECK (out_at > in_at)
);
-- One person is in one place: a single open card, whatever the shop.
CREATE UNIQUE INDEX timecards_open_key ON timecards (employee_id) WHERE out_at IS NULL AND removed_at IS NULL;
CREATE INDEX timecards_store_idx ON timecards (store_id, in_at DESC);

-- Every correction keeps what was there before, who changed it and why.
CREATE TABLE timecard_edits (
  id          serial PRIMARY KEY,
  timecard_id integer NOT NULL REFERENCES timecards(id),
  employee_id integer NOT NULL REFERENCES employees(id),
  kind        text NOT NULL CHECK (kind IN ('added', 'changed', 'removed')),
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  old_in_at   timestamptz,
  old_out_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'added') = (old_in_at IS NULL))
);
CREATE INDEX timecard_edits_card_idx ON timecard_edits (timecard_id, id);
CREATE TRIGGER timecard_edits_append_only BEFORE UPDATE OR DELETE ON timecard_edits FOR EACH ROW EXECUTE FUNCTION refuse_change();
