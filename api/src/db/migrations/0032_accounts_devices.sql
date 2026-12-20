-- A till is a device a manager has installed, and can shut out: a stolen phone, or one that belongs to someone who left.
CREATE TABLE devices (
  id           serial PRIMARY KEY,
  store_id     integer NOT NULL REFERENCES stores(id),
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE, -- like a session: a copy of this table opens nothing
  installed_by integer NOT NULL REFERENCES employees(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  blocked_at   timestamptz
);
CREATE INDEX devices_store_idx ON devices (store_id);

-- One table for everything that may be guessed or repeated: PINs, passwords, sign-ups. The key says what and from where.
DROP TABLE pin_attempts;
CREATE TABLE attempts (
  key          text PRIMARY KEY,
  failures     integer NOT NULL,
  locked_until timestamptz
);

CREATE TABLE password_resets (
  token_hash  text PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  expires_at  timestamptz NOT NULL
);

-- A discount may be for some shops only.
CREATE TABLE discount_stores (
  discount_id integer NOT NULL REFERENCES discounts(id),
  store_id    integer NOT NULL REFERENCES stores(id),
  PRIMARY KEY (discount_id, store_id)
);
INSERT INTO discount_stores SELECT d.id, s.id FROM discounts d JOIN stores s ON s.business_id = d.business_id;
