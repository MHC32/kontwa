-- What a shop should know without looking: an item running out, a till installed, money given back.
-- The server writes the sentence once, so the web and the phone say the same thing.
CREATE TABLE notifications (
  id         serial PRIMARY KEY,
  store_id   integer NOT NULL REFERENCES stores(id),
  kind       text NOT NULL CHECK (kind IN ('low_stock', 'device', 'refund')),
  text       text NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  min_role   text NOT NULL CHECK (min_role IN ('seller', 'manager', 'owner')), -- the lowest role that sees it
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_store_idx ON notifications (store_id, id DESC);

-- Read up to here: one number per person and shop, the same on the web and on the phone.
-- Per shop: an owner reading one shop's news has not read another's.
CREATE TABLE notifications_seen (
  employee_id integer NOT NULL REFERENCES employees(id),
  store_id    integer NOT NULL REFERENCES stores(id),
  seen_id     integer NOT NULL,
  PRIMARY KEY (employee_id, store_id)
);
